'use client';
import { isNativeApp, startNativeTikTokConnect } from '@/lib/native';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Check, Loader2 } from 'lucide-react';
import { API_BASE, apiFetch, brandFetch, getBrandId, getCurrentUser } from '@/lib/api';
import { EngineEventsProvider } from '@/lib/EngineEventsContext';
import { capture } from '@/lib/posthog';
import { Logo } from '@/components/logo';
import { KayoFigure, KayoSays } from '@/components/kayo/Kayo';
import UploadDropzone from '@/components/media/UploadDropzone';
import {
  CONNECT_SKIPPED_KEY, OTHER_CATEGORY, SETUP_CATEGORIES, SETUP_RETURN_KEY,
  canSaveAnswer, composeDescription, firstSetupStep, parseDescription, stepNumber,
  type SetupCategory, type SetupStep,
} from '@/lib/setup-flow';
import '@/styles/welcome.css';

interface Me { onboardingCompleted?: boolean; onboardingSkipped?: boolean; fullName?: string | null }
interface Bootstrap {
  stats: { mediaCount: number };
  accounts: { socialAccounts: { platform: string; status: string; handle?: string }[] };
}

const readLocal = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const writeLocal = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private mode: the step just shows again */ } };

/**
 * First-run setup, led by Kayo: one question, connect TikTok, first upload.
 * Every step is optional except reaching the end; progress comes from real
 * server state (lib/setup-flow.ts), so it resumes anywhere. Nothing here
 * changes how connection or publishing work -- it links into the same
 * endpoints and screens the rest of the app uses.
 */
