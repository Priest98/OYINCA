"use client";

import { readPendingTikTokFinish } from '@/lib/tiktok-finish';
import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, X } from 'lucide-react';
import { API_BASE, setSession } from '@/lib/api';
import { capture, identify } from '@/lib/posthog';
import { Cta } from '@/components/mobile/parts';

/** Email sign-in as a bottom sheet over the brand image (same /auth/login as the website). */
export default function MobileLogin() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true); setError('');
    try {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ email, password, rememberMe: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.user) {
        setSession(data.user, data.expiresAt);
        identify(email, { email }); capture('login', { email, surface: 'app' });
        router.replace(readPendingTikTokFinish() ? '/auth/tiktok/finish' : '/app/home');
        return;
      }
      if (typeof data.message === 'string' && data.message.includes('UNVERIFIED_EMAIL')) { router.push(`/verify-email?email=${encodeURIComponent(email)}`); return; }
      setError(data.message || 'Wrong email or password.');
    } catch {
      setError('Can’t connect. Check your internet.');
    } finally { setLoading(false); }
  };

  return (
    <main className="m-auth">
      <div className="m-auth-bg" style={{ backgroundImage: 'url(/sculpture/band-close.webp)' }} aria-hidden />
      <div className="m-auth-shade" style={{ background: 'linear-gradient(180deg, rgba(18,26,22,.2), rgba(18,26,22,.55))' }} aria-hidden />
      <div className="relative flex items-center justify-between px-5" style={{ paddingTop: 'calc(18px + env(safe-area-inset-top, 0px))' }}>
        <Link href="/app/welcome" className="m-iconbtn" aria-label="Close" style={{ background: 'rgba(255,255,255,.16)', color: '#fff', boxShadow: 'none' }}><X className="h-5 w-5" aria-hidden /></Link>
      </div>
      <div className="relative px-6 mt-8">
        <h1 className="m-display" style={{ fontSize: 52 }}>Welcome <em>back.</em></h1>
      </div>
      <form onSubmit={submit} className="m-sheet relative mt-auto m-fadein" noValidate>
        <h2 className="m-h2">Log in</h2>
        <div className="mt-5 grid gap-4">
          <label className="m-field"><span>Email</span>
            <input className="m-input" type="email" inputMode="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="m-field"><span>Password</span>
            <div className="relative">
              <input className="m-input" style={{ paddingRight: 56 }} type={show ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
              <button type="button" onClick={() => setShow((s) => !s)} className="absolute right-1 top-1 grid h-12 w-12 place-items-center" aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}</button>
            </div>
          </label>
          <Link href="/forgot-password" className="m-link -mt-1 ml-1">Forgot password?</Link>
        </div>
        {error && <div role="alert" className="m-banner err mt-4">{error}</div>}
        <div className="mt-6"><Cta type="submit" dark title={loading ? 'Logging in…' : 'Log in'} disabled={loading || !email || !password} /></div>
        <p className="mt-5 text-center m-sub">New to Oyinca? <Link href="/register" className="m-link">Create an account</Link></p>
      </form>
    </main>
  );
}
