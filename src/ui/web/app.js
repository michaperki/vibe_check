// Minimal client with filters + polling
const runsEl = document.getElementById('runs');
const threadsEl = document.getElementById('threads');
const detailsEl = document.getElementById('details');
const chatEl = document.getElementById('chat');

// Controls
const controls = document.createElement('div');
controls.style.padding = '8px 10px';
controls.style.borderBottom = '1px solid #eee';
controls.innerHTML = `
  <div style="display:flex; flex-direction:column; gap:8px;">
    <div style="display:flex; gap:8px; align-items:center; justify-content:space-between;">
      <div style="display:flex; gap:8px; align-items:center;">
        <button id="vc-pause">Pause</button>
        <button id="vc-refresh">Refresh now</button>
      </div>
      <div id="vc-live" class="muted" style="font-size:12px">Live • --:--:--</div>
    </div>
    <div>
      <label style="font-size:12px; color:#555">Runs</label>
      <select id="vc-runs" style="width:100%">
        <option value="10">Last 10</option>
        <option value="25">Last 25</option>
        <option value="50">Last 50</option>
        <option value="200">Last 200</option>
        <option value="0">All</option>
      </select>
    </div>
    <div>
      <label style="font-size:12px; color:#555">Prefix</label>
      <div style="display:flex; gap:6px;">
        <button data-prefix="" class="vc-prefix">All</button>
        <button data-prefix="demo-" class="vc-prefix">demo-</button>
        <button data-prefix="agent-" class="vc-prefix">agent-</button>
        <button data-prefix="patch-" class="vc-prefix">patch-</button>
      </div>
    </div>
    <div>
      <label style="font-size:12px; color:#555">Since</label>
      <select id="vc-since" style="width:100%">
        <option value="0">All time</option>
        <option value="15m">Last 15m</option>
        <option value="1h">Last 1h</option>
        <option value="today">Today</option>
      </select>
    </div>
    <div>
      <label style="font-size:12px; color:#555">File</label>
      <input id="vc-file" placeholder=".vibecheck/events.jsonl" style="width:100%" />
    </div>
  </div>
`;
runsEl.parentElement.insertBefore(controls, runsEl);

let selectedRunId = null;
let selectedThreadId = null;
let currentPrefix = '';
let paused = false;
let pollTimer = null;
let lastDetailsStamp = '';

function updateLiveIndicator() {
  const el = document.getElementById('vc-live');
  if (!el) return;
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  el.textContent = (paused ? 'Paused' : 'Live') + ' • ' + `${hh}:${mm}:${ss}`;
}

