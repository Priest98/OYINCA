import { HttpException, HttpStatus } from '@nestjs/common';
import { AiFailure, AiFailureCategory, isTransientAiFailure } from '../ai-layer/util/classify-ai-error';

/**
 * A media-analysis failure with a classified cause. The pipeline stores the
 * user-facing message (plus a short, credential-free provider reference) on
 * MediaAsset.lastErrorMessage, so every failure stays diagnosable after the
 * one-hour runtime-log retention, and decides from the category whether an
 * automatic retry can help.
 */
export class MediaAnalysisError extends HttpException {
  readonly category: AiFailureCategory;
  readonly autoRetry: boolean;
  readonly reference: string | null;

  constructor(category: AiFailureCategory, failures: AiFailure[] = []) {
    // Surfaced unchanged when an HTTP request (e.g. the carousel composer)
    // triggers analysis directly.
    super(describeMediaFailure(category), category === 'invalid_media' ? HttpStatus.UNPROCESSABLE_ENTITY : HttpStatus.SERVICE_UNAVAILABLE);
    this.name = 'MediaAnalysisError';
    this.category = category;
    this.autoRetry = isTransientAiFailure(category);
    this.reference = failureReference(failures);
  }
}

export function describeMediaFailure(category: AiFailureCategory): string {
  switch (category) {
    case 'rate_limit':
    case 'provider_unavailable':
    case 'timeout':
      return 'Oyinca is busy right now. It will try again by itself, or you can try again now.';
    case 'invalid_output':
    case 'internal':
      return 'Oyinca couldn’t write this caption. It will try again by itself, or you can try again now.';
    case 'quota':
      return 'Oyinca can’t write captions right now. Try again in a few hours.';
    case 'auth':
      return 'Oyinca can’t write captions right now. Your file is saved. Try again later, or ask Kayo for help.';
    case 'unsupported_model':
      return 'Oyinca can’t write captions right now. Your file is saved. Try again later, or ask Kayo for help.';
    case 'invalid_media':
      return 'Oyinca couldn’t read this video. Save it again as an MP4 and upload it again.';
    case 'not_configured':
      return 'Oyinca can’t write captions right now. Your file is saved. Try again later, or ask Kayo for help.';
  }
}

/** Picks the most informative category across providers that were tried. */
export function primaryCategory(failures: AiFailure[]): AiFailureCategory {
  const order: AiFailureCategory[] = [
    'auth', 'quota', 'unsupported_model', 'invalid_media', 'rate_limit',
    'provider_unavailable', 'timeout', 'invalid_output', 'internal', 'not_configured',
  ];
  for (const category of order) if (failures.some((f) => f.category === category)) return category;
  return 'internal';
}

/** "gemini/gemini-flash-latest 503 UNAVAILABLE" — never includes credentials or URLs. */
export function failureReference(failures: AiFailure[]): string | null {
  const last = failures[failures.length - 1];
  if (!last) return null;
  return [`${last.provider}${last.model ? `/${last.model}` : ''}`, last.httpStatus, last.code]
    .filter((part) => part !== undefined && part !== null && part !== '')
    .join(' ')
    .replace(/[^\w ./:-]/g, '')
    .slice(0, 120);
}

/** User message stored on the asset, with the provider reference for support. */
export function storedFailureMessage(error: unknown): string {
  if (error instanceof MediaAnalysisError) {
    return error.reference ? `${error.message} (ref: ${error.reference})` : error.message;
  }
  const message = (error as any)?.message;
  return typeof message === 'string' && message ? message.slice(0, 500) : 'Media processing failed.';
}

/**
 * Next automatic attempt for a failed asset, or null when only a person can
 * fix the cause. Backoff grows with the attempt number (2 min, then 10 min).
 */
export function nextAutomaticAttempt(error: unknown, attempt: number, now = Date.now()): Date | null {
  if (attempt >= 3) return null;
  if (error instanceof MediaAnalysisError && !error.autoRetry) return null;
  const delayMs = attempt <= 1 ? 2 * 60_000 : 10 * 60_000;
  return new Date(now + delayMs);
}
