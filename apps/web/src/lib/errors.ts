/**
 * Reading a thrown value without assuming it's an Error. Fetch helpers throw
 * Errors with an attached `status` (lib/api.ts); third-party code can throw
 * anything. Both return undefined when the value doesn't carry the field, so
 * `errorText(e) || 'Fallback'` behaves exactly like the old `e?.message || 'Fallback'`.
 */
export function errorText(e: unknown): string | undefined {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string') return (e as { message: string }).message;
  return undefined;
}

export function errorStatus(e: unknown): number | undefined {
  if (e && typeof e === 'object' && typeof (e as { status?: unknown }).status === 'number') return (e as { status: number }).status;
  return undefined;
}

/**
 * A stored failure message as a person should read it: the support reference
 * the server appends ("(ref: gemini/gemini-flash-latest 503 UNAVAILABLE)") is
 * for support, not for the screen.
 */
export function plainFailure(message: string | null | undefined): string {
  return (message || '').replace(/\s*\(ref: [^)]*\)\s*$/, '').trim();
}
