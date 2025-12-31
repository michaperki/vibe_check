import { promises as fs } from 'fs';
import path from 'path';

export async function listFiles(dir: string, opts?: { ignore?: string[] }) {
  const ignore = new Set(opts?.ignore ?? ['node_modules', '.git', 'dist', '.vibecheck']);
  async function walk(d: string): Promise<string[]> {
    const out: string[] = [];
    const entries = await fs.readdir(d, { withFileTypes: true });
    for (const ent of entries) {
      if (ignore.has(ent.name)) continue;
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) {
        out.push(...(await walk(full)));
      } else if (ent.isFile()) {
        out.push(full);
      }
    }
    return out;
  }
  return walk(dir);
}

export async function readFile(filePath: string): Promise<string> {
  return fs.readFile(filePath, 'utf8');
}

export async function writeFile(filePath: string, contents: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, contents, 'utf8');
}

export async function searchText(
  root: string,
  pattern: RegExp,
  opts?: { files?: string[] }
): Promise<{ file: string; line: number; match: string }[]> {
  const files = opts?.files ?? (await listFiles(root));
  const hits: { file: string; line: number; match: string }[] = [];
  for (const f of files) {
    try {
      const text = await fs.readFile(f, 'utf8');
      const lines = text.split(/\r?\n/);
      lines.forEach((lineText, i) => {
        if (pattern.test(lineText)) {
          hits.push({ file: path.relative(root, f), line: i + 1, match: lineText });
        }
      });
    } catch {
      // ignore binary/unreadable
    }
  }
  return hits;
}

