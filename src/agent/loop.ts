import { EventLog, EventWriter } from '../lib/eventLog';
import { AgentRequest, AgentContext } from '../types';
import { listFiles, readFile } from '../tools/fsTools';
import path from 'path';
import { promises as fs } from 'fs';
import { planUnifiedDiff, applyUnifiedDiff, parseUnifiedDiff } from '../tools/editTool';
import { runCommand } from '../tools/runTool';
import { createCheckpoint, isGitRepo } from '../tools/git';
import { readRange } from '../tools/read';
import { search as searchTool } from '../tools/search';
import { planWriteTests, resolveFriendlyTarget } from './skills/writeTests';
import { resolveReadme } from '../tools/resolveReadme';

import { classifyIntent } from './orchestrator';

export interface AgentLoopOptions { eventLog: EventWriter; provider?: Provider; contextInfo?: any; providerName?: string; providerSource?: string; providerMode?: string; approve?: boolean }

export async function runAgent(request: AgentRequest, ctx: AgentContext, opts: AgentLoopOptions) {
  const { eventLog } = opts;
  const now = () => new Date().toISOString();

  await eventLog.append({ type: 'task_started', time: now(), data: { request: request.text } });
  await eventLog.append({ type: 'note', time: now(), data: { phase: 'context', cwd: ctx.cwd, instruction: request.text } });

  // Provider beacon: determine selected provider and presence of OpenAI key (boolean only)
  const providerName = (opts.providerName || '').toLowerCase();
  const providerMode = (opts.providerMode || '').toLowerCase();
  let hasOpenAIKey = false;
  if (providerName === 'openai') {
    try { (await import('../lib/config')).getOpenAIKey(); hasOpenAIKey = true; } catch { hasOpenAIKey = false; }
  }
  await eventLog.append({ type: 'note', time: now(), data: { phase: 'provider', providerName: providerName || 'scripted', providerSource: opts.providerSource || 'default', providerMode: providerMode || '', hasOpenAIKey } });

  // Short-circuit: OpenAI chat-only mode (no inspection, no tools)
  if (providerName === 'openai' && (providerMode === '' || providerMode === 'chat')) {
    try {
      const { getOpenAIModel, getOpenAIKey } = await import('../lib/config');
      // Pre-check key
      try { getOpenAIKey(); } catch (e: any) {
        await eventLog.append({ type: 'note', time: now(), data: { phase: 'remediation', message: String(e?.message ?? e) } });
        await eventLog.append({ type: 'task_completed', time: now(), data: { ok: false, responded: false } });
        return;
      }
      const { callOpenAI } = await import('../llm/openai');
      const model = getOpenAIModel();
      const sys = 'You are VibeCheck, a concise coding assistant. Provide short, actionable output.';

      // Build thread-aware context if threadId is present
      const threadId: string | undefined = (opts?.contextInfo?.threadId as any) || undefined;
      const msgs: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [];
      msgs.push({ role: 'system', content: sys });
      if (threadId && typeof (opts.eventLog as any)?.path === 'function') {
        try {
          const eventsPath = (opts.eventLog as any).path();
          const text = await (await import('node:fs/promises')).readFile(eventsPath, 'utf8').catch(() => '');
          const lines = text.split(/\r?\n/).filter(Boolean);
          const events: any[] = [];
          for (const ln of lines) { try { events.push(JSON.parse(ln)); } catch {} }
          const threadEvents = events.filter(e => (e?.data?.threadId || e?.data?.runId) === threadId);
          // Derive messages from task_started (user) and note:assistant (assistant)
          const history: Array<{ role: 'user' | 'assistant'; content: string }> = [];
          for (const e of threadEvents) {
            if (e.type === 'task_started' && e.data?.request) history.push({ role: 'user', content: String(e.data.request) });
            if (e.type === 'note' && e.data?.phase === 'assistant' && e.data?.text) history.push({ role: 'assistant', content: String(e.data.text) });
          }
          // Keep last 8 turns (messages), to bound tokens
          const recent = history.slice(-8);
          for (const m of recent) msgs.push({ role: m.role, content: m.content });
        } catch {}
      }
      // Append current instruction as the final user message
      msgs.push({ role: 'user', content: request.text });

      const reply = await callOpenAI({ model, messages: msgs, temperature: 0.2, maxTokens: 600 });
      await eventLog.append({ type: 'note', time: now(), data: { phase: 'assistant', text: reply.text?.slice(0, 4000), executed: false, kind: 'message_only' } });
      // Chat-only does not fulfill user request; mark responded=true but ok=false
      await eventLog.append({ type: 'task_completed', time: now(), data: { ok: false, responded: true } });
      return;
    } catch (e: any) {
      await eventLog.append({ type: 'note', time: now(), data: { phase: 'remediation', message: `openai_error: ${String(e?.message ?? e)}` } });
      await eventLog.append({ type: 'task_completed', time: now(), data: { ok: false, responded: false } });
      return;
    }
  }

  // OpenAI plan-only mode: propose steps, execute nothing
  if (providerName === 'openai' && providerMode === 'plan') {
    try {
      const { getOpenAIModel, getOpenAIKey } = await import('../lib/config');
      try { getOpenAIKey(); } catch (e: any) {
        await eventLog.append({ type: 'note', time: now(), data: { phase: 'remediation', message: String(e?.message ?? e) } });
        await eventLog.append({ type: 'task_completed', time: now(), data: { ok: false } });
        return;
      }
      const { callOpenAI } = await import('../llm/openai');
      const model = getOpenAIModel();
      const sys = 'You are VibeCheck, a coding assistant. Respond ONLY with a JSON array of steps. Each step: { "tool": "read|search|edit|run|test|git", "why": "...", "inputs": { ... } }';
      const user = `Instruction: ${request.text}\nReturn only JSON.`;
      const reply = await callOpenAI({ model, messages: [ { role: 'system', content: sys }, { role: 'user', content: user } ], temperature: 0.2, maxTokens: 700 });
      let steps: any = [];
      let text = String(reply.text || '').trim();
      function tryParse(s: string): any { try { return JSON.parse(s); } catch { return null; } }
      let parsed = tryParse(text);
      if (!parsed) {
        const start = text.indexOf('[');
        const end = text.lastIndexOf(']');
        if (start >= 0 && end > start) parsed = tryParse(text.slice(start, end + 1));
      }
      if (!Array.isArray(parsed)) {
        await eventLog.append({ type: 'note', time: now(), data: { phase: 'remediation', message: 'plan_parse_failed' } });
        await eventLog.append({ type: 'task_completed', time: now(), data: { ok: false } });
        return;
      }
      steps = parsed;
      await eventLog.append({ type: 'plan', time: now(), data: { steps, mode: 'proposed' } });
      // Assistant short summary
      const summary = steps.slice(0, 3).map((s: any) => (s?.tool ? `${s.tool}` : 'step')).join('\n');
      await eventLog.append({ type: 'note', time: now(), data: { phase: 'assistant', text: summary } });
      await eventLog.append({ type: 'task_completed', time: now(), data: { ok: true } });
      return;
    } catch (e: any) {
      await eventLog.append({ type: 'note', time: now(), data: { phase: 'remediation', message: `openai_error: ${String(e?.message ?? e)}` } });
      await eventLog.append({ type: 'task_completed', time: now(), data: { ok: false } });
      return;
    }
  }

  // OpenAI apply mode: propose steps and execute only if approved
  if (providerName === 'openai' && providerMode === 'apply') {
    try {
      const { getOpenAIModel, getOpenAIKey } = await import('../lib/config');
      try { getOpenAIKey(); } catch (e: any) {
        await eventLog.append({ type: 'note', time: now(), data: { phase: 'remediation', message: String(e?.message ?? e) } });
        await eventLog.append({ type: 'task_completed', time: now(), data: { ok: false } });
        return;
      }
      const { callOpenAI } = await import('../llm/openai');
      const model = getOpenAIModel();
      const sys = 'You are VibeCheck, a coding assistant. Respond ONLY with a JSON array of steps. Each step: { "tool": "read|search|edit|run", "why": "...", "inputs": { ... } }';
      const user = `Instruction: ${request.text}\nReturn only JSON.`;
      const reply = await callOpenAI({ model, messages: [ { role: 'system', content: sys }, { role: 'user', content: user } ], temperature: 0.2, maxTokens: 700 });
      let text = String(reply.text || '').trim();
      function tryParse(s: string): any { try { return JSON.parse(s); } catch { return null; } }
      let parsed = tryParse(text);
      if (!parsed) {
        const start = text.indexOf('['); const end = text.lastIndexOf(']');
        if (start >= 0 && end > start) parsed = tryParse(text.slice(start, end + 1));
      }
      if (!Array.isArray(parsed)) {
        await eventLog.append({ type: 'note', time: now(), data: { phase: 'remediation', message: 'plan_parse_failed' } });
        await eventLog.append({ type: 'task_completed', time: now(), data: { ok: false } });
        return;
      }
      await eventLog.append({ type: 'plan', time: now(), data: { steps: parsed, mode: 'proposed' } });
      const approved = !!opts.approve;
      if (!approved) {
        await eventLog.append({ type: 'note', time: now(), data: { phase: 'assistant', text: 'awaiting_approval', executed: false } });
        await eventLog.append({ type: 'task_completed', time: now(), data: { ok: false, responded: true } });
        return;
      }
      // Map parsed plan into internal plan steps
      const mapped: Array<{ name: 'read' | 'search' | 'edit' | 'run'; input: any }> = [];
      for (const s of parsed) {
        const tool = String(s?.tool || '').toLowerCase();
        const inputs = s?.inputs || {};
        if (tool === 'read' || tool === 'search' || tool === 'edit' || tool === 'run') {
          mapped.push({ name: tool as any, input: inputs });
        }
      }
      // Continue into normal execution below by letting mapped plan be used
      // We attach a synthetic provider to return this plan
      const provider: Provider = { async plan() { return mapped; } } as any;
      opts.provider = provider;
      // fall through to scripted path which will execute plan
    } catch (e: any) {
      await eventLog.append({ type: 'note', time: now(), data: { phase: 'remediation', message: `openai_error: ${String(e?.message ?? e)}` } });
      await eventLog.append({ type: 'task_completed', time: now(), data: { ok: false } });
      return;
    }
  }

  // Real loop scaffolding will use provider. For scripted mode: small inspection
  await eventLog.append({ type: 'note', time: now(), data: { phase: 'inspect', message: 'Listing repo files' } });
  const files = await listFiles(ctx.cwd);
  await eventLog.append({ type: 'note', time: now(), data: { phase: 'inspect', count: files.length } });

  const mode = classifyIntent(request.text);
  // Guardrail: apply mode must not fall through to scripted path
  if (providerName === 'openai' && providerMode === 'apply' && !opts.provider) {
    throw new Error('apply_mode_should_not_fall_through');
  }
  const provider = opts.provider ?? new ScriptedProvider();
  let plan: Array<{ name: 'read' | 'search' | 'edit' | 'run'; input: any }> = [];
  // Special route: write tests for @path
  const wt = request.text.match(/write\s+tests\s+for\s+@([^\s]+)/i);
  if (wt) {
    const rawInput = wt[1];
    // Resolve filename-first if raw is not a path
    const resolution = await resolveFriendlyTarget(ctx.cwd, rawInput);
    await eventLog.append({ type: 'note', time: now(), data: { phase: 'resolve_target', input: rawInput, resolved: resolution.resolved, matches: resolution.matches, strategy: resolution.strategy } });
    if (!resolution.resolved) {
      if (resolution.matches.length > 1) {
        await eventLog.append({ type: 'note', time: now(), data: { phase: 'disambiguate', message: 'Multiple matches. Try: write tests for @<path>', matches: resolution.matches } });
      } else {
        await eventLog.append({ type: 'note', time: now(), data: { phase: 'remediation', message: 'No match. Candidates: ' + resolution.candidates.join(', ') } });
      }
      plan = [];
    } else {
      const targetRel = resolution.resolved;
      try {
        const { runner, testRel, patchText } = await planWriteTests(ctx.cwd, targetRel);
        plan = [
          { name: 'read', input: { path: targetRel, maxLines: 200 } },
          { name: 'edit', input: { patchText, allowCreate: true } },
          { name: 'run', input: { cmd: runner.command, args: runner.args, timeoutMs: 60000 } },
        ];
      } catch (e) {
        await eventLog.append({ type: 'tool_result', time: now(), data: { tool: 'edit', ok: false, error: `writeTests: ${String((e as any)?.message ?? e)}` } });
        await eventLog.append({ type: 'note', time: now(), data: { phase: 'remediation', message: `You ran from ${ctx.cwd}. File not found: ${targetRel}. Try: vibecheck agent "write tests for @${targetRel}" --cwd <project>` } });
      }
    }
  } else if (mode === 'answer_only') {
    await eventLog.append({ type: 'note', time: now(), data: { phase: 'orchestrator', intent: mode, note: 'Answer-only; no tools invoked' } });
  } else if (mode === 'single_op') {
    const r = await resolveReadme(ctx.cwd);
    if (r) {
      const rel = path.relative(ctx.cwd, r.path) || r.path;
      plan = [{ name: 'read', input: { path: rel, maxLines: 200 } }];
    } else {
      await eventLog.append({ type: 'note', time: now(), data: { phase: 'orchestrator', intent: mode, message: 'no README found' } });
    }
  } else {
    plan = await provider.plan(request, ctx);
  }
  await eventLog.append({ type: 'plan', time: now(), data: { steps: plan.map(p => `${p.name}`) } });

  let failed = false;
  let failedStep: 'read' | 'search' | 'edit' | 'run' | null = null;
  const editedArtifacts: Array<{ path: string; hunks: number; added: number; removed: number }> = [];
  let lastRun: null | { exitCode: number | null; stdoutPreview: string; stderrPreview: string } = null;
  for (const step of plan) {
    if (failed) break;
    if (step.name === 'read') {
      await eventLog.append({ type: 'tool_start', time: now(), data: { tool: 'read', file: step.input.path } });
      try {
        const fullPath = path.join(ctx.cwd, step.input.path);
        const res = await readRange({ path: fullPath, startLine: step.input.startLine, maxLines: step.input.maxLines });
        await eventLog.append({ type: 'tool_result', time: now(), data: { tool: 'read', ok: true, path: step.input.path, startLine: step.input.startLine ?? 1, maxLines: step.input.maxLines ?? 200, truncated: res.truncated, contentPreview: res.content.slice(0, 500) } });
      } catch (e: any) {
        await eventLog.append({ type: 'tool_result', time: now(), data: { tool: 'read', ok: false, error: String(e?.message ?? e) } });
        failed = true; failedStep = 'read';
      }
    } else if (step.name === 'search') {
      await eventLog.append({ type: 'tool_start', time: now(), data: { tool: 'search', query: step.input.query } });
      try {
        const matches = await searchTool({ query: step.input.query, globs: step.input.globs, maxResults: step.input.maxResults, cwd: ctx.cwd });
        await eventLog.append({ type: 'tool_result', time: now(), data: { tool: 'search', ok: true, query: step.input.query, count: matches.length, topMatches: matches.slice(0, 5) } });
      } catch (e: any) {
        await eventLog.append({ type: 'tool_result', time: now(), data: { tool: 'search', ok: false, error: String(e?.message ?? e) } });
        failed = true; failedStep = 'search';
      }
    } else if (step.name === 'edit') {
      await eventLog.append({ type: 'tool_start', time: now(), data: { tool: 'edit' } });
      try {
        const parsed = parseUnifiedDiff(step.input.patchText);
        const missing: string[] = [];
        for (const fp of parsed) {
          const target = (fp.newPath || fp.oldPath).replace(/^a\//, '').replace(/^b\//, '');
          if (fp.oldPath !== '/dev/null') {
            try { await fs.access(path.join(ctx.cwd, target)); } catch { missing.push(target); }
          }
        }
        if (missing.length) {
          await eventLog.append({ type: 'tool_result', time: now(), data: { tool: 'edit', ok: false, error: 'Target file(s) missing', missingPaths: missing } });
          const preview = missing.slice(0, 3).join(', ');
          await eventLog.append({ type: 'note', time: now(), data: { phase: 'remediation', message: `You ran from ${ctx.cwd}. Missing: ${preview}. Try: vibecheck agent "..." --cwd <project>` } });
          failed = true; failedStep = 'edit';
        } else {
          await planUnifiedDiff(step.input.patchText, { cwd: ctx.cwd, allowCreate: step.input.allowCreate });
          const res = await applyUnifiedDiff(step.input.patchText, { cwd: ctx.cwd, allowCreate: step.input.allowCreate });
          const counts = parsed.map(fp => ({
            path: (fp.newPath || fp.oldPath).replace(/^a\//, '').replace(/^b\//, ''),
            hunks: fp.hunks.length,
            added: fp.hunks.reduce((n, h) => n + h.lines.filter(l => l.type === 'add').length, 0),
            removed: fp.hunks.reduce((n, h) => n + h.lines.filter(l => l.type === 'del').length, 0),
          }));
          await eventLog.append({ type: 'tool_result', time: now(), data: { tool: 'edit', ok: true, applied: res.applied, artifacts: { diffPreview: String(step.input.patchText).slice(0, 500), files: counts } } });
          editedArtifacts.push(...counts);
          if (await isGitRepo(ctx.cwd)) {
            const paths = res.applied.map(a => a.path);
            const sha = await createCheckpoint(ctx.cwd, paths, `Agent edit: ${paths.join(', ')}`);
            if (sha) await eventLog.append({ type: 'git_commit', time: now(), data: { action: 'checkpoint', commitSha: sha } });
          }
        }
      } catch (e: any) {
        await eventLog.append({ type: 'tool_result', time: now(), data: { tool: 'edit', ok: false, error: String(e?.message ?? e) } });
        failed = true; failedStep = 'edit';
      }
    } else if (step.name === 'run') {
      await eventLog.append({ type: 'tool_start', time: now(), data: { tool: 'run', cmd: step.input.cmd, args: step.input.args } });
      const rr = await runCommand({ cmd: step.input.cmd, args: step.input.args, cwd: ctx.cwd, timeoutMs: step.input.timeoutMs });
      if (rr.blocked) {
        await eventLog.append({ type: 'permission_required', time: now(), data: { tool: 'run', cmd: step.input.cmd, args: step.input.args, reason: rr.blocked.reason } });
        failed = true; failedStep = 'run';
      } else {
        await eventLog.append({ type: 'run_result', time: now(), data: { cmd: step.input.cmd, args: step.input.args, exitCode: rr.exitCode, durationMs: rr.durationMs, stdoutPreview: rr.stdoutPreview.slice(0, 200), stderrPreview: rr.stderrPreview.slice(0, 200), stdoutPath: rr.stdoutPath, stderrPath: rr.stderrPath } });
        lastRun = { exitCode: rr.exitCode, stdoutPreview: rr.stdoutPreview.slice(0, 200), stderrPreview: rr.stderrPreview.slice(0, 200) };
        if ((rr.exitCode ?? 1) !== 0) { failed = true; failedStep = 'run'; }
      }
    }
  }

  // Persist STATE.json
  const statePath = path.join(ctx.cwd, '.agent', 'STATE.json');
  try {
    const summary = { lastInstruction: request.text, lastAt: now(), steps: plan.map(s => s.name) };
    await fs.mkdir(path.dirname(statePath), { recursive: true });
    await fs.writeFile(statePath, JSON.stringify(summary, null, 2));
  } catch {}

  const ok = !failed;
  await eventLog.append({ type: 'note', time: now(), data: { phase: 'summary', cwd: ctx.cwd, instruction: request.text, ok, failedStep, artifacts: { edits: editedArtifacts, lastRun: lastRun } } });
  await eventLog.append({ type: 'task_completed', time: now(), data: { ok } });
}

// Provider scaffolding
export interface Provider {
  plan(req: AgentRequest, ctx: AgentContext): Promise<Array<{ name: 'read' | 'search' | 'edit' | 'run'; input: any }>>
}

export class ScriptedProvider implements Provider {
  async plan(req: AgentRequest, ctx: AgentContext) {
    const t = req.text.toLowerCase();
    if (t.includes('script:hello')) {
      const patch = ['--- a/hello.js', '+++ b/hello.js', '@@ -1,1 +1,1 @@', '-console.log("Hello");', '+console.log("Hello Agent");', ''].join('\n');
      const steps: Array<
        | { name: 'read'; input: { path: string; maxLines: number } }
        | { name: 'edit'; input: { patchText: string; allowCreate: boolean } }
        | { name: 'run'; input: { cmd: string; args: string[]; timeoutMs: number } }
      > = [
        { name: 'read', input: { path: 'README.md', maxLines: 50 } },
        { name: 'edit', input: { patchText: patch, allowCreate: false } },
        { name: 'run', input: { cmd: 'node', args: ['hello.js'], timeoutMs: 10000 } },
      ];
      return steps;
    }
    // default noop plan
    const steps: Array<
      | { name: 'read'; input: { path: string; maxLines: number } }
      | { name: 'search'; input: { query: string; maxResults: number } }
    > = [
      { name: 'read', input: { path: 'README.md', maxLines: 100 } },
      { name: 'search', input: { query: 'VibeCheck', maxResults: 5 } },
    ];
    return steps;
  }
}
