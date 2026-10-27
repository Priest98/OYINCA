"use client";

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Logo } from '@/components/logo';
import { API_BASE } from '@/lib/api';
import { isNativeApp } from '@/lib/native';
import { clearPendingTikTokFinish, readPendingTikTokFinish, savePendingTikTokFinish } from '@/lib/tiktok-finish';

type View = { kind: 'working' } | { kind: 'signin' } | { kind: 'error'; message: string } | { kind: 'none' };

/**
 * Finishes a TikTok connection that came back in a different browser than
 * the one that started it (TikTok's app often does this). The API only
 * accepts it from the signed-in account that started the request.
 */
export default function TikTokFinishPage() {
  const router = useRouter();
  const [view, setView] = useState<View>({ kind: 'working' });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('code') && params.get('state') ? { code: params.get('code') as string, state: params.get('state') as string } : null;
    if (fromUrl) {
      savePendingTikTokFinish(fromUrl);
      // Keep the one-time code out of the address bar and history.
      window.history.replaceState(null, '', '/auth/tiktok/finish');
    }
    const pending = fromUrl || readPendingTikTokFinish();
    if (!pending) { setView({ kind: 'none' }); return; }

    void (async () => {
      try {
        const res = await fetch(`${API_BASE}/oauth/tiktok/finish`, {
          method: 'POST', credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(pending),
        });
        if (res.status === 401) { setView({ kind: 'signin' }); return; }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          clearPendingTikTokFinish();
          const message = typeof data?.message === 'string' ? data.message : 'We could not connect your TikTok account. Please try again.';
          setView({ kind: 'error', message });
          return;
        }
        clearPendingTikTokFinish();
        const account = encodeURIComponent(String(data?.account || ''));
        router.replace(isNativeApp() ? `/app/profile?success=true&account=${account}` : `/dashboard/integrations?success=true&platform=TikTok&account=${account}`);
      } catch {
        setView({ kind: 'error', message: 'Can’t connect. Check your internet and try again.' });
      }
    })();
  }, [router]);

  return (
    <main className="grid min-h-screen place-items-center p-6" style={{ backgroundColor: 'var(--bg-base)' }}>
      <div className="oy-auth-panel w-full max-w-sm rounded-[var(--radius-xl)] p-8 text-center">
        <Logo className="mx-auto w-fit" />
        {view.kind === 'working' && (
          <>
            <h1 className="mt-6 text-xl font-bold">Connecting TikTok</h1>
            <div className="mx-auto mt-6 h-8 w-8 animate-spin rounded-full border-2 border-current border-t-transparent" role="status" aria-label="Connecting" />
          </>
        )}
        {view.kind === 'signin' && (
          <>
            <h1 className="mt-6 text-xl font-bold">Log in to finish</h1>
            <p className="mt-2 text-sm" style={{ color: 'var(--text-secondary)' }}>TikTok is approved. Log in to Oyinca here to link it.</p>
            <Link href="/login" className="btn-primary-gradient mt-6 inline-flex min-h-[44px] w-full items-center justify-center rounded-[var(--radius-md)] px-4 font-semibold">Log in</Link>
          </>
        )}
        {view.kind === 'error' && (
          <>
            <h1 className="mt-6 text-xl font-bold">TikTok isn’t linked</h1>
            <p role="alert" className="mt-2 text-sm" style={{ color: 'var(--text-secondary)' }}>{view.message}</p>
            <Link href={isNativeApp() ? '/app/profile' : '/dashboard/integrations'} className="btn-primary-gradient mt-6 inline-flex min-h-[44px] w-full items-center justify-center rounded-[var(--radius-md)] px-4 font-semibold">Start again</Link>
          </>
        )}
        {view.kind === 'none' && (
          <>
            <h1 className="mt-6 text-xl font-bold">Nothing to finish</h1>
            <p className="mt-2 text-sm" style={{ color: 'var(--text-secondary)' }}>Connect TikTok from Accounts.</p>
            <Link href="/dashboard/integrations" className="btn-primary-gradient mt-6 inline-flex min-h-[44px] w-full items-center justify-center rounded-[var(--radius-md)] px-4 font-semibold">Go to Accounts</Link>
          </>
        )}
      </div>
    </main>
  );
}
