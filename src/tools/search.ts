import { execFile as _execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'path';
import { listFiles, readFile } from './fsTools';

const execFile = promisify(_execFile);

export interface SearchOptions {
  query: string;
  globs?: string[];
  maxResults?: number;
  cwd: string;
}

export interface SearchMatch { file: string; line: number; snippet: string }

export async function search(opts: SearchOptions): Promise<SearchMatch[]> {
  const { query, globs = ['**/*'], maxResults = 200, cwd } = opts;
  // Try ripgrep
  try {
    const args = ['-n', '--no-heading', '-H', query, ...globs];
    const { stdout } = await execFile('rg', args, { cwd });
    const lines = stdout.toString().split(/\r?\n/);
    const matches: SearchMatch[] = [];
    for (const l of lines) {
      if (!l) continue;
      const idx1 = l.indexOf(':');
      const idx2 = l.indexOf(':', idx1 + 1);
      if (idx1 === -1 || idx2 === -1) continue;
      const file = l.slice(0, idx1);
      const lineNo = parseInt(l.slice(idx1 + 1, idx2), 10) || 0;
      const snippet = l.slice(idx2 + 1);
      matches.push({ file, line: lineNo, snippet });
      if (matches.length >= maxResults) break;
    }
    return matches;
  } catch {
    // Fallback: naive search in text files
    const files = await listFiles(cwd);
    const out: SearchMatch[] = [];
    const re = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); // escape
    for (const f of files) {
      try {
        const text = await readFile(f);
        const rel = path.relative(cwd, f);
        const lines = text.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (re.test(lines[i])) {
            out.push({ file: rel, line: i + 1, snippet: lines[i] });
            if (out.length >= maxResults) return out;
          }
        }
      } catch {}
    }
    return out;
  }
}

