import { AiProviderRequestError } from '../interfaces/ai-provider.interface';

/**
 * Deterministic classification of an AI provider failure. Drives retry
 * policy (transient vs permanent) and the user-facing message, and is
 * recorded with the failure so it stays diagnosable after log retention.
 */
export type AiFailureCategory =
  | 'auth'               // invalid / revoked credentials
  | 'quota'              // billing or quota exhausted
  | 'rate_limit'         // throttled; retry after backoff
  | 'timeout'            // request deadline exceeded
  | 'provider_unavailable' // 5xx / overloaded / network
  | 'unsupported_model'  // model id not available to this key
  | 'invalid_media'      // the provider rejected the media input
  | 'invalid_output'     // empty, truncated or unparseable output
  | 'not_configured'     // no usable provider for this request
  | 'internal';          // anything else

export interface AiFailure {
  provider: string;
  model?: string;
  category: AiFailureCategory;
  httpStatus?: number;
  code?: string;
  /** Sanitized, truncated provider message. Never contains credentials. */
  message: string;
}

const TRANSIENT: ReadonlySet<AiFailureCategory> = new Set([
  'rate_limit', 'timeout', 'provider_unavailable', 'invalid_output', 'internal',
]);

export function isTransientAiFailure(category: AiFailureCategory): boolean {
  return TRANSIENT.has(category);
}

export function sanitizeProviderMessage(raw: string): string {
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/(api[_-]?key|key|token|secret)\s*[=:]\s*[^\s,}&]+/gi, '$1=[REDACTED]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]')
    .replace(/https?:\/\/[^\s"']+/g, '[url]')
    .slice(0, 300);
}

export function classifyAiError(error: unknown): { category: AiFailureCategory; httpStatus?: number; code?: string; message: string } {
  const typed = error instanceof AiProviderRequestError ? error : null;
  const anyErr = error as any;
  const httpStatus: number | undefined =
    typed?.details.httpStatus ?? (typeof anyErr?.status === 'number' ? anyErr.status : undefined);
  const code: string | undefined = typed?.details.code ?? (typeof anyErr?.code === 'string' ? anyErr.code : undefined);
  const raw = error instanceof Error ? error.message : String(error ?? 'Unknown provider failure');
  const message = sanitizeProviderMessage(raw);
  const text = `${code ?? ''} ${raw}`.toLowerCase();

  let category: AiFailureCategory = 'internal';
  if (typed?.details.timeout || /timed out|timeout|deadline|aborterror|aborted/.test(text)) category = 'timeout';
  else if (httpStatus === 401 || httpStatus === 403 || /api key not valid|invalid api key|permission_denied|unauthenticated|invalid_api_key/.test(text)) category = 'auth';
  else if (/quota|billing|insufficient|exceeded your current|resource_exhausted.*(day|month)|free tier/.test(text) && !/rate limit|per minute|rpm/.test(text)) category = 'quota';
  else if (httpStatus === 429 || /rate limit|resource_exhausted|too many requests/.test(text)) category = 'rate_limit';
  else if (httpStatus === 404 || /model_not_found|not found for api version|is not found|unsupported model|does not exist/.test(text)) category = 'unsupported_model';
  else if (/empty response|max_tokens|finish(ed)? ?reason|safety|recitation|invalid structured response|unparseable/.test(text)) category = 'invalid_output';
  else if (/exceeds|too large|unsupported (mime|media|file)|invalid (argument|media)|could not be loaded|request payload size/.test(text) || httpStatus === 400 || httpStatus === 413 || httpStatus === 415) category = 'invalid_media';
  else if ((httpStatus && httpStatus >= 500) || /unavailable|overloaded|econnreset|enotfound|fetch failed|socket/.test(text)) category = 'provider_unavailable';
  return { category, httpStatus, code, message };
}
