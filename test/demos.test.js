const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs/promises');
const { pickLatestDemo } = require('../dist/lib/demos.js');

async function withTmp(fn) {
  const dir = path.join(process.cwd(), 'test', 'tmp', 'demos-' + Date.now());
  await fs.mkdir(dir, { recursive: true });
  try { await fn(dir); } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

test('pickLatestDemo uses directory mtime', async () => {
  await withTmp(async (dir) => {
    const root = path.join(dir, '.vibecheck');
    const a = path.join(root, 'demo-aaa');
    const b = path.join(root, 'demo-bbb');
    await fs.mkdir(a, { recursive: true });
    await fs.mkdir(b, { recursive: true });
    const past = new Date(Date.now() - 10000);
    const now = new Date();
    await fs.utimes(a, past, past);
    await fs.utimes(b, now, now);
    const res = await pickLatestDemo(dir);
    assert.ok(res);
    assert.equal(res.picked, b);
  });
});

