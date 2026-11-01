'use client';

import { errorText } from '@/lib/errors';
import Link from 'next/link';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, CornerDownLeft, Loader2 } from 'lucide-react';

/**
 * Early access application, one question per screen (Typeform style). The
 * benefits sit on the intro screen only. Option lists mirror
 * apps/api/src/marketing/dto/operator-application.dto.ts.
 */
const MANAGES_FOR = ['My business', 'Clients', 'Both'];
const ACCOUNT_BANDS = ['1', '2–3', '4–6', '7–10', '11+'];
const PLATFORMS = ['TikTok', 'Instagram', 'Facebook', 'WhatsApp Business', 'X', 'LinkedIn', 'YouTube'];
const FEE_BANDS = ['Under ₦30k', '₦30k–₦50k', '₦50k–₦100k', '₦100k–₦150k', 'Over ₦150k'];
const APPROVAL_METHODS = ['WhatsApp', 'Email', 'Google Drive', 'Calls', 'They don’t'];
const CONTENT_READINESS = ['30+ days ready', '14–29 days ready', 'Under 14 days, but I can create more', 'Not yet'];
const CONTENT_LOCATION = ['On my phone or computer', 'Google Drive or cloud', 'Only in TikTok drafts', 'I create as I go'];
const TIME_SINKS = ['Content ideas', 'Captions & hashtags', 'Planning', 'Posting on time', 'Knowing what works', 'Replying to comments'];
const CLIENT_TIME_SINKS = ['Client approvals', 'Client reports'];
const YES_MAYBE_NO = ['Yes', 'Maybe', 'No'];
const PRICE_ANSWERS = ['Yes', 'Only if cheaper', 'No'];
const LETTERS = 'ABCDEFGHIJ';

const BENEFITS = [
  { title: 'Pro, free for 60 days', body: 'Every feature. No card.' },
  { title: 'Shape what we build', body: 'Your feedback sets the roadmap.' },
  { title: 'A direct line', body: 'WhatsApp with the founder.' },
];

type Form = {
  fullName: string; email: string; whatsappNumber: string; country: string;
  managesFor: string; clientsManaged: string; platforms: string[]; clientIndustries: string;
  feePerClient: string; approvalMethod: string; contentReadiness: string; contentLocation: string;
  timeSinks: string[]; biggestHeadache: string; willConnectThree: string; willJoinFeedbackCalls: string;
  priceResponse: string; priceComment: string; consentAuthorised: boolean; consentData: boolean;
};
type TextKey = 'fullName' | 'email' | 'whatsappNumber' | 'country' | 'clientIndustries' | 'biggestHeadache';
type SingleKey = 'managesFor' | 'clientsManaged' | 'feePerClient' | 'approvalMethod' | 'contentReadiness' | 'contentLocation' | 'willConnectThree' | 'willJoinFeedbackCalls' | 'priceResponse';
type MultiKey = 'platforms' | 'timeSinks';

type Question =
  | { id: TextKey; kind: 'text' | 'email' | 'tel' | 'textarea'; title: string; help?: string; placeholder?: string; check: (f: Form) => string | null }
  | { id: SingleKey; kind: 'single'; title: string; help?: string; options: string[]; optional?: boolean }
  | { id: MultiKey; kind: 'multi'; title: string; help?: string; options: string[] }
  | { id: 'consent'; kind: 'consent'; title: string };

const EMPTY: Form = {
  fullName: '', email: '', whatsappNumber: '', country: 'Nigeria',
  managesFor: '', clientsManaged: '', platforms: [], clientIndustries: '',
  feePerClient: '', approvalMethod: '', contentReadiness: '', contentLocation: '',
  timeSinks: [], biggestHeadache: '', willConnectThree: '', willJoinFeedbackCalls: '',
  priceResponse: '', priceComment: '', consentAuthorised: false, consentData: false,
};

