const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs/promises');
const { runAgent } = require('../dist/agent/loop.js');
const { EventLog } = require('../dist/lib/eventLog.js');

async function withTmp(fn) {
  const dir = path.join(process.cwd(), 'test', 'tmp', 'wtests-' + Date.now());
  await fs.mkdir(dir, { recursive: true });
  try { await fn(dir); } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

test('write tests skill creates a test file and runs', async () => {
  await withTmp(async (dir) => {
    // simple module
    await fs.mkdir(path.join(dir, 'src'), { recursive: true });
    await fs.writeFile(path.join(dir, 'src', 'mod.js'), 'module.exports = { x: 1 };\n');
    // package.json with node --test as script
    await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'tmp', version: '0.0.0', scripts: { test: 'node --test' } }, null, 2));
    const log = await EventLog.createAt(dir, '.vibecheck', 'events.jsonl');
    await runAgent({ text: 'write tests for @src/mod.js' }, { cwd: dir }, { eventLog: log });
    // Test file exists
    const list = await fs.readdir(path.join(dir, 'test'));
    assert.ok(list.find(f => f.endsWith('.test.js')));
  });
});

test('demo skill: write tests for @hello.js in demo-like workspace', async () => {
  await withTmp(async (dir) => {
    await fs.writeFile(path.join(dir, 'hello.js'), 'module.exports = { hi: () => "hi" };\n');
    await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'tmp', version: '0.0.0', scripts: { test: 'node --test' } }, null, 2));
    const log = await EventLog.createAt(dir, '.vibecheck', 'events.jsonl');
    await runAgent({ text: 'write tests for @hello.js' }, { cwd: dir }, { eventLog: log });
    const list = await fs.readdir(path.join(dir, 'test'));
    const has = list.find(f => f.startsWith('hello') && f.endsWith('.test.js'));
    assert.ok(has);
  });
});
