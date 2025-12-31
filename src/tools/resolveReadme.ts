import path from 'path';
import { promises as fs } from 'node:fs';

const CANDIDATES = [
  'README.md',
  'README.txt',
  'README',
  'readme.md',
  'readme.txt',
];

export async function resolveReadme(cwd: string): Promise<null | { path: string; kind: string }> {
  for (const name of CANDIDATES) {
    const p = path.join(cwd, name);
    try {
      const st = await fs.stat(p);
      if (st.isFile()) return { path: p, kind: name };
    } catch {}
  }
  return null;
}

