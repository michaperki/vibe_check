const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('node:fs/promises');
const { runAgent } = require('../dist/agent/loop.js');
const { EventLog } = require('../dist/lib/eventLog.js');

async function withTmp(fn) {
  const dir = path.join(process.cwd(), 'test', 'tmp', 'resolve-' + Date.now());
  await fs.mkdir(dir, { recursive: true });
  try { await fn(dir); } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

test('single filename match resolves', async () => {
  await withTmp(async (dir) => {
    await fs.mkdir(path.join(dir, 'a'), { recursive: true });
    await fs.writeFile(path.join(dir, 'a', 'server.js'), 'module.exports = {};\n');
    const log = await EventLog.createAt(dir, '.vibecheck', 'events.jsonl');
    await runAgent({ text: 'write tests for @server' }, { cwd: dir }, { eventLog: log });
    const testDir = path.join(dir, 'test');
    const files = await fs.readdir(testDir);
    assert.ok(files.find((f) => f.includes('server') && f.endsWith('.test.js')));
  });
});

test('multiple matches emits disambiguate and plans nothing', async () => {
  await withTmp(async (dir) => {
    await fs.writeFile(path.join(dir, 'server-a.js'), 'module.exports = {};\n');
    await fs.mkdir(path.join(dir, 'path'), { recursive: true });
    await fs.writeFile(path.join(dir, 'path', 'server-b.js'), 'module.exports = {};\n');
    const log = await EventLog.createAt(dir, '.vibecheck', 'events.jsonl');
    await runAgent({ text: 'write tests for @server' }, { cwd: dir }, { eventLog: log });
    const data = await fs.readFile(path.join(dir, '.vibecheck', 'events.jsonl'), 'utf8');
    assert.ok(/"phase":"disambiguate"/.test(data));
    // No test dir created
    try { await fs.readdir(path.join(dir, 'test')); assert.fail('should not create tests'); } catch {}
  });
});

test('no matches emits candidates', async () => {
  await withTmp(async (dir) => {
    await fs.writeFile(path.join(dir, 'alpha.js'), 'module.exports = {};\n');
    const log = await EventLog.createAt(dir, '.vibecheck', 'events.jsonl');
    await runAgent({ text: 'write tests for @server' }, { cwd: dir }, { eventLog: log });
    const data = await fs.readFile(path.join(dir, '.vibecheck', 'events.jsonl'), 'utf8');
    assert.ok(/Candidates:/.test(data));
  });
});
