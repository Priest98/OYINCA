// Pure helpers for the partner API. Kept free of Nest and Prisma imports so they can be unit tested on their own.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const PARTNER_SCOPES = ['accounts:read', 'submissions:create'] as const;
export type PartnerScope = (typeof PARTNER_SCOPES)[number];
export const TOKEN_PREFIX = 'ptk_';

export function generateToken(): { token: string; tokenHash: string } {
  const token = TOKEN_PREFIX + randomBytes(32).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function normaliseScopes(requested: unknown): PartnerScope[] {
  const list = Array.isArray(requested) ? requested : [];
  const valid = list.filter((s): s is PartnerScope => (PARTNER_SCOPES as readonly string[]).includes(s));
  return Array.from(new Set(valid));
}

/**
 * Only fetch partner videos from hosts the operator allowlisted (PARTNER_ALLOWED_VIDEO_HOSTS), over https, with no
 * credentials in the URL, no IP literals and no non-default ports. This is the SSRF guard for the submission endpoint.
 */
export function assertSafeVideoUrl(raw: string, allowedHosts: string[]): URL {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('videoUrl is not a valid URL'); }
  if (url.protocol !== 'https:') throw new Error('videoUrl must use https');
  if (url.username || url.password) throw new Error('videoUrl must not contain credentials');
  if (url.port && url.port !== '443') throw new Error('videoUrl must use the default https port');
  const host = url.hostname.toLowerCase();
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':') || host === 'localhost') throw new Error('videoUrl host is not allowed');
  const ok = allowedHosts.some((h) => host === h.toLowerCase() || host.endsWith('.' + h.toLowerCase()));
  if (!ok) throw new Error('videoUrl host is not on the allowlist');
  return url;
}

export function parseAllowedHosts(env: string | undefined): string[] {
  return (env ?? '').split(',').map((h) => h.trim()).filter(Boolean);
}

export function handleFromMetadata(metadata: string | null | undefined): string | undefined {
  if (!metadata) return undefined;
  try {
    const m = JSON.parse(metadata);
    const v = m?.username ?? m?.handle ?? m?.display_name ?? m?.name;
    return typeof v === 'string' ? v.slice(0, 100) : undefined;
  } catch { return undefined; }
}

/** Reads a response body with a hard byte cap so a hostile or huge file cannot exhaust memory. */
export async function readCapped(body: ReadableStream<Uint8Array> | null, maxBytes: number): Promise<Buffer> {
  if (!body) throw new Error('empty response');
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) { await reader.cancel(); throw new Error('video exceeds the size limit'); }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

// ---- connect (authorization code + PKCE) helpers ----

export interface PartnerClient { id: string; name: string; redirectUris: string[] }

/** Registered partner apps. Env PARTNER_CLIENTS is JSON: [{"id":"video-studio","name":"Video Studio","redirectUris":["https://.../api/oyinca/callback"]}]. */
export function parsePartnerClients(env: string | undefined): PartnerClient[] {
  try {
    const raw = JSON.parse(env ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string' && Array.isArray(c.redirectUris))
      .map((c) => ({ id: c.id, name: c.name.slice(0, 60), redirectUris: c.redirectUris.filter((u: unknown) => typeof u === 'string') }));
  } catch { return []; }
}

/** The redirect must match a registered URI exactly (no prefix or wildcard matching), so a code can only reach the partner's own callback. */
export function matchRedirect(client: PartnerClient | undefined, redirectUri: string): boolean {
  return !!client && client.redirectUris.includes(redirectUri);
}

export function generateAuthCode(): { code: string; codeHash: string } {
  const code = 'pac_' + randomBytes(32).toString('base64url');
  return { code, codeHash: hashToken(code) };
}

/** PKCE S256: base64url(sha256(verifier)) must equal the challenge stored when the code was issued. */
export function verifyPkce(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const computed = createHash('sha256').update(verifier).digest('base64url');
  if (computed.length !== challenge.length) return false;
  return timingSafeEqual(Buffer.from(computed), Buffer.from(challenge));
}

export function isValidChallenge(challenge: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(challenge);
}

export type SubmissionState = 'awaiting_approval' | 'scheduled' | 'publishing' | 'published' | 'failed' | 'rejected';

/**
 * What a partner may learn about a post it submitted: a coarse state only. Never captions, analytics, provider ids or
 * error details, which belong to the creator.
 */
export function submissionState(postStatus: string | null | undefined): SubmissionState | null {
  switch (postStatus) {
    case 'NEEDS_APPROVAL': case 'DRAFT': return 'awaiting_approval';
    case 'SCHEDULED': return 'scheduled';
    case 'PUBLISHING': return 'publishing';
    case 'PUBLISHED': return 'published';
    case 'FAILED': return 'failed';
    case 'REJECTED': return 'rejected';
    default: return null;
  }
}
