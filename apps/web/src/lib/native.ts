"use client";

/**
 * The Android/iOS app is a native shell (Capacitor) that loads oyinca.com in a
 * WebView and injects `window.Capacitor`. Everything here is a no-op on the
 * ordinary website. Plugins are reached through the injected bridge, so the web
 * bundle carries no native dependencies.
 *
 * Sign-in and account connection open in the phone's browser and come back
 * through `oyinca://auth/callback` (see apps/api/src/oauth/app-handoff.service.ts).
 */
import { API_BASE, getBrandId } from './api';

type Listener = { remove: () => Promise<void> | void };
type CapacitorBridge = {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: {
    Browser?: { open: (o: { url: string; presentationStyle?: string }) => Promise<void>; close: () => Promise<void> };
    App?: { addListener: (event: 'appUrlOpen', cb: (e: { url: string }) => void) => Promise<Listener> | Listener };
    StatusBar?: { setStyle: (o: { style: 'DARK' | 'LIGHT' }) => Promise<void>; setBackgroundColor: (o: { color: string }) => Promise<void> };
  };
};

const VERIFIER_KEY = 'oyinca_app_verifier';

function bridge(): CapacitorBridge | null {
  if (typeof window === 'undefined') return null;
  return ((window as unknown as { Capacitor?: CapacitorBridge }).Capacitor) || null;
}

/** True only inside the Oyinca Android/iOS app. */
export function isNativeApp(): boolean {
  const c = bridge();
  return !!c?.isNativePlatform?.();
}

/**
 * Paint the phone's status bar to match the screen under it. `darkBackground`
 * picks light icons. A no-op on the website and when the plugin is missing.
 */
export function setNativeStatusBar(color: string, darkBackground: boolean) {
  const sb = bridge()?.Plugins?.StatusBar;
  if (!isNativeApp() || !sb) return;
  Promise.resolve(sb.setBackgroundColor({ color })).catch(() => {});
  Promise.resolve(sb.setStyle({ style: darkBackground ? 'DARK' : 'LIGHT' })).catch(() => {});
}

export function nativePlatform(): 'android' | 'ios' | 'web' {
  const p = bridge()?.getPlatform?.();
  return p === 'android' || p === 'ios' ? p : 'web';
}

const b64url = (bytes: ArrayBuffer | Uint8Array) => {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  arr.forEach((b) => { s += String.fromCharCode(b); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** New PKCE pair; the verifier stays on the device, only the challenge leaves it. */
async function newChallenge(): Promise<string> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  try { localStorage.setItem(VERIFIER_KEY, verifier); } catch { /* exchange will fail closed and ask to sign in again */ }
  return b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
}

function takeVerifier(): string {
  try {
    const v = localStorage.getItem(VERIFIER_KEY) || '';
    localStorage.removeItem(VERIFIER_KEY);
    return v;
  } catch { return ''; }
}

async function openInBrowser(url: string): Promise<void> {
  const browser = bridge()?.Plugins?.Browser;
  if (browser) await browser.open({ url, presentationStyle: 'popover' });
  else window.location.href = url;
}

/** Native: TikTok sign-in in the phone's browser, bound to this device by a PKCE challenge. */
export async function startNativeTikTokLogin(): Promise<void> {
  const challenge = await newChallenge();
  await openInBrowser(`${window.location.origin}${API_BASE}/oauth/tiktok/login?app=${encodeURIComponent(challenge)}`);
}

/** Native: connect a TikTok account for posting. The signed-in WebView gets a one-time ticket first. */
export async function startNativeTikTokConnect(brandId: string = getBrandId()): Promise<void> {
  const challenge = await newChallenge();
  const res = await fetch(`${API_BASE}/oauth/app/connect-ticket`, {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'tiktok', brandId, challenge }),
  });
  if (!res.ok) throw new Error('Could not start the TikTok connection. Please try again.');
  const { url } = (await res.json()) as { url: string };
  await openInBrowser(url);
}

/** What to do with an `oyinca://auth/callback?…` deep link. Pure, so it can be tested. */
export function parseAppCallback(url: string): { kind: 'code'; code: string } | { kind: 'linked'; account: string } | { kind: 'error'; message: string } | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'oyinca:' || u.host !== 'auth' || u.pathname !== '/callback') return null;
  const code = u.searchParams.get('code');
  if (code) return { kind: 'code', code };
  if (u.searchParams.get('linked')) return { kind: 'linked', account: u.searchParams.get('account') || '' };
  return { kind: 'error', message: u.searchParams.get('error') || 'Something went wrong. Please try again.' };
}

/** Handles a deep link: closes the browser sheet and finishes sign-in or connection inside the app. */
export async function handleAppCallback(url: string): Promise<void> {
  const action = parseAppCallback(url);
  if (!action) return;
  try { await bridge()?.Plugins?.Browser?.close(); } catch { /* already closed */ }
  if (action.kind === 'code') {
    const res = await fetch(`${API_BASE}/oauth/app/exchange`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: action.code, verifier: takeVerifier() }),
    });
    if (!res.ok) { window.location.href = `/app/welcome?error=${encodeURIComponent('We could not finish TikTok sign-in. Please try again.')}`; return; }
    const { expiresAt } = (await res.json()) as { expiresAt: string };
    window.location.href = `/auth/tiktok/complete?expiresAt=${encodeURIComponent(expiresAt)}&next=${encodeURIComponent('/app/home')}`;
    return;
  }
  takeVerifier();
  if (action.kind === 'linked') {
    window.location.href = `/app/profile?success=true&platform=TikTok&account=${encodeURIComponent(action.account)}`;
    return;
  }
  const signedIn = (() => { try { return !!localStorage.getItem('amai_user'); } catch { return false; } })();
  window.location.href = `${signedIn ? '/app/profile' : '/app/welcome'}?error=${encodeURIComponent(action.message)}`;
}

/**
 * Inside the app, the website's main screens map to the mobile interface
 * (/app). Pages without a mobile version (advanced settings, Autopilot,
 * media library) stay reachable as they are.
 */
const APP_ROUTES: Record<string, string> = {
  '/': '/app', '/login': '/app/login', '/dashboard': '/app/home', '/dashboard/approval-queue': '/app/queue',
  '/dashboard/calendar': '/app/calendar', '/dashboard/scheduled': '/app/calendar', '/dashboard/published': '/app/calendar?view=published',
  '/dashboard/integrations': '/app/profile', '/dashboard/analytics': '/app/insights',
};
export function appRouteFor(pathname: string, search = ''): string | null {
  const target = APP_ROUTES[pathname.replace(/\/$/, '') || '/'];
  if (!target) return null;
  if (pathname === '/dashboard/integrations' && search) return `/app/profile${search}`;
  return target;
}

/** Registers the deep-link listener once per page load (mounted from the root layout). */
export function listenForAppCallbacks(): () => void {
  const app = bridge()?.Plugins?.App;
  if (!isNativeApp() || !app) return () => {};
  let handle: Listener | null = null;
  let cancelled = false;
  Promise.resolve(app.addListener('appUrlOpen', (e) => { void handleAppCallback(e.url); })).then((h) => {
    if (cancelled) void h.remove(); else handle = h;
  });
  return () => { cancelled = true; void handle?.remove(); };
}
