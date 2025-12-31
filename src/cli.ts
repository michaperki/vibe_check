#!/usr/bin/env node
import path from 'path';
import { EventLog, CombinedEventLog, EventWriter } from './lib/eventLog';
import { runAgent } from './agent/loop';
import { applyUnifiedDiff, parseUnifiedDiff, planUnifiedDiff } from './tools/editTool';
import { createCheckpoint, revertLastCheckpoint, isGitRepo } from './tools/git';
import { execFile as _execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { promises as fs } from 'node:fs';
import * as fscore from 'node:fs';
import { runCommand } from './tools/runTool';
import { readRange } from './tools/read';
import { search as searchTool } from './tools/search';
import { sanitize, formatCmdArgs } from './lib/print';
import { startUIServer } from './ui/server';
import { resolveProviderName, resolveProviderMode } from './lib/config';
import crypto from 'crypto';

function parseFlags(args: string[]) {
  const flags: Record<string, string | boolean> = {};
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const key = a.replace(/^--/, '');
      const next = args[i + 1];
      if (next && !next.startsWith('--')) { flags[key] = next; i++; }
      else { flags[key] = true; }
    } else positional.push(a);
  }
  return { flags, positional };
}

const execFile = promisify(_execFile);

async function runPatch(opts: {
  cwd: string;
  log: EventWriter;
  patchText: string;
  allowCreate: boolean;
  dryRun?: boolean;
  noCommit?: boolean;
  source?: string;
}) {
  const { cwd, log, patchText, allowCreate, dryRun, noCommit, source } = opts;
  await log.append({ type: 'tool_start', time: new Date().toISOString(), data: { tool: 'edit', dryRun: !!dryRun, source } });
  const files = parseUnifiedDiff(patchText).map(fp => ({
    oldPath: fp.oldPath,
    newPath: fp.newPath,
    hunks: fp.hunks.length
  }));
  await log.append({ type: 'file_patch', time: new Date().toISOString(), data: { files, dryRun: !!dryRun } });

  if (dryRun) {
    const plan = await planUnifiedDiff(patchText, { cwd, allowCreate });
    await log.append({ type: 'tool_result', time: new Date().toISOString(), data: { tool: 'edit', ok: true, dryRun: true, applied: plan.applied } });
    return { applied: plan.applied, committed: null as string | null };
  }

  const res = await applyUnifiedDiff(patchText, { cwd, allowCreate });
  await log.append({ type: 'tool_result', time: new Date().toISOString(), data: { tool: 'edit', ok: true, applied: res.applied } });

  const paths = res.applied.map(a => a.path);
  let commitSha: string | null = null;
  if (!noCommit && await isGitRepo(cwd)) {
    commitSha = await createCheckpoint(cwd, paths, `Applied patch to ${paths.join(', ')}`);
    if (commitSha) {
      await log.append({ type: 'git_commit', time: new Date().toISOString(), data: { action: 'checkpoint', commitSha } });
    }
  }
  return { applied: res.applied, committed: commitSha };
}

