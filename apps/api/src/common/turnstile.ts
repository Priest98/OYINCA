import { BadRequestException, Logger } from '@nestjs/common';

/**
 * Server-side check of a Cloudflare Turnstile token (bot protection on
 * public forms, OWASP A06). Enforced only when TURNSTILE_SECRET_KEY is set,
 * so the form keeps working until the keys are configured.
 *
 * - Missing or rejected token: 400, the person is asked to try again.
 * - Cloudflare unreachable: allowed through with a warning. The per-IP rate
 *   limit still applies, and an outage at Cloudflare shouldn't turn real
 *   applicants away.
 */
const logger = new Logger('Turnstile');
const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export type TurnstileResult = { ok: true; skipped?: boolean; degraded?: boolean };

export async function verifyTurnstile(
  token: string | undefined,
  remoteIp: string | undefined,
  opts: { secret?: string; fetchImpl?: typeof fetch; expectedAction?: string } = {},
): Promise<TurnstileResult> {
  const secret = opts.secret ?? process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return { ok: true, skipped: true };
  if (!token || typeof token !== 'string' || token.length > 2048) {
    throw new BadRequestException({ code: 'BOT_CHECK_REQUIRED', message: 'Please complete the quick check, then send again.' });
  }

  const body = new URLSearchParams({ secret, response: token });
  if (remoteIp) body.set('remoteip', remoteIp);
  let data: { success?: boolean; 'error-codes'?: string[]; action?: string; hostname?: string };
  try {
    const res = await (opts.fetchImpl ?? fetch)(VERIFY_URL, { method: 'POST', body, signal: AbortSignal.timeout(8_000) });
    data = await res.json();
  } catch (error: any) {
    logger.warn(JSON.stringify({ event: 'turnstile_unreachable', message: error?.message || String(error) }));
    return { ok: true, degraded: true };
  }

  if (!data?.success) {
    logger.warn(JSON.stringify({ event: 'turnstile_rejected', codes: data?.['error-codes'] ?? [] }));
    throw new BadRequestException({ code: 'BOT_CHECK_FAILED', message: 'We couldn’t confirm you’re a person. Please try again.' });
  }
  return { ok: true };
}
