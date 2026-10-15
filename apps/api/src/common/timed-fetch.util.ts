/**
 * fetch with an upper bound, for read-only or idempotent provider calls
 * (OAuth token exchange, profile reads, metrics, billing API). A hung request
 * otherwise runs until the serverless function itself is killed.
 * Calls that make a post go live use publishingFetch (queue/publishing.service.ts)
 * instead, because a timeout there means "outcome unknown", not "retry".
 */
export const PROVIDER_CALL_TIMEOUT_MS = 15_000;

export function timedFetch(url: string | URL, init: RequestInit = {}, ms = PROVIDER_CALL_TIMEOUT_MS): Promise<Response> {
  return fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(ms) });
}
