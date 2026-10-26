"use client";

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { isAuthenticated } from '@/lib/api';

/** Splash: the brand on forest, then straight to Home or Welcome. */
export default function MobileSplash() {
  const router = useRouter();
  useEffect(() => {
    const t = window.setTimeout(() => router.replace(isAuthenticated() ? '/app/home' : '/app/welcome'), 450);
    return () => window.clearTimeout(t);
  }, [router]);
  return (
    <main className="grid min-h-dvh place-items-center" style={{ background: '#2E3D37', color: '#F5F1EA' }}>
      <div className="text-center m-fadein">
        <svg width="88" height="88" viewBox="0 0 40 40" aria-hidden className="mx-auto">
          <path d="M31.05 16.83A11.5 11.5 0 1 1 24.31 9.34" stroke="#F1E4D0" strokeWidth="4.6" fill="none" />
          <circle cx="28.55" cy="12.3" r="3.7" fill="#C98552" />
        </svg>
        <div className="mt-6 text-[15px] font-extrabold tracking-[0.32em]">OYINCA</div>
        <p className="mt-3 text-sm" style={{ color: 'rgba(245,241,234,.7)' }}>Your social media, handled.</p>
      </div>
    </main>
  );
}