function questionsFor(f: Form): Question[] {
  const forClients = f.managesFor === 'Clients' || f.managesFor === 'Both';
  const first = f.fullName.trim().split(/\s+/)[0] || '';
  const price = f.managesFor === 'My business' ? '₦20,000 a month' : '₦12,000 a month per client account (min. 3)';
  const list: (Question | false)[] = [
    { id: 'fullName', kind: 'text', title: 'What’s your name?', placeholder: 'Your full name', check: (x) => (x.fullName.trim().length < 2 ? 'Add your name.' : null) },
    { id: 'email', kind: 'email', title: first ? `Thanks, ${first}. What’s your email?` : 'What’s your email?', help: 'Sign up with this email later and Pro is switched on for you.', placeholder: 'name@example.com', check: (x) => (/^\S+@\S+\.\S+$/.test(x.email.trim()) ? null : 'Add a valid email.') },
    { id: 'whatsappNumber', kind: 'tel', title: 'Your WhatsApp number?', help: 'This is how we reach you. Include the country code.', placeholder: '+234 801 234 5678', check: (x) => (/^\+?[0-9 ()-]{7,20}$/.test(x.whatsappNumber.trim()) ? null : 'Add your WhatsApp number with country code.') },
    { id: 'country', kind: 'text', title: 'Where are you based?', placeholder: 'Country', check: (x) => (x.country.trim().length < 2 ? 'Add your country.' : null) },
    { id: 'managesFor', kind: 'single', title: 'Whose social media do you run?', options: MANAGES_FOR },
    { id: 'clientsManaged', kind: 'single', title: forClients ? 'How many accounts do you run?' : 'How many accounts does your business have?', options: ACCOUNT_BANDS },
    { id: 'platforms', kind: 'multi', title: 'Which platforms?', help: 'Choose all that apply.', options: PLATFORMS },
    { id: 'clientIndustries', kind: 'text', title: forClients ? 'What kinds of businesses are your clients?' : 'What does your business do?', placeholder: forClients ? 'e.g. fashion, food, real estate' : 'e.g. bakery in Lekki', check: (x) => (x.clientIndustries.trim().length < 2 ? 'Tell us the kind of business.' : null) },
    forClients && { id: 'feePerClient', kind: 'single', title: 'What do you charge each client a month?', options: FEE_BANDS },
    forClients && { id: 'approvalMethod', kind: 'single', title: 'How do clients approve posts today?', options: APPROVAL_METHODS, optional: true },
    { id: 'contentReadiness', kind: 'single', title: 'How much content do you have ready to post?', help: 'Videos or photos you could post today, counted in days of posting.', options: CONTENT_READINESS },
    { id: 'contentLocation', kind: 'single', title: 'Where is that content now?', help: 'Content saved only as TikTok drafts can’t be uploaded until you save it to your phone.', options: CONTENT_LOCATION },
    { id: 'timeSinks', kind: 'multi', title: 'What takes most of your time?', help: 'Choose all that apply.', options: forClients ? [...TIME_SINKS, ...CLIENT_TIME_SINKS] : TIME_SINKS },
    { id: 'biggestHeadache', kind: 'textarea', title: 'What’s your biggest headache with social media right now?', placeholder: 'Type your answer…', check: (x) => (x.biggestHeadache.trim().length < 5 ? 'A few words is fine.' : null) },
    { id: 'willConnectThree', kind: 'single', title: forClients ? 'Will you connect at least 3 accounts during early access?' : 'Will you connect your accounts and post through Oyinca?', options: YES_MAYBE_NO },
    { id: 'willJoinFeedbackCalls', kind: 'single', title: 'Can you join a 20-minute feedback call every two weeks?', options: YES_MAYBE_NO },
    { id: 'priceResponse', kind: 'single', title: `After early access, would you pay ${price}?`, options: PRICE_ANSWERS },
    { id: 'consent', kind: 'consent', title: 'Last thing.' },
  ];
  return list.filter(Boolean) as Question[];
}

