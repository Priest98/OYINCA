"use client";

import { useCallback, useEffect, useRef } from 'react';

/**
 * Cloudflare Turnstile (bot check) for public forms. Off until
 * NEXT_PUBLIC_TURNSTILE_SITE_KEY is set; the server enforces it once
 * TURNSTILE_SECRET_KEY is set (apps/api/src/common/turnstile.ts).
 *
 * The widget is rendered in "interaction-only" mode with execution on
 * demand: most people never see it, and a fresh token (valid 5 minutes) is
 * fetched at submit time, so a long form can't outlive its token.
 */
export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '';

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  execute: (id: string) => void;
  reset: (id: string) => void;
  remove: (id: string) => void;
};
declare global {
  interface Window { turnstile?: TurnstileApi }
}

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let scriptPromise: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('no window'));
  if (window.turnstile) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise<void>((resolve, reject) => {
      const s = document.createElement('script');
      s.src = SCRIPT_SRC;
      s.async = true;
      s.defer = true;
      s.onload = () => resolve();
      s.onerror = () => { scriptPromise = null; reject(new Error('Turnstile failed to load')); };
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}

/** Returns a function that resolves to a fresh token, or '' when Turnstile is off or unavailable. */
export function useTurnstile(container: React.RefObject<HTMLDivElement | null>) {
  const widgetId = useRef<string | null>(null);
  const pending = useRef<{ resolve: (t: string) => void } | null>(null);

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return;
    let cancelled = false;
    loadScript()
      .then(() => {
        if (cancelled || !container.current || !window.turnstile || widgetId.current) return;
        widgetId.current = window.turnstile.render(container.current, {
          sitekey: TURNSTILE_SITE_KEY,
          appearance: 'interaction-only',
          execution: 'execute',
          callback: (token: string) => { pending.current?.resolve(token); pending.current = null; },
          'error-callback': () => { pending.current?.resolve(''); pending.current = null; },
          'expired-callback': () => { /* a fresh token is fetched on every submit */ },
        });
      })
      .catch(() => { /* server decides; without a token it will ask to retry */ });
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current);
      widgetId.current = null;
    };
  }, [container]);

  return useCallback((): Promise<string> => {
    if (!TURNSTILE_SITE_KEY || !window.turnstile || !widgetId.current) return Promise.resolve('');
    const id = widgetId.current;
    return new Promise<string>((resolve) => {
      const timer = window.setTimeout(() => { pending.current = null; resolve(''); }, 60_000);
      pending.current = { resolve: (t) => { window.clearTimeout(timer); resolve(t); } };
      window.turnstile!.reset(id);
      window.turnstile!.execute(id);
    });
  }, []);
}
