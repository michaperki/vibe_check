const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs/promises');

const { EventLog } = require('../dist/lib/eventLog.js');
const { runAgent } = require('../dist/agent/loop.js');

async function withTmp(fn) {
  const dir = path.join(process.cwd(), 'test', 'tmp', 'openai-' + Date.now());
  await fs.mkdir(dir, { recursive: true });
  try { await fn(dir); } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

function readJsonl(file) {
  return fs.readFile(file, 'utf8').then((t) => t.split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean));
}

test('openai provider fails gracefully without key', async () => {
  await withTmp(async (dir) => {
    // Ensure no key set
    const old = process.env.OPENAI_API_KEY;
    const oldIgnore = process.env.VIBECHECK_IGNORE_DOTENV;
    delete process.env.OPENAI_API_KEY;
    process.env.VIBECHECK_IGNORE_DOTENV = '1';
    try {
      const log = await EventLog.createAt(dir, '.vibecheck', 'events.jsonl');
      await runAgent({ text: 'Hello world' }, { cwd: dir }, { eventLog: log, providerName: 'openai' });
      const events = await readJsonl(log.path());
      const done = events.find((e) => e.type === 'task_completed');
      const remed = events.find((e) => e.type === 'note' && e.data && e.data.phase === 'remediation');
      assert.ok(remed, 'expected remediation note');
      assert.ok(done, 'expected task_completed');
      assert.equal(done.data.ok, false);
    } finally {
      if (old) process.env.OPENAI_API_KEY = old;
      process.env.VIBECHECK_IGNORE_DOTENV = oldIgnore || '';
    }
  });
});
