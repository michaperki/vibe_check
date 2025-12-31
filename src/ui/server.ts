import http from 'http';
import { promises as fs } from 'fs';
import path from 'path';
import url from 'url';
import crypto from 'crypto';
import { filterEvents } from '../lib/replay';
import { buildRunModel, buildThreadModel } from './model';
import { EventLog, CombinedEventLog } from '../lib/eventLog';
import { runAgent } from '../agent/loop';
import { resolveProviderName, resolveProviderMode } from '../lib/config';

interface ServerOptions {
  port: number;
  defaultFile: string; // path to events.jsonl
  token?: string; // optional auth token for POST /api/agent
  restrictLocalhost?: boolean; // default true
}

async function readEvents(filePath: string): Promise<any[]> {
  const text = await fs.readFile(filePath, 'utf8').catch(() => '');
  const lines = text.split(/\r?\n/).filter(Boolean);
  const out: any[] = [];
  for (const ln of lines) {
    try { out.push(JSON.parse(ln)); } catch {}
  }
  return out;
}

function groupByRunId(events: any[]): Map<string, any[]> {
  const map = new Map<string, any[]>();
  let last: string | null = null;
  for (const e of events) {
    const rid: string | null = (e?.data?.runId as any) ?? last;
    if (!rid) continue;
    if (!map.has(rid)) map.set(rid, []);
    map.get(rid)!.push(e);
    last = rid;
  }
  return map;
}

function groupByThreadId(events: any[]): Map<string, any[]> {
  const map = new Map<string, any[]>();
  let last: string | null = null;
  for (const e of events) {
    const data = e?.data || {};
    // Legacy: if no threadId, fall back to runId to treat each run as its own thread
    const tid: string | null = (data.threadId as any) || (data.runId as any) || last;
    if (!tid) continue;
    if (!map.has(tid)) map.set(tid, []);
    map.get(tid)!.push(e);
    last = tid;
  }
  return map;
}

function sendJson(res: http.ServerResponse, code: number, body: any) {
  const json = JSON.stringify(body);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(json);
}

function sendText(res: http.ServerResponse, code: number, body: string, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(code, { 'content-type': contentType });
  res.end(body);
}

async function serveIndex(res: http.ServerResponse) {
  // Prefer src index.html for easier dev; fall back to dist copy if present
  const candidates = [
    path.join(process.cwd(), 'src', 'ui', 'web', 'index.html'),
    path.join(process.cwd(), 'dist', 'ui', 'web', 'index.html'),
  ];
  for (const p of candidates) {
    try {
      const html = await fs.readFile(p, 'utf8');
      sendText(res, 200, html, 'text/html; charset=utf-8');
      return;
    } catch {}
  }
  sendText(res, 404, 'index.html not found');
}

async function serveAppJs(res: http.ServerResponse) {
  // Prefer plain JS in src for deterministic serving; fall back to dist
  const candidates = [
    path.join(process.cwd(), 'src', 'ui', 'web', 'app.js'),
    path.join(process.cwd(), 'dist', 'ui', 'web', 'app.js'),
  ];
  for (const p of candidates) {
    try {
      const js = await fs.readFile(p, 'utf8');
      sendText(res, 200, js, 'application/javascript; charset=utf-8');
      return;
    } catch {}
  }
  sendText(res, 404, '// app.js not found');
}

function getQuery(reqUrl: string) {
  const u = new url.URL(reqUrl, 'http://localhost');
  const q: Record<string, string> = {};
  u.searchParams.forEach((v, k) => (q[k] = v));
  return q;
}

