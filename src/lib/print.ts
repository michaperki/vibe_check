export function sanitize(text: any): string {
  const s = String(text ?? '');
  // Replace control characters and newlines with single spaces and collapse repeats
  return s.replace(/[\r\n\t\v\f\x00-\x1F\x7F]+/g, ' ').trim();
}

export function formatCmdArgs(cmd?: string, args?: any[]): string {
  const c = sanitize(cmd || '');
  const a = Array.isArray(args) ? args.map((x) => sanitize(JSON.stringify(x))).join(' ') : '';
  return `${c}${a ? ' ' + a : ''}`.trim();
}
