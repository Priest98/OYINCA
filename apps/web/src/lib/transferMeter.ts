// Measures the bytes that pass through the /api catch-all function so the
// real Fast Origin Transfer consumers can be read from the runtime logs
// instead of guessed. Nothing here changes a response: the body is passed
// through untouched and only counted.

/** Responses or requests at least this large are logged (keeps log volume low). */
export const TRANSFER_LOG_THRESHOLD_BYTES = 20 * 1024;

/** Collapses ids so one route aggregates under one name in the logs. */
export function normalizeApiPath(pathname: string): string {
  return pathname
    .split('/')
    .map((segment) => {
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment)) return ':id';
      if (/^c[a-z0-9]{20,}$/i.test(segment)) return ':id';
      if (/^\d{6,}$/.test(segment)) return ':id';
      return segment;
    })
    .join('/')
    // Media file keys are brand/<timestamp>-<random>-<name>: keep the route, drop the key.
    .replace(/^(\/api\/media\/(?:r2|proxy))\/.*$/, '$1/:key');
}

export function shouldLogTransfer(requestBytes: number, responseBytes: number): boolean {
  return requestBytes >= TRANSFER_LOG_THRESHOLD_BYTES || responseBytes >= TRANSFER_LOG_THRESHOLD_BYTES;
}

/**
 * Passes `body` through unchanged and reports the total byte count once the
 * stream ends, is cancelled, or errors.
 */
export function meterStream(
  body: ReadableStream<Uint8Array> | null,
  onDone: (bytes: number) => void,
): ReadableStream<Uint8Array> | null {
  if (!body) {
    onDone(0);
    return null;
  }
  let bytes = 0;
  let reported = false;
  const report = () => {
    if (reported) return;
    reported = true;
    onDone(bytes);
  };
  const reader = body.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          report();
          controller.close();
          return;
        }
        bytes += value.byteLength;
        controller.enqueue(value);
      } catch (err) {
        report();
        controller.error(err);
      }
    },
    cancel(reason) {
      report();
      return reader.cancel(reason);
    },
  });
}
