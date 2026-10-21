"use client";
import React, { useState, useEffect, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams, useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { Logo } from '@/components/logo';
import Button from '@/components/ui/Button';
import { Mail, CheckCircle2, AlertCircle, RefreshCw, ArrowRight, ExternalLink, Lock } from 'lucide-react';
import { API_BASE, apiFetch, brandFetch, setSession } from '@/lib/api';
import WorkspaceSetup, { type SetupTask, type SetupTaskState } from '@/components/onboarding/WorkspaceSetup';
import { markEntranceSeen } from '@/components/BrandEntrance';
import BrandAttribution from '@/components/BrandAttribution';
import PlanSelectionNotice from '@/components/PlanSelectionNotice';
import { planDestination } from '@/lib/plan-intent';
import "@/styles/auth.css";

const RESEND_COOLDOWN_SECONDS = 60;

function maskEmail(value: string): string {
  const [local, domain] = value.split('@');
  if (!domain) return value;
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(3, local.length - visible.length))}@${domain}`;
}


function VerifyEmailContent() {
  const searchParams = useSearchParams();
  const router = useRouter();

  const token = searchParams.get('token');
  const userEmail = searchParams.get('email') || 'your email';
  const deliveryFailed = searchParams.get('delivery') === 'failed';

  const [verifying, setVerifying] = useState(false);
  // A signup is activated with the link AND the password chosen at signup,
  // so a link triggered by someone else cannot activate their password.
  const [password, setPassword] = useState('');
  const [needsNewSignup, setNeedsNewSignup] = useState(false);
  const [verified, setVerified] = useState(false);
  // First-run setup: each task's state is set by a real request, never a timer.
  const [setup, setSetup] = useState<{ account: SetupTaskState; workspace: SetupTaskState; error: string | null } | null>(null);
  const [destination, setDestination] = useState<string | null>(null);
  const [error, setError] = useState(deliveryFailed
    ? 'Your account is saved, but the verification email didn’t send. Resend it in a minute.'
    : '');

  const [resending, setResending] = useState(false);
  const [resendMessage, setResendMessage] = useState('');
  const [cooldown, setCooldown] = useState(deliveryFailed ? 0 : RESEND_COOLDOWN_SECONDS);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((value) => Math.max(0, value - 1)), 1_000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  // Task 2: load what the first screen needs. The same GET requests warm the
  // short-lived request cache, so the next screen opens with its data. Light
  // reads only: no AI calls, nothing generated.
  const prepareWorkspace = async () => {
    setSetup({ account: 'done', workspace: 'current', error: null });
    try {
      await Promise.all([
        apiFetch('/auth/me'),
        brandFetch('/dashboard/bootstrap'),
      ]);
      // Straight into Oyinca: the dashboard's "Get your first post out"
      // checklist carries the rest of setup (TikTok stays optional). A paid
      // plan chosen before signing up goes to Billing, as before.
      const next = planDestination();
      router.prefetch(next);
      setSetup({ account: 'done', workspace: 'done', error: null });
      setDestination(next);
    } catch {
      setSetup({ account: 'done', workspace: 'failed', error: 'Your workspace didn’t load.' });
    }
  };

  // All tasks done: hold "You're all set" just long enough to read, then go.
  useEffect(() => {
    if (!destination) return;
    const go = window.setTimeout(() => router.replace(destination), 700);
    // Safety net: if the in-app navigation hasn't happened (a slow or failed
    // route load), load the page directly instead of leaving "You're all set"
    // on screen.
    const fallback = window.setTimeout(() => {
      if (window.location.pathname.startsWith('/verify-email')) window.location.assign(destination);
    }, 4000);
    return () => { window.clearTimeout(go); window.clearTimeout(fallback); };
  }, [destination, router]);

  const handleVerifyToken = async (tokenToVerify: string) => {
    setVerifying(true);
    setError('');
    setNeedsNewSignup(false);
    // Task 1: creating the account (verify-email creates the user, workspace
    // and plan in one transaction and starts the session).
    setSetup({ account: 'current', workspace: 'upcoming', error: null });
    try {
      const res = await fetch(`${API_BASE}/auth/verify-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: tokenToVerify, password }),
      });

      const data = await res.json();

      if (res.ok && data.success) {
        setSession(data.user, data.expiresAt);
        setVerified(true);
        // This screen introduces Oyinca; the dashboard entrance doesn't replay it.
        markEntranceSeen();
        void prepareWorkspace();
      } else {
        // Back to the form, which shows the reason and lets them try again.
        setSetup(null);
        setNeedsNewSignup(data.code === 'PASSWORD_MISMATCH');
        setError(data.message || 'This link has expired or was already used. Sign in to get a new one.');
      }
    } catch (e) {
      setSetup(null);
      setError('Can’t reach Oyinca. Check your connection and try again.');
    } finally {
      setVerifying(false);
    }
  };

  const handleResend = async () => {
    if (!userEmail || userEmail === 'your email') return;
    setResending(true);
    setResendMessage('');
    setError('');
    try {
      const res = await fetch(`${API_BASE}/auth/resend-verification`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: userEmail }),
      });
      const data = await res.json();
      if (res.ok) {
        setResendMessage(data.message || 'If that account still needs verifying, a new link is on its way.');
        setCooldown(RESEND_COOLDOWN_SECONDS);
      } else {
        setError(data.message || 'Couldn’t resend the email. Try again in a minute.');
      }
    } catch (e) {
      setError('Can’t reach Oyinca. Check your connection and try again.');
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="oy-auth-container gap-4">
      <PlanSelectionNotice />
      <motion.div
        initial={{ opacity: 0, y: 15 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        className="oy-auth-card space-y-8 text-center"
      >
        {/* The setup screen carries its own mark. */}
        {!setup && (
          <Link href="/" className="inline-block">
            <Logo className="h-9" />
          </Link>
        )}

        {setup ? (
          <WorkspaceSetup
            tasks={[
              { id: 'account', label: 'Creating your account', state: setup.account },
              { id: 'workspace', label: 'Preparing your dashboard', state: setup.workspace },
            ] satisfies SetupTask[]}
            error={setup.error}
            onRetry={setup.error ? () => { void prepareWorkspace(); } : undefined}
            onContinue={setup.error ? () => router.replace(planDestination()) : undefined}
          />
        ) : token && !verifying && !verified ? (
          <form
            className="space-y-6 text-left"
            onSubmit={(e) => { e.preventDefault(); if (password) void handleVerifyToken(token); }}
          >
            <div className="h-16 w-16 rounded-full flex items-center justify-center mx-auto border" style={{ backgroundColor: 'var(--accent-secondary-subtle)', color: 'var(--accent-secondary)', borderColor: 'var(--accent-secondary)' }}>
              <Lock className="h-8 w-8" />
            </div>
            <div className="space-y-2 text-center">
              <h1 className="text-h1" style={{ color: 'var(--text-primary)' }}>Activate your account</h1>
              <p className="text-body-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                Enter the password you chose when you signed up.
              </p>
            </div>
            <div className="oy-auth-field">
              <label htmlFor="verify-password" className="oy-auth-label">Password</label>
              <div className="oy-auth-input-wrap">
                <Lock className="oy-auth-input-icon w-4 h-4" />
                <input
                  id="verify-password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="oy-auth-input"
                />
              </div>
            </div>
            {error && (
              <div role="alert" className="p-4 rounded-[var(--radius-lg)] border text-xs font-semibold flex items-start space-x-2" style={{ backgroundColor: 'var(--accent-error-subtle)', borderColor: 'var(--accent-error)', color: 'var(--accent-error)' }}>
                <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}
            <Button type="submit" variant="primary" fullWidth disabled={!password} icon={<ArrowRight className="h-4 w-4" />}>Activate account</Button>
            {(needsNewSignup || error) && (
              <div className="text-center">
                <Link href="/register" className="text-xs font-semibold hover:underline" style={{ color: 'var(--accent-secondary)' }}>Sign up again</Link>
              </div>
            )}
          </form>
        ) : verified ? (
          <div className="space-y-6">
            <div className="h-16 w-16 rounded-full flex items-center justify-center mx-auto border" style={{ backgroundColor: 'var(--accent-success-subtle)', color: 'var(--accent-success)', borderColor: 'var(--accent-success)' }}>
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <div className="space-y-2">
              <h1 className="text-h1" style={{ color: 'var(--text-primary)' }}>Email verified</h1>
              <p className="text-body-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                Your account is ready.
              </p>
            </div>

            <Link href="/login">
              <Button variant="primary" fullWidth icon={<ArrowRight className="h-4 w-4" />}>Sign in</Button>
            </Link>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="h-16 w-16 rounded-full flex items-center justify-center mx-auto border" style={{ backgroundColor: 'var(--accent-secondary-subtle)', color: 'var(--accent-secondary)', borderColor: 'var(--accent-secondary)' }}>
              <Mail className="h-8 w-8" />
            </div>

            <div className="space-y-2">
              <h1 className="text-h1" style={{ color: 'var(--text-primary)' }}>Check your inbox</h1>
              <p className="text-body-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                A verification link is on its way to <span className="font-bold" style={{ color: 'var(--text-primary)' }}>{maskEmail(userEmail)}</span>. Check your inbox and spam folder.
              </p>
            </div>

            {error && (
              <div className="p-4 rounded-[var(--radius-lg)] border text-xs font-semibold flex items-center justify-center space-x-2" style={{ backgroundColor: 'var(--accent-error-subtle)', borderColor: 'var(--accent-error)', color: 'var(--accent-error)' }}>
                <AlertCircle className="h-4 w-4 flex-shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {resendMessage && (
              <div className="p-4 rounded-[var(--radius-lg)] border text-xs font-semibold" style={{ backgroundColor: 'var(--accent-success-subtle)', borderColor: 'var(--accent-success)', color: 'var(--accent-success)' }}>
                {resendMessage}
              </div>
            )}

            <div className="space-y-3 pt-2">
              <a href="https://mail.google.com" target="_blank" rel="noreferrer">
                <Button variant="secondary" fullWidth icon={<ExternalLink className="h-3.5 w-3.5" />}>Open Gmail</Button>
              </a>

              <Button
                variant="ghost"
                fullWidth
                onClick={handleResend}
                loading={resending}
                disabled={resending || cooldown > 0 || userEmail === 'your email'}
                icon={<RefreshCw className="h-3.5 w-3.5" />}
              >
                {resending ? 'Sending…' : cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend email'}
              </Button>

              <div className="pt-2">
                <Link href="/register" className="text-xs font-semibold hover:underline" style={{ color: 'var(--accent-secondary)' }}>
                  Wrong email? Sign up again
                </Link>
              </div>
            </div>
          </div>
        )}
      </motion.div>

      <BrandAttribution />
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<div className="min-h-screen" style={{ backgroundColor: 'var(--bg-base)' }} />}>
      <VerifyEmailContent />
    </Suspense>
  );
}
