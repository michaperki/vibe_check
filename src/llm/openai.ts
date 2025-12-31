import { getOpenAIKey } from '../lib/config';

export type LLMReply = { text: string; usage?: any; raw?: any };

export async function callOpenAI(opts: {
  model: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<LLMReply> {
  const { model, messages, temperature = 0.2, maxTokens = 512, timeoutMs = 30000 } = opts;
  const key = getOpenAIKey();

  const controller = new AbortController();
  const to = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'authorization': `Bearer ${key}`,
      },
      body: JSON.stringify({
        model,
        messages,
        temperature,
        max_tokens: maxTokens,
      }),
      signal: controller.signal,
    } as any);
    if (!r.ok) {
      const body = await r.text().catch(() => '');
      throw new Error(`OpenAI HTTP ${r.status}: ${body.slice(0, 500)}`);
    }
    const json: any = await r.json();
    const text: string = json?.choices?.[0]?.message?.content ?? '';
    const usage = json?.usage;
    return { text, usage, raw: json };
  } finally {
    clearTimeout(to);
  }
}

