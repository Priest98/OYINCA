'use client';

import { errorText } from '@/lib/errors';
import Link from 'next/link';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, CornerDownLeft, Loader2 } from 'lucide-react';
import { useTurnstile } from '@/lib/turnstile';

/**
 * Early access application, one question per screen (Typeform style), in five
 * short sections. Benefits sit on the intro screen only. The brand answers
 * seed the member's Business Brain when they're accepted. Option lists mirror
 * apps/api/src/marketing/dto/operator-application.dto.ts.
 */
const DESCRIBES_YOU = ['Content creator', 'Business owner', 'Personal brand', 'Social media manager or agency', 'Other'];
const AGENCY = 'Social media manager or agency';
const ACCOUNT_BANDS = ['1', '2–3', '4–6', '7–10', '11+'];
const NICHES = ['Education', 'Entertainment', 'Comedy', 'Fashion and beauty', 'Lifestyle', 'Business and entrepreneurship', 'Technology', 'Food', 'Fitness and sports', 'Personal development', 'Religion and spirituality', 'Travel', 'Other'];
const CONTENT_TYPES = ['Educational', 'Entertaining', 'Storytelling', 'Promotional', 'Tutorials', 'Reviews', 'Behind the scenes', 'Other'];
const TONES = ['Professional', 'Casual', 'Funny', 'Inspirational', 'Conversational', 'Bold and opinionated', 'Story-driven'];
const CONTENT_READINESS = ['Enough for 30+ days', 'Enough for 14–29 days', 'Enough for 7–13 days', 'A few videos (under 7 days)', 'Nothing ready, but I create regularly'];
const VIDEOS_READY = ['None yet', '1–5', '6–10', '11–20', '21–30', 'More than 30'];
const POSTS_PER_WEEK = ['Less than once', '1–2', '3–5', '6–10', 'More than 10'];
const CHALLENGES = ['Finding time to post', 'Writing captions and hashtags', 'Remembering to publish', 'Knowing the best time to post', 'Managing several accounts', 'Staying consistent'];
const GOALS = ['Grow followers', 'Increase engagement', 'Generate leads', 'Drive sales', 'Build brand awareness', 'Build a community'];
const YES_MAYBE_NO = ['Yes', 'Maybe', 'No'];
const PRICE_ANSWERS = ['Yes', 'Only if cheaper', 'No'];
const LETTERS = 'ABCDEFGHIJKLMN';
const MAX_NICHES = 4;
const SECTIONS = ['About you', 'Your brand', 'Your content', 'Your goals', 'Your commitment'] as const;

const BENEFITS = [
  { title: '2 months of Pro, free.', body: 'Every feature. No card.' },
  { title: 'A personal setup.', body: 'We connect your TikTok and get your publishing ready with you.' },
  { title: 'A direct line to the founder.', body: 'Support on WhatsApp when you need it.' },
  { title: 'First access to new features.', body: 'And a real say in what we build next.' },
];

type Form = {
  fullName: string; email: string; whatsappNumber: string;
  describesYou: string; accountsManaged: string; tiktokUsername: string;
  niches: string[]; brandDescription: string; targetAudience: string; contentTypes: string[]; tone: string;
  contentReadiness: string; videosReady: string; postsPerWeek: string;
  challenges: string[]; goal: string; successIn30Days: string;
  willConnectTikTok: string; willUse30Days: string; willGiveFeedback: string;
  priceResponse: string; priceComment: string; consentAuthorised: boolean; consentData: boolean;
};
type TextKey = 'fullName' | 'email' | 'whatsappNumber' | 'tiktokUsername' | 'brandDescription' | 'targetAudience' | 'successIn30Days';
type SingleKey = 'describesYou' | 'accountsManaged' | 'tone' | 'contentReadiness' | 'videosReady' | 'postsPerWeek' | 'goal' | 'willConnectTikTok' | 'willUse30Days' | 'willGiveFeedback' | 'priceResponse';
type MultiKey = 'niches' | 'contentTypes' | 'challenges';
type Section = (typeof SECTIONS)[number];

