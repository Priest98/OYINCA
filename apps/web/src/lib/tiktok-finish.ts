/**
 * A TikTok connection waiting for sign-in (see app/auth/tiktok/finish).
 * Kept for 10 minutes so logging in, even in a new tab, can return to it.
 */
const KEY = 'oyinca_tiktok_finish';
const TTL_MS = 10 * 60 * 1000;

export function savePendingTikTokFinish(v: { code: string; state: string }) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...v, at: Date.now() })); } catch { /* storage unavailable */ }
}

export function readPendingTikTokFinish(): { code: string; state: string } | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (!v?.code || !v?.state || typeof v.at !== 'number' || Date.now() - v.at > TTL_MS) { localStorage.removeItem(KEY); return null; }
    return { code: String(v.code), state: String(v.state) };
  } catch { return null; }
}

export function clearPendingTikTokFinish() {
  try { localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
}