function esc(s) { return String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function badge(ok) {
  if (ok === true) return '<span class="badge ok">OK</span>';
  if (ok === false) return '<span class="badge fail">FAIL</span>';
  return '<span class="badge">—</span>';
}

function nowMs() { return Date.now(); }
function sinceToEpoch(val) {
  if (!val || val === '0') return 0;
  const d = new Date();
  if (val === '15m') return nowMs() - 15 * 60 * 1000;
  if (val === '1h') return nowMs() - 60 * 60 * 1000;
  if (val === 'today') { d.setHours(0,0,0,0); return d.getTime(); }
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

async function fetchJson(path) {
  const r = await fetch(path, { cache: 'no-cache' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return await r.json();
}

function buildQuery(base) {
  const runsSel = document.getElementById('vc-runs');
  const sinceSel = document.getElementById('vc-since');
  const fileInput = document.getElementById('vc-file');
  const runs = runsSel ? runsSel.value : '25';
  const sinceVal = sinceSel ? sinceSel.value : '0';
  const since = sinceToEpoch(sinceVal);
  const file = fileInput && fileInput.value ? encodeURIComponent(fileInput.value) : '';
  const prefix = currentPrefix ? '&prefix=' + encodeURIComponent(currentPrefix) : '';
  const fileQ = file ? '&file=' + file : '';
  const runsQ = runs && runs !== '0' ? '&runs=' + encodeURIComponent(runs) : '';
  const sinceQ = since ? '&since=' + encodeURIComponent(String(since)) : '';
  return base + '?' + ['x=1', runsQ.slice(1), sinceQ.slice(1), prefix.slice(1), fileQ.slice(1)].filter(Boolean).join('&');
}

function randId(len = 6) {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map(b => (b % 36).toString(36)).join('');
}

async function loadThreads() {
  try {
    const q = buildQuery('/api/threads');
    const j = await fetchJson(q);
    renderThreads(j.threads || []);
  } catch (e) {
    // ignore
  }
}

function renderThreads(list) {
  const el = threadsEl;
  if (!el) return;
  const items = list || [];
  el.innerHTML = '';
  const hdr = document.createElement('div');
  hdr.style.padding = '8px 10px';
  hdr.style.borderBottom = '1px solid #eee';
  hdr.innerHTML = `
    <div style="display:flex; gap:8px; align-items:center; justify-content:space-between;">
      <div style="font-weight:600">Threads</div>
      <button id="vc-new-thread">New Chat</button>
    </div>
  `;
  el.appendChild(hdr);
  const listWrap = document.createElement('div');
  el.appendChild(listWrap);
  const btn = hdr.querySelector('#vc-new-thread');
  btn.addEventListener('click', () => {
    selectedThreadId = 'thread-' + Date.now() + '-' + randId(4);
    // Clear chat area and render thread view shell
    renderThreadShell();
  });

  for (const t of items) {
    const div = document.createElement('div');
    const active = selectedThreadId && t.threadId === selectedThreadId;
    div.className = 'run-item' + (active ? ' active' : '');
    div.innerHTML = `
      <div class="flex">
        <div class="mono">${esc(t.threadId)}</div>
      </div>
      <div class="sub">${esc(t.title || '')}</div>
      <div class="muted" style="font-size:12px">${esc(t.updatedAt || t.createdAt || '')}</div>
    `;
    div.onclick = async () => {
      selectedThreadId = t.threadId;
      setPaused(true);
      await loadThread(selectedThreadId);
    };
    listWrap.appendChild(div);
  }
}

async function loadThread(threadId) {
  if (!threadId) return;
  try {
    const q = buildQuery(`/api/thread/${encodeURIComponent(threadId)}`);
    const j = await fetchJson(q);
    renderThreadView(j.model);
  } catch (e) {
    // ignore fetch errors in polling
  }
}

function renderThreadShell() {
  // Ensure chat UI is rendered and clear the messages area
  if (!document.getElementById('vc-chat-input')) renderChat();
  const msgs = document.getElementById('vc-thread-messages');
  if (msgs) msgs.innerHTML = '';
  const threadHdr = document.getElementById('vc-thread-header');
  if (threadHdr) threadHdr.textContent = selectedThreadId ? `Thread: ${selectedThreadId}` : 'Thread: (auto)';
}

function renderThreadView(model) {
  if (!model) return;
  if (!document.getElementById('vc-chat-input')) renderChat();
  const msgs = document.getElementById('vc-thread-messages');
  const threadHdr = document.getElementById('vc-thread-header');
  if (threadHdr) threadHdr.textContent = model.threadId ? `Thread: ${model.threadId}` : 'Thread';
  if (!msgs) return;
  msgs.innerHTML = '';
  const list = model.messages || [];
  for (const m of list) {
    const row = document.createElement('div');
    row.className = 'timeline-item';
    const who = m.role === 'user' ? 'User' : 'Assistant';
    row.innerHTML = `
      <div class="sub"><b>${esc(who)}</b> • <span class="muted">${esc(m.time || '')}</span></div>
      <div><pre class="mono">${esc(m.text || '')}</pre></div>
    `;
    msgs.appendChild(row);
  }
}

function renderRuns(list) {
  const listEl = runsEl;
  listEl.innerHTML = '';
  for (const r of list) {
    const div = document.createElement('div');
    div.className = 'run-item' + (r.runId === selectedRunId ? ' active' : '');
    const when = r.end || r.start || '';
    div.innerHTML = `
      <div class="flex">
        ${badge(r.ok)}
        <div class="mono">${esc(r.runId)}</div>
      </div>
      <div class="sub">${esc(r.cwd || '')}</div>
      <div class="sub">${esc(r.instruction || '')}</div>
      <div class="muted" style="font-size:12px">${esc(when)}</div>
    `;
    div.onclick = () => {
      selectedRunId = r.runId;
      setPaused(true); // pause when selecting a run
      renderRuns(list);
      loadRun(r.runId);
    };
    listEl.appendChild(div);
  }
}

function renderDetails(payload) {
  const m = payload.model;
  const e = payload.events || [];
  const lines = [];
  const assistant = [...e].reverse().find(ev => ev.type === 'note' && ev.data && ev.data.phase === 'assistant');
  const provider = [...e].find(ev => ev.type === 'note' && ev.data && ev.data.phase === 'provider');
  lines.push(`<div class="card">
    <div class="h">Context</div>
    <div class="sub">cwd: <span class="mono">${esc(m.cwd || '')}</span></div>
    <div class="sub">instruction: ${esc(m.instruction || '')}</div>
    <div class="sub">time: ${esc(m.time.start || '')} → ${esc(m.time.end || '')}</div>
  </div>`);
  if (provider && provider.data) {
    const pn = provider.data.providerName || '';
    const ps = provider.data.providerSource || '';
    const hk = provider.data.hasOpenAIKey ? 'true' : 'false';
    lines.push(`<div class="card">
      <div class="h">Provider</div>
      <div class="sub">name: <span class="mono">${esc(pn)}</span></div>
      <div class="sub">source: ${esc(ps)}</div>
      <div class="sub">hasOpenAIKey: ${hk}</div>
    </div>`);
  }

  if (assistant && assistant.data && assistant.data.text) {
    lines.push(`<div class="card">
      <div class="h">Assistant</div>
      <pre class="mono">${esc(assistant.data.text)}</pre>
    </div>`);
  }

  lines.push(`<div class="card">
    <div class="h">Steps</div>
    ${m.steps.map((s) => `<div class="timeline-item">
      <div class="flex">${badge(s.ok ?? null)} <div class="mono">${esc(s.tool)}</div></div>
      <div class="muted" style="font-size:12px">${esc(s.startedAt)}${s.endedAt ? ' → ' + esc(s.endedAt) : ''}</div>
    </div>`).join('')}
  </div>`);

  const edits = (m.artifacts?.edits || []);
  const lr = m.artifacts?.lastRun || null;
  lines.push(`<div class="card">
    <div class="h">Artifacts</div>
    <div class="row">
      <div class="col">
        <div class="sub">Edits</div>
        ${edits.length ? `<ul>${edits.map((a) => `<li><span class="mono">${esc(a.path)}</span> (+${esc(a.hunks)})</li>`).join('')}</ul>` : '<div class="muted">None</div>'}
      </div>
      <div class="col">
        <div class="sub">Last Run</div>
        ${lr ? `<div>exit=${esc(lr.exitCode)}</div>
               <div class="sub">cmd: <span class="mono">${esc([lr.cmd, ...(lr.args||[])].filter(Boolean).join(' '))}</span></div>
               <details><summary>stdout</summary><pre>${esc(lr.stdoutPreview || '')}</pre></details>
               <details><summary>stderr</summary><pre>${esc(lr.stderrPreview || '')}</pre></details>` : '<div class="muted">None</div>'}
      </div>
    </div>
  </div>`);

  lines.push(`<div class="card">
    <div class="h">Raw Events</div>
    <details>
      <summary>${e.length} events</summary>
      <pre id="vc-raw-pre" class="mono">${esc(JSON.stringify(e, null, 2))}</pre>
    </details>
  </div>`);

  detailsEl.innerHTML = lines.join('\n');

  // Update Chat info area with instruction, plan, summary from events
  updateChatInfoFromEvents(payload);

  // Auto-pause if user scrolls raw events
  const raw = document.getElementById('vc-raw-pre');
  if (raw) {
    raw.addEventListener('wheel', () => setPaused(true), { once: true, passive: true });
    raw.addEventListener('mousedown', () => setPaused(true), { once: true });
  }
}

async function loadRuns() {
  try {
    const data = await fetchJson(buildQuery('/api/runs'));
    const runs = data.runs || [];
    const hasSelected = selectedRunId && runs.some(r => r.runId === selectedRunId);
    renderRuns(runs);
    if (!hasSelected && runs.length) {
      selectedRunId = runs[0].runId;
      await loadRun(selectedRunId);
    }
  } catch (e) {
    runsEl.innerHTML = '<div class="run-item">Failed to load runs</div>';
  }
}

async function loadRun(runId) {
  try {
    const q = buildQuery(`/api/run/${encodeURIComponent(runId)}`);
    const data = await fetchJson(q);
    const evts = data && Array.isArray(data.events) ? data.events : [];
    const lastTime = evts.length ? (evts[evts.length - 1].time || '') : '';
    const stamp = `${evts.length}:${lastTime}`;
    if (stamp !== lastDetailsStamp) {
      lastDetailsStamp = stamp;
      renderDetails(data);
    }
  } catch (e) {
    detailsEl.innerHTML = '<div class="card">Failed to load run</div>';
  }
}

// Wire controls
for (const btn of controls.querySelectorAll('.vc-prefix')) {
  btn.addEventListener('click', () => {
    currentPrefix = btn.getAttribute('data-prefix') || '';
    loadRuns();
  });
}
controls.querySelector('#vc-runs').addEventListener('change', loadRuns);
controls.querySelector('#vc-since').addEventListener('change', loadRuns);
controls.querySelector('#vc-file').addEventListener('change', () => { selectedRunId = null; loadRuns(); });

const pauseBtn = controls.querySelector('#vc-pause');
const refreshBtn = controls.querySelector('#vc-refresh');
pauseBtn.addEventListener('click', () => setPaused(!paused));
refreshBtn.addEventListener('click', () => { loadRuns(); if (selectedRunId) loadRun(selectedRunId); loadThreads(); if (selectedThreadId) loadThread(selectedThreadId); });

function setPaused(v) {
  paused = !!v;
  pauseBtn.textContent = paused ? 'Resume' : 'Pause';
  if (paused) {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  } else {
    startPolling();
  }
  updateLiveIndicator();
}

function startPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  if (!paused) pollTimer = setInterval(async () => {
    if (!paused) {
      await loadRuns();
      if (selectedRunId) await loadRun(selectedRunId);
      await loadThreads();
      if (selectedThreadId) await loadThread(selectedThreadId);
    }
    updateLiveIndicator();
  }, 1000);
}

// Initial load + polling
loadRuns();
startPolling();
updateLiveIndicator();

// Chat UI
function renderChat() {
  chatEl.innerHTML = `
    <div class="card">
      <div class="h">Chat</div>
      <div id="vc-thread-header" class="sub muted"></div>
      <div id="vc-thread-messages"></div>
      <div id="vc-chat-status" class="sub muted"></div>
      <div style="display:flex; gap:8px; align-items:center; margin-top:6px;">
        <label style="font-size:12px; color:#555">Mode</label>
        <select id="vc-mode">
          <option value="chat">chat</option>
          <option value="plan">plan</option>
          <option value="apply">apply</option>
        </select>
        <label style="font-size:12px; color:#555; display:flex; gap:6px; align-items:center;">
          <input id="vc-approve" type="checkbox" /> approve
        </label>
      </div>
      <textarea id="vc-chat-input" rows="3" style="width:100%; box-sizing:border-box; margin-top:6px" placeholder="Ask the agent..."></textarea>
      <div style="margin-top:6px; display:flex; gap:8px;">
        <button id="vc-chat-send">Send</button>
      </div>
    </div>
  `;
  const sendBtn = document.getElementById('vc-chat-send');
  const input = document.getElementById('vc-chat-input');
  const status = document.getElementById('vc-chat-status');
  const modeSel = document.getElementById('vc-mode');
  const approveCb = document.getElementById('vc-approve');
  input.addEventListener('focus', () => setPaused(true));
  sendBtn.addEventListener('click', async () => {
    const text = (input.value || '').trim();
    if (!text) return;
    status.textContent = 'Sending...';
    try {
      const q = buildQuery('/api/agent');
      // Acquire token (localhost only)
      const meta = await fetch('/api/meta').then(r => r.json()).catch(() => ({ token: '' }));
      const headers = { 'content-type': 'application/json' };
      if (meta && meta.token) headers['x-vibe-token'] = meta.token;
      // Append mode + approval to query string
      const sel = (modeSel && modeSel.value ? String(modeSel.value).toLowerCase() : '').trim();
      const approve = approveCb && approveCb.checked ? '&approve=1' : '';
      const modeQ = sel && ['chat','plan','apply'].includes(sel) ? '&mode=' + encodeURIComponent(sel) : '';
      const threadQ = selectedThreadId ? '&thread=' + encodeURIComponent(selectedThreadId) : '';
      const url = q + modeQ + approve + threadQ;
      const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ instruction: text, cwd: null }) });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'Request failed');
      selectedRunId = j.runId;
      if (!selectedThreadId && j.threadId) selectedThreadId = j.threadId;
      setPaused(false);
      await loadRuns();
      await loadRun(selectedRunId);
      await loadThreads();
      if (selectedThreadId) await loadThread(selectedThreadId);
      status.textContent = 'Started run ' + j.runId;
      input.value = '';
    } catch (e) {
      status.textContent = 'Error: ' + (e && e.message ? e.message : String(e));
    }
  });
}

