import { promises as fs } from 'node:fs';
import path from 'node:path';

let dotenvLoaded = false;
function tryLoadDotEnv() {
  if (dotenvLoaded) return;
  if (process.env.VIBECHECK_IGNORE_DOTENV === '1') { dotenvLoaded = true; return; }
  dotenvLoaded = true;
  const cwd = process.cwd();
  const envPath = path.join(cwd, '.env');
  try {
    const buf = require('node:fs').readFileSync(envPath, 'utf8');
    for (const line of buf.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!m) continue;
      const key = m[1];
      let val = m[2];
      val = val.replace(/^"|"$/g, '').replace(/^'|'$/g, '');
      if (!(key in process.env)) process.env[key] = val;
    }
  } catch {}
}

export function getOpenAIKey(): string {
  tryLoadDotEnv();
  const key = process.env.OPENAI_API_KEY || '';
  if (!key) throw new Error('OPENAI_API_KEY not set');
  return key;
}

export function getOpenAIModel(): string {
  tryLoadDotEnv();
  return process.env.OPENAI_MODEL || 'gpt-4o-mini';
}

export function getProviderName(): string | null {
  tryLoadDotEnv();
  const p = process.env.VIBECHECK_PROVIDER || '';
  return p ? p : null;
}

export type ProviderSource = 'query' | 'flag' | 'env' | 'process_env' | 'default';

export function resolveProviderName(explicit: string | null, sourceHint?: 'query' | 'flag'): { name: string | null; source: ProviderSource } {
  tryLoadDotEnv();
  if (explicit && explicit.trim()) {
    return { name: explicit.trim().toLowerCase(), source: sourceHint === 'query' ? 'query' : 'flag' };
  }
  const envName = getProviderName(); // loads from .env into process.env
  if (envName) return { name: envName.trim().toLowerCase(), source: 'env' };
  const proc = (process.env.VIBECHECK_PROVIDER || '').trim();
  if (proc) return { name: proc.toLowerCase(), source: 'process_env' };
  return { name: null, source: 'default' };
}

export function resolveProviderMode(explicit: string | null): string | null {
  tryLoadDotEnv();
  const raw = (explicit && explicit.trim())
    ? explicit.trim().toLowerCase()
    : (process.env.VIBECHECK_MODE || '').toLowerCase();
  const allowed = ['chat', 'plan', 'apply'];
  if (!raw) return null;
  if (allowed.includes(raw)) return raw;
  // Heuristic: extract the first allowed token from noisy strings like "apply  # or chat | apply"
  for (const t of allowed) {
    const re = new RegExp(`(^|[^a-z])${t}([^a-z]|$)`);
    if (re.test(raw)) return t;
  }
  return null;
}
