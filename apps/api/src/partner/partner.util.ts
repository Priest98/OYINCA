// Pure helpers for the partner API. Kept free of Nest and Prisma imports so they can be unit tested on their own.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { BlockList, isIP } from 'node:net';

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
 * Shape check for a video URL before any network call: https, no credentials in the URL, no IP literals and no
 * non-default ports. With `anyPublicHost` false (the default), the host must also be on PARTNER_ALLOWED_VIDEO_HOSTS.
 * With it true (PARTNER_PUBLIC_VIDEO_URLS=true), any host name passes here and the address check happens at connect
 * time in `partner-fetch.ts`, which refuses private, loopback, link-local and other non-public addresses.
 */
export function assertSafeVideoUrl(raw: string, allowedHosts: string[], anyPublicHost = false): URL {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('videoUrl is not a valid URL'); }
  if (url.protocol !== 'https:') throw new Error('videoUrl must use https');
  if (url.username || url.password) throw new Error('videoUrl must not contain credentials');
  if (url.port && url.port !== '443') throw new Error('videoUrl must use the default https port');
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || isIP(host.replace(/^\[|\]$/g, '')) || host.includes(':') || /^\d+$/.test(host) || /^[0-9.]+$/.test(host)) throw new Error('videoUrl host is not allowed');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || !host.includes('.')) {
    throw new Error('videoUrl host is not allowed');
  }
  if (anyPublicHost) return url;
  const ok = allowedHosts.some((h) => host === h.toLowerCase() || host.endsWith('.' + h.toLowerCase()));
  if (!ok) throw new Error('videoUrl host is not on the allowlist');
  return url;
}

/** Address ranges a fetched video may never come from: private, loopback, link-local, CGNAT, documentation, multicast, reserved. */
const NON_PUBLIC = (() => {
  const b = new BlockList();
  for (const [net, bits] of [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
    ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
    ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
  ] as const) b.addSubnet(net, bits, 'ipv4');
  for (const [net, bits] of [
    ['::', 128], ['::1', 128], ['100::', 64], ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
  ] as const) b.addSubnet(net, bits, 'ipv6');
  return b;
})();

/** True only for a routable public address. IPv4-mapped and NAT64 (64:ff9b::/96) IPv6 forms are judged by their IPv4 address. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !NON_PUBLIC.check(address, 'ipv4');
  if (family !== 6) return false;
  const lower = address.toLowerCase();
  const embedded = lower.match(/^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/);
  if (embedded) return isPublicAddress(embedded[1]);
  const hexMapped = lower.match(/^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hexMapped) {
    const hi = parseInt(hexMapped[1], 16), lo = parseInt(hexMapped[2], 16);
    return isPublicAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  if (lower.startsWith('::ffff:') || lower.startsWith('64:ff9b:')) return false;
  return !NON_PUBLIC.check(address, 'ipv6');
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
