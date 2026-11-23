import { AiFailure, classifyAiError } from './util/classify-ai-error';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AiChatMessage, AiProviderAdapter, AiProviderRequestError } from './interfaces/ai-provider.interface';
import { ApiKeyManagerService } from './key-manager/api-key-manager.service';
import { GroqProvider } from './providers/groq.provider';
import { GeminiProvider } from './providers/gemini.provider';

export interface AiGatewayRequest {
  messages: AiChatMessage[];
  maxTokens: number;
  /** Short human-readable label for logs, e.g. "caption generation". */
  label: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Semantic validation belongs to the caller; rejection advances providers. */
  validate?: (text: string) => boolean;
  /**
   * Optional sink for classified, sanitized provider failures. generate()
   * still returns null when every provider fails; callers that must record
   * why (e.g. the media pipeline) pass an array and read it afterwards.
   */
  failures?: AiFailure[];
  /** Brand the call is for, when known; attributes AI cost per customer. */
  brandId?: string;
  /** Needs live web search. Routed only to a provider that supports it; fails (null) otherwise. */
  grounded?: boolean;
}

export interface AiGatewayResult {
  text: string;
  provider: string;
  keyLabel?: string;
  elapsedMs: number;
  /** Real token count reported by the provider, when it reported one — see AiCompletionResult.tokensUsed. */
  tokensUsed?: number;
  model?: string;
  estimatedCostUsd?: number;
  sources?: { uri: string; title: string }[];
  searchQueries?: string[];
}

const DEFAULT_TIMEOUT_MS = 10_000;
// A single multi-key provider (Groq) is capped at this many key attempts
// per request so a provider with many benched keys can't turn one AI call
// into a long serial chain of failures before falling through to the next
// provider -- 3 covers "one bad key" without meaningfully delaying the
// pipeline's overall budget.
const configuredAttempts = Number(process.env.AI_MAX_KEY_ATTEMPTS_PER_PROVIDER || 1);
const MAX_KEY_ATTEMPTS_PER_PROVIDER = Number.isFinite(configuredAttempts)
  ? Math.max(1, Math.min(3, Math.floor(configuredAttempts))) : 1;
/** Failures that belong to one key (spent, throttled, revoked, not allowed), so another key can succeed. */
const isKeyScoped = (message: string, status?: number) =>
  status === 401 || status === 403 || status === 429 ||
  /api.?key|API_KEY_INVALID|PERMISSION_DENIED|permission|unauthori[sz]ed|forbidden|billing|quota|RESOURCE_EXHAUSTED|rate.?limit|too many requests/i.test(message);

/**
 * The single entry point every AI request in the application goes
 * through. Owns: which providers exist and in what priority order,
 * resolving a key via ApiKeyManagerService for multi-key providers,
 * per-call timeouts, retrying across keys/providers on failure, and
 * structured logging of every stage. AiService (the Oyinca-facing
 * façade) and anything else that needs an AI completion call this and
 * this alone -- nothing downstream ever talks to fetch()/an SDK directly.
 *
 * Provider order is configurable via AI_PROVIDER_ORDER (comma-separated,
 * e.g. "groq,gemini,openai") and defaults to "groq,gemini" -- Groq first
 * because its free tier (14,400 req/day) dwarfs Gemini's (20 req/day/model)
 * at this app's actual volumes, confirmed via production 429s earlier in
 * this project. Adding a new provider is: write an adapter implementing
 * AiProviderAdapter, register it in `this.providers` below, and optionally
 * add it to AI_PROVIDER_ORDER -- no changes anywhere else in the app.
 */
@Injectable()
export class AiGatewayService {
  private readonly logger = new Logger(AiGatewayService.name);
  private readonly providers: Record<string, AiProviderAdapter>;

  constructor(
    private keyManager: ApiKeyManagerService,
    groqProvider: GroqProvider,
    geminiProvider: GeminiProvider,
    @Optional() private readonly prisma?: PrismaService,
  ) {
    this.providers = {
      groq: groqProvider,
      gemini: geminiProvider,
    };
  }

