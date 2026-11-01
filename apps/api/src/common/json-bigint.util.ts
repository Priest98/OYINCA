/**
 * JSON.parse turns every number into a float64, which keeps only ~15-16
 * significant digits. TikTok returns 19-digit video ids as bare JSON numbers
 * (publish status `publicaly_available_post_id`), so a plain parse rounds
 * 7432108765432101234 to 7432108765432101000 -- an id that matches no video.
 * This quotes any integer literal of 16+ digits before parsing, so long ids
 * arrive as exact strings. It only touches number tokens that sit after
 * `:`, `[` or `,` and before `,`, `]` or `}`.
 */
export function parseJsonPreservingLongIntegers(text: string): any {
  const quoted = text.replace(/([:\[,]\s*)(-?\d{16,})(?=\s*[,\]}])/g, '$1"$2"');
  return JSON.parse(quoted);
}

/** Reads a fetch response body with long integers kept exact (falls back to json() for minimal mocks). */
export async function readJsonPreservingLongIntegers(response: { text?: () => Promise<string>; json: () => Promise<any> }): Promise<any> {
  if (typeof response.text === 'function') return parseJsonPreservingLongIntegers(await response.text());
  return response.json();
}

/** How close two id strings are numerically (null if either is not an integer). */
export function integerIdDistance(a: string, b: string): bigint | null {
  if (!/^\d+$/.test(a) || !/^\d+$/.test(b)) return null;
  const d = BigInt(a) - BigInt(b);
  // BigInt(0) rather than a 0n literal: the web app also compiles this file at a lower target.
  return d < BigInt(0) ? -d : d;
}
