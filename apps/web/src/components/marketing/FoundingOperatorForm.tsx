'use client';

import { errorText } from '@/lib/errors';
import React, { useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, ArrowRight, Check, Loader2, Trophy } from 'lucide-react';

// Option lists mirror apps/api/src/marketing/dto/operator-application.dto.ts.
const ROLES = [
  'Freelance social media manager',
  'Agency owner or team (2–10 people)',
  'In-house marketer',
  'Business owner running my own pages',
  'Creator',
];
const CLIENT_BANDS = ['1', '2–3', '4–6', '7–10', '11+'];
const PLATFORMS = ['TikTok', 'Instagram', 'Facebook', 'WhatsApp Business', 'X', 'LinkedIn', 'YouTube'];
const FEE_BANDS = ['Under ₦30,000', '₦30,000–₦50,000', '₦50,000–₦100,000', '₦100,000–₦150,000', 'Over ₦150,000', 'I don’t charge per client'];
const TIME_SINKS = [
  'Getting clients to approve posts',
  'Chasing clients for photos and videos',
  'Writing captions and hashtags',
  'Planning the content calendar',
  'Posting on time across accounts',
  'Reporting results to clients',
  'Coming up with content ideas',
  'Replying to comments and DMs',
];
const APPROVAL_METHODS = ['WhatsApp', 'Email', 'Google Drive or Docs', 'In a meeting or call', 'Clients don’t approve; I just post'];
const REPORTING_METHODS = ['Screenshots on WhatsApp', 'A monthly report', 'A weekly report', 'Only when the client asks', 'I don’t report results'];
const YES_MAYBE_NO = ['Yes', 'Maybe', 'No'];
const PRICE_ANSWERS = ['Yes, that works', 'Only at a lower price', 'No'];

type StoredAttribution = { utmSource?: string; utmMedium?: string; utmCampaign?: string };
type Result = { isExisting?: boolean; message?: string; application?: { id: string; status: string } };

const fieldStyle = { background: 'var(--lp-bg-soft)', border: '1px solid var(--lp-border)', color: 'var(--lp-text-primary)' } as const;

function Choices({ options, selected, onToggle, columns = 2 }: { options: string[]; selected: string[]; onToggle: (o: string) => void; columns?: 2 | 3 }) {
  return (
    <div className={`grid grid-cols-1 ${columns === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-3`}>
      {options.map((opt) => {
        const on = selected.includes(opt);
        return (
          <button
            type="button"
            key={opt}
            aria-pressed={on}
            onClick={() => onToggle(opt)}
            className="min-h-[44px] p-4 rounded-2xl text-left border transition-all flex items-center justify-between cursor-pointer"
            style={{
              background: on ? 'var(--lp-cyan)' : 'var(--lp-bg-soft)',
              color: on ? 'var(--text-on-accent)' : 'var(--lp-text-primary)',
              borderColor: on ? 'var(--lp-cyan)' : 'var(--lp-border)',
              fontWeight: on ? 700 : 500,
            }}
          >
            <span className="text-sm">{opt}</span>
            {on && <Check className="w-4 h-4 shrink-0" />}
          </button>
        );
      })}
    </div>
  );
}