  /**
   * One AiCallLog row per provider attempt, for the admin cost and failure
   * views. Fire-and-forget: logging must never slow down or fail an AI call.
   * Never stores prompts or completions.
   */
  private recordCall(entry: {
    provider: string; model?: string; keyLabel?: string; operation: string; ok: boolean; durationMs: number; brandId?: string;
    error?: unknown; result?: { tokensUsed?: number; inputTokens?: number; outputTokens?: number };
  }): void {
    if (!this.prisma?.aiCallLog) return;
    const classified = entry.error ? classifyAiError(entry.error) : null;
    const int = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);
    void this.prisma.aiCallLog.create({
      data: {
        provider: entry.provider, model: entry.model ?? null, keyLabel: entry.keyLabel ?? null, operation: entry.operation.slice(0, 80),
        ok: entry.ok, errorCategory: classified?.category ?? null, httpStatus: int(classified?.httpStatus),
        inputTokens: int(entry.result?.inputTokens), outputTokens: int(entry.result?.outputTokens), totalTokens: int(entry.result?.tokensUsed),
        durationMs: Math.max(0, Math.round(entry.durationMs)), brandId: entry.brandId ?? null,
      },
    }).catch(() => {});
  }

  private providerOrder(): string[] {
    const configured = (process.env.AI_PROVIDER_ORDER || 'groq,gemini')
      .split(',')
      .map((p) => p.trim().toLowerCase())
      .filter(Boolean);
    return configured.filter((p) => this.providers[p]);
  }

  private logProviderFailure(
    label: string,
    provider: AiProviderAdapter,
    error: unknown,
    durationMs: number,
    keyLabel?: string,
    failures?: AiFailure[],
  ): void {
    const classified = classifyAiError(error);
    failures?.push({ provider: provider.name, model: provider.model, category: classified.category, httpStatus: classified.httpStatus, code: classified.code, message: classified.message });
    const typed = error instanceof AiProviderRequestError ? error : null;
    const rawMessage = error instanceof Error ? error.message : 'Unknown provider failure';
    const message = rawMessage
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
      .replace(/(api[_-]?key|token|secret)\s*[=:]\s*[^\s,}]+/gi, '$1=[REDACTED]')
      .slice(0, 500);
    this.logger.warn(JSON.stringify({
      event: 'ai_provider_request',
      operation: label,
      provider: provider.name,
      model: provider.model,
      status: 'failed',
      httpStatus: typed?.details.httpStatus,
      errorCode: typed?.details.code,
      errorType: typed?.details.type || (error instanceof Error ? error.name : 'unknown'),
      category: classified.category,
      message,
      requestId: typed?.details.requestId,
      retryAfter: typed?.details.retryAfter,
      timeout: typed?.details.timeout || /timed out|abort/i.test(message),
      durationMs,
      keyLabel,
    }));
  }

  /**
   * Runs one AI request through the provider chain. Returns null (never
   * throws) once every provider/key combination has been exhausted, so
   * callers can fall through to their own static fallback exactly as
   * before -- this preserves the existing "AI is best-effort, the app
   * always has a deterministic backstop" behavior end to end.
   */
  async generate(req: AiGatewayRequest): Promise<AiGatewayResult | null> {
    const start = Date.now();
    const timeoutMs = req.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.logger.log(`[${req.label}] request received`);

    for (const providerName of this.providerOrder()) {
      req.signal?.throwIfAborted();
      // Video needs Gemini (only its adapter uploads video). Images can go to
      // either: Groq's qwen/qwen3.8-27b accepts up to 3 images per request.
      const needsVideo = req.messages.some((message) => Array.isArray(message.content) && message.content.some((part) => part.type === 'video_url'));
      if (needsVideo && providerName !== 'gemini') continue;
      const provider = this.providers[providerName];
      if (req.grounded && !provider.supportsGrounding) continue;
      if (!provider.isConfigured()) {
        req.failures?.push({ provider: providerName, model: provider.model, category: 'not_configured', message: `${providerName} is not configured.` });
        continue;
      }

      this.logger.log(`[${req.label}] provider selected: ${providerName}`);

      if (provider.supportsMultipleKeys) {
        const result = await this.tryMultiKeyProvider(provider, providerName, req, timeoutMs);
        if (result) {
          if (req.validate && !req.validate(result.text)) {
            this.logProviderFailure(req.label, provider, new Error('Provider returned an invalid structured response.'), Date.now() - start, result.keyLabel, req.failures);
            continue;
          }
          this.logger.log(JSON.stringify({
            event: 'ai_provider_request', operation: req.label, provider: providerName,
            model: provider.model, status: 'success', durationMs: Date.now() - start,
            keyLabel: result.keyLabel,
          }));
          return { ...result, model: provider.model, estimatedCostUsd: this.estimateCost(providerName, result.tokensUsed), elapsedMs: Date.now() - start };
        }
        continue;
      }

      const attemptStart = Date.now();
      try {
        const result = await provider.complete(req.messages, { maxTokens: req.maxTokens, timeoutMs, signal: req.signal });
        this.recordCall({ provider: providerName, model: result.model ?? provider.model, operation: req.label, ok: true, durationMs: Date.now() - attemptStart, brandId: req.brandId, result });
        if (req.validate && !req.validate(result.text)) throw new Error('Provider returned an invalid structured response.');
        this.logger.log(JSON.stringify({
          event: 'ai_provider_request', operation: req.label, provider: providerName,
          model: result.model ?? provider.model, status: 'success', durationMs: Date.now() - attemptStart,
        }));
        return { text: result.text, provider: providerName, model: result.model ?? provider.model, estimatedCostUsd: this.estimateCost(providerName, result.tokensUsed), elapsedMs: Date.now() - start, tokensUsed: result.tokensUsed };
      } catch (error: any) {
        if (!/invalid structured response/.test(String(error?.message))) {
          this.recordCall({ provider: providerName, model: provider.model, operation: req.label, ok: false, durationMs: Date.now() - attemptStart, brandId: req.brandId, error });
        }
        this.logProviderFailure(req.label, provider, error, Date.now() - attemptStart, undefined, req.failures);
      }
    }

    if (req.failures && req.failures.length === 0) {
      req.failures.push({ provider: 'none', category: 'not_configured', message: 'No configured provider supports this request.' });
    }
    this.logger.warn(JSON.stringify({
      event: 'ai_gateway_request', operation: req.label,
      status: 'all_providers_failed', durationMs: Date.now() - start,
      categories: req.failures?.map((f) => `${f.provider}:${f.category}`),
    }));
    return null;
  }

  private estimateCost(provider: string, tokensUsed?: number): number | undefined {
    if (tokensUsed == null) return undefined;
    const configured = Number(process.env[`AI_ESTIMATED_COST_PER_MILLION_TOKENS_${provider.toUpperCase()}`]);
    if (!Number.isFinite(configured) || configured < 0) return undefined;
    return Number(((tokensUsed / 1_000_000) * configured).toFixed(8));
  }

  private async tryMultiKeyProvider(
    provider: AiProviderAdapter,
    providerName: string,
    req: AiGatewayRequest,
    timeoutMs: number,
  ): Promise<{ text: string; provider: string; keyLabel: string; tokensUsed?: number; sources?: { uri: string; title: string }[]; searchQueries?: string[] } | null> {
    // Silent failover: a key that's spent, rate limited, revoked or not
    // allowed fails fast, so every other key is tried before anything is
    // reported. Slower failures (timeouts, overloaded model) get
    // MAX_KEY_ATTEMPTS_PER_PROVIDER + 1 tries within the time budget. A
    // failure only reaches the caller if no key worked.
    const discovered = typeof this.keyManager.discoverKeys === 'function' ? this.keyManager.discoverKeys(providerName).length : MAX_KEY_ATTEMPTS_PER_PROVIDER;
    const keyCount = Math.max(1, Math.min(10, discovered));
    const triedKeys = new Set<string>();
    const pending: NonNullable<AiGatewayRequest['failures']> = [];
    const started = Date.now();
    let slowFailures = 0;
    for (let attempt = 0; attempt < keyCount; attempt++) {
      const key = await this.keyManager.getNextKey(providerName);
      if (!key) break; // provider claims configured but no usable key found
      if (triedKeys.has(key.label)) break; // every usable key already tried
      triedKeys.add(key.label);

      this.logger.log(`[${req.label}] api key selected: ${key.label} (attempt ${attempt + 1}/${keyCount})`);
      const attemptStart = Date.now();
      try {
        req.signal?.throwIfAborted();
        const result = await provider.complete(req.messages, { maxTokens: req.maxTokens, timeoutMs, signal: req.signal, grounded: req.grounded }, key.value);
        this.logger.log(`[${req.label}] response received from ${providerName}:${key.label} in ${Date.now() - attemptStart}ms`);
        this.keyManager.reportSuccess(providerName, key.label);
        this.recordCall({ provider: providerName, model: result.model ?? provider.model, keyLabel: key.label, operation: req.label, ok: true, durationMs: Date.now() - attemptStart, brandId: req.brandId, result });
        return { text: result.text, provider: providerName, keyLabel: key.label, tokensUsed: result.tokensUsed, sources: result.sources, searchQueries: result.searchQueries };
      } catch (error: any) {
        if (req.signal?.aborted) throw error;
        const message = error?.message || `Unknown ${providerName} error`;
        const status = error instanceof AiProviderRequestError ? error.details.httpStatus : undefined;
        this.keyManager.reportFailure(providerName, key.label, message);
        this.recordCall({ provider: providerName, model: provider.model, keyLabel: key.label, operation: req.label, ok: false, durationMs: Date.now() - attemptStart, brandId: req.brandId, error });
        this.logProviderFailure(req.label, provider, error, Date.now() - attemptStart, key.label, pending);
        // A missing model, or a request the API rejects as malformed, fails
        // the same way on every key: move on to the next provider instead.
        if (error instanceof AiProviderRequestError && error.details.code === 'model_not_found') break;
        if (status === 400 && !isKeyScoped(message, status)) break;
        if (!isKeyScoped(message, status)) {
          slowFailures++;
          const budgetLeft = timeoutMs - (Date.now() - started);
          if (slowFailures > MAX_KEY_ATTEMPTS_PER_PROVIDER || budgetLeft < 5_000) break;
        }
        this.logger.log(`[${req.label}] ${key.label} unavailable; trying the next ${providerName} key`);
      }
    }
    req.failures?.push(...pending);
    return null;
  }
}
