const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { runCommand } = require('../dist/tools/runTool.js');

test('runCommand: spawn error or blocked', async () => {
  const res = await runCommand({ cmd: 'definitely_not_a_command', args: [], cwd: process.cwd(), timeoutMs: 2000 });
  assert.equal(res.ok, false);
  assert.equal(res.exitCode, null);
  // Either permission gate blocked or spawn failed
  assert.ok(res.spawnError || res.blocked);
});

test('runCommand: timeout', async () => {
  const res = await runCommand({ cmd: 'node', args: ['-e', 'setTimeout(()=>{}, 50)'], cwd: process.cwd(), timeoutMs: 5 });
  assert.equal(res.ok, false);
  assert.equal(res.exitCode, null);
  assert.equal(res.timedOut, true);
});

test('runCommand: success', async () => {
  const res = await runCommand({ cmd: process.execPath, args: ['-e', 'console.log("ok")'], cwd: process.cwd(), timeoutMs: 2000 });
  assert.equal(res.ok, true);
  assert.equal(res.exitCode, 0);
  assert.match(res.stdoutPreview, /ok/);
});

test('runCommand: allows absolute node.exe path', async () => {
  const exe = process.execPath; // absolute path to node
  const res = await runCommand({ cmd: exe, args: ['-e', 'console.log("abs")'], cwd: process.cwd(), timeoutMs: 2000 });
  assert.equal(res.ok, true);
  assert.equal(res.exitCode, 0);
  assert.match(res.stdoutPreview, /abs/);
});
