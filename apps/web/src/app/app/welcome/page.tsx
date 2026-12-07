"use client";

import KayoArt from '@/components/kayo/KayoArt';
import Link from 'next/link';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { isAuthenticated } from '@/lib/api';
import TikTokAuthButton from '@/components/auth/TikTokAuthButton';

/** Full-bleed welcome: the sculpted Oyinca room, one headline, three ways in. */
export default function MobileWelcome() {
  const router = useRouter();
  useEffect(() => { if (isAuthenticated()) router.replace('/app/home'); }, [router]);
  const error = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('error') : null;
  return (
    <main className="m-auth">
      <div className="m-auth-bg" style={{ backgroundImage: 'url(/sculpture/band-close.webp)' }} aria-hidden />
      <KayoArt pose="welcome" className="m-auth-kayo" />
      <div className="m-auth-shade" aria-hidden />
      <div className="relative flex items-center gap-3 px-6" style={{ paddingTop: 'calc(22px + env(safe-area-inset-top, 0px))' }}>
        <svg width="36" height="36" viewBox="0 0 40 40" aria-hidden><rect width="40" height="40" rx="10" fill="#2E3D37" /><g transform="translate(20 20) scale(.8) translate(-20 -20)"><path d="M31.05 16.83A11.5 11.5 0 1 1 24.31 9.34" stroke="#F1E4D0" strokeWidth="4.6" fill="none" /><circle cx="28.55" cy="12.3" r="3.7" fill="#C98552" /></g></svg>
        <span className="text-[13px] font-extrabold tracking-[0.28em]">OYINCA</span>
      </div>
      <div className="m-auth-body m-fadein">
        <h1 className="m-display" style={{ fontSize: 'clamp(40px, 12.4vw, 60px)' }}>You film it.<br /><em>Oyinca posts it.</em></h1>
        <p className="mt-4 text-[16px] leading-relaxed" style={{ color: 'rgba(255,255,255,.78)' }}>Captions, hashtags, timing. Handled.</p>
        {error && <div role="alert" className="m-banner err mt-5">{error}</div>}
        <div className="mt-7 grid gap-3">
          <TikTokAuthButton label="Continue with TikTok" className="!min-h-[60px] !rounded-full !px-6" />
          <Link href="/app/login" className="m-btn cream full" style={{ minHeight: 60 }}>Log in with email</Link>
          <Link href="/register" className="m-btn ghost full" style={{ minHeight: 56, color: '#fff' }}>Create an account</Link>
        </div>
      </div>
    </main>
  );
}
