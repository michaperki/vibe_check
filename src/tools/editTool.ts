import { promises as fs } from 'fs';
import path from 'path';

export interface HunkLine {
  type: 'context' | 'add' | 'del';
  text: string;
}

export interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: HunkLine[];
  header?: string;
}

export interface FilePatch {
  oldPath: string; // may be /dev/null for new files
  newPath: string;
  hunks: Hunk[];
}

export interface ApplyOptions {
  cwd?: string;
  allowCreate?: boolean; // default false
}

export interface ApplyResult {
  applied: { path: string; hunks: number }[];
}

const HUNK_HEADER = /^@@\s+-([0-9]+)(?:,([0-9]+))?\s+\+([0-9]+)(?:,([0-9]+))?\s+@@/;

function parseFileHeaderPath(line: string): string {
  // line starts with '--- ' or '+++ '
  const rest = line.slice(4);
  // Path may be followed by a tab and timestamp; split by tab or space
  const tabSplit = rest.split('\t')[0];
  const spaceSplit = tabSplit.split(' ')[0];
  return spaceSplit.trim();
}

export function parseUnifiedDiff(patchText: string): FilePatch[] {
  const lines = patchText.replace(/\r\n/g, '\n').split('\n');
  const patches: FilePatch[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith('diff --git')) {
      // skip git header line
      i++;
      continue;
    }
    if (line.startsWith('--- ')) {
      const oldPath = parseFileHeaderPath(line);
      i++;
      if (i >= lines.length || !lines[i].startsWith('+++ ')) {
        throw new Error('Malformed patch: missing +++ after ---');
      }
      const newPath = parseFileHeaderPath(lines[i]);
      i++;

      const hunks: Hunk[] = [];
      while (i < lines.length && lines[i].startsWith('@@')) {
        const m = lines[i].match(HUNK_HEADER);
        if (!m) throw new Error('Malformed hunk header: ' + lines[i]);
        const oldStart = parseInt(m[1], 10);
        const oldLines = m[2] ? parseInt(m[2], 10) : 1;
        const newStart = parseInt(m[3], 10);
        const newLines = m[4] ? parseInt(m[4], 10) : 1;
        const header = lines[i];
        i++;

        const hunkLines: HunkLine[] = [];
        while (i < lines.length) {
          const l = lines[i];
          if (l.startsWith('@@')) break; // next hunk
          if (l.startsWith('--- ') || l.startsWith('diff --git') || l.startsWith('Index: ')) break; // next file or end
          if (l === '') break; // end of this hunk/file block
          const prefix = l[0];
          const body = l.slice(1);
          if (prefix === ' ') hunkLines.push({ type: 'context', text: body });
          else if (prefix === '+') hunkLines.push({ type: 'add', text: body });
          else if (prefix === '-') hunkLines.push({ type: 'del', text: body });
          else if (prefix === '\\') {
            // line like "\\ No newline at end of file" -> ignore for now
          } else {
            // Unknown line; stop hunk parsing
            break;
          }
          i++;
        }

        hunks.push({ oldStart, oldLines, newStart, newLines, lines: hunkLines, header });
      }

      patches.push({ oldPath, newPath, hunks });
      continue;
    }
    // skip lines that are not part of a patch (e.g., empty lines)
    i++;
  }

  return patches;
}

