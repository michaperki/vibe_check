import path from 'path';
import { promises as fs } from 'node:fs';

export type Runner = { kind: 'npm' | 'node'; command: string; args: string[] };

export async function detectTestRunner(cwd: string): Promise<Runner> {
  try {
    const pkgPath = path.join(cwd, 'package.json');
    const text = await fs.readFile(pkgPath, 'utf8');
    const pkg = JSON.parse(text);
    if (pkg?.scripts?.test) {
      return { kind: 'npm', command: 'npm', args: ['test', '--silent'] };
    }
  } catch {}
  return { kind: 'node', command: 'node', args: ['--test'] };
}

export function suggestTestPath(targetRel: string): { testRel: string; testDir: string } {
  const dir = 'test';
  const base = path.basename(targetRel).replace(/\.[^.]+$/, '') + '.test.js';
  return { testRel: path.join(dir, base), testDir: dir };
}

export function generateTests(targetRel: string): string {
  // Use node:test minimal smoke
  const relFromTest = path.join('..', targetRel).replace(/\\/g, '/');
  return `const test = require('node:test');\nconst assert = require('node:assert');\nconst mod = require('${relFromTest}');\n\n\ntest('module loads', () => {\n  assert.ok(mod);\n});\n`;
}

export async function findJsCandidates(cwd: string): Promise<string[]> {
  async function walk(dir: string, out: string[]) {
    const ents = await fs.readdir(dir, { withFileTypes: true });
    for (const ent of ents) {
      if (ent.name === 'node_modules' || ent.name === '.vibecheck' || ent.name.startsWith('.git')) continue;
      if (ent.name === 'dist' || ent.name === 'build') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) await walk(full, out);
      else if (ent.isFile() && ent.name.endsWith('.js')) out.push(path.relative(cwd, full));
    }
  }
  const out: string[] = [];
  await walk(cwd, out);
  return out;
}

export async function resolveFriendlyTarget(cwd: string, input: string): Promise<{ resolved: string | null; matches: string[]; candidates: string[]; strategy: string }> {
  const strategy = 'filename_scan';
  // If looks like a path (contains / or \), treat as-is
  if (/[\\/]/.test(input)) {
    return { resolved: input, matches: [], candidates: [], strategy };
  }
  // Special: @. means most likely module
  if (input === '.') {
    // Prefer hello.js in root
    try {
      await fs.access(path.join(cwd, 'hello.js'));
      return { resolved: 'hello.js', matches: ['hello.js'], candidates: [], strategy };
    } catch {}
    // Fallback: first non-test JS file in root
    try {
      const ents = await fs.readdir(cwd, { withFileTypes: true });
      const first = ents.find((e) => e.isFile() && e.name.endsWith('.js') && !/\.test\.js$/.test(e.name));
      if (first) return { resolved: first.name, matches: [first.name], candidates: [], strategy };
    } catch {}
  }
  const files = await findJsCandidates(cwd);
  const lower = input.toLowerCase();
  const exact: string[] = [];
  const subs: string[] = [];
  for (const rel of files) {
    const base = path.basename(rel).toLowerCase();
    const baseNoExt = base.replace(/\.[^.]+$/, '');
    if (base === lower || baseNoExt === lower || base === `${lower}.js`) exact.push(rel);
    else if (base.includes(lower)) subs.push(rel);
  }
  if (exact.length === 1) return { resolved: exact[0], matches: exact, candidates: [], strategy };
  if (exact.length > 1) return { resolved: null, matches: exact.slice(0, 10), candidates: [], strategy };
  // No exact; suggest up to 10 substring candidates
  if (subs.length) return { resolved: null, matches: subs.slice(0, 10), candidates: subs.slice(0, 10), strategy };
  // No matches: provide up to 10 arbitrary JS files as candidates
  return { resolved: null, matches: [], candidates: files.slice(0, 10), strategy };
}

export async function planWriteTests(cwd: string, targetRel: string) {
  let effectiveTarget = targetRel;
  let abs = path.join(cwd, effectiveTarget);
  try {
    await fs.access(abs);
  } catch {
    // If target starts with src/, try fallback to root mod.js
    if (/^src\//.test(targetRel)) {
      const fallback = path.join(cwd, 'mod.js');
      try {
        await fs.access(fallback);
        effectiveTarget = 'mod.js';
        abs = fallback;
      } catch {
        // Try demo-friendly hello.js
        const fallback2 = path.join(cwd, 'hello.js');
        try {
          await fs.access(fallback2);
          effectiveTarget = 'hello.js';
          abs = fallback2;
        } catch {
          // Collect candidates
          const candidates = (await findJsCandidates(cwd)).slice(0, 3);
          const err = new Error(`ENOENT ${targetRel}; candidates: ${candidates.join(', ')}`);
          (err as any).candidates = candidates;
          throw err;
        }
      }
    } else {
      // Collect candidates
      const candidates = (await findJsCandidates(cwd)).slice(0, 3);
      const err = new Error(`ENOENT ${targetRel}; candidates: ${candidates.join(', ')}`);
      (err as any).candidates = candidates;
      throw err;
    }
  }
  const runner = await detectTestRunner(cwd);
  const { testRel, testDir } = suggestTestPath(effectiveTarget);
  const content = generateTests(effectiveTarget);
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const hunkHeader = `@@ -0,0 +1,${Math.max(1, lines.length)} @@`;
  const body = ['--- /dev/null', `+++ b/${testRel}`, hunkHeader, ...lines.map(l => '+' + l), ''].join('\n');
  return { runner, testRel, patchText: body };
}
