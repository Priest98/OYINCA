'use client';

import { errorText } from '@/lib/errors';
import React, { useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, ArrowRight, Check, Loader2 } from 'lucide-react';

// Option lists mirror apps/api/src/marketing/dto/operator-application.dto.ts.
const MANAGES_FOR = ['My business', 'Clients', 'Both'];
const ACCOUNT_BANDS = ['1', '2–3', '4–6', '7–10', '11+'];
const PLATFORMS = ['TikTok', 'Instagram', 'Facebook', 'WhatsApp Business', 'X', 'LinkedIn', 'YouTube'];
const FEE_BANDS = ['Under ₦30k', '₦30k–₦50k', '₦50k–₦100k', '₦100k–₦150k', 'Over ₦150k'];
const APPROVAL_METHODS = ['WhatsApp', 'Email', 'Google Drive', 'Calls', 'They don’t'];
const TIME_SINKS = ['Content ideas', 'Captions & hashtags', 'Planning', 'Posting on time', 'Knowing what works', 'Replying to comments'];
const CLIENT_TIME_SINKS = ['Client approvals', 'Client reports'];
const YES_MAYBE_NO = ['Yes', 'Maybe', 'No'];
const PRICE_ANSWERS = ['Yes', 'Only if cheaper', 'No'];

type StoredAttribution = { utmSource?: string; utmMedium?: string; utmCampaign?: string };
type Result = { isExisting?: boolean; message?: string };

const field = { background: 'var(--lp-bg-soft)', border: '1px solid var(--lp-border)', color: 'var(--lp-text-primary)' } as const;
const inputClass = 'w-full px-5 py-4 rounded-2xl text-base outline-none';
const ink = { color: 'var(--lp-text-primary)' } as const;
const quiet = { color: 'var(--lp-text-secondary)' } as const;

function Chips({ options, selected, onPick, label }: { options: string[]; selected: string[]; onPick: (o: string) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((opt) => {
        const on = selected.includes(opt);
        return (
          <button
            type="button"
            key={opt}
            aria-pressed={on}
            onClick={() => onPick(opt)}
            className="min-h-[44px] px-4 rounded-full border text-sm inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            style={{
              background: on ? 'var(--lp-cyan)' : 'var(--lp-bg-soft)',
              color: on ? 'var(--text-on-accent)' : 'var(--lp-text-primary)',
              borderColor: on ? 'var(--lp-cyan)' : 'var(--lp-border)',
              fontWeight: on ? 700 : 500,
            }}
          >
            {on && <Check className="w-3.5 h-3.5" />}
            {opt}
          </button>
        );
      })}
    </div>
  );
}

function Q({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2.5">
      <p className="text-sm font-bold" style={ink}>{label}</p>
      {children}
    </div>
  );
}

