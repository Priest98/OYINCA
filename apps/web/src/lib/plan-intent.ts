export type SelectedPlan = "PRO" | "CREATOR" | "AGENCY";
const key = "oyinca_selected_plan";
export function getSelectedPlan(): SelectedPlan | null {
  if (typeof window === "undefined") return null;
  const raw = new URLSearchParams(window.location.search).get("plan");
  const valid = (value: unknown): value is SelectedPlan =>
    value === "PRO" || value === "CREATOR" || value === "AGENCY";
  try {
    if (raw === "FREE") {
      localStorage.removeItem(key);
      return null;
    }
    if (valid(raw)) {
      localStorage.setItem(
        key,
        JSON.stringify({ plan: raw, expires: Date.now() + 7 * 86400000 }),
      );
      return raw;
    }
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    if (saved && valid(saved.plan) && saved.expires > Date.now())
      return saved.plan;
    localStorage.removeItem(key);
  } catch {
    if (valid(raw)) return raw;
  }
  return null;
}
export function clearSelectedPlan() {
  const url = new URL(window.location.href);
  url.searchParams.delete("plan");
  window.history.replaceState(window.history.state, "", url);
  try {
    localStorage.removeItem(key);
  } catch {}
}
const connectKey = "oyinca_connect_next";
/** Only /connect/<app> pages may be resumed after sign-in, so this can never become an open redirect. */
export function isSafeConnectPath(path: string): boolean {
  return /^\/connect\/[a-z0-9-]{1,40}(\?[^#\s]*)?$/.test(path) && !path.includes("//");
}
export function rememberConnectDestination(path: string) {
  if (!isSafeConnectPath(path)) return;
  try { sessionStorage.setItem(connectKey, JSON.stringify({ path, at: Date.now() })); } catch {}
}
function takeConnectDestination(): string | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(connectKey) || "null");
    sessionStorage.removeItem(connectKey);
    if (v && typeof v.path === "string" && typeof v.at === "number" && Date.now() - v.at <= 15 * 60 * 1000 && isSafeConnectPath(v.path)) return v.path;
  } catch {}
  return null;
}
export function planDestination() {
  const resume = takeConnectDestination();
  if (resume) return resume;
  // A TikTok connection approved in another browser is waiting for this
  // sign-in (lib/tiktok-finish.ts; read inline so this module has no imports).
  if (hasPendingTikTokFinish()) return "/auth/tiktok/finish";
  const plan = getSelectedPlan();
  return plan ? "/dashboard/settings?tab=billing&plan=" + plan : "/dashboard";
}

function hasPendingTikTokFinish(): boolean {
  try {
    const v = JSON.parse(localStorage.getItem("oyinca_tiktok_finish") || "null");
    return !!(v && v.code && v.state && typeof v.at === "number" && Date.now() - v.at <= 10 * 60 * 1000);
  } catch {
    return false;
  }
}
