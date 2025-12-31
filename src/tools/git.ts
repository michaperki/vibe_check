import { execFile as _execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFile = promisify(_execFile);

export const CHECKPOINT_TAG = 'VIBECHECK_CHECKPOINT';

async function runGit(args: string[], cwd: string): Promise<{ stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFile('git', args, { cwd });
    return { stdout: stdout.toString(), stderr: stderr.toString() };
  } catch (err: any) {
    const msg = err?.stderr?.toString?.() || err?.message || String(err);
    throw new Error(`git ${args.join(' ')} failed: ${msg}`);
  }
}

export async function isGitRepo(cwd: string): Promise<boolean> {
  try {
    const { stdout } = await runGit(['rev-parse', '--is-inside-work-tree'], cwd);
    return stdout.trim() === 'true';
  } catch {
    return false;
  }
}

async function ensureUserConfig(cwd: string) {
  async function has(key: string) {
    try {
      const { stdout } = await runGit(['config', key], cwd);
      return stdout.trim().length > 0;
    } catch {
      return false;
    }
  }
  if (!(await has('user.name'))) {
    await runGit(['config', 'user.name', 'VibeCheck Bot'], cwd);
  }
  if (!(await has('user.email'))) {
    await runGit(['config', 'user.email', 'bot@vibecheck.local'], cwd);
  }
}

export async function stageFiles(paths: string[], cwd: string) {
  if (!paths.length) return;
  await runGit(['add', '--', ...paths], cwd);
}

export async function commit(message: string, cwd: string): Promise<string> {
  await ensureUserConfig(cwd);
  await runGit(['commit', '-m', message], cwd);
  const { stdout } = await runGit(['rev-parse', 'HEAD'], cwd);
  return stdout.trim();
}

export async function statusHasChanges(cwd: string, paths?: string[]): Promise<boolean> {
  const args = ['status', '--porcelain'];
  if (paths && paths.length) args.push('--', ...paths);
  const { stdout } = await runGit(args, cwd);
  return stdout.trim().length > 0;
}

export async function createCheckpoint(cwd: string, paths: string[], note?: string): Promise<string | null> {
  if (!(await isGitRepo(cwd))) return null;
  await stageFiles(paths, cwd);
  if (!(await statusHasChanges(cwd, paths))) return null;
  const msg = `chore(vibecheck): checkpoint ${CHECKPOINT_TAG}\n\n${note ?? ''}`.trim();
  const sha = await commit(msg, cwd);
  return sha;
}

export async function lastCheckpointSha(cwd: string): Promise<string | null> {
  if (!(await isGitRepo(cwd))) return null;
  const { stdout } = await runGit(['log', '-n', '100', '--pretty=format:%H%x00%s'], cwd);
  const lines = stdout.split('\n');
  for (const line of lines) {
    const [sha, subject] = line.split('\x00');
    if (!sha || !subject) continue;
    if (subject.includes(CHECKPOINT_TAG)) return sha;
  }
  return null;
}

export async function revertCommit(sha: string, cwd: string): Promise<string> {
  await runGit(['revert', '--no-edit', sha], cwd);
  const { stdout } = await runGit(['rev-parse', 'HEAD'], cwd);
  return stdout.trim();
}

export async function revertLastCheckpoint(cwd: string): Promise<{ target: string; revertSha: string } | null> {
  const sha = await lastCheckpointSha(cwd);
  if (!sha) return null;
  const revertSha = await revertCommit(sha, cwd);
  return { target: sha, revertSha };
}

