const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs/promises');
const path = require('node:path');
const { runAgent, ScriptedProvider } = require('../dist/agent/loop.js');
const { EventLog } = require('../dist/lib/eventLog.js');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const ex = promisify(execFile);

async function withTmp(fn) {
  const dir = path.join(process.cwd(), 'test', 'tmp', 'agent-' + Date.now());
  await fs.mkdir(dir, { recursive: true });
  try { await fn(dir); } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

test('scripted agent edits and runs hello.js', async () => {
  await withTmp(async (dir) => {
    await fs.writeFile(path.join(dir, 'README.md'), 'VibeCheck Demo', 'utf8');
    await fs.writeFile(path.join(dir, 'hello.js'), 'console.log("Hello");\n', 'utf8');
    // init git for checkpoint
    try { await ex('git', ['init'], { cwd: dir }); } catch {}
    const log = await EventLog.createAt(dir, '.vibecheck', 'events.jsonl');
    await runAgent({ text: 'script:hello' }, { cwd: dir }, { eventLog: log, provider: new ScriptedProvider() });
    const content = await fs.readFile(path.join(dir, 'hello.js'), 'utf8');
    assert.match(content, /Hello Agent/);
  });
});

