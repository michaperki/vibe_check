const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('node:fs/promises');

const { EventLog } = require('../dist/lib/eventLog.js');
const { runAgent } = require('../dist/agent/loop.js');

async function withTmp(fn) {
  const dir = path.join(process.cwd(), 'test', 'tmp', 'apply-' + Date.now());
  await fs.mkdir(dir, { recursive: true });
  try { await fn(dir); } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

function readJsonl(file) {
  return fs.readFile(file, 'utf8').then((t) => t.split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean));
}

test('apply mode without approval stops before tools', async () => {
  await withTmp(async (dir) => {
    process.env.OPENAI_API_KEY = 'dummy';
    const modPath = require.resolve('../dist/llm/openai.js');
    delete require.cache[modPath];
    const openai = require('../dist/llm/openai.js');
    const patch = [
      '--- /dev/null',
      '+++ b/demos/test_a/hello_world.py',
      '@@ -0,0 +1,1 @@',
      '+print("hi")',
      ''
    ].join('\n');
    // Return a valid plan JSON
    openai.callOpenAI = async () => ({ text: JSON.stringify([{ tool: 'edit', why: 'create file', inputs: { patchText: patch, allowCreate: true } }]) });

    const log = await EventLog.createAt(dir, '.vibecheck', 'events.jsonl');
    await runAgent({ text: 'create file' }, { cwd: dir }, { eventLog: log, providerName: 'openai', providerMode: 'apply', providerSource: 'env', approve: false });
    const events = await readJsonl(log.path());
    const toolStart = events.find((e) => e.type === 'tool_start');
    const done = events.find((e) => e.type === 'task_completed');
    assert.equal(toolStart, undefined);
    assert.ok(done && done.data && done.data.ok === false);
  });
});

test('apply mode with approval executes plan and creates file', async () => {
  await withTmp(async (dir) => {
    process.env.OPENAI_API_KEY = 'dummy';
    const modPath = require.resolve('../dist/llm/openai.js');
    delete require.cache[modPath];
    const openai = require('../dist/llm/openai.js');
    const rel = 'demos/test_a/hello_world.py';
    const patch = [
      '--- /dev/null',
      '+++ b/' + rel,
      '@@ -0,0 +1,1 @@',
      '+print("hi")',
      ''
    ].join('\n');
    openai.callOpenAI = async () => ({ text: JSON.stringify([{ tool: 'edit', why: 'create file', inputs: { patchText: patch, allowCreate: true } }]) });

    const log = await EventLog.createAt(dir, '.vibecheck', 'events.jsonl');
    await runAgent({ text: 'create file' }, { cwd: dir }, { eventLog: log, providerName: 'openai', providerMode: 'apply', providerSource: 'env', approve: true });
    const events = await readJsonl(log.path());
    const toolStart = events.find((e) => e.type === 'tool_start' && e.data && e.data.tool === 'edit');
    const editOk = events.find((e) => e.type === 'tool_result' && e.data && e.data.tool === 'edit' && e.data.ok === true);
    assert.ok(toolStart, 'expected edit tool_start');
    assert.ok(editOk, 'expected edit tool_result ok=true');
    const exists = await fs.readFile(path.join(dir, rel), 'utf8').then(() => true).catch(() => false);
    assert.equal(exists, true);
  });
});
