import { spawn } from 'node:child_process';
import path from 'path';
import { promises as fs } from 'node:fs';
import { checkRunPermission } from './security';

export interface RunOptions {
  cmd: string;
  args?: string[];
  cwd: string;
  env?: Record<string, string>;
  timeoutMs?: number;
  maxOutputBytes?: number; // per stream limit for in-memory preview
  logDir?: string; // where to write full stdout/stderr logs
}

export interface RunResult {
  ok: boolean;
  exitCode: number | null;
  durationMs: number;
  stdoutPreview: string;
  stderrPreview: string;
  stdoutPath: string;
  stderrPath: string;
  timedOut: boolean;
  signal?: string | null;
  spawnError?: string;
  blocked?: { reason: string };
}

export async function runCommand(opts: RunOptions): Promise<RunResult> {
  const {
    cmd,
    args = [],
    cwd,
    env: extraEnv = {},
    timeoutMs = 30000,
    maxOutputBytes = 1024 * 1024,
    logDir = path.join(cwd, '.vibecheck', 'logs'),
  } = opts;

  const perm = checkRunPermission(cmd, args);
  if (!perm.allowed) {
    return {
      ok: false,
      exitCode: null,
      durationMs: 0,
      stdoutPreview: '',
      stderrPreview: '',
      stdoutPath: '',
      stderrPath: '',
      timedOut: false,
      signal: null,
      blocked: { reason: perm.reason || 'blocked' },
    };
  }

  await fs.mkdir(logDir, { recursive: true });
  const ts = Date.now();
  const base = `${ts}-${cmd.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const stdoutPath = path.join(logDir, `${base}.stdout.log`);
  const stderrPath = path.join(logDir, `${base}.stderr.log`);
  const outFd = await fs.open(stdoutPath, 'w');
  const errFd = await fs.open(stderrPath, 'w');

  try {
    const start = Date.now();
    return await new Promise<RunResult>((resolve) => {
      const child = spawn(cmd, args, { cwd, env: { ...process.env, ...extraEnv } as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdoutBuf: Buffer[] = [];
      let stderrBuf: Buffer[] = [];
      let outLen = 0;
      let errLen = 0;
      let done = false;
      let didTimeout = false;
      let gotSignal: string | null = null;
      let spawnErr: string | undefined;
      const onDone = (exitCode: number | null) => {
        if (done) return; done = true;
        const durationMs = Date.now() - start;
        const stdoutPreview = Buffer.concat(stdoutBuf).toString('utf8');
        const stderrPreview = Buffer.concat(stderrBuf).toString('utf8');
        resolve({ ok: (exitCode ?? 1) === 0 && !didTimeout && !spawnErr, exitCode, durationMs, stdoutPreview, stderrPreview, stdoutPath, stderrPath, timedOut: didTimeout, signal: gotSignal, spawnError: spawnErr });
      };
      const appendErr = (msg: string) => {
        const b = Buffer.from(msg + '\n', 'utf8');
        // best-effort write to file and preview buffers within limits
        void errFd.write(b);
        if (errLen < maxOutputBytes) {
          const remaining = maxOutputBytes - errLen;
          stderrBuf.push(b.subarray(0, remaining));
          errLen += Math.min(b.length, remaining);
        }
      };
      const to = setTimeout(() => {
        didTimeout = true;
        try { child.kill('SIGKILL'); } catch {}
        appendErr(`timeout after ${timeoutMs}ms`);
        onDone(null);
      }, timeoutMs);
      child.stdout.on('data', async (chunk: Buffer) => {
        await outFd.write(chunk);
        if (outLen < maxOutputBytes) {
          const remaining = maxOutputBytes - outLen;
          stdoutBuf.push(chunk.subarray(0, remaining));
          outLen += Math.min(chunk.length, remaining);
        }
      });
      child.stderr.on('data', async (chunk: Buffer) => {
        await errFd.write(chunk);
        if (errLen < maxOutputBytes) {
          const remaining = maxOutputBytes - errLen;
          stderrBuf.push(chunk.subarray(0, remaining));
          errLen += Math.min(chunk.length, remaining);
        }
      });
      child.on('error', (e) => { clearTimeout(to); spawnErr = String((e as any)?.message ?? e); appendErr(`spawn error: ${spawnErr}`); onDone(null); });
      child.on('close', (code, signal) => { clearTimeout(to); gotSignal = signal as any; onDone(code as any); });
    });
  } finally {
    await outFd.close();
    await errFd.close();
  }
}
