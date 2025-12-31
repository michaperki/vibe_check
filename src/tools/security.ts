export interface PermissionResult {
  allowed: boolean;
  reason?: string;
}

const destructivePatterns = [
  /rm\s+-rf/i,
  /rimraf/i,
  /del\s+\/s/i,
  /format\s+\w:/i,
  /diskpart/i,
  /mkfs/i,
  /drop\s+database/i,
  /shutdown/i,
  /poweroff/i,
];

const allowlist = new Set([
  'node',
  'npm',
  'npx',
  'tsc',
  'git',
  'rg',
  'echo',
  'cat',
  'ls',
  'pwd',
]);

export function checkRunPermission(cmd: string, args: string[] = []): PermissionResult {
  const line = [cmd, ...args].join(' ');
  for (const re of destructivePatterns) {
    if (re.test(line)) return { allowed: false, reason: `Blocked by pattern: ${re}` };
  }
  const base = cmd.split(/[\\/]/).pop()?.toLowerCase();
  if (base === 'node' || base === 'node.exe' || base === 'npm' || base === 'npm.cmd' || base === 'npx' || base === 'npx.cmd') {
    return { allowed: true };
  }
  if (!allowlist.has(cmd)) {
    // Allow git but restrict dangerous subcommands
    if (cmd === 'git') {
      const sub = args[0] || '';
      const ok = ['status', 'diff', 'log', 'show', 'commit', 'add', 'revert', 'rev-parse', 'init', 'config'].includes(sub);
      if (ok) return { allowed: true };
      return { allowed: false, reason: `git subcommand not allowed: ${sub}` };
    }
    return { allowed: false, reason: `Command not in allowlist: ${cmd}` };
  }
  return { allowed: true };
}
