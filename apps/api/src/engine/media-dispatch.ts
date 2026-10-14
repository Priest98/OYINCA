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

/** Dispatch is awaited; the MediaAsset row is the durable recovery record. */
export async function dispatchMediaProcessing(assetId: string, kind: 'process-media' | 'optimize-media' = 'process-media'): Promise<void> {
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
      'Upstash-Flow-Control-Key': `oyinca-${kind}`,
      'Upstash-Flow-Control-Value': 'parallelism=1,rate=6,period=1m',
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