function updateChatInfoFromEvents(payload) {
  const status = document.getElementById('vc-chat-status');
  if (!status || !payload) return;
  const events = payload.events || [];
  const task = events.find(e => e.type === 'task_started');
  const plan = events.find(e => e.type === 'plan');
  const summary = events.find(e => e.type === 'note' && e.data && e.data.phase === 'summary');
  const completed = events.find(e => e.type === 'task_completed');
  const assistant = [...events].reverse().find(e => e.type === 'note' && e.data && e.data.phase === 'assistant');
  const provider = events.find(e => e.type === 'note' && e.data && e.data.phase === 'provider');
  const mode = provider && provider.data && provider.data.providerMode ? provider.data.providerMode : (provider && provider.data && provider.data.providerName === 'openai' ? 'chat' : '');
  const toolStarts = events.filter(e => e.type === 'tool_start').length;
  // Use model artifacts to count files changed
  let filesChanged = 0;
  try { filesChanged = (payload.model && payload.model.artifacts && Array.isArray(payload.model.artifacts.edits)) ? payload.model.artifacts.edits.length : 0; } catch {}
  const parts = [];
  if (task && task.data && task.data.request) parts.push('Instruction: ' + esc(task.data.request));
  if (plan && Array.isArray(plan.data?.steps)) {
    const steps = plan.data.steps.map(s => {
      if (typeof s === 'string') return s;
      if (s && typeof s === 'object') return s.tool ? s.tool : JSON.stringify(s);
      return String(s);
    });
    parts.push('Plan: ' + esc(steps.join(', ')) + (plan.data?.mode ? ` [${esc(plan.data.mode)}]` : ''));
  }
  if (summary && summary.data) {
    const ok = summary.data.ok;
    const failedStep = summary.data.failedStep || '';
    parts.push('Summary: ' + (ok ? 'OK' : 'FAILED') + (failedStep ? ' (' + esc(failedStep) + ')' : ''));
  }
  if (task && !completed) parts.push('Status: running…');
  if (mode) parts.push('Mode: ' + esc(mode));
  parts.push('Executed tools: ' + String(toolStarts));
  parts.push('Files changed: ' + String(filesChanged));
  status.textContent = parts.join(' | ');
  // Render assistant reply below status if present
  let assistEl = document.getElementById('vc-chat-assistant');
  if (!assistEl) {
    assistEl = document.createElement('div');
    assistEl.id = 'vc-chat-assistant';
    assistEl.className = 'sub';
    status.parentElement.appendChild(assistEl);
  }
  if (assistant && assistant.data && assistant.data.text) {
    assistEl.innerHTML = '<pre class="mono">' + esc(assistant.data.text) + '</pre>';
  } else {
    assistEl.innerHTML = '';
  }
}

renderChat();
loadThreads();
