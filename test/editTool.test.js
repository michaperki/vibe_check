// Node built-in test runner (Node >=18)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs/promises');
const path = require('node:path');

const { applyUnifiedDiff, parseUnifiedDiff } = require('../dist/tools/editTool.js');
const { planUnifiedDiff } = require('../dist/tools/editTool.js');

async function withTmp(name, fn) {
  const dir = path.join(process.cwd(), 'test', 'tmp', name + '-' + Date.now());
  await fs.mkdir(dir, { recursive: true });
  try {
    await fn(dir);
  } finally {
    // best effort cleanup
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('parseUnifiedDiff: basic file and hunk parse', async () => {
  const p = `--- a/hello.txt\n+++ b/hello.txt\n@@ -1,1 +1,1 @@\n-Hello\n+Hi\n`;
  const files = parseUnifiedDiff(p);
  assert.equal(files.length, 1);
  assert.equal(files[0].hunks.length, 1);
  assert.equal(files[0].oldPath, 'a/hello.txt');
  assert.equal(files[0].newPath, 'b/hello.txt');
});

test('exact match patch applies', async () => {
  await withTmp('apply-ok', async (dir) => {
    const file = path.join(dir, 'hello.txt');
    await fs.writeFile(file, 'Hello\nWorld\n', 'utf8');
    const patch = `--- a/hello.txt\n+++ b/hello.txt\n@@ -1,2 +1,2 @@\n-Hello\n+Hi\n World\n`;
    const res = await applyUnifiedDiff(patch, { cwd: dir });
    assert.deepEqual(res.applied, [{ path: 'hello.txt', hunks: 1 }]);
    const after = await fs.readFile(file, 'utf8');
    assert.equal(after, 'Hi\nWorld\n');
  });
});

test('patch fails on wrong context', async () => {
  await withTmp('apply-fail-context', async (dir) => {
    const file = path.join(dir, 'hello.txt');
    await fs.writeFile(file, 'Hello\nWorld\n', 'utf8');
    const patch = `--- a/hello.txt\n+++ b/hello.txt\n@@ -1,2 +1,2 @@\n-HelloX\n+Hi\n World\n`;
    let threw = false;
    try {
      await applyUnifiedDiff(patch, { cwd: dir });
    } catch (e) {
      threw = true;
    }
    assert.equal(threw, true);
    const after = await fs.readFile(file, 'utf8');
    assert.equal(after, 'Hello\nWorld\n');
  });
});

test('patch creates file when allowed', async () => {
  await withTmp('create-allowed', async (dir) => {
    const patch = `--- /dev/null\n+++ b/newfile.txt\n@@ -0,0 +1,2 @@\n+Line1\n+Line2\n`;
    const res = await applyUnifiedDiff(patch, { cwd: dir, allowCreate: true });
    assert.deepEqual(res.applied, [{ path: 'newfile.txt', hunks: 1 }]);
    const after = await fs.readFile(path.join(dir, 'newfile.txt'), 'utf8');
    assert.equal(after, 'Line1\nLine2\n');
  });
});

test('patch rejects create when not allowed', async () => {
  await withTmp('create-reject', async (dir) => {
    const patch = `--- /dev/null\n+++ b/newfile.txt\n@@ -0,0 +1,2 @@\n+Line1\n+Line2\n`;
    let threw = false;
    try {
      await applyUnifiedDiff(patch, { cwd: dir, allowCreate: false });
    } catch (e) {
      threw = true;
    }
    assert.equal(threw, true);
  });
});

test('planUnifiedDiff returns would-apply set without writing', async () => {
  await withTmp('plan-only', async (dir) => {
    const file = path.join(dir, 'file.txt');
    await fs.writeFile(file, 'A\nB\n', 'utf8');
    const patch = `--- a/file.txt\n+++ b/file.txt\n@@ -1,2 +1,2 @@\n-A\n+B\n B\n`;
    const plan = await planUnifiedDiff(patch, { cwd: dir });
    assert.deepEqual(plan.applied, [{ path: 'file.txt', hunks: 1 }]);
    // ensure original content unchanged
    const after = await fs.readFile(file, 'utf8');
    assert.equal(after, 'A\nB\n');
  });
});