export function startUIServer(opts: ServerOptions) {
  const token = opts.token || crypto.randomBytes(24).toString('hex');
  const restrict = opts.restrictLocalhost !== false;

  function isLocal(req: http.IncomingMessage): boolean {
    const ra = (req.socket.remoteAddress || '').replace('::ffff:', '');
    return ra === '127.0.0.1' || ra === '::1' || ra === '';
  }

  const server = http.createServer(async (req, res) => {
    try {
      const method = req.method || 'GET';
      const reqUrl = req.url || '/';
      if (method === 'GET' && (reqUrl === '/' || reqUrl.startsWith('/index.html'))) {
        await serveIndex(res);
        return;
      }
      if (method === 'GET' && reqUrl === '/app.js') {
        await serveAppJs(res);
        return;
      }

      if (method === 'GET' && reqUrl.startsWith('/api/runs')) {
        const q = getQuery(reqUrl);
        const file = q.file || opts.defaultFile;
        const since = q.since ? Number(q.since) : undefined;
        const runsLimit = q.runs ? Number(q.runs) : undefined;
        const runIdPrefix = q.prefix || undefined;
        const all = await readEvents(file);
        const filtered = filterEvents(all, { since, runsLimit, runIdPrefix });
        const grouped = groupByRunId(filtered);
        const summaries = Array.from(grouped.entries()).map(([rid, evts]) => {
          const model = buildRunModel(evts);
          return {
            runId: rid,
            ok: model.ok,
            cwd: model.cwd,
            instruction: model.instruction,
            start: model.time.start,
            end: model.time.end,
            steps: model.steps.length,
          };
        });
        // sort by end desc
        summaries.sort((a, b) => (Date.parse(b.end || '0') - Date.parse(a.end || '0')));
        sendJson(res, 200, { runs: summaries });
        return;
      }

      if (method === 'GET' && reqUrl.startsWith('/api/threads')) {
        const q = getQuery(reqUrl);
        const file = q.file || opts.defaultFile;
        const all = await readEvents(file);
        const grouped = groupByThreadId(all);
        const summaries = Array.from(grouped.entries()).map(([tid, evts]) => {
          const model = buildThreadModel(evts);
          return {
            threadId: tid,
            title: model.title || '',
            createdAt: model.createdAt || null,
            updatedAt: model.lastUpdated || null,
            runCount: model.runs.length,
            lastMessage: (model.messages[model.messages.length - 1]?.text || '')
          };
        });
        summaries.sort((a, b) => (Date.parse(String(b.updatedAt || 0)) - Date.parse(String(a.updatedAt || 0))));
        sendJson(res, 200, { threads: summaries });
        return;
      }

      if (method === 'GET' && /^\/api\/thread\//.test(reqUrl)) {
        const idx = reqUrl.indexOf('?');
        const pathPart = idx >= 0 ? reqUrl.slice(0, idx) : reqUrl;
        const tid = decodeURIComponent(pathPart.replace(/^\/api\/thread\//, ''));
        const q = getQuery(reqUrl);
        const file = q.file || opts.defaultFile;
        const all = await readEvents(file);
        const grouped = groupByThreadId(all);
        const evts = grouped.get(tid) || [];
        const model = buildThreadModel(evts);
        sendJson(res, 200, { threadId: tid, model, events: evts });
        return;
      }

      if (method === 'GET' && /^\/api\/run\//.test(reqUrl)) {
        // /api/run/:runId
        const idx = reqUrl.indexOf('?');
        const pathPart = idx >= 0 ? reqUrl.slice(0, idx) : reqUrl;
        const rid = decodeURIComponent(pathPart.replace(/^\/api\/run\//, ''));
        const q = getQuery(reqUrl);
        const file = q.file || opts.defaultFile;
        const all = await readEvents(file);
        const grouped = groupByRunId(all);
        const evts = grouped.get(rid) || [];
        const model = buildRunModel(evts);
        sendJson(res, 200, { runId: rid, model, events: evts });
        return;
      }

      if (method === 'GET' && reqUrl.startsWith('/api/meta')) {
        if (restrict && !isLocal(req)) {
          sendJson(res, 403, { ok: false, error: 'Forbidden' });
          return;
        }
        // Expose token for the web client to include in the 'x-vibe-token' header on /api/agent
        sendJson(res, 200, { ok: true, token });
        return;
      }

      if (method === 'POST' && reqUrl.startsWith('/api/agent')) {
        if (restrict && !isLocal(req)) {
          sendJson(res, 403, { ok: false, error: 'Forbidden' });
          return;
        }
        // Require token via header ('x-vibe-token' or 'Authorization: Bearer ...') or query param (?token=)
        const headers = req.headers || {};
        const provided = String(headers['x-vibe-token'] || headers['authorization'] || '').replace(/^Bearer\s+/i, '');
        const q = getQuery(reqUrl);
        const file = q.file || opts.defaultFile;
        const tokenQ = q.token || '';
        if (provided !== token && tokenQ !== token) {
          sendJson(res, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        // Read JSON body { instruction, cwd? }
        const bodyText = await new Promise<string>((resolve) => {
          let b = '';
          req.on('data', (chunk) => (b += chunk));
          req.on('end', () => resolve(b || ''));
        });
        let body: any = {};
        try { body = bodyText ? JSON.parse(bodyText) : {}; } catch {}
        const instruction: string = String(body.instruction || '').trim();
        // Resolve provider using priority: query -> .env -> process.env -> default
        const provRaw = (q.provider || '').trim();
        const pr = resolveProviderName(provRaw || null, provRaw ? 'query' : undefined);
        const modeRaw = (q.mode || '').trim();
        let providerMode = resolveProviderMode(modeRaw || null) || '';
        providerMode = String(providerMode || '').trim().toLowerCase();
        if (!['chat', 'plan', 'apply'].includes(providerMode)) providerMode = '';
        const approve = (q.approve || '') === '1' || (process.env.VIBECHECK_APPROVE === '1');
        const explicitCwd: string | undefined = body.cwd ? String(body.cwd) : undefined;
        if (!instruction) {
          sendJson(res, 400, { ok: false, error: 'Missing instruction' });
          return;
        }
        // Ensure events file exists
        try { await fs.mkdir(path.dirname(file), { recursive: true }); } catch {}
        try { await fs.access(file); } catch { await fs.writeFile(file, '', 'utf8'); }

        // Guess cwd from events.jsonl path if not provided: <cwd>/.vibecheck/events.jsonl
        const guessedCwd = path.dirname(path.dirname(file));
        const cwd = explicitCwd || guessedCwd || process.cwd();
        const runId = `agent-${Date.now()}`;
        const explicitThread = (q.thread || '').trim();
        const threadId = explicitThread || `thread-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

        // Kick off agent asynchronously; augment events with runId/cwd
        const writer = new CombinedEventLog([new EventLog(file) as any], { runId, threadId, cwd });
        // Fire-and-forget; log errors to event stream as tool_result note for visibility
        (async () => {
          try {
            await runAgent(
              { text: instruction },
              { cwd },
              { eventLog: writer, contextInfo: { instruction, cwd, threadId } as any, providerName: pr.name || '', providerSource: pr.source, providerMode, approve }
            );
          } catch (e: any) {
            try {
              await writer.append({ type: 'note', time: new Date().toISOString(), data: { phase: 'remediation', message: 'agent error: ' + String(e?.message ?? e) } });
            } catch {}
          }
        })();

        sendJson(res, 200, { ok: true, runId, threadId, cwd });
        return;
      }

      sendText(res, 404, 'Not found');
    } catch (e: any) {
      sendJson(res, 500, { error: String(e?.message ?? e) });
    }
  });

  server.listen(opts.port);
  return server;
}