function Question({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <div>
        <p className="text-sm font-bold" style={{ color: 'var(--lp-text-primary)' }}>{label}</p>
        {hint && <p className="text-xs mt-0.5" style={{ color: 'var(--lp-text-secondary)' }}>{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function StepTitle({ n, kicker, title }: { n: number; kicker: string; title: string }) {
  return (
    <div>
      <span className="text-xs uppercase tracking-widest text-[var(--lp-cyan)]">0{n} / {kicker}</span>
      <h2 className="lp-heading-display text-3xl sm:text-4xl font-bold mt-2" style={{ color: 'var(--lp-text-primary)' }}>{title}</h2>
    </div>
  );
}

export function FoundingOperatorForm() {
  const totalSteps = 4;
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [f, setF] = useState({
    fullName: '',
    email: '',
    whatsappNumber: '',
    country: 'Nigeria',
    city: '',
    role: ROLES[0],
    clientsManaged: '',
    platforms: [] as string[],
    clientIndustries: '',
    feePerClient: '',
    currentTools: '',
    portfolioLink: '',
    timeSinks: [] as string[],
    approvalMethod: '',
    reportingMethod: '',
    biggestHeadache: '',
    willConnectThree: '',
    willJoinFeedbackCalls: '',
    priceResponse: '',
    priceComment: '',
    consentAuthorised: false,
    consentData: false,
  });

  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }); }, [step]);

  const set = <K extends keyof typeof f>(key: K, value: (typeof f)[K]) => setF((prev) => ({ ...prev, [key]: value }));
  const onInput = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  const toggle = (key: 'platforms' | 'timeSinks', opt: string) =>
    setF((prev) => ({ ...prev, [key]: prev[key].includes(opt) ? prev[key].filter((o) => o !== opt) : [...prev[key], opt] }));
  const pick = (key: 'clientsManaged' | 'approvalMethod' | 'reportingMethod' | 'willConnectThree' | 'willJoinFeedbackCalls' | 'priceResponse') =>
    (opt: string) => set(key, opt);

  const validate = (): string | null => {
    if (step === 1) {
      if (f.fullName.trim().length < 2) return 'Enter your full name.';
      if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) return 'Enter a valid email address.';
      if (!/^\+?[0-9 ()-]{7,20}$/.test(f.whatsappNumber.trim())) return 'Enter your WhatsApp number with country code, e.g. +234 801 234 5678.';
    }
    if (step === 2) {
      if (!f.clientsManaged) return 'Choose how many client accounts you manage.';
      if (!f.platforms.length) return 'Choose at least one platform.';
      if (f.clientIndustries.trim().length < 2) return 'Tell us what kinds of businesses your clients are.';
      if (!f.feePerClient) return 'Choose what you charge per client.';
    }
    if (step === 3) {
      if (!f.timeSinks.length) return 'Choose at least one.';
      if (!f.approvalMethod) return 'Choose how clients approve posts today.';
      if (!f.reportingMethod) return 'Choose how you report results today.';
      if (f.biggestHeadache.trim().length < 5) return 'Tell us your biggest headache in a sentence.';
    }
    if (step === 4) {
      if (!f.willConnectThree || !f.willJoinFeedbackCalls || !f.priceResponse) return 'Answer all three questions.';
      if (!f.consentAuthorised || !f.consentData) return 'Tick both boxes to apply.';
    }
    return null;
  };

  const next = (e: React.FormEvent) => {
    e.preventDefault();
    const problem = validate();
    setError(problem);
    if (problem) return;
    if (step < totalSteps) setStep((s) => s + 1);
    else void submit();
  };

  const submit = async () => {
    setLoading(true);
    setError(null);
    try {
      let attribution: StoredAttribution = {};
      try { attribution = JSON.parse(localStorage.getItem('oyinca_attribution') || '{}'); } catch {}
      const res = await fetch('/api/marketing/operators/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: f.fullName.trim(),
          email: f.email.trim().toLowerCase(),
          whatsappNumber: f.whatsappNumber.trim(),
          country: f.country,
          city: f.city.trim() || undefined,
          role: f.role,
          clientsManaged: f.clientsManaged,
          platforms: f.platforms,
          clientIndustries: f.clientIndustries.trim(),
          feePerClient: f.feePerClient,
          currentTools: f.currentTools.trim() || undefined,
          portfolioLink: f.portfolioLink.trim() || undefined,
          timeSinks: f.timeSinks,
          approvalMethod: f.approvalMethod,
          reportingMethod: f.reportingMethod,
          biggestHeadache: f.biggestHeadache.trim(),
          willConnectThree: f.willConnectThree,
          willJoinFeedbackCalls: f.willJoinFeedbackCalls,
          priceResponse: f.priceResponse,
          priceComment: f.priceComment.trim() || undefined,
          consentAuthorised: f.consentAuthorised,
          consentData: f.consentData,
          utmSource: attribution.utmSource || undefined,
          utmMedium: attribution.utmMedium || undefined,
          utmCampaign: attribution.utmCampaign || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = Array.isArray(data.message) ? data.message[0] : data.message;
        throw new Error(msg || 'Couldn’t send your application. Try again.');
      }
      setResult(data);
    } catch (err) {
      setError(errorText(err) || 'That didn’t go through. Try again.');
    } finally {
      setLoading(false);
    }
  };

  if (result) {
    return (
      <div className="lp-card p-8 md:p-10 w-full max-w-2xl mx-auto text-center space-y-5">
        <div className="inline-flex p-4 rounded-2xl" style={{ background: 'var(--lp-cyan-soft)', color: 'var(--lp-cyan)' }}>
          <Trophy className="w-10 h-10" />
        </div>
        <h2 className="lp-heading-display text-2xl md:text-3xl font-bold" style={{ color: 'var(--lp-text-primary)' }}>
          {result.isExisting ? 'We already have your application' : 'Application received'}
        </h2>
        <p className="text-sm max-w-md mx-auto" style={{ color: 'var(--lp-text-secondary)' }}>
          {result.isExisting
            ? result.message
            : 'We’re choosing 20 founding operators by hand. If you’re selected, we’ll message you on WhatsApp to set up your workspace.'}
        </p>
      </div>
    );
  }

  return (
    <div className="w-full max-w-2xl mx-auto text-left space-y-8 sm:space-y-10">
      <div className="flex items-center justify-between border-b pb-4" style={{ borderColor: 'var(--lp-border)' }}>
        <div className="text-xs font-bold tracking-widest text-[var(--lp-cyan)]">0{step} / 0{totalSteps}</div>
        <div className="flex items-center gap-1.5" aria-hidden="true">
          {Array.from({ length: totalSteps }).map((_, i) => (
            <div key={i} className="h-1.5 rounded-full transition-all duration-300"
              style={{ width: step === i + 1 ? '28px' : '8px', background: step >= i + 1 ? 'var(--lp-cyan)' : 'var(--lp-border)' }} />
          ))}
        </div>
      </div>

      {error && (
        <div role="alert" className="p-4 rounded-2xl border flex items-center gap-3 text-sm font-semibold"
          style={{ background: 'var(--accent-error-subtle)', borderColor: 'var(--accent-error)', color: 'var(--accent-error)' }}>
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={next} className="space-y-8" noValidate>
        {step === 1 && (
          <div className="space-y-6">
            <StepTitle n={1} kicker="About you" title="Who you are" />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="block">
                <span className="block text-sm font-semibold mb-2" style={{ color: 'var(--lp-text-primary)' }}>Full name *</span>
                <input name="fullName" value={f.fullName} onChange={onInput} autoComplete="name" placeholder="e.g. Amaka Okafor"
                  className="w-full px-5 py-4 rounded-2xl text-base outline-none" style={fieldStyle} />
              </label>
              <label className="block">
                <span className="block text-sm font-semibold mb-2" style={{ color: 'var(--lp-text-primary)' }}>Email *</span>
                <input name="email" type="email" value={f.email} onChange={onInput} autoComplete="email" placeholder="you@example.com"
                  className="w-full px-5 py-4 rounded-2xl text-base outline-none" style={fieldStyle} />
              </label>
            </div>
            <label className="block">
              <span className="block text-sm font-semibold mb-2" style={{ color: 'var(--lp-text-primary)' }}>WhatsApp number *</span>
              <input name="whatsappNumber" type="tel" inputMode="tel" value={f.whatsappNumber} onChange={onInput} autoComplete="tel" placeholder="+234 801 234 5678"
                className="w-full px-5 py-4 rounded-2xl text-base outline-none" style={fieldStyle} />
              <span className="block text-xs mt-1.5" style={{ color: 'var(--lp-text-secondary)' }}>This is how we’ll reach you if you’re selected.</span>
            </label>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="block">
                <span className="block text-sm font-semibold mb-2" style={{ color: 'var(--lp-text-primary)' }}>Country *</span>
                <select name="country" value={f.country} onChange={onInput} className="w-full px-4 py-4 rounded-2xl text-base outline-none cursor-pointer" style={fieldStyle}>
                  {['Nigeria', 'Ghana', 'Kenya', 'South Africa', 'United Kingdom', 'United States', 'Other'].map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="block text-sm font-semibold mb-2" style={{ color: 'var(--lp-text-primary)' }}>City</span>
                <input name="city" value={f.city} onChange={onInput} autoComplete="address-level2" placeholder="e.g. Lagos"
                  className="w-full px-5 py-4 rounded-2xl text-base outline-none" style={fieldStyle} />
              </label>
            </div>
            <label className="block">
              <span className="block text-sm font-semibold mb-2" style={{ color: 'var(--lp-text-primary)' }}>Which best describes you? *</span>
              <select name="role" value={f.role} onChange={onInput} className="w-full px-4 py-4 rounded-2xl text-base outline-none cursor-pointer" style={fieldStyle}>
                {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-7">
            <StepTitle n={2} kicker="Your clients" title="The accounts you run" />
            <Question label="How many client accounts do you manage right now? *">
              <Choices options={CLIENT_BANDS} selected={[f.clientsManaged]} onToggle={pick('clientsManaged')} columns={3} />
            </Question>
            <Question label="Which platforms do you manage for them? *" hint="Select all that apply.">
              <Choices options={PLATFORMS} selected={f.platforms} onToggle={(o) => toggle('platforms', o)} />
            </Question>
            <label className="block">
              <span className="block text-sm font-bold mb-2" style={{ color: 'var(--lp-text-primary)' }}>What kinds of businesses are your clients? *</span>
              <input name="clientIndustries" value={f.clientIndustries} onChange={onInput} placeholder="e.g. fashion, restaurants, real estate, beauty"
                className="w-full px-5 py-4 rounded-2xl text-base outline-none" style={fieldStyle} />
            </label>
            <label className="block">
              <span className="block text-sm font-bold mb-2" style={{ color: 'var(--lp-text-primary)' }}>What do you usually charge one client a month? *</span>
              <select name="feePerClient" value={f.feePerClient} onChange={onInput} className="w-full px-4 py-4 rounded-2xl text-base outline-none cursor-pointer" style={fieldStyle}>
                <option value="" disabled>Choose a range</option>
                {FEE_BANDS.map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
              <span className="block text-xs mt-1.5" style={{ color: 'var(--lp-text-secondary)' }}>Only used to shape pricing. Never shared.</span>
            </label>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="block">
                <span className="block text-sm font-semibold mb-2" style={{ color: 'var(--lp-text-primary)' }}>Tools you use now</span>
                <input name="currentTools" value={f.currentTools} onChange={onInput} placeholder="e.g. Canva, CapCut"
                  className="w-full px-5 py-4 rounded-2xl text-base outline-none" style={fieldStyle} />
              </label>
              <label className="block">
                <span className="block text-sm font-semibold mb-2" style={{ color: 'var(--lp-text-primary)' }}>Portfolio or a client page you run</span>
                <input name="portfolioLink" value={f.portfolioLink} onChange={onInput} placeholder="Link or @handle (optional)"
                  className="w-full px-5 py-4 rounded-2xl text-base outline-none" style={fieldStyle} />
              </label>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-7">
            <StepTitle n={3} kicker="Your workflow" title="Where your time goes" />
            <Question label="What takes most of your time each week? *" hint="Select all that apply.">
              <Choices options={TIME_SINKS} selected={f.timeSinks} onToggle={(o) => toggle('timeSinks', o)} />
            </Question>
            <Question label="How do clients approve posts today? *">
              <Choices options={APPROVAL_METHODS} selected={[f.approvalMethod]} onToggle={pick('approvalMethod')} />
            </Question>
            <Question label="How do you show clients their results? *">
              <Choices options={REPORTING_METHODS} selected={[f.reportingMethod]} onToggle={pick('reportingMethod')} />
            </Question>
            <label className="block">
              <span className="block text-sm font-bold mb-2" style={{ color: 'var(--lp-text-primary)' }}>What’s your biggest headache managing clients’ social media? *</span>
              <textarea name="biggestHeadache" rows={3} value={f.biggestHeadache} onChange={onInput} placeholder="One or two sentences is enough."
                className="w-full p-4 rounded-2xl text-base outline-none leading-relaxed" style={fieldStyle} />
            </label>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-7">
            <StepTitle n={4} kicker="Founding operator" title="Building it together" />
            <Question label="If selected, will you connect at least 3 client TikTok accounts in your first two weeks? *">
              <Choices options={YES_MAYBE_NO} selected={[f.willConnectThree]} onToggle={pick('willConnectThree')} columns={3} />
            </Question>
            <Question label="Will you join a 20-minute feedback call every two weeks? *">
              <Choices options={YES_MAYBE_NO} selected={[f.willJoinFeedbackCalls]} onToggle={pick('willJoinFeedbackCalls')} columns={3} />
            </Question>
            <Question label="After the free founding period, would ₦12,000 a month per client account (minimum 3) work for you? *">
              <Choices options={PRICE_ANSWERS} selected={[f.priceResponse]} onToggle={pick('priceResponse')} columns={3} />
            </Question>
            {f.priceResponse && f.priceResponse !== 'Yes, that works' && (
              <label className="block">
                <span className="block text-sm font-semibold mb-2" style={{ color: 'var(--lp-text-primary)' }}>What would work for you?</span>
                <input name="priceComment" value={f.priceComment} onChange={onInput} placeholder="e.g. ₦8,000 per client"
                  className="w-full px-5 py-4 rounded-2xl text-base outline-none" style={fieldStyle} />
              </label>
            )}
            <div className="space-y-3 pt-4 border-t" style={{ borderColor: 'var(--lp-border)' }}>
              <label className="flex items-start gap-3 cursor-pointer min-h-[44px]">
                <input type="checkbox" checked={f.consentAuthorised} onChange={(e) => set('consentAuthorised', e.target.checked)} className="mt-1 h-5 w-5 shrink-0" />
                <span className="text-sm" style={{ color: 'var(--lp-text-primary)' }}>
                  I’ll only connect accounts I’m authorised to manage, with my clients’ permission. *
                </span>
              </label>
              <label className="flex items-start gap-3 cursor-pointer min-h-[44px]">
                <input type="checkbox" checked={f.consentData} onChange={(e) => set('consentData', e.target.checked)} className="mt-1 h-5 w-5 shrink-0" />
                <span className="text-sm" style={{ color: 'var(--lp-text-primary)' }}>
                  Oyinca may use my answers and how I use the product, including post results, to improve it. It is never sold or shared with other users, and I can ask for it to be deleted. *
                </span>
              </label>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between pt-6 border-t" style={{ borderColor: 'var(--lp-border)' }}>
          {step > 1 ? (
            <button type="button" onClick={() => { setError(null); setStep((s) => s - 1); }} className="ls-btn ls-btn-quiet">
              <ArrowLeft className="w-4 h-4" />
              Back
            </button>
          ) : <div />}
          <button type="submit" disabled={loading} className="ls-btn ls-btn-primary ml-auto disabled:opacity-60">
            {loading ? (<><Loader2 className="w-4 h-4 animate-spin" />Sending…</>)
              : step < totalSteps ? (<>Continue<ArrowRight className="w-4 h-4" /></>)
              : 'Send application'}
          </button>
        </div>
      </form>
    </div>
  );
}
