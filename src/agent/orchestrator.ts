export type Intent = 'answer_only' | 'single_op' | 'multi_step';

export function classifyIntent(text: string): Intent {
  const t = (text || '').trim();
  const lower = t.toLowerCase();
  const hasAction = /(create|implement|edit|apply|patch|run|build|test|refactor)/.test(lower);
  const mentionsSingle = /(read|list|search)/.test(lower);
  if (t.endsWith('?') && !hasAction) return 'answer_only';
  if (mentionsSingle) return 'single_op';
  return 'multi_step';
}

