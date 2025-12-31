const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('node:fs/promises');

const { EventLog } = require('../dist/lib/eventLog.js');
const { runAgent } = require('../dist/agent/loop.js');

async function withTmp(fn) {
  const dir = path.join(process.cwd(), 'test', 'tmp', 'chat-' + Date.now());
  await fs.mkdir(dir, { recursive: true });
  try { await fn(dir); } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

function readJsonl(file) {
  return fs.readFile(file, 'utf8').then((t) => t.split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean));
}

test('chat-only emits executed=false marker and ok=false responded=true', async () => {
  await withTmp(async (dir) => {
    // Stub OpenAI
    process.env.OPENAI_API_KEY = 'dummy';
    const modPath = require.resolve('../dist/llm/openai.js');
    delete require.cache[modPath];
    const openai = require('../dist/llm/openai.js');
    openai.callOpenAI = async () => ({ text: 'Hello! I would do X, Y, Z.' });

    const log = await EventLog.createAt(dir, '.vibecheck', 'events.jsonl');
    await runAgent({ text: 'Hi there' }, { cwd: dir }, { eventLog: log, providerName: 'openai', providerMode: '', providerSource: 'env' });
    const events = await readJsonl(log.path());
    const asst = events.find((e) => e.type === 'note' && e.data && e.data.phase === 'assistant');
    const done = events.find((e) => e.type === 'task_completed');
    const tool = events.find((e) => e.type === 'tool_start');
    assert.ok(asst && asst.data.executed === false && asst.data.kind === 'message_only');
    assert.ok(done && done.data && done.data.ok === false && done.data.responded === true);
    assert.equal(tool, undefined);
  });
});

