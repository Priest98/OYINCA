import { getAppUrl } from '../common/app-url.util';

/**
 * QStash API base URL. QStash is multi-region and each region has its own
 * tokens, so a token created in the US region is rejected by the EU default
 * endpoint. Set QSTASH_URL (e.g. https://qstash-us-east-1.upstash.io) to the
 * region shown in the Upstash console for QSTASH_TOKEN.
 */
export function getQStashBaseUrl(): string {
  return (process.env.QSTASH_URL || 'https://qstash.upstash.io').replace(/\/$/, '');
}

export class MediaDispatchError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'MediaDispatchError';
  }
}

/**
 * Per-kind delivery limits. Generation previously ran one upload at a time at
 * most six starts a minute, so a ten-file batch queued for well over a minute
 * before any AI work. Each delivery runs in its own function instance; three
 * concurrent generations stay within the three configured Groq keys, and
 * optimization (sharp/ffmpeg, memory-heavy) is held to two.
 */
const FLOW_CONTROL: Record<MediaJobKind, string> = {
  'process-media': 'parallelism=3,rate=30,period=1m',
  'optimize-media': 'parallelism=2,rate=30,period=1m',
  // Re-encoding is the heaviest job; one at a time.
  'fix-tiktok-video': 'parallelism=1,rate=10,period=1m',
  // Reads a large video once and writes a small copy for the AI; also heavy.
  'make-video-preview': 'parallelism=1,rate=10,period=1m',
};

export type MediaJobKind = 'process-media' | 'optimize-media' | 'fix-tiktok-video' | 'make-video-preview';

/** Dispatch is awaited; the MediaAsset row is the durable recovery record. */
export async function dispatchMediaProcessing(assetId: string, kind: MediaJobKind = 'process-media'): Promise<void> {
  const token = process.env.QSTASH_TOKEN;
  const secret = process.env.CRON_SECRET;
  if (!token || !secret) throw new MediaDispatchError('Media worker dispatch is not configured (QSTASH_TOKEN/CRON_SECRET).');
  const destination = `${getAppUrl().replace(/\/$/, '')}/api/cron/${kind}/${encodeURIComponent(assetId)}`;
  const response = await fetch(`${getQStashBaseUrl()}/v2/publish/${destination}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Upstash-Forward-Authorization': `Bearer ${secret}`,
      'Upstash-Retries': '3',
      'Upstash-Flow-Control-Key': `oyinca-${kind}-v2`, // new key so the new limits never conflict with the old key's
      'Upstash-Flow-Control-Value': FLOW_CONTROL[kind],
    },
    body: '{}',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    // QStash error bodies are short JSON ({"error": "..."}); they never echo
    // the bearer token, and the status/reason is what makes this diagnosable.
    const detail = (await response.text().catch(() => '')).slice(0, 200);
    throw new MediaDispatchError(`Media dispatch returned HTTP ${response.status}${detail ? `: ${detail}` : ''}.`, response.status);
  }
}

/**
 * Starts the next publish pass right away when the scheduled one ran out of
 * time or batch with work left (audit F11). Without this a burst drains at
 * one pass per 5 minutes. One pass at a time (flow control parallelism=1), no
 * retries: the 5-minute schedule stays the backstop, and publishOne's atomic
 * claim makes overlapping passes safe anyway.
 */
export async function dispatchPublishContinuation(): Promise<void> {
  const token = process.env.QSTASH_TOKEN;
  const secret = process.env.CRON_SECRET;
  if (!token || !secret) throw new MediaDispatchError('Publish continuation is not configured (QSTASH_TOKEN/CRON_SECRET).');
  const destination = `${getAppUrl().replace(/\/$/, '')}/api/cron/publish-due`;
  const response = await fetch(`${getQStashBaseUrl()}/v2/publish/${destination}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Upstash-Forward-Authorization': `Bearer ${secret}`,
      'Upstash-Retries': '0',
      'Upstash-Flow-Control-Key': 'oyinca-publish-continue',
      'Upstash-Flow-Control-Value': 'parallelism=1',
    },
    body: '{}',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 200);
    throw new MediaDispatchError(`Publish continuation returned HTTP ${response.status}${detail ? `: ${detail}` : ''}.`, response.status);
  }
}
