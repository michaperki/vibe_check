const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs/promises');
const path = require('node:path');

async function withTmp(fn) {
  const dir = path.join(process.cwd(), 'test', 'tmp', 'prov-' + Date.now());
  await fs.mkdir(dir, { recursive: true });
  try { await fn(dir); } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

test('resolveProviderName reads .env (env source)', async () => {
  await withTmp(async (dir) => {
    const prevCwd = process.cwd();
    const oldEnv = process.env.VIBECHECK_PROVIDER;
    delete process.env.VIBECHECK_PROVIDER;
    await fs.writeFile(path.join(dir, '.env'), 'VIBECHECK_PROVIDER=openai\nOPENAI_API_KEY=dummy\n', 'utf8');
    try {
      process.chdir(dir);
      // Clear config module cache to force reload in this process
      const modPath = require.resolve('../dist/lib/config.js');
      delete require.cache[modPath];
      const cfg = require('../dist/lib/config.js');
      const pr = cfg.resolveProviderName(null);
      assert.equal(pr.name, 'openai');
      assert.equal(pr.source, 'env');
    } finally {
      process.chdir(prevCwd);
      if (oldEnv) process.env.VIBECHECK_PROVIDER = oldEnv; else delete process.env.VIBECHECK_PROVIDER;
    }
  });
});

