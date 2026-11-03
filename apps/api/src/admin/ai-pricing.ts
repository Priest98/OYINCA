/**
 * Estimated AI cost per call, from the token counts each provider reports
 * (AiCallLog.inputTokens / outputTokens) and a per-model price table.
 *
 * These are list prices in USD per 1M tokens, checked by hand (Gemini:
 * Google AI pricing, Oct 2026; Groq: public price list, Nov 2026). They are
 * an estimate: a provider's free tier, batch discounts or price changes are
 * not reflected. Override without a redeploy of code by setting
 * AI_MODEL_PRICES to JSON, e.g.
 *   {"gemini-flash-latest":{"input":0.75,"output":3.75}}
 * Keys match the logged model name exactly, then by prefix.
 */
export type ModelPrice = { input: number; output: number };

export const DEFAULT_MODEL_PRICES: Record<string, ModelPrice> = {
  'gemini-flash-latest': { input: 0.75, output: 3.75 },
  'gemini-flash-lite-latest': { input: 0.3, output: 2.5 },
  'qwen/qwen3.8-27b': { input: 0.8, output: 4.0 },
};

export const PRICES_AS_OF = 'Nov 2026';

let cached: { raw: string | undefined; table: Record<string, ModelPrice> } | null = null;

export function modelPrices(env: string | undefined = process.env.AI_MODEL_PRICES): Record<string, ModelPrice> {
  if (cached && cached.raw === env) return cached.table;
  let overrides: Record<string, ModelPrice> = {};
  if (env) {
    try {
      const parsed = JSON.parse(env);
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed as Record<string, any>)) {
          if (v && Number.isFinite(Number(v.input)) && Number.isFinite(Number(v.output))) overrides[k] = { input: Number(v.input), output: Number(v.output) };
        }
      }
    } catch {
      overrides = {};
    }
  }
  const table = { ...DEFAULT_MODEL_PRICES, ...overrides };
  cached = { raw: env, table };
  return table;
}

/** The price for a logged model name: exact match first, then the longest key it starts with. */
export function priceFor(model: string, table = modelPrices()): ModelPrice | null {
  if (table[model]) return table[model];
  const key = Object.keys(table).filter((k) => model.startsWith(k)).sort((a, b) => b.length - a.length)[0];
  return key ? table[key] : null;
}

/** Estimated USD cost of one call; null when the model has no known price. */
export function callCostUsd(model: string, inputTokens: number | null, outputTokens: number | null, table = modelPrices()): number | null {
  const price = priceFor(model, table);
  if (!price) return null;
  return ((inputTokens || 0) * price.input + (outputTokens || 0) * price.output) / 1_000_000;
}
