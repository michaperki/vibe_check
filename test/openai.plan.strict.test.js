const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('node:fs/promises');

const { EventLog } = require('../dist/lib/eventLog.js');
const { runAgent } = require('../dist/agent/loop.js');

async function withTmp(fn) {
  const dir = path.join(process.cwd(), 'test', 'tmp', 'plan-' + Date.now());
  await fs.mkdir(dir, { recursive: true });
  try { await fn(dir); } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

function readJsonl(file) {
  return fs.readFile(file, 'utf8').then((t) => t.split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean));
}

test('plan-only invalid JSON fails with remediation and no plan', async () => {
  await withTmp(async (dir) => {
    process.env.OPENAI_API_KEY = 'dummy';
    const modPath = require.resolve('../dist/llm/openai.js');
    delete require.cache[modPath];
    const openai = require('../dist/llm/openai.js');
    openai.callOpenAI = async () => ({ text: 'I would do steps: read, edit, run.' });

    const log = await EventLog.createAt(dir, '.vibecheck', 'events.jsonl');
    await runAgent({ text: 'Do a thing' }, { cwd: dir }, { eventLog: log, providerName: 'openai', providerMode: 'plan', providerSource: 'env' });
    const events = await readJsonl(log.path());
    const plan = events.find((e) => e.type === 'plan');
    const remed = events.find((e) => e.type === 'note' && e.data && e.data.phase === 'remediation' && e.data.message === 'plan_parse_failed');
    const done = events.find((e) => e.type === 'task_completed');
    assert.equal(plan, undefined);
    assert.ok(remed);
    assert.ok(done && done.data && done.data.ok === false);
  });
});

