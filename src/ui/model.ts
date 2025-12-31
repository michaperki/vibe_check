export interface RunStep {
  tool: string;
  startedAt: string;
  endedAt?: string;
  ok?: boolean;
}

export interface RunArtifacts {
  edits: Array<{ path: string; hunks: number }>;
  lastRun: null | {
    exitCode: number | null;
    stdoutPreview: string;
    stderrPreview: string;
    stdoutPath?: string;
    stderrPath?: string;
    cmd?: string;
    args?: any[];
  };
}

export interface RunModel {
  runId: string | null;
  ok: boolean | null;
  cwd?: string;
  instruction?: string;
  steps: RunStep[];
  artifacts: RunArtifacts;
  notes: any[];
  time: { start?: string; end?: string };
}

export function buildRunModel(events: any[]): RunModel {
  const steps: RunStep[] = [];
  const notes: any[] = [];
  const edits: Array<{ path: string; hunks: number }> = [];
  const editSeen = new Set<string>();
  function addEdit(a: any) {
    if (!a) return;
    let p: string | undefined = a.path;
    if (!p) {
      const np = (a.newPath || '').toString();
      const op = (a.oldPath || '').toString();
      p = np || op || undefined;
    }
    if (!p) return;
    p = p.replace(/^a\//, '').replace(/^b\//, '');
    const h = Number(a.hunks || 0);
    const key = p + '::' + h;
    if (editSeen.has(key)) return;
    editSeen.add(key);
    edits.push({ path: p, hunks: h });
  }
  let lastRun: RunArtifacts['lastRun'] = null;

  let runId: string | null = null;
  let cwd: string | undefined = undefined;
  let instruction: string | undefined = undefined;
  let ok: boolean | null = null;
  let start: string | undefined = undefined;
  let end: string | undefined = undefined;

  function first<T>(arr: T[], pred: (x: T) => boolean): T | undefined {
    for (const x of arr) if (pred(x)) return x;
    return undefined;
  }

  for (const e of events) {
    if (!start) start = e.time;
    end = e.time || end;
    const data = e.data || {};
    if (!runId && data.runId) runId = data.runId;
    if (!cwd && data.cwd) cwd = data.cwd;
    if (!instruction) {
      if (e.type === 'note' && data.phase === 'context' && data.instruction) instruction = data.instruction;
      if (e.type === 'task_started' && data.request) instruction = data.request;
    }
    if (e.type === 'note') notes.push(e);
    if (e.type === 'tool_start') {
      const tool = data.tool || 'tool';
      steps.push({ tool, startedAt: e.time });
    } else if (e.type === 'tool_result') {
      const tool = data.tool || 'tool';
      // find the last open step with same tool without endedAt
      for (let i = steps.length - 1; i >= 0; i--) {
        if (steps[i].tool === tool && !steps[i].endedAt) {
          steps[i].endedAt = e.time;
          steps[i].ok = !!data.ok;
          break;
        }
      }
      if (tool === 'edit' && data.ok) {
        if (Array.isArray(data.applied)) {
          for (const a of data.applied) addEdit(a);
        }
        if (Array.isArray(data.files)) {
          for (const a of data.files) addEdit(a);
        }
      }
    } else if (e.type === 'run_result') {
      // close the most recent run step
      for (let i = steps.length - 1; i >= 0; i--) {
        if (steps[i].tool === 'run' && !steps[i].endedAt) {
          steps[i].endedAt = e.time;
          steps[i].ok = (e.data?.exitCode ?? 1) === 0 && !e.data?.timedOut && !e.data?.spawnError;
          break;
        }
      }
      lastRun = {
        exitCode: e.data?.exitCode ?? null,
        stdoutPreview: e.data?.stdoutPreview ?? '',
        stderrPreview: e.data?.stderrPreview ?? '',
        stdoutPath: e.data?.stdoutPath,
        stderrPath: e.data?.stderrPath,
        cmd: e.data?.cmd,
        args: e.data?.args,
      };
    } else if (e.type === 'file_patch') {
      const files = Array.isArray(data.files) ? data.files : [];
      for (const a of files) addEdit(a);
    } else if (e.type === 'note' && data.phase === 'summary') {
      const art = data.artifacts || {};
      if (Array.isArray(art.edits)) {
        for (const a of art.edits) addEdit(a);
      }
      if (Array.isArray(art.files)) {
        for (const a of art.files) addEdit(a);
      }
    }
  }

  // Determine overall ok
  const taskDone = first(events.slice().reverse(), (e) => e.type === 'task_completed');
  if (taskDone && typeof taskDone.data?.ok === 'boolean') ok = !!taskDone.data.ok;
  else {
    // derive: if any permission_required or tool_result with ok=false -> fail
    let anyFail = false;
    for (const e of events) {
      if (e.type === 'permission_required') anyFail = true;
      if (e.type === 'tool_result' && e.data && e.data.ok === false) anyFail = true;
      if (e.type === 'run_result' && (e.data?.exitCode ?? 1) !== 0) anyFail = true;
    }
    if (events.length) ok = !anyFail;
  }

  return {
    runId,
    ok,
    cwd,
    instruction,
    steps,
    artifacts: { edits, lastRun },
    notes,
    time: { start, end },
  };
}

// Threads V0 model
export interface ThreadMessage {
  role: 'user' | 'assistant';
  text: string;
  time: string;
  runId?: string;
}

export interface ThreadRunSummary {
  runId: string;
  ok: boolean | null;
  cwd?: string;
  instruction?: string;
  start?: string;
  end?: string;
  steps: number;
}

export interface ThreadModel {
  threadId: string | null;
  title?: string;
  createdAt?: string;
  lastUpdated?: string;
  messages: ThreadMessage[];
  runs: ThreadRunSummary[];
  artifactsSummary: { editCount: number; lastRunOk?: boolean | null };
}

export function buildThreadModel(events: any[]): ThreadModel {
  const messages: ThreadMessage[] = [];
  const runs: ThreadRunSummary[] = [];
  let threadId: string | null = null;
  let createdAt: string | undefined = undefined;
  let lastUpdated: string | undefined = undefined;

  // Collect basic metadata and messages
  for (const e of events) {
    const t = e.type;
    const data = e.data || {};
    if (!threadId && (data.threadId || data.runId)) threadId = data.threadId || data.runId || null;
    if (!createdAt) createdAt = e.time;
    lastUpdated = e.time || lastUpdated;
    if (t === 'task_started' && data.request) {
      messages.push({ role: 'user', text: String(data.request), time: e.time, runId: data.runId });
    }
    if (t === 'note' && data.phase === 'assistant' && data.text) {
      messages.push({ role: 'assistant', text: String(data.text), time: e.time, runId: data.runId });
    }
  }

  // Group by runId and summarize runs using existing buildRunModel
  const runMap = new Map<string, any[]>();
  for (const e of events) {
    const rid = e?.data?.runId;
    if (!rid) continue;
    if (!runMap.has(rid)) runMap.set(rid, []);
    runMap.get(rid)!.push(e);
  }
  const runModels = Array.from(runMap.entries()).map(([rid, evts]) => ({ rid, model: buildRunModel(evts) }));
  runModels.sort((a, b) => (Date.parse(String(b.model.time.end || 0)) - Date.parse(String(a.model.time.end || 0))));
  for (const { rid, model } of runModels) {
    runs.push({ runId: rid, ok: model.ok, cwd: model.cwd, instruction: model.instruction, start: model.time.start, end: model.time.end, steps: model.steps.length });
  }

  const title = messages.find(m => m.role === 'user')?.text?.slice(0, 120) || messages[0]?.text?.slice(0, 120) || undefined;
  const editCount = runModels.reduce((n, r) => n + (r.model.artifacts.edits?.length || 0), 0);
  const lastRunOk = runModels[0]?.model.ok ?? null;

  return {
    threadId,
    title,
    createdAt,
    lastUpdated,
    messages,
    runs,
    artifactsSummary: { editCount, lastRunOk },
  };
}
