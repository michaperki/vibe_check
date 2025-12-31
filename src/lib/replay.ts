export interface ReplayFilterOptions {
  since?: number; // epoch ms
  runIdPrefix?: string;
  runsLimit?: number;
}

export function filterEvents(events: any[], opts: ReplayFilterOptions): any[] {
  let out = events.slice();
  if (opts.since) out = out.filter((e) => Date.parse(e.time || 0) >= opts.since!);
  if (opts.runIdPrefix) {
    const starts: number[] = [];
    for (let i = 0; i < out.length; i++) {
      const e = out[i];
      if (e.type === 'tool_start' && (e.data?.runId || '').startsWith(opts.runIdPrefix)) starts.push(i);
    }
    const segments: any[] = [];
    for (let si = 0; si < starts.length; si++) {
      const start = starts[si];
      const end = si + 1 < starts.length ? starts[si + 1] : out.length;
      segments.push(...out.slice(start, end));
    }
    out = segments;
  }
  if (opts.runsLimit && opts.runsLimit > 0) {
    const starts = out.map((e, i) => (e.type === 'tool_start' ? i : -1)).filter((i) => i >= 0);
    const selected = starts.slice(-opts.runsLimit);
    const startIdx = selected.length ? selected[0] : 0;
    out = out.slice(startIdx);
  }
  return out;
}
