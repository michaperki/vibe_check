import { promises as fs } from 'node:fs';

export interface ReadOptions {
  path: string;
  startLine?: number; // 1-based
  maxLines?: number;
  maxBytes?: number;
}

export interface ReadResult {
  content: string;
  truncated: boolean;
}

export async function readRange(opts: ReadOptions): Promise<ReadResult> {
  const { path, startLine = 1, maxLines = 200, maxBytes = 200 * 1024 } = opts as any;
  const text = await fs.readFile(path, 'utf8');
  let truncated = false;
  let body = text;
  if (body.length > maxBytes) {
    body = body.slice(0, maxBytes);
    truncated = true;
  }
  const lines = body.split(/\r?\n/);
  const startIdx = Math.max(0, startLine - 1);
  const selected = lines.slice(startIdx, startIdx + maxLines).join('\n');
  if (!truncated && (startIdx + maxLines) * 2 < lines.length) truncated = true; // crude signal
  return { content: selected, truncated };
}

