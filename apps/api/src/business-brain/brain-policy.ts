export const BRAIN_HIGH_CONFIDENCE = 0.82;
export const BRAIN_MEDIUM_CONFIDENCE = 0.62;
export const BRAIN_MIN_EVIDENCE = 3;

export function clampConfidence(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

export function evidenceConfidence(support: number, contradiction: number): number {
  return clampConfidence(0.45 + Math.min(0.45, Math.max(0, support) * 0.08) - Math.min(0.35, Math.max(0, contradiction) * 0.08));
}

export function decayConfidence(confidence: number, observed: Date, now = new Date()): number {
  const ageMs = Math.max(0, now.getTime() - observed.getTime());
  return Number((clampConfidence(confidence) * Math.pow(0.5, ageMs / (180 * 86400000))).toFixed(3));
}

export function autonomyAction(input: { confidence: number; policy: 'pass' | 'review' | 'block'; repetitionRisk: number; semanticRequired?: boolean }) {
  if (input.policy === 'block' || input.repetitionRisk >= 90) return 'escalate' as const;
  if (input.confidence < BRAIN_MEDIUM_CONFIDENCE) return 'regenerate' as const;
  if (input.confidence < BRAIN_HIGH_CONFIDENCE || input.semanticRequired) return 'request_approval' as const;
  return 'accept' as const;
}

export function describeContentDifferences(type: string, before: unknown, after: unknown): string[] {
  if (typeof before !== 'string' || typeof after !== 'string') return [];
  const changes: string[] = [];
  if (after.length < before.length * 0.75) changes.push('shortened');
  if (after.length > before.length * 1.33) changes.push('lengthened');
  if (/\p{Extended_Pictographic}/u.test(before) && !/\p{Extended_Pictographic}/u.test(after)) changes.push('removed_emojis');
  if (!/\p{Extended_Pictographic}/u.test(before) && /\p{Extended_Pictographic}/u.test(after)) changes.push('added_emojis');
  if (/\b(shop|buy|order|click|sign up)\b/i.test(before) && !/\b(shop|buy|order|click|sign up)\b/i.test(after)) changes.push('softened_promotion');
  if (!/\b(shop|buy|order|click|sign up)\b/i.test(before) && /\b(shop|buy|order|click|sign up)\b/i.test(after)) changes.push('intensified_promotion');
  if (type === 'CAPTION_EDITED' && before.trim() !== after.trim()) changes.push('rewritten');
  return changes;
}

/**
 * Pulls the JSON object out of a model reply. Some models (e.g. Groq's qwen3)
 * prefix a <think> block or a sentence, or wrap the object in code fences;
 * the object itself is still valid and should not be discarded for that.
 */
export function extractJsonObject(raw: string): string | null {
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```(?:json)?/gi, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  return start >= 0 && end > start ? cleaned.slice(start, end + 1) : null;
}

/**
 * Accepts the confidence shapes models actually return: 0.82, "0.82" or an
 * explicit percentage "82%". A bare number above 1 is ambiguous and stays
 * invalid. Missing confidence becomes a conservative 0.5, which keeps the
 * post behind human approval.
 */
export function normalizeConfidence(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return 0.5;
  if (typeof value === 'string') {
    const text = value.trim();
    const percent = /%$/.test(text);
    const n = Number(text.replace(/%$/, ''));
    if (!Number.isFinite(n) || n < 0) return null;
    if (percent) return n <= 100 ? n / 100 : null;
    return n <= 1 ? n : null;
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) return null;
  return value;
}