type Question = { section: Section } & (
  | { id: TextKey; kind: 'text' | 'email' | 'tel' | 'textarea'; title: string; help?: string; placeholder?: string; check: (f: Form) => string | null }
  | { id: SingleKey; kind: 'single'; title: string; help?: string; options: string[] }
  | { id: MultiKey; kind: 'multi'; title: string; help?: string; options: string[]; max?: number }
  | { id: 'consent'; kind: 'consent'; title: string }
);

const EMPTY: Form = {
  fullName: '', email: '', whatsappNumber: '',
  describesYou: '', accountsManaged: '', tiktokUsername: '',
  niches: [], brandDescription: '', targetAudience: '', contentTypes: [], tone: '',
  contentReadiness: '', videosReady: '', postsPerWeek: '',
  challenges: [], goal: '', successIn30Days: '',
  willConnectTikTok: '', willUse30Days: '', willGiveFeedback: '',
  priceResponse: '', priceComment: '', consentAuthorised: false, consentData: false,
};

function questionsFor(f: Form): Question[] {
  const agency = f.describesYou === AGENCY;
  const first = f.fullName.trim().split(/\s+/)[0] || '';
  const price = agency ? '₦12,000 a month per client account (min. 3)' : '₦20,000 a month';
  const list: (Question | false)[] = [
    { section: 'About you', id: 'fullName', kind: 'text', title: 'What should we call you?', placeholder: 'Your name', check: (x) => (x.fullName.trim().length < 2 ? 'Add your name.' : null) },
    { section: 'About you', id: 'email', kind: 'email', title: first ? `Thanks, ${first}. What’s your email?` : 'What’s your email?', help: 'If you’re chosen, sign up with this email and Pro switches on for you.', placeholder: 'name@example.com', check: (x) => (/^\S+@\S+\.\S+$/.test(x.email.trim()) ? null : 'Add a valid email.') },
    { section: 'About you', id: 'whatsappNumber', kind: 'tel', title: 'Your WhatsApp number?', help: 'This is how we’ll reach you. Include the country code.', placeholder: '+234 801 234 5678', check: (x) => (/^\+?[0-9 ()-]{7,20}$/.test(x.whatsappNumber.trim()) ? null : 'Add your WhatsApp number with country code.') },
    { section: 'About you', id: 'describesYou', kind: 'single', title: 'What best describes you?', options: DESCRIBES_YOU },
    agency && { section: 'About you', id: 'accountsManaged', kind: 'single', title: 'How many TikTok accounts do you manage?', options: ACCOUNT_BANDS },
    { section: 'About you', id: 'tiktokUsername', kind: 'text', title: agency ? 'Your main TikTok username?' : 'What’s your TikTok username?', placeholder: '@yourname', check: (x) => (/^@?[A-Za-z0-9._]{2,24}$/.test(x.tiktokUsername.trim()) ? null : 'Add your TikTok username.') },
    { section: 'Your brand', id: 'niches', kind: 'multi', title: 'What’s your content niche?', help: `Choose up to ${MAX_NICHES}.`, options: NICHES, max: MAX_NICHES },
    { section: 'Your brand', id: 'brandDescription', kind: 'textarea', title: 'Describe your brand in a sentence or two.', help: 'Oyinca uses this to write captions that sound like you.', placeholder: 'e.g. Affordable everyday fashion for young women in Lagos.', check: (x) => (x.brandDescription.trim().length < 5 ? 'A sentence is enough.' : null) },
    { section: 'Your brand', id: 'targetAudience', kind: 'text', title: 'Who is your audience?', placeholder: 'e.g. students and young professionals', check: (x) => (x.targetAudience.trim().length < 3 ? 'Tell us who you post for.' : null) },
    { section: 'Your brand', id: 'contentTypes', kind: 'multi', title: 'What kind of content do you post?', help: 'Choose all that apply.', options: CONTENT_TYPES },
    { section: 'Your brand', id: 'tone', kind: 'single', title: 'Which tone fits your brand best?', options: TONES },
    { section: 'Your content', id: 'contentReadiness', kind: 'single', title: 'How much content do you have ready to publish?', help: 'Videos you could upload to Oyinca during early access. You don’t need 30 days to apply.', options: CONTENT_READINESS },
    { section: 'Your content', id: 'videosReady', kind: 'single', title: 'Roughly how many videos are ready to upload?', options: VIDEOS_READY },
    { section: 'Your content', id: 'postsPerWeek', kind: 'single', title: 'How often do you post now?', help: 'Times a week.', options: POSTS_PER_WEEK },
    { section: 'Your goals', id: 'challenges', kind: 'multi', title: 'What makes posting consistently hard?', help: 'Choose all that apply.', options: CHALLENGES },
    { section: 'Your goals', id: 'goal', kind: 'single', title: 'What’s your main goal on TikTok right now?', options: GOALS },
    { section: 'Your goals', id: 'successIn30Days', kind: 'textarea', title: 'What would a great first 30 days with Oyinca look like?', help: 'Optional, but it helps us help you.', placeholder: 'e.g. Posting every day without spending my evenings on it.', check: () => null },
    { section: 'Your commitment', id: 'willConnectTikTok', kind: 'single', title: 'Are you comfortable connecting your TikTok to Oyinca?', help: 'You approve every post. Oyinca never posts without you.', options: YES_MAYBE_NO },
    { section: 'Your commitment', id: 'willUse30Days', kind: 'single', title: 'Can you publish through Oyinca for at least 30 days?', options: YES_MAYBE_NO },
    { section: 'Your commitment', id: 'willGiveFeedback', kind: 'single', title: 'Will you share honest feedback along the way?', help: 'A short WhatsApp check-in or call every two weeks.', options: YES_MAYBE_NO },
    { section: 'Your commitment', id: 'priceResponse', kind: 'single', title: `After your free two months, would you pay ${price}?`, help: 'No obligation. We just want to know.', options: PRICE_ANSWERS },
    { section: 'Your commitment', id: 'consent', kind: 'consent', title: 'Last thing.' },
  ];
  return list.filter(Boolean) as Question[];
}