function Welcome() {
  const router = useRouter();
  const params = useSearchParams();
  const [step, setStep] = useState<SetupStep | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [category, setCategory] = useState<SetupCategory | null>(null);
  const [detail, setDetail] = useState('');
  const [tiktok, setTiktok] = useState<{ connected: boolean; handle?: string }>({ connected: false });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<'approval' | 'scheduled' | null>(null);
  const [usedSample, setUsedSample] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Only two fixed codes are accepted, so a crafted link can't put its own words on the page.
  const connectErrorCode = params.get('connect_error');
  const connectError = connectErrorCode === 'denied'
    ? "Access wasn't allowed on TikTok, so nothing was connected."
    : connectErrorCode ? "TikTok couldn't finish connecting. Nothing was changed." : null;
  const justConnected = params.get('connected') === '1';

  const load = useCallback(async () => {
    try {
      const [me, boot, brain] = await Promise.all([
        apiFetch<Me>('/auth/me'),
        brandFetch<Bootstrap>('/dashboard/bootstrap'),
        brandFetch<{ businessDescription?: string | null }>('/business-brain'),
      ]);
      const account = boot.accounts.socialAccounts.find((a) => a.platform === 'TIKTOK' && a.status === 'CONNECTED');
      setTiktok({ connected: !!account, handle: account?.handle });
      const answer = parseDescription(brain.businessDescription);
      setCategory(answer.category);
      setDetail(answer.detail);
      const next = firstSetupStep({
        completed: !!me.onboardingCompleted,
        describedBusiness: !!answer.category,
        tiktokConnected: !!account,
        connectSkipped: readLocal(CONNECT_SKIPPED_KEY) === '1',
        hasMedia: boot.stats.mediaCount > 0,
      });
      if (next === 'finished') { router.replace('/dashboard'); return; }
      // Back from TikTok with an error: show it on the connect step.
      setStep(connectError ? 'connect' : next);
      if (!me.onboardingSkipped) capture('onboarding_started', { resume_step: next });
    } catch {
      setLoadError(true);
    }
  }, [router, connectError]);

  // Load once on mount (and again from "Try again"). Deferred to a microtask
  // so no state is set synchronously inside the effect.
  useEffect(() => {
    if (!getCurrentUser()) { router.replace('/login'); return; }
    queueMicrotask(() => { void load(); });
  }, [load, router]);

  // Move focus to each new step's heading so keyboard and screen-reader users land on it.
  useEffect(() => {
    if (!step) return;
    capture('onboarding_step_viewed', { step });
    headingRef.current?.focus();
  }, [step]);

  const finish = useCallback(async (how: 'completed' | 'skipped', to: string) => {
    setSaving(true);
    try {
      await apiFetch('/auth/onboarding', { method: 'PATCH', body: JSON.stringify(how === 'completed' ? { completed: true } : { skipped: true }) });
      capture(how === 'completed' ? 'onboarding_completed' : 'onboarding_skipped', { at: step });
      router.push(to);
    } catch {
      setError("That didn't save. Check your connection and try again.");
      setSaving(false);
    }
  }, [router, step]);

  const saveAnswer = async () => {
    if (!category || !canSaveAnswer(category, detail)) return;
    setSaving(true); setError('');
    try {
      await brandFetch('/business-brain', { method: 'PATCH', body: JSON.stringify({ businessDescription: composeDescription(category, detail) }) });
      setStep(tiktok.connected || readLocal(CONNECT_SKIPPED_KEY) === '1' ? 'upload' : 'connect');
    } catch {
      setError("Your answer didn't save. It's still here; check your connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  const connectTikTok = () => {
    try { sessionStorage.setItem(SETUP_RETURN_KEY, '1'); } catch { /* the user just lands on Accounts instead */ }
    capture('connect_started', { platform: 'tiktok', from: 'setup' });
    if (isNativeApp()) { void startNativeTikTokConnect(getBrandId()).catch(() => { window.location.href = '/dashboard/integrations'; }); return; }
    window.location.href = `${API_BASE}/oauth/tiktok/connect?brandId=${encodeURIComponent(getBrandId())}`;
  };

  const onDraftReady = useCallback(async ({ terminal }: { terminal: 'approval' | 'scheduled' }) => {
    setResult(terminal);
    setStep('done');
    // The first draft is the goal of setup: record completion now, so leaving from here never brings them back.
    try { await apiFetch('/auth/onboarding', { method: 'PATCH', body: JSON.stringify({ completed: true }) }); capture('onboarding_completed', { at: 'first_draft' }); } catch { /* the dashboard checklist still covers it */ }
  }, []);

  if (loadError) {
    return (
      <Shell step={null}>
        <h1 className="welcome-title" tabIndex={-1}>Setup couldn&apos;t load.</h1>
        <p className="welcome-lede">Your account is fine. Check your connection, then try again.</p>
        <div className="welcome-actions">
          <button type="button" className="btn-primary-gradient touch-target px-6" onClick={() => { setLoadError(false); void load(); }}>Try again</button>
          <Link href="/dashboard" className="welcome-quiet">Go to the dashboard</Link>
        </div>
      </Shell>
    );
  }

  if (!step) {
    return (
      <Shell step={null}>
        <div role="status" className="welcome-loading"><Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /><span>Getting things ready…</span></div>
      </Shell>
    );
  }

  return (
    <Shell step={step}>
      {step === 'hello' && (
        <>
          <KayoSays live>Hi, I&apos;m Kayo. I&apos;ll help you get Oyinca ready for your brand.</KayoSays>
          <h1 ref={headingRef} tabIndex={-1} className="welcome-title">Let&apos;s set up Oyinca.</h1>
          <p className="welcome-lede">Three short steps: tell us what you post about, connect TikTok, and upload a video or photo. Oyinca then writes your first caption for you to review.</p>
          <div className="welcome-actions">
            <button type="button" className="btn-primary-gradient touch-target px-6" onClick={() => setStep('about')}>Get started</button>
            <button type="button" className="welcome-quiet" disabled={saving} onClick={() => void finish('skipped', '/dashboard')}>Explore first</button>
          </div>
        </>
      )}

      {step === 'about' && (
        <form onSubmit={(e) => { e.preventDefault(); void saveAnswer(); }}>
          <KayoSays live>This helps me write captions that sound like your brand.</KayoSays>
          <h1 ref={headingRef} tabIndex={-1} className="welcome-title">What do you post about?</h1>
          <fieldset className="welcome-chips">
            <legend className="sr-only">Pick the closest one</legend>
            {SETUP_CATEGORIES.map((c) => (
              <label key={c} className="welcome-chip" data-selected={category === c || undefined}>
                <input type="radio" name="category" value={c} checked={category === c} onChange={() => setCategory(c)} className="sr-only" />
                {category === c && <Check className="h-4 w-4" aria-hidden="true" />}
                {c}
              </label>
            ))}
          </fieldset>
          <label htmlFor="setup-detail" className="welcome-label">
            {category === OTHER_CATEGORY ? 'Tell us in a few words' : 'Add a sentence about your brand (optional)'}
          </label>
          <input
            id="setup-detail"
            className="welcome-input"
            value={detail}
            maxLength={280}
            onChange={(e) => setDetail(e.target.value)}
            placeholder={category === OTHER_CATEGORY ? 'e.g. Wedding photography in Abuja' : 'e.g. Handmade leather bags that last for years'}
          />
          {error && <p role="alert" className="welcome-error">{error}</p>}
          <div className="welcome-actions">
            <button type="submit" className="btn-primary-gradient touch-target px-6" disabled={saving || !canSaveAnswer(category, detail)}>
              {saving ? 'Saving…' : 'Continue'}
            </button>
            <BackButton onClick={() => setStep('hello')} />
          </div>
          <p className="welcome-hint">You can add more detail any time in Settings, under Your business.</p>
        </form>
      )}

      {step === 'connect' && (
        <>
          {connectError
            ? <KayoSays live>TikTok didn&apos;t finish connecting. You can try again, or do it later from Accounts.</KayoSays>
            : <KayoSays live>Connect TikTok so Oyinca can send your posts there. You approve every post first.</KayoSays>}
          <h1 ref={headingRef} tabIndex={-1} className="welcome-title">{tiktok.connected ? 'TikTok is connected.' : 'Connect your TikTok.'}</h1>
          {connectError && <p role="alert" className="welcome-error">{connectError}</p>}
          {tiktok.connected ? (
            <p className="welcome-lede">Connected{tiktok.handle ? ` as @${tiktok.handle.replace(/^@/, '')}` : ''}. Nothing more to do here.</p>
          ) : (
            <div className="welcome-permissions">
              <div>
                <h2>Oyinca can</h2>
                <ul>
                  <li>See your TikTok name and profile picture</li>
                  <li>See how your videos perform</li>
                  <li>Send the posts you approve to your TikTok</li>
                </ul>
              </div>
              <div>
                <h2>Oyinca can&apos;t</h2>
                <ul>
                  <li>Post anything you haven&apos;t approved</li>
                  <li>See your password or messages</li>
                </ul>
              </div>
            </div>
          )}
          <div className="welcome-actions">
            {tiktok.connected
              ? <button type="button" className="btn-primary-gradient touch-target px-6" onClick={() => setStep('upload')}>Continue</button>
              : <button type="button" className="btn-primary-gradient touch-target px-6" onClick={connectTikTok}>{connectError ? 'Try again' : 'Connect TikTok'}</button>}
            {!tiktok.connected && (
              <button type="button" className="welcome-quiet" onClick={() => { writeLocal(CONNECT_SKIPPED_KEY, '1'); capture('connect_skipped', { from: 'setup' }); setStep('upload'); }}>
                Do this later
              </button>
            )}
            <BackButton onClick={() => setStep('about')} />
          </div>
          {!tiktok.connected && <p className="welcome-hint">TikTok opens in this tab and brings you back here.</p>}
        </>
      )}

      {step === 'upload' && (
        <>
          <KayoSays live>
            {justConnected && tiktok.connected ? 'TikTok is connected. ' : ''}Pick a video or photo. I&apos;ll write the caption and hashtags.
          </KayoSays>
          <h1 ref={headingRef} tabIndex={-1} className="welcome-title">Upload your first post.</h1>
          {!tiktok.connected && <p className="welcome-lede">You can upload now and connect TikTok before you approve it.</p>}
          <div className="welcome-upload">
            <UploadDropzone onDraftReady={onDraftReady} sample={{ url: '/sample/oyinca-sample.mp4', filename: 'oyinca-sample.mp4' }} onSampleAdded={() => setUsedSample(true)} />
          </div>
          <div className="welcome-actions">
            <button type="button" className="welcome-quiet" disabled={saving} onClick={() => void finish('skipped', '/dashboard')}>Do this later</button>
            <BackButton onClick={() => setStep(tiktok.connected ? 'about' : 'connect')} />
          </div>
        </>
      )}

      {step === 'done' && (
        <>
          <KayoSays live>
            {usedSample ? 'Here is how I wrote the caption for the sample. It can’t be posted. Reject it and upload your own video.' : result === 'scheduled' ? 'Done. Your post is prepared and scheduled. You can change it any time.' : 'Your draft is ready. Check the caption, then approve it.'}
          </KayoSays>
          <h1 ref={headingRef} tabIndex={-1} className="welcome-title">{usedSample ? 'Your sample draft is ready.' : result === 'scheduled' ? 'Your first post is scheduled.' : 'Your first draft is ready.'}</h1>
          <p className="welcome-lede">
            {usedSample
              ? 'The sample is only for seeing how Oyinca writes. Reject it in Review, then upload your own video to post.'
              : result === 'scheduled'
                ? 'Autopilot scheduled it for you. Nothing goes to TikTok until it is due.'
                : 'Nothing is posted until you approve it. You can edit the caption, hashtags and time first.'}
          </p>
          <div className="welcome-actions">
            <Link href={result === 'scheduled' ? '/dashboard/scheduled' : '/dashboard/approval-queue'} className="btn-primary-gradient touch-target px-6">
              {result === 'scheduled' ? 'See scheduled posts' : 'Review your draft'}
            </Link>
            <Link href="/dashboard" className="welcome-quiet">Go to the dashboard</Link>
          </div>
        </>
      )}
    </Shell>
  );
}

function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="welcome-quiet welcome-back" onClick={onClick}>
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />Back
    </button>
  );
}

function Shell({ step, children }: { step: SetupStep | null; children: React.ReactNode }) {
  const n = step ? stepNumber(step) : null;
  return (
    <div className="welcome">
      <header className="welcome-top">
        <Link href="/dashboard" aria-label="Oyinca dashboard" className="welcome-brand"><Logo variant="full" size="md" /></Link>
        {n && (
          <div className="welcome-progress">
            <span>Step {n} of 3</span>
            <div aria-hidden="true">{[1, 2, 3].map((i) => <i key={i} data-on={i <= n || undefined} />)}</div>
          </div>
        )}
      </header>
      <main className="welcome-main">
        <section className="welcome-card" aria-live="off">{children}</section>
        <div className="welcome-stage" aria-hidden="true"><KayoFigure /></div>
      </main>
    </div>
  );
}

export default function WelcomePage() {
  return (
    <EngineEventsProvider>
      <Suspense fallback={null}>
        <Welcome />
      </Suspense>
    </EngineEventsProvider>
  );
}
