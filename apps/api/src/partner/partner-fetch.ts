// Downloads a partner/API-submitted video with SSRF protection enforced at connect time.
// Kept free of Nest and Prisma imports so it can be tested on its own.
import { lookup as dnsLookup } from 'node:dns';
import { request } from 'node:https';
import type { LookupFunction } from 'node:net';
import { assertSafeVideoUrl, isPublicAddress } from './partner.util';

export class VideoFetchError extends Error {}

const MAX_REDIRECTS = 3;

/**
 * Resolves every address for the host and refuses the connection unless all of them are public. Because this runs as
 * the socket's own lookup, the address checked is the address connected to, so a DNS answer that changes between a
 * pre-check and the connection (rebinding) cannot reach an internal address.
 */
export const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { all: true, verbatim: true }, (err, addresses) => {
    if (err) return callback(err, '', 0);
    const list = Array.isArray(addresses) ? addresses : [];
    if (!list.length || list.some((a) => !isPublicAddress(a.address))) {
      return callback(Object.assign(new Error('videoUrl resolves to a non-public address'), { code: 'EBLOCKED' }), '', 0);
    }
    const wanted = (options as { family?: number })?.family;
    const pick = list.find((a) => !wanted || a.family === wanted) ?? list[0];
    if ((options as { all?: boolean })?.all) return (callback as unknown as (e: null, a: typeof list) => void)(null, [pick]);
    callback(null, pick.address, pick.family);
  });
};

interface FetchOptions {
  allowedHosts: string[];
  anyPublicHost: boolean;
  maxBytes: number;
  timeoutMs?: number;
  /** Tests only: a lookup and CA for a local HTTPS server. Production always uses publicOnlyLookup and system CAs. */
  testHooks?: { lookup: LookupFunction; ca: string; port: number };
}

/**
 * GET the video, following at most three redirects. Every hop is re-checked against the URL rules and the
 * public-address lookup. The body is capped at `maxBytes` (declared and actual length).
 */
export async function fetchSubmittedVideo(rawUrl: string, opts: FetchOptions): Promise<Buffer> {
  const deadline = Date.now() + (opts.timeoutMs ?? 60_000);
  let current = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let url: URL;
    try { url = assertSafeVideoUrl(current, opts.allowedHosts, opts.anyPublicHost); }
    catch (e) { throw new VideoFetchError((e as Error).message); }
    const res = await getOnce(url, opts.maxBytes, Math.max(1, deadline - Date.now()), opts.testHooks);
    if (res.kind === 'redirect') {
      try { current = new URL(res.location, url).toString(); } catch { throw new VideoFetchError('video fetch failed (bad redirect)'); }
      continue;
    }
    return res.body;
  }
  throw new VideoFetchError('video fetch failed (too many redirects)');
}

type Once = { kind: 'redirect'; location: string } | { kind: 'body'; body: Buffer };

function getOnce(url: URL, maxBytes: number, timeoutMs: number, hooks?: FetchOptions['testHooks']): Promise<Once> {
  return new Promise((resolve, reject) => {
    const fail = (msg: string) => reject(new VideoFetchError(msg));
    const req = request(url, { method: 'GET', lookup: hooks?.lookup ?? publicOnlyLookup, ...(hooks ? { ca: hooks.ca, port: hooks.port } : {}), headers: { 'user-agent': 'Oyinca/1.0 (+https://oyinca.com)', accept: 'video/*,*/*;q=0.5' } }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        return resolve({ kind: 'redirect', location: String(res.headers.location) });
      }
      if (status < 200 || status >= 300) { res.resume(); return fail(`video fetch failed (${status})`); }
      if (Number(res.headers['content-length'] ?? 0) > maxBytes) { res.destroy(); return fail('video exceeds the size limit'); }
      const chunks: Buffer[] = [];
      let total = 0;
      res.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > maxBytes) { res.destroy(); fail('video exceeds the size limit'); return; }
        chunks.push(chunk);
      });
      res.on('end', () => resolve({ kind: 'body', body: Buffer.concat(chunks) }));
      res.on('error', () => fail('video fetch failed'));
    });
    req.setTimeout(timeoutMs, () => { req.destroy(); fail('video fetch timed out'); });
    req.on('error', (e: NodeJS.ErrnoException) => fail(e?.code === 'EBLOCKED' ? 'videoUrl resolves to a non-public address' : 'video fetch failed'));
    req.end();
  });
}
