import path from 'path';
import { promises as fs } from 'node:fs';

export async function pickLatestDemo(baseDir: string): Promise<null | { picked: string; candidates: string[] }> {
  const root = path.join(baseDir, '.vibecheck');
  let entries: any[] = [];
  try {
    const dirents = await fs.readdir(root, { withFileTypes: true });
    for (const d of dirents) {
      if (!d.isDirectory()) continue;
      if (!/^demo-/.test(d.name)) continue;
      const full = path.join(root, d.name);
      try {
        const st = await fs.stat(full);
        entries.push({ full, mtime: st.mtimeMs });
      } catch {}
    }
  } catch {
    return null;
  }
  if (!entries.length) return null;
  entries.sort((a, b) => b.mtime - a.mtime);
  const picked = entries[0].full;
  const candidates = entries.slice(0, 3).map((e) => e.full);
  return { picked, candidates };
}