export function FoundingMemberForm() {
  const steps = ['You', 'Your accounts', 'Last step'];
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [f, setF] = useState({
    fullName: '', email: '', whatsappNumber: '', country: 'Nigeria', city: '',
    managesFor: '', clientsManaged: '', platforms: [] as string[], clientIndustries: '',
    feePerClient: '', approvalMethod: '', timeSinks: [] as string[], biggestHeadache: '',
    willConnectThree: '', willJoinFeedbackCalls: '', priceResponse: '', priceComment: '',
    consentAuthorised: false, consentData: false,
  });

  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }); }, [step]);

  const forClients = f.managesFor === 'Clients' || f.managesFor === 'Both';
  const price = f.managesFor === 'My business' ? '₦20,000 a month' : '₦12,000 a month per client account (min. 3)';
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));
  const onInput = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF((p) => ({ ...p, [e.target.name]: e.target.value }));
  const toggle = (k: 'platforms' | 'timeSinks') => (o: string) =>
    setF((p) => ({ ...p, [k]: p[k].includes(o) ? p[k].filter((x) => x !== o) : [...p[k], o] }));

  const problem = (): string | null => {
    if (step === 1) {
      if (f.fullName.trim().length < 2) return 'Add your name.';
      if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) return 'Add a valid email.';
      if (!/^\+?[0-9 ()-]{7,20}$/.test(f.whatsappNumber.trim())) return 'Add your WhatsApp number with country code.';
      if (!f.managesFor) return 'Who do you manage for?';
    }
    if (step === 2) {
      if (!f.clientsManaged) return 'How many accounts?';
      if (!f.platforms.length) return 'Pick at least one platform.';
      if (f.clientIndustries.trim().length < 2) return 'What kind of business?';
      if (forClients && !f.feePerClient) return 'What do you charge per client?';
      if (!f.timeSinks.length) return 'What eats your time?';
      if (f.biggestHeadache.trim().length < 5) return 'Tell us your biggest headache.';
    }
    if (step === 3) {
      if (!f.willConnectThree || !f.willJoinFeedbackCalls || !f.priceResponse) return 'Answer all three.';
      if (!f.consentAuthorised || !f.consentData) return 'Tick both boxes.';
    }
    return null;
  };

  const next = (e: React.FormEvent) => {
    e.preventDefault();
    const p = problem();
    setError(p);
    if (p) return;
    if (step < steps.length) setStep((s) => s + 1);
    else void submit();
  };

  const submit = async () => {
    setLoading(true);
    setError(null);
    try {
      let a: StoredAttribution = {};
      try { a = JSON.parse(localStorage.getItem('oyinca_attribution') || '{}'); } catch {}
      const timeSinks = f.timeSinks.filter((t) => forClients || !CLIENT_TIME_SINKS.includes(t));
      const res = await fetch('/api/marketing/operators/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: f.fullName.trim(), email: f.email.trim().toLowerCase(), whatsappNumber: f.whatsappNumber.trim(),
          country: f.country, city: f.city.trim() || undefined, managesFor: f.managesFor,
          clientsManaged: f.clientsManaged, platforms: f.platforms, clientIndustries: f.clientIndustries.trim(),
          feePerClient: forClients ? f.feePerClient : undefined, approvalMethod: forClients && f.approvalMethod ? f.approvalMethod : undefined,
          timeSinks, biggestHeadache: f.biggestHeadache.trim(),
          willConnectThree: f.willConnectThree, willJoinFeedbackCalls: f.willJoinFeedbackCalls,
          priceResponse: f.priceResponse, priceComment: f.priceComment.trim() || undefined,
          consentAuthorised: f.consentAuthorised, consentData: f.consentData,
          utmSource: a.utmSource || undefined, utmMedium: a.utmMedium || undefined, utmCampaign: a.utmCampaign || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((Array.isArray(data.message) ? data.message[0] : data.message) || 'That didn’t send. Try again.');
      setResult(data);
    } catch (err) {
      setError(errorText(err) || 'That didn’t send. Try again.');
    } finally {
      setLoading(false);
    }
  };

  if (result) {
    return (
      <div className="w-full max-w-xl mx-auto text-center space-y-3 py-6">
        <h2 className="lp-heading-display text-3xl font-bold" style={ink}>{result.isExisting ? 'Already got it.' : 'You’re on the list.'}</h2>
        <p className="text-base" style={quiet}>We pick 20 people by hand. If you’re in, we’ll message you on WhatsApp.</p>
      </div>
    );
  }

  return (
    <div className="w-full max-w-xl mx-auto text-left space-y-8">
      <div className="flex items-center justify-between">
        <p className="text-sm font-bold" style={ink}>{steps[step - 1]}</p>
        <p className="text-xs font-semibold" style={quiet}>{step} of {steps.length}</p>
      </div>

      {error && (
        <div role="alert" className="p-4 rounded-2xl border flex items-center gap-3 text-sm font-semibold"
          style={{ background: 'var(--accent-error-subtle)', borderColor: 'var(--accent-error)', color: 'var(--accent-error)' }}>
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={next} className="space-y-7" noValidate>
        {step === 1 && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input aria-label="Full name" name="fullName" value={f.fullName} onChange={onInput} autoComplete="name" placeholder="Full name" className={inputClass} style={field} />
              <input aria-label="Email" name="email" type="email" value={f.email} onChange={onInput} autoComplete="email" placeholder="Email" className={inputClass} style={field} />
              <input aria-label="WhatsApp number" name="whatsappNumber" type="tel" inputMode="tel" value={f.whatsappNumber} onChange={onInput} autoComplete="tel" placeholder="WhatsApp, e.g. +234 801 234 5678" className={inputClass} style={field} />
              <input aria-label="City" name="city" value={f.city} onChange={onInput} autoComplete="address-level2" placeholder="City" className={inputClass} style={field} />
            </div>
            <Q label="Who do you manage social media for?">
              <Chips label="Who do you manage social media for?" options={MANAGES_FOR} selected={[f.managesFor]} onPick={(o) => set('managesFor', o)} />
            </Q>
          </>
        )}

        {step === 2 && (
          <>
            <Q label="How many accounts?">
              <Chips label="How many accounts?" options={ACCOUNT_BANDS} selected={[f.clientsManaged]} onPick={(o) => set('clientsManaged', o)} />
            </Q>
            <Q label="Which platforms?">
              <Chips label="Which platforms?" options={PLATFORMS} selected={f.platforms} onPick={toggle('platforms')} />
            </Q>
            <Q label={forClients ? 'What kind of businesses?' : 'What kind of business?'}>
              <input aria-label="What kind of business" name="clientIndustries" value={f.clientIndustries} onChange={onInput} placeholder="e.g. fashion, food, real estate" className={inputClass} style={field} />
            </Q>
            {forClients && (
              <>
                <Q label="What do you charge per client, monthly?">
                  <Chips label="What do you charge per client" options={FEE_BANDS} selected={[f.feePerClient]} onPick={(o) => set('feePerClient', o)} />
                </Q>
                <Q label="How do clients approve posts?">
                  <Chips label="How do clients approve posts" options={APPROVAL_METHODS} selected={[f.approvalMethod]} onPick={(o) => set('approvalMethod', o)} />
                </Q>
              </>
            )}
            <Q label="What eats your time?">
              <Chips label="What eats your time" options={forClients ? [...CLIENT_TIME_SINKS, ...TIME_SINKS] : TIME_SINKS} selected={f.timeSinks} onPick={toggle('timeSinks')} />
            </Q>
            <Q label="Your biggest headache?">
              <textarea aria-label="Your biggest headache" name="biggestHeadache" rows={2} value={f.biggestHeadache} onChange={onInput} placeholder="One sentence." className="w-full p-4 rounded-2xl text-base outline-none" style={field} />
            </Q>
          </>
        )}

        {step === 3 && (
          <>
            <Q label={forClients ? 'Connect 3+ client accounts in your first 2 weeks?' : 'Connect your account in your first 2 weeks?'}>
              <Chips label="Connect accounts" options={YES_MAYBE_NO} selected={[f.willConnectThree]} onPick={(o) => set('willConnectThree', o)} />
            </Q>
            <Q label="Join a 20-minute feedback call every 2 weeks?">
              <Chips label="Feedback calls" options={YES_MAYBE_NO} selected={[f.willJoinFeedbackCalls]} onPick={(o) => set('willJoinFeedbackCalls', o)} />
            </Q>
            <Q label={`After 60 days, would ${price} work?`}>
              <Chips label="Price" options={PRICE_ANSWERS} selected={[f.priceResponse]} onPick={(o) => set('priceResponse', o)} />
              {f.priceResponse && f.priceResponse !== 'Yes' && (
                <input aria-label="What price would work" name="priceComment" value={f.priceComment} onChange={onInput} placeholder="What would work?" className={inputClass} style={field} />
              )}
            </Q>
            <div className="space-y-3 pt-2">
              <label className="flex items-start gap-3 cursor-pointer min-h-[44px]">
                <input type="checkbox" checked={f.consentAuthorised} onChange={(e) => set('consentAuthorised', e.target.checked)} className="mt-1 h-5 w-5 shrink-0" />
                <span className="text-sm" style={ink}>I’ll only connect accounts I’m allowed to manage.</span>
              </label>
              <label className="flex items-start gap-3 cursor-pointer min-h-[44px]">
                <input type="checkbox" checked={f.consentData} onChange={(e) => set('consentData', e.target.checked)} className="mt-1 h-5 w-5 shrink-0" />
                <span className="text-sm" style={ink}>Oyinca can use my answers and usage to improve the product. Never sold. Deleted on request.</span>
              </label>
            </div>
          </>
        )}

        <div className="flex items-center justify-between pt-2">
          {step > 1 ? (
            <button type="button" onClick={() => { setError(null); setStep((s) => s - 1); }} className="ls-btn ls-btn-quiet">
              <ArrowLeft className="w-4 h-4" />
              Back
            </button>
          ) : <div />}
          <button type="submit" disabled={loading} className="ls-btn ls-btn-primary ml-auto disabled:opacity-60">
            {loading ? (<><Loader2 className="w-4 h-4 animate-spin" />Sending…</>)
              : step < steps.length ? (<>Next<ArrowRight className="w-4 h-4" /></>)
              : 'Apply'}
          </button>
        </div>
      </form>
    </div>
  );
}