function isAnswered(q: Question, f: Form): string | null {
  if (q.kind === 'text' || q.kind === 'email' || q.kind === 'tel' || q.kind === 'textarea') return q.check(f);
  if (q.kind === 'single') return q.optional || f[q.id] ? null : 'Choose one.';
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
      let a: { utmSource?: string; utmMedium?: string; utmCampaign?: string } = {};
      try { a = JSON.parse(localStorage.getItem('oyinca_attribution') || '{}'); } catch { /* storage may be blocked */ }
      const forClients = form.managesFor !== 'My business';
      const res = await fetch('/api/marketing/early-access/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: form.fullName.trim(), email: form.email.trim(), whatsappNumber: form.whatsappNumber.trim(), country: form.country.trim(),
          managesFor: form.managesFor, clientsManaged: form.clientsManaged, platforms: form.platforms, clientIndustries: form.clientIndustries.trim(),
          feePerClient: forClients ? form.feePerClient || undefined : undefined, approvalMethod: forClients ? form.approvalMethod || undefined : undefined,
          contentReadiness: form.contentReadiness, contentLocation: form.contentLocation,
          timeSinks: form.timeSinks, biggestHeadache: form.biggestHeadache.trim(),
          willConnectThree: form.willConnectThree, willJoinFeedbackCalls: form.willJoinFeedbackCalls,
          priceResponse: form.priceResponse, priceComment: form.priceComment.trim() || undefined,
          consentAuthorised: form.consentAuthorised, consentData: form.consentData,
          utmSource: a.utmSource || undefined, utmMedium: a.utmMedium || undefined, utmCampaign: a.utmCampaign || undefined,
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
  }, []);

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

  const toggle = useCallback((key: MultiKey, value: string) => {
    setF((p) => ({ ...p, [key]: p[key].includes(value) ? p[key].filter((x) => x !== value) : [...p[key], value] }));
    setError(null);
  }, []);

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
      if (q.kind === 'multi' && q.options[i]) toggle(q.id, q.options[i]);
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
            <h1 className="ea-title ea-title-xl">Your social media, handled.</h1>
            <p className="ea-help">For business owners and social media managers. Oyinca writes your captions, picks the time and posts to TikTok once you approve.</p>
            <ul className="ea-benefits">
              {BENEFITS.map((b) => (
                <li key={b.title}><Check className="w-4 h-4" aria-hidden="true" /><span><strong>{b.title}</strong> {b.body}</span></li>
              ))}
            </ul>
            <div className="ea-actions">
              <button type="button" className="ls-btn ls-btn-primary" onClick={() => go(0)} autoFocus>
                Start <ArrowRight className="w-4 h-4" />
              </button>
              <span className="ea-hint">Takes about 3 minutes</span>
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
            <p className="ea-count">{index + 1} of {questions.length}</p>
            <h1 className="ea-title" id={`q-${q.id}`}>{q.title}</h1>
            {'help' in q && q.help && <p className="ea-help">{q.help}</p>}

            {(q.kind === 'text' || q.kind === 'email' || q.kind === 'tel') && (
              <input
                ref={(el) => { inputRef.current = el; }}
                aria-labelledby={`q-${q.id}`}
                className="ea-input"
                type={q.kind}
                inputMode={q.kind === 'tel' ? 'tel' : q.kind === 'email' ? 'email' : 'text'}
                autoComplete={q.id === 'fullName' ? 'name' : q.id === 'email' ? 'email' : q.id === 'whatsappNumber' ? 'tel' : q.id === 'country' ? 'country-name' : 'off'}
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
                maxLength={1000}
                placeholder={q.placeholder}
                value={f[q.id]}
                onChange={(e) => { setF((p) => ({ ...p, [q.id]: e.target.value })); setError(null); }}
              />
            )}

            {(q.kind === 'single' || q.kind === 'multi') && (
              <div className="ea-options" role={q.kind === 'single' ? 'radiogroup' : 'group'} aria-labelledby={`q-${q.id}`}>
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
                      onClick={() => (q.kind === 'single' ? pick(q.id, opt) : toggle(q.id, opt))}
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
                  <span>I’ll only connect accounts I’m allowed to manage.</span>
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

      <nav className="ea-nav" aria-label="Question navigation">
        <button type="button" onClick={back} aria-label="Previous question" disabled={index < 0 || sending}><ArrowLeft className="w-4 h-4" /></button>
        <button type="button" onClick={() => next()} aria-label="Next question" disabled={index < 0 || sending}><ArrowRight className="w-4 h-4" /></button>
      </nav>
    </div>
  );
}