function isAnswered(q: Question, f: Form): string | null {
  if (q.kind === 'text' || q.kind === 'email' || q.kind === 'tel' || q.kind === 'textarea') return q.check(f);
  if (q.kind === 'single') return f[q.id] ? null : 'Choose one.';
  if (q.kind === 'multi') return f[q.id].length ? null : 'Choose at least one.';
  return f.consentAuthorised && f.consentData ? null : 'Tick both boxes to send.';
}

export function EarlyAccessApplication() {
  const [f, setF] = useState<Form>(EMPTY);
  const [index, setIndex] = useState(-1); // -1 = intro
  const [direction, setDirection] = useState<'up' | 'down'>('up');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<{ existing: boolean; placeNumber?: number | null } | null>(null);
  // null while loading; the form stays usable if this check fails (the server enforces the cap anyway).
  const [places, setPlaces] = useState<{ places: number; remaining: number; open: boolean } | null>(null);
  const [closed, setClosed] = useState(false);
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const advanceTimer = useRef<number | null>(null);
  const botCheckRef = useRef<HTMLDivElement | null>(null);
  const getBotCheckToken = useTurnstile(botCheckRef);

  const questions = useMemo(() => questionsFor(f), [f]);
  const q = index >= 0 ? questions[Math.min(index, questions.length - 1)] : null;
  const progress = index < 0 ? 0 : Math.round((index / questions.length) * 100);

  useEffect(() => {
    const t = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, [index]);
  useEffect(() => () => { if (advanceTimer.current) window.clearTimeout(advanceTimer.current); }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/marketing/early-access/availability')
      .then((r) => (r.ok ? r.json() : null))
      .then((a) => { if (active && a) { setPlaces(a); if (!a.open) setClosed(true); } })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const submit = useCallback(async (form: Form) => {
    setSending(true);
    setError(null);
    try {
      const turnstileToken = await getBotCheckToken();
      let a: { utmSource?: string; utmMedium?: string; utmCampaign?: string } = {};
      try { a = JSON.parse(localStorage.getItem('oyinca_attribution') || '{}'); } catch { /* storage may be blocked */ }
      const agency = form.describesYou === AGENCY;
      const res = await fetch('/api/marketing/early-access/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: form.fullName.trim(), email: form.email.trim(), whatsappNumber: form.whatsappNumber.trim(),
          describesYou: form.describesYou, accountsManaged: agency ? form.accountsManaged || undefined : undefined,
          tiktokUsername: form.tiktokUsername.trim(),
          niches: form.niches, brandDescription: form.brandDescription.trim(), targetAudience: form.targetAudience.trim(),
          contentTypes: form.contentTypes, tone: form.tone,
          contentReadiness: form.contentReadiness, videosReady: form.videosReady, postsPerWeek: form.postsPerWeek,
          challenges: form.challenges, goal: form.goal, successIn30Days: form.successIn30Days.trim() || undefined,
          willConnectTikTok: form.willConnectTikTok, willUse30Days: form.willUse30Days, willGiveFeedback: form.willGiveFeedback,
          priceResponse: form.priceResponse, priceComment: form.priceComment.trim() || undefined,
          consentAuthorised: form.consentAuthorised, consentData: form.consentData,
          utmSource: a.utmSource || undefined, utmMedium: a.utmMedium || undefined, utmCampaign: a.utmCampaign || undefined,
          turnstileToken: turnstileToken || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data?.code === 'EARLY_ACCESS_FULL') { setClosed(true); return; }
      if (!res.ok) {
        const m = Array.isArray(data?.message) ? data.message[0] : errorText(data);
        throw new Error(m || 'We couldn’t send that. Try again.');
      }
      setDone({ existing: Boolean(data.isExisting), placeNumber: data.placeNumber ?? null });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'We couldn’t send that. Try again.');
    } finally {
      setSending(false);
    }
  }, [getBotCheckToken]);

  const go = useCallback((to: number) => {
    setDirection(to > index ? 'up' : 'down');
    setError(null);
    setIndex(to);
  }, [index]);

  const next = useCallback((form: Form = f) => {
    if (!q) { go(0); return; }
    const problem = isAnswered(q, form);
    if (problem) { setError(problem); return; }
    const list = questionsFor(form);
    const at = list.findIndex((x) => x.id === q.id);
    if (at >= list.length - 1) void submit(form);
    else go(at + 1);
  }, [f, q, go, submit]);

  const back = () => { if (index > 0) go(index - 1); else go(-1); };

  const pick = useCallback((key: SingleKey, value: string) => {
    const updated = { ...f, [key]: value };
    setF(updated);
    setError(null);
    if (advanceTimer.current) window.clearTimeout(advanceTimer.current);
    // A short pause so the choice is seen before moving on.
    if (key !== 'priceResponse') advanceTimer.current = window.setTimeout(() => next(updated), 320);
  }, [f, next]);

  const toggle = useCallback((key: MultiKey, value: string, max?: number) => {
    if (max && !f[key].includes(value) && f[key].length >= max) {
      setError(`Choose up to ${max}. Untick one to swap it.`);
      return;
    }
    setF((p) => ({ ...p, [key]: p[key].includes(value) ? p[key].filter((x) => x !== value) : [...p[key], value] }));
    setError(null);
  }, [f]);

  // Letter keys pick options; Enter continues (Shift+Enter is a new line in long answers).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (done || sending) return;
      const target = e.target as HTMLElement;
      const typing = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA';
      // Enter on an answer button continues rather than toggling it again;
      // other buttons (OK, back, Start) keep their own Enter behaviour.
      const answerButton = target.classList?.contains('ea-option');
      if (e.key === 'Enter' && !e.shiftKey && (target.tagName !== 'BUTTON' || answerButton)) {
        e.preventDefault();
        next();
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey || !q) return;
      const i = LETTERS.indexOf(e.key.toUpperCase());
      if (i < 0) return;
      if (q.kind === 'single' && q.options[i]) pick(q.id, q.options[i]);
      if (q.kind === 'multi' && q.options[i]) toggle(q.id, q.options[i], q.max);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [q, next, pick, toggle, done, sending]);

  if (closed && !done) {
    return (
      <div className="ea-screen ea-enter-up" role="status">
        <div className="ea-body">
          <p className="ea-eyebrow">Early access</p>
          <h1 className="ea-title ea-title-xl">The form is closed.</h1>
          <p className="ea-help">All {places?.places ?? 15} places are taken. Check back later, we’ll open more soon.</p>
          <Link className="ls-btn ls-btn-quiet" href="/">Back to Oyinca</Link>
        </div>
      </div>
    );
  }

  if (done) {
    return (
      <div className="ea-screen ea-enter-up" role="status">
        <div className="ea-body">
          <span className="ea-done-mark" aria-hidden="true"><Check className="w-6 h-6" /></span>
          {!done.existing && done.placeNumber && <p className="ea-eyebrow">You’re number {done.placeNumber} of {places?.places ?? 15}</p>}
          <h1 className="ea-title">{done.existing ? 'We already have your application.' : 'Application received.'}</h1>
          <p className="ea-help">We pick members by hand and reply on WhatsApp within a few days. If you’re chosen, sign up with <strong>{f.email.trim()}</strong> and Pro is switched on for you.</p>
          <Link className="ls-btn ls-btn-quiet" href="/">Back to Oyinca</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="ea-shell">
      <div className="ea-progress" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
        <span style={{ width: `${progress}%` }} />
      </div>

      {!q ? (
        <div className="ea-screen ea-enter-up" key="intro">
          <div className="ea-body">
            <p className="ea-eyebrow">Early access · {places ? `${places.remaining} of ${places.places} places left` : '15 places'}</p>
            <h1 className="ea-title ea-title-xl">Your content deserves more than your camera roll.</h1>
            <p className="ea-lede">15 places. 2 months of Oyinca Pro. Free.</p>
            <p className="ea-help">You already have the ideas and the videos. Oyinca writes your captions and hashtags, picks a good time and publishes to TikTok once you approve.</p>
            <ul className="ea-benefits">
              {BENEFITS.map((b) => (
                <li key={b.title}><Check className="w-4 h-4" aria-hidden="true" /><span><strong>{b.title}</strong> {b.body}</span></li>
              ))}
            </ul>
            <p className="ea-fine">For creators, educators, business owners and social media managers on TikTok. No follower minimum. No card, and no obligation after two months.</p>
            <div className="ea-actions">
              <button type="button" className="ls-btn ls-btn-primary" onClick={() => go(0)}>
                Apply for a place <ArrowRight className="w-4 h-4" />
              </button>
              <span className="ea-hint">About 4 minutes</span>
            </div>
          </div>
        </div>
      ) : (
        <form
          key={q.id}
          className={`ea-screen ea-enter-${direction}`}
          onSubmit={(e) => { e.preventDefault(); next(); }}
          noValidate
        >
          <div className="ea-body">
            <p className="ea-count">
              <span>{q.section}</span>
              <span aria-hidden="true">·</span>
              <span>Step {SECTIONS.indexOf(q.section) + 1} of {SECTIONS.length}</span>
            </p>
            <h1 className="ea-title" id={`q-${q.id}`}>{q.title}</h1>
            {'help' in q && q.help && <p className="ea-help">{q.help}</p>}

            {(q.kind === 'text' || q.kind === 'email' || q.kind === 'tel') && (
              <input
                ref={(el) => { inputRef.current = el; }}
                aria-labelledby={`q-${q.id}`}
                className="ea-input"
                type={q.kind}
                inputMode={q.kind === 'tel' ? 'tel' : q.kind === 'email' ? 'email' : 'text'}
                autoComplete={q.id === 'fullName' ? 'name' : q.id === 'email' ? 'email' : q.id === 'whatsappNumber' ? 'tel' : q.id === 'tiktokUsername' ? 'username' : 'off'}
                placeholder={q.placeholder}
                value={f[q.id]}
                onChange={(e) => { setF((p) => ({ ...p, [q.id]: e.target.value })); setError(null); }}
              />
            )}

            {q.kind === 'textarea' && (
              <textarea
                ref={(el) => { inputRef.current = el; }}
                aria-labelledby={`q-${q.id}`}
                className="ea-input ea-textarea"
                rows={3}
                maxLength={q.id === 'brandDescription' ? 400 : 600}
                placeholder={q.placeholder}
                value={f[q.id]}
                onChange={(e) => { setF((p) => ({ ...p, [q.id]: e.target.value })); setError(null); }}
              />
            )}

            {(q.kind === 'single' || q.kind === 'multi') && (
              <div className="ea-options" data-many={q.options.length > 8 || undefined} role={q.kind === 'single' ? 'radiogroup' : 'group'} aria-labelledby={`q-${q.id}`}>
                {q.options.map((opt, i) => {
                  const on = q.kind === 'single' ? f[q.id] === opt : f[q.id].includes(opt);
                  return (
                    <button
                      type="button"
                      key={opt}
                      role={q.kind === 'single' ? 'radio' : 'checkbox'}
                      aria-checked={on}
                      className="ea-option"
                      data-on={on}
                      onClick={() => (q.kind === 'single' ? pick(q.id, opt) : toggle(q.id, opt, q.max))}
                    >
                      <kbd aria-hidden="true">{LETTERS[i]}</kbd>
                      <span>{opt}</span>
                      {on && <Check className="w-4 h-4 ea-option-check" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            )}

            {q.id === 'priceResponse' && f.priceResponse && f.priceResponse !== 'Yes' && (
              <input
                className="ea-input ea-input-sm"
                aria-label="What would feel fair? (optional)"
                placeholder="What would feel fair? (optional)"
                maxLength={300}
                value={f.priceComment}
                onChange={(e) => setF((p) => ({ ...p, priceComment: e.target.value }))}
              />
            )}

            {q.kind === 'consent' && (
              <div className="ea-consents">
                <label className="ea-consent">
                  <input type="checkbox" checked={f.consentAuthorised} onChange={(e) => { setF((p) => ({ ...p, consentAuthorised: e.target.checked })); setError(null); }} />
                  <span>I’ll only connect TikTok accounts I’m allowed to manage.</span>
                </label>
                <label className="ea-consent">
                  <input type="checkbox" checked={f.consentData} onChange={(e) => { setF((p) => ({ ...p, consentData: e.target.checked })); setError(null); }} />
                  <span>I agree to how Oyinca uses my data (<a href="/privacy" target="_blank" rel="noreferrer">privacy</a>).</span>
                </label>
              </div>
            )}

            {error && <p className="ea-error" role="alert">{error}</p>}

            <div className="ea-actions">
              <button type="submit" className="ls-btn ls-btn-primary" disabled={sending}>
                {sending ? <><Loader2 className="w-4 h-4 animate-spin" /> Sending</> : q.kind === 'consent' ? 'Send application' : <>OK <Check className="w-4 h-4" /></>}
              </button>
              {q.kind !== 'consent' && (
                <span className="ea-hint ea-hint-keys">press <strong>Enter</strong> <CornerDownLeft className="w-3.5 h-3.5" aria-hidden="true" /></span>
              )}
            </div>
          </div>
        </form>
      )}

      {index >= 0 && <nav className="ea-nav" aria-label="Question navigation">
        <button type="button" onClick={back} aria-label="Previous question" disabled={sending}><ArrowLeft className="w-4 h-4" /></button>
        <button type="button" onClick={() => next()} aria-label="Next question" disabled={sending}><ArrowRight className="w-4 h-4" /></button>
      </nav>}
      {/* Bot check: invisible unless Cloudflare needs the person to tick a box. */}
      <div ref={botCheckRef} className="ea-botcheck" />
    </div>
  );
}