async function main() {
  const [, , cmd, ...argv] = process.argv;
  const { flags, positional } = parseFlags(argv);
  const cwd = flags.cwd ? path.resolve(process.cwd(), String(flags.cwd)) : process.cwd();
  const log = await EventLog.create('.vibecheck', 'events.jsonl');

  switch (cmd) {
    case 'ui': {
      const port = Number(flags['port'] || 8787);
      const fileFlag = (flags['file'] ? String(flags['file']) : null);
      let targetFile = fileFlag ? path.resolve(cwd, fileFlag) : path.join(cwd, '.vibecheck', 'events.jsonl');
      // If user asked for demo, point to latest demo events
      if (flags['demo']) {
        try {
          const { pickLatestDemo } = await import('./lib/demos');
          const res = await pickLatestDemo(cwd);
          if (res) targetFile = path.join(res.picked, '.vibecheck', 'events.jsonl');
        } catch {}
      }
      const token = crypto.randomBytes(24).toString('hex');
      const server = startUIServer({ port, defaultFile: targetFile, token, restrictLocalhost: true });
      console.log(`VibeCheck UI at http://localhost:${port}`);
      console.log(`Reading events from ${targetFile}`);
      console.log(`Auth token (local requests only): ${token}`);
      // Optional: open browser only if flag passed
      if (flags['open']) {
        try {
          const os = process.platform;
          const url = `http://localhost:${port}`;
          if (os === 'darwin') await execFile('open', [url]);
          else if (os === 'win32') await execFile('cmd', ['/c', 'start', url]);
          else await execFile('xdg-open', [url]);
        } catch {}
      }
      await new Promise(() => {}); // keep process alive
      return;
    }
    case 'demo': {
      const rootLogFlag = !flags['no-root-log'];
      // Create a temporary demo project under .vibecheck/demo-<ts>
      const baseCwd = flags.cwd ? cwd : process.cwd();
      const demoRoot = path.join(baseCwd, '.vibecheck', `demo-${Date.now()}`);
      await fs.mkdir(demoRoot, { recursive: true });
      const pkg = {
        name: 'vibecheck-demo',
        version: '0.0.0',
        private: true,
        scripts: { smoke: 'node hello.js' }
      };
      await fs.writeFile(path.join(demoRoot, 'package.json'), JSON.stringify(pkg, null, 2));
      await fs.writeFile(path.join(demoRoot, 'hello.js'), 'console.log("Hello");\n');

      // Local event log inside demo project
      const demoLog = await EventLog.createAt(demoRoot, '.vibecheck', 'events.jsonl');
      const runId = `demo-${Date.now()}`;
      const writer: EventWriter = rootLogFlag ? new CombinedEventLog([demoLog, log], { runId, cwd: demoRoot }) : demoLog;
      await writer.append({ type: 'note', time: new Date().toISOString(), data: { phase: 'demo_created', cwd: demoRoot } });
      await writer.append({ type: 'note', time: new Date().toISOString(), data: { phase: 'ui_hint', primaryFile: path.join(demoRoot, 'hello.js'), primaryCommand: 'node hello.js' } });

      // Initialize git repo for checkpointing
      try {
        await execFile('git', ['init'], { cwd: demoRoot });
      } catch {}

      // Patch 1: modify hello.js line
      const patch1 = [
        '--- a/hello.js',
        '+++ b/hello.js',
        '@@ -1,1 +1,1 @@',
        '-console.log("Hello");',
        '+console.log("Hello, VibeCheck!");',
        ''
      ].join('\n');
      const r1 = await runPatch({ cwd: demoRoot, log: writer, patchText: patch1, allowCreate: false, source: 'demo:patch1' });

      // Patch 2: create README.txt
      const patch2 = [
        '--- /dev/null',
        '+++ b/README.txt',
        '@@ -0,0 +1,2 @@',
        '+VibeCheck Demo',
        '+Run: npm run smoke',
        ''
      ].join('\n');
      const r2 = await runPatch({ cwd: demoRoot, log: writer, patchText: patch2, allowCreate: true, source: 'demo:patch2' });

      // Run smoke command
      await writer.append({ type: 'tool_start', time: new Date().toISOString(), data: { tool: 'run', cmd: 'node', args: ['hello.js'] } });
      const rr = await runCommand({ cmd: 'node', args: ['hello.js'], cwd: demoRoot, timeoutMs: 15000 });
      await writer.append({ type: 'run_result', time: new Date().toISOString(), data: { cmd: 'node', args: ['hello.js'], exitCode: rr.exitCode, durationMs: rr.durationMs, stdoutPreview: rr.stdoutPreview.slice(0, 200), stderrPreview: rr.stderrPreview.slice(0, 200), stdoutPath: rr.stdoutPath, stderrPath: rr.stderrPath } });

      console.log('Demo project:', demoRoot);
      console.log('Events log:  ', demoLog.path());
      console.log('Applied:', [...(r1?.applied ?? []), ...(r2?.applied ?? [])].map(a => a.path).join(', '));
      return;
    }
    case 'inspect': {
      await runAgent({ text: 'Inspect repo' }, { cwd }, { eventLog: log });
      console.log(`Wrote events to ${log.path()}`);
      return;
    }
    case 'patch': {
      const file = positional[0];
      if (!file) {
        console.log('Usage: vibecheck patch <diff-file> [--allow-create] [--dry-run] [--no-commit]');
        process.exit(2);
      }
      const allowCreate = !!flags['allow-create'];
      const dryRun = !!flags['dry-run'];
      const noCommit = !!flags['no-commit'];
      const patchPath = path.resolve(cwd, file);
      const patchText = await (await import('fs/promises')).readFile(patchPath, 'utf8');
      try {
        const runId = `patch-${Date.now()}`;
        const writer: EventWriter = new CombinedEventLog([log], { runId, cwd });
        const res = await runPatch({ cwd, log: writer, patchText, allowCreate, dryRun, noCommit, source: patchPath });
        const paths = res.applied.map(a => a.path);
        if (dryRun) {
          console.log(`Dry-run: would apply to ${paths.join(', ')}`);
        } else {
          console.log(`Applied patch to ${paths.join(', ')}${res.committed ? ` and committed ${res.committed}` : ''}`);
        }
      } catch (err: any) {
        await log.append({ type: 'tool_result', time: new Date().toISOString(), data: { tool: 'edit', ok: false, error: String(err?.message ?? err) } });
        console.error('Patch failed:', err?.message ?? err);
        process.exit(1);
      }
      return;
    }
    case 'patch-inline': {
      function getFlag(name: string): string | null {
        const val = flags[name.replace(/^--/, '')];
        return typeof val === 'string' ? val : null;
      }
      const fileFlag = getFlag('--file');
      const fromText = getFlag('--from');
      const toText = getFlag('--to');
      const force = !!flags['force'];
      const dryRun = !!flags['dry-run'];
      const noCommit = !!flags['no-commit'];
      if (!fileFlag || fromText == null || toText == null) {
        console.error('Usage: vibecheck patch-inline --file <path> --from "..." --to "..." [--force] [--dry-run] [--no-commit]');
        process.exit(2);
      }
      const rel = fileFlag;
      const abs = path.resolve(cwd, rel);
      let exists = true;
      let current = '';
      try { current = await fs.readFile(abs, 'utf8'); } catch { exists = false; }
      if (!exists || current !== fromText) {
        if (!force && exists) {
          console.error('patch-inline: current file content does not match --from (use --force to overwrite baseline)');
          process.exit(3);
        }
        // Create/overwrite baseline to --from for deterministic patching
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await fs.writeFile(abs, fromText, 'utf8');
      }

      function split(text: string): string[] {
        const norm = text.replace(/\r\n/g, '\n');
        const hasN = norm.endsWith('\n');
        const parts = norm.split('\n');
        if (hasN) parts.pop();
        return parts;
      }
      const oldLines = split(fromText);
      const newLines = split(toText);
      const oldCnt = oldLines.length;
      const newCnt = newLines.length;
      const header = `@@ -1,${oldCnt} +1,${newCnt} @@`;
      const hunk = [
        header,
        ...oldLines.map(l => '-' + l),
        ...newLines.map(l => '+' + l),
        ''
      ].join('\n');
      const patchText = [`--- a/${rel}`, `+++ b/${rel}`, hunk].join('\n');

      try {
        const res = await runPatch({ cwd, log, patchText, allowCreate: false, dryRun, noCommit, source: 'inline' });
        const paths = res.applied.map(a => a.path);
        if (dryRun) console.log(`Dry-run: would apply to ${paths.join(', ')}`);
        else console.log(`Applied patch-inline to ${paths.join(', ')}${res.committed ? ` and committed ${res.committed}` : ''}`);
      } catch (err: any) {
        await log.append({ type: 'tool_result', time: new Date().toISOString(), data: { tool: 'edit', ok: false, error: String(err?.message ?? err) } });
        console.error('Patch-inline failed:', err?.message ?? err);
        process.exit(1);
      }
      return;
    }
    case 'watch': {
      // Tail events log and render a clean one-line view grouped by runs
      let targetFile: string | null = null;
      const wantDemo = !!flags['demo'];
      const wantRoot = !!flags['root'];
      const argPath = positional[0] || null;
      if (wantDemo) {
        const rootDir = path.join(cwd, '.vibecheck');
        const entries = await fs.readdir(rootDir, { withFileTypes: true }).catch(() => [] as any[]);
        const demos = entries.filter((e: any) => e.isDirectory?.() && /^demo-\d+$/.test(e.name));
        if (!demos.length) {
          console.error('No demo folders found. Run `vibecheck demo` first.');
          process.exit(2);
        }
        const newest = demos
          .map((e: any) => ({ name: e.name, ts: Number(e.name.replace('demo-', '')) }))
          .sort((a: any, b: any) => b.ts - a.ts)[0].name;
        targetFile = path.join(rootDir, newest, '.vibecheck', 'events.jsonl');
      } else if (wantRoot) {
        targetFile = path.join(cwd, '.vibecheck', 'events.jsonl');
      } else if (argPath) {
        targetFile = path.resolve(cwd, argPath);
      } else {
        targetFile = path.join(cwd, '.vibecheck', 'events.jsonl');
      }
      console.log(`Watching ${targetFile}`);

      let offset = 0;
      let run = 0;
      const short = (sha: string | undefined) => (sha ? sha.slice(0, 8) : '');

      function render(evt: any) {
        const ts = new Date(evt.time || Date.now()).toISOString().substr(11, 8);
        const t = evt.type;
        if (t === 'tool_start') {
          const tool = evt.data?.tool || 'tool';
          run += 1;
          const rid = evt.data?.runId ? ` (${evt.data.runId})` : '';
          console.log(`\n=== Run #${run}: ${tool}${rid} ===`);
          const dry = evt.data?.dryRun ? ' DRY' : '';
          if (evt.data?.cmd) console.log(`[${ts}] START ${tool}${dry} cmd=${formatCmdArgs(evt.data?.cmd, evt.data?.args)}`);
          else if (evt.data?.source) console.log(`[${ts}] START ${tool}${dry} src=${evt.data.source}`);
          else console.log(`[${ts}] START ${tool}${dry}`);
          return;
        }
        if (t === 'file_patch') {
          const dry = evt.data?.dryRun ? ' DRY' : '';
          const files = (evt.data?.files || []).map((f: any) => {
            const p = (f.newPath || '').replace(/^a\//, '').replace(/^b\//, '');
            return `${p || f.oldPath}(${f.hunks})`;
          }).join(', ');
          console.log(`[${ts}] PATCH${dry} ${files}`);
          return;
        }
        if (t === 'tool_result') {
          const ok = evt.data?.ok ? 'OK' : 'FAIL';
          const tool = evt.data?.tool || '';
          if (tool === 'edit' && evt.data?.applied) {
            const files = evt.data.applied.map((a: any) => `${a.path}(${a.hunks})`).join(', ');
            console.log(`[${ts}] ${tool} ${ok} ${files}`);
          } else if (tool === 'edit' && evt.data?.missingPaths) {
            const miss = (evt.data?.missingPaths || []).slice(0, 3).join(', ');
            console.log(`[${ts}] ${tool} ${ok} missing=[${miss}]`);
          } else if (tool === 'run') {
            const out = (evt.data?.stdout || '').toString().slice(0, 60).replace(/\n/g, ' ');
            console.log(`[${ts}] run ${ok} ${out}`);
          } else {
            const err = evt.data?.error ? ` error=${evt.data.error}` : '';
            console.log(`[${ts}] ${tool} ${ok}${err}`);
          }
          return;
        }
        if (t === 'git_commit') {
          const act = evt.data?.action || '';
          const sha = short(evt.data?.commitSha);
          const tgt = evt.data?.target ? ` target=${short(evt.data.target)}` : '';
          console.log(`[${ts}] COMMIT ${act} ${sha}${tgt}`);
          return;
        }
        if (t === 'run_result') {
          const code = evt.data?.exitCode;
          const ms = evt.data?.durationMs;
          const out = sanitize((evt.data?.stdoutPreview || '').toString()).slice(0, 60);
          const err = sanitize((evt.data?.stderrPreview || '').toString()).slice(0, 60);
          const cmdLine = formatCmdArgs(evt.data?.cmd, evt.data?.args);
          const suffix = evt.data?.timedOut ? ' (timeout)' : (evt.data?.spawnError ? ' (spawn error)' : '');
          console.log(`[${ts}] RUN exit=${code} ${ms}ms cmd=${cmdLine}${suffix} out="${out}" err="${err}"`);
          return;
        }
        if (t === 'permission_required') {
          const reason = evt.data?.reason || 'blocked';
          console.log(`[${ts}] PERMISSION ${reason}`);
          return;
        }
        if (t === 'plan') {
          const steps = (evt.data?.steps || []).length;
          console.log(`[${ts}] PLAN steps=${steps}`);
          return;
        }
        // default
        console.log(`[${ts}] ${t}`);
      }

      async function pump() {
        const st = await fs.stat(targetFile!).catch(() => null as any);
        if (!st) return;
        if (st.size <= offset) return;
        const buf = await fs.readFile(targetFile!);
        const chunk = buf.subarray(offset).toString('utf8');
        offset = buf.length;
        for (const line of chunk.split(/\n/)) {
          if (!line.trim()) continue;
          try { render(JSON.parse(line)); } catch {}
        }
      }

      try {
        const st = await fs.stat(targetFile!).catch(() => null as any);
        offset = st?.size ?? 0;
      } catch (e) {
        console.error('Cannot open events log. Ensure it exists or run a command that writes events (e.g., vibecheck demo).');
        process.exit(2);
      }

      // Polling loop for portability
      const iv = setInterval(() => { pump().catch(() => {}); }, 500);
      process.on('SIGINT', () => { clearInterval(iv); process.exit(0); });
      // Keep process alive
      return;
    }
    case 'replay': {
      const file = positional[0] ?? path.join(cwd, '.vibecheck', 'events.jsonl');
      try {
        const data = await fs.readFile(file, 'utf8');
        let linesArr = data.split(/\n/).filter((l) => l.trim());
        const sinceRaw = flags['since'] ? String(flags['since']) : null;
        const runIdPrefix = flags['runId'] ? String(flags['runId']) : null;
        const runsLimit = flags['runs'] ? Number(flags['runs']) : null;
        if (sinceRaw || runIdPrefix || runsLimit || linesArr.length > 50) {
          let evts: any[] = linesArr.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
          let sinceTs: number | null = null;
          if (sinceRaw) {
            const n = Number(sinceRaw);
            sinceTs = isNaN(n) ? Date.parse(sinceRaw) : n;
          }
          if (sinceTs) evts = evts.filter((e: any) => Date.parse(e.time || 0) >= sinceTs!);
          if (runIdPrefix) evts = evts.filter((e: any) => (e.data?.runId || '').startsWith(runIdPrefix));
          if (runsLimit) {
            const starts = evts.map((e: any, i: number) => (e.type === 'tool_start' ? i : -1)).filter((i: number) => i >= 0);
            const selected = starts.slice(-runsLimit);
            const startIdx = selected.length ? selected[0] : 0;
            evts = evts.slice(startIdx);
          } else if (!sinceRaw) {
            evts = evts.slice(-50);
          }
          linesArr = evts.map((e) => JSON.stringify(e));
        }
        let run = 0;
        for (const line of linesArr) {
          if (!line.trim()) continue;
          try {
            const evt = JSON.parse(line);
            const ts = new Date(evt.time || Date.now()).toISOString().substr(11, 8);
            const t = evt.type;
            if (t === 'tool_start') {
              const tool = evt.data?.tool || 'tool';
              run += 1;
              const rid = evt.data?.runId ? ` (${evt.data.runId})` : '';
              console.log(`\n=== Run #${run}: ${tool}${rid} ===`);
              const dry = evt.data?.dryRun ? ' DRY' : '';
              if (evt.data?.cmd) console.log(`[${ts}] START ${tool}${dry} cmd=${formatCmdArgs(evt.data?.cmd, evt.data?.args)}`);
              else if (evt.data?.source) console.log(`[${ts}] START ${tool}${dry} src=${evt.data.source}`);
              else console.log(`[${ts}] START ${tool}${dry}`);
              continue;
            }
            if (t === 'file_patch') {
              const dry = evt.data?.dryRun ? ' DRY' : '';
              const files = (evt.data?.files || []).map((f: any) => {
                const p = (f.newPath || '').replace(/^a\//, '').replace(/^b\//, '');
                return `${p || f.oldPath}(${f.hunks})`;
              }).join(', ');
              console.log(`[${ts}] PATCH${dry} ${files}`);
              continue;
            }
            if (t === 'git_commit') {
              const act = evt.data?.action || '';
              const sha = (evt.data?.commitSha || '').slice(0, 8);
              const tgt = evt.data?.target ? ` target=${(evt.data.target || '').slice(0, 8)}` : '';
              console.log(`[${ts}] COMMIT ${act} ${sha}${tgt}`);
              continue;
            }
            if (t === 'run_result') {
              const code = evt.data?.exitCode; const ms = evt.data?.durationMs;
              const out = sanitize((evt.data?.stdoutPreview || '').toString()).slice(0, 60);
              const err = sanitize((evt.data?.stderrPreview || '').toString()).slice(0, 60);
              const cmdLine = formatCmdArgs(evt.data?.cmd, evt.data?.args);
              console.log(`[${ts}] RUN exit=${code} ${ms}ms cmd=${cmdLine} out="${out}" err="${err}"`);
              continue;
            }
            if (t === 'tool_result') {
              const ok = evt.data?.ok ? 'OK' : 'FAIL';
              const tool = evt.data?.tool || '';
              if (tool === 'edit' && evt.data?.applied) {
                const files = evt.data.applied.map((a: any) => `${a.path}(${a.hunks})`).join(', ');
                console.log(`[${ts}] ${tool} ${ok} ${files}`);
              } else {
                const err = evt.data?.error ? ` error=${evt.data.error}` : '';
                console.log(`[${ts}] ${tool} ${ok}${err}`);
              }
              continue;
            }
            if (t === 'permission_required') {
              const reason = evt.data?.reason || 'blocked';
              console.log(`[${ts}] PERMISSION ${reason}`);
              continue;
            }
            if (t === 'plan') {
              const steps = (evt.data?.steps || []).length;
              console.log(`[${ts}] PLAN steps=${steps}`);
              continue;
            }
            // default
            console.log(`[${ts}] ${t}`);
          } catch {}
        }
      } catch (e) {
        console.error('Failed to read events log:', (e as any)?.message || e);
        process.exit(2);
      }
      return;
    }
    case 'revert': {
      const runId = `revert-${Date.now()}`;
      const writer: EventWriter = new CombinedEventLog([log], { runId, cwd });
      await writer.append({ type: 'tool_start', time: new Date().toISOString(), data: { tool: 'git-revert' } });
      try {
        if (!(await isGitRepo(cwd))) {
          await writer.append({ type: 'tool_result', time: new Date().toISOString(), data: { tool: 'git-revert', ok: false, error: 'Not a git repo' } });
          console.error('Not a git repository');
          process.exit(2);
        }
        const res = await revertLastCheckpoint(cwd);
        if (!res) {
          await writer.append({ type: 'tool_result', time: new Date().toISOString(), data: { tool: 'git-revert', ok: false, error: 'No checkpoint to revert' } });
          console.error('No VibeCheck checkpoint found to revert');
          process.exit(3);
        }
        await writer.append({ type: 'git_commit', time: new Date().toISOString(), data: { action: 'revert', target: res.target, commitSha: res.revertSha } });
        await writer.append({ type: 'tool_result', time: new Date().toISOString(), data: { tool: 'git-revert', ok: true, commitSha: res.revertSha } });
        console.log(`Reverted checkpoint ${res.target} with commit ${res.revertSha}`);
      } catch (err: any) {
        await writer.append({ type: 'tool_result', time: new Date().toISOString(), data: { tool: 'git-revert', ok: false, error: String(err?.message ?? err) } });
        console.error('Revert failed:', err?.message ?? err);
        process.exit(1);
      }
      return;
    }
    case 'run': {
      const instruction = positional.join(' ').trim();
      if (!instruction) {
        console.error('Usage: vibecheck run "<instruction>"');
        process.exit(2);
      }
      const now = () => new Date().toISOString();
      await log.append({ type: 'task_started', time: now(), data: { request: instruction } });
      // Deterministic plan: always read README and PROJECT, then pick tools based on keywords
      const would: string[] = [];
      would.push('read:README.md', 'read:.agent/PROJECT.md');
      const lower = instruction.toLowerCase();
      if (/(search|find|grep)/.test(lower)) would.push('search');
      if (/(patch|edit|diff|apply)/.test(lower)) would.push('edit');
      if (/(run|build|execute)/.test(lower)) would.push('run');
      if (/(test|jest|mocha)/.test(lower)) would.push('test');
      if (/(commit|revert|git)/.test(lower)) would.push('git');
      await log.append({ type: 'plan', time: now(), data: { steps: would } });
      console.log('Stub agent would call tools (no actions taken):');
      for (const s of would) console.log(' - ' + s);
      await log.append({ type: 'task_completed', time: now(), data: { ok: true } });
      return;
    }
    case 'agent': {
      const instruction = positional.join(' ').trim();
      if (!instruction) {
        console.error('Usage: vibecheck agent "<instruction>"');
        process.exit(2);
      }
      const explicitThread = typeof flags['thread'] === 'string' ? String(flags['thread']) : '';
      const flagProvider = typeof flags['provider'] === 'string' ? String(flags['provider']) : '';
      const pr = resolveProviderName(flagProvider || null, flagProvider ? 'flag' : undefined);
      const providerName = pr.name || '';
      const modeFlag = typeof flags['mode'] === 'string' ? String(flags['mode']) : '';
      let providerMode = resolveProviderMode(modeFlag || null) || '';
      providerMode = String(providerMode || '').trim().toLowerCase();
      if (!['chat', 'plan', 'apply'].includes(providerMode)) providerMode = '';
      const approve = !!flags['approve'] || process.env.VIBECHECK_APPROVE === '1';
      let agentCwd = cwd;
      if (!flags.cwd) {
        const base = process.cwd();
        try {
          const { pickLatestDemo } = await import('./lib/demos');
          const res = await pickLatestDemo(base);
          if (res) {
            agentCwd = res.picked;
            await log.append({ type: 'note', time: new Date().toISOString(), data: { phase: 'cwd', picked: agentCwd, candidates: res.candidates, method: 'mtime' } });
          }
        } catch {}
      }
      const runId = `agent-${Date.now()}`;
      const writer: EventWriter = new CombinedEventLog([log], { runId, threadId: explicitThread || undefined, cwd: agentCwd });
      await runAgent(
        { text: instruction },
        { cwd: agentCwd },
        { eventLog: writer, contextInfo: { instruction, cwd: agentCwd, repoRootDetected: !flags.cwd, threadId: explicitThread || undefined } as any, providerName, providerSource: pr.source, providerMode, approve }
      );
      return;
    }
    case 'help':
    case '--help':
    case '-h':
    default: {
      console.log(`VibeCheck CLI
Usage:
  vibecheck demo        Run minimal demo loop
  vibecheck inspect     Inspect repo and log events
  vibecheck patch FILE  Apply unified diff patch (use --allow-create [--dry-run] [--no-commit])
  vibecheck patch-inline --file <p> --from ".." --to ".." [--force] [--dry-run] [--no-commit]
  vibecheck watch [LOG] Watch events log and render live view
  vibecheck run "..."   Stub agent: print planned tools only
  vibecheck agent "..." Run scripted agent loop
  vibecheck revert      Revert the last VibeCheck checkpoint
`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