function normalizePath(p: string): string {
  if (p === '/dev/null') return p;
  // strip leading a/ or b/ if present
  return p.replace(/^a\//, '').replace(/^b\//, '');
}

function splitLinesPreserve(text: string): { lines: string[]; hadFinalNewline: boolean } {
  // Normalize to \n
  if (text.length === 0) return { lines: [], hadFinalNewline: false };
  const hasN = text.endsWith('\n');
  const norm = text.replace(/\r\n/g, '\n');
  const parts = norm.split('\n');
  if (hasN) parts.pop(); // last empty after trailing newline
  return { lines: parts, hadFinalNewline: hasN };
}

function joinLines(lines: string[], hadFinalNewline: boolean): string {
  const body = lines.join('\n');
  return hadFinalNewline || lines.length === 0 ? body + '\n' : body;
}

interface PlannedWrite { absPath: string; content: string; hunks: number }

async function computeWrites(patchText: string, options: ApplyOptions = {}): Promise<{ writes: PlannedWrite[]; cwd: string }> {
  const cwd = options.cwd ?? process.cwd();
  const allowCreate = options.allowCreate === true;
  const patches = parseUnifiedDiff(patchText);

  // Compute all file edits first to keep operation deterministic (all-or-nothing).
  const pendingWrites: PlannedWrite[] = [];

  for (const fp of patches) {
    const oldP = normalizePath(fp.oldPath);
    const newP = normalizePath(fp.newPath);
    const targetRel = oldP === '/dev/null' ? newP : newP; // prefer new path
    const abs = path.resolve(cwd, targetRel);

    let baseText = '';
    let exists = true;
    try {
      baseText = await fs.readFile(abs, 'utf8');
    } catch (err: any) {
      exists = false;
      if (oldP !== '/dev/null') {
        throw new Error(`Target file missing: ${targetRel}`);
      }
    }

    if (!exists && oldP === '/dev/null') {
      if (!allowCreate) {
        throw new Error(`Creation not allowed for ${targetRel}`);
      }
      baseText = '';
    }

    const { lines: origLines, hadFinalNewline } = splitLinesPreserve(baseText);
    let lines = origLines.slice();
    let delta = 0;

    for (let hi = 0; hi < fp.hunks.length; hi++) {
      const h = fp.hunks[hi];
      const oldOps = h.lines.filter((l) => l.type === 'context' || l.type === 'del');
      const newOps = h.lines.filter((l) => l.type === 'context' || l.type === 'add');
      const oldSeq = oldOps.map((l) => l.text);
      const newSeq = newOps.map((l) => l.text);

      const start = (h.oldStart > 0 ? h.oldStart - 1 : 0) + delta;

      if (start < 0 || start > lines.length) {
        throw new Error(`Hunk ${hi} start out of bounds for ${targetRel}`);
      }

      // Validate old sequence length matches header where possible
      if (h.oldLines !== oldSeq.length) {
        throw new Error(`Hunk ${hi} old line count mismatch in ${targetRel}`);
      }
      if (h.newLines !== newSeq.length) {
        throw new Error(`Hunk ${hi} new line count mismatch in ${targetRel}`);
      }

      const currentSlice = lines.slice(start, start + oldSeq.length);
      const identical =
        currentSlice.length === oldSeq.length && currentSlice.every((v, idx) => v === oldSeq[idx]);
      if (!identical) {
        throw new Error(`Hunk ${hi} does not match file context for ${targetRel}`);
      }

      // Replace slice
      lines.splice(start, oldSeq.length, ...newSeq);
      delta += newSeq.length - oldSeq.length;
    }

    const newText = joinLines(lines, hadFinalNewline || lines.length > 0);
    pendingWrites.push({ absPath: abs, content: newText, hunks: fp.hunks.length });
  }
  return { writes: pendingWrites, cwd };
}

export async function planUnifiedDiff(patchText: string, options: ApplyOptions = {}): Promise<{ applied: { path: string; hunks: number }[] }> {
  const { writes, cwd } = await computeWrites(patchText, options);
  return { applied: writes.map(w => ({ path: path.relative(cwd, w.absPath), hunks: w.hunks })) };
}

export async function applyUnifiedDiff(patchText: string, options: ApplyOptions = {}): Promise<ApplyResult> {
  const { writes, cwd } = await computeWrites(patchText, options);
  // Write out
  for (const w of writes) {
    await fs.mkdir(path.dirname(w.absPath), { recursive: true });
    await fs.writeFile(w.absPath, w.content, 'utf8');
  }

  return { applied: writes.map((w) => ({ path: path.relative(cwd, w.absPath), hunks: w.hunks })) };
}
