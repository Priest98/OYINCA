'use client';

import { errorText } from '@/lib/errors';
import React, { useState, useEffect } from 'react';
import { ArrowRight, ArrowLeft, Loader2, Trophy, AlertCircle, Check } from 'lucide-react';

const HARD_PART_OPTIONS = [
  'Coming up with content ideas',
  'Writing captions',
  'Staying consistent',
  'Planning & scheduling',
  'Managing multiple accounts',
  'Understanding analytics',
  'Finding time',
  'Other',
];

const TIME_OPTIONS = [
  'Coming up with video ideas',
  'Writing captions & hashtags',
  'Planning my content',
  'Uploading & scheduling posts',
  'Checking my performance & analytics',
  'Editing videos',
  'Staying consistent',
  'Other',
];

const TAKE_OFF_PLATE_OPTIONS = [
  'Automatically publish & schedule my posts',
  'Write captions & hashtags',
  'Plan my content calendar',
  'Keep my TikTok running with Autopilot',
  'Give me content & growth recommendations',
  'Everything above',
];

/** UTM/referral details saved when the visitor first arrived (see the landing page). */
type StoredAttribution = { referralCode?: string; utmSource?: string; utmMedium?: string; utmCampaign?: string };
/** The founding-creator application response, as far as this form reads it. */
type FoundingCreatorResult = {
  isExisting?: boolean;
  message?: string;
  application: { id: string; status: string; preferredContact: string };
};

export function FoundingCreatorForm() {
  const [currentStep, setCurrentStep] = useState<number>(1);
  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    country: 'Nigeria',
    preferredContact: 'WhatsApp',
    tiktokUsername: '',
    followerRange: '5K–10K',
    averageViews: '1K–5K',
    niche: 'Business / Entrepreneurship',
    postingFrequency: 'Daily',
    accountsManagedCount: 1,
    contentType: '',
    video1: '',
    video2: '',
    video3: '',
    hardestParts: ['Staying consistent', 'Planning & scheduling'] as string[],
    customHardestPart: '',
    timeConsumingParts: ['Writing captions & hashtags', 'Uploading & scheduling posts'] as string[],
    customTimePart: '',
    takeOffPlateWishes: ['Automatically publish & schedule my posts', 'Write captions & hashtags'] as string[],
    willingToTest7Days: "Yes, I'm in",
    willingAutopilotChallenge: "Yes, I'm in",
    videoParticipation: "Yes, I'm in",
  });

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<FoundingCreatorResult | null>(null);

  const totalSteps = 5;

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [currentStep]);

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
  ) => {
    setFormData((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  };

  // Multi-select toggle helper for array fields
  const toggleArrayOption = (field: 'hardestParts' | 'timeConsumingParts' | 'takeOffPlateWishes', option: string) => {
    setFormData((prev) => {
      const current = [...prev[field]];

      if (field === 'takeOffPlateWishes' && option === 'Everything above') {
        if (current.includes('Everything above')) {
          return { ...prev, takeOffPlateWishes: [] };
        } else {
          return { ...prev, takeOffPlateWishes: [...TAKE_OFF_PLATE_OPTIONS] };
        }
      }

      if (current.includes(option)) {
        const next = current.filter((item) => item !== option && item !== 'Everything above');
        return { ...prev, [field]: next };
      } else {
        const next = [...current, option];
        if (field === 'takeOffPlateWishes' && next.length >= TAKE_OFF_PLATE_OPTIONS.length - 1 && !next.includes('Everything above')) {
          next.push('Everything above');
        }
        return { ...prev, [field]: next };
      }
    });
  };

  const handleNext = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (currentStep === 1) {
      if (!formData.fullName.trim() || !formData.email.trim()) {
        setError('Enter your name and email.');
        return;
      }
    } else if (currentStep === 2) {
      if (!formData.tiktokUsername.trim()) {
        setError('Enter your TikTok username.');
        return;
      }
    } else if (currentStep === 3) {
      if (!formData.contentType.trim()) {
        setError('Describe your content in a sentence or two.');
        return;
      }
      if (!formData.video1.trim()) {
        setError('Add at least one TikTok link.');
        return;
      }
      if (formData.hardestParts.length === 0) {
        setError("Pick at least one.");
        return;
      }
    } else if (currentStep === 4) {
      if (formData.timeConsumingParts.length === 0) {
        setError('Pick at least one.');
        return;
      }
      if (formData.takeOffPlateWishes.length === 0) {
        setError('Pick at least one.');
        return;
      }
    }

    if (currentStep < totalSteps) {
      setCurrentStep((prev) => prev + 1);
    } else {
      handleSubmit();
    }
  };

  const handleBack = () => {
    setError(null);
    if (currentStep > 1) {
      setCurrentStep((prev) => prev - 1);
    }
  };

  const handleSubmit = async () => {
    setLoading(true);
    setError(null);

    const hardestText = formData.hardestParts
      .map((item) => (item === 'Other' && formData.customHardestPart ? formData.customHardestPart : item))
      .join(', ');

    const timeConsumingText = formData.timeConsumingParts
      .map((item) => (item === 'Other' && formData.customTimePart ? formData.customTimePart : item))
      .join(', ');

    const takeOffPlateText = formData.takeOffPlateWishes.join(', ');

    try {
      let attribution: StoredAttribution = {};
      try {
        const stored = localStorage.getItem('oyinca_attribution');
        if (stored) attribution = JSON.parse(stored);
      } catch {}

      const sampleVideoUrls = [formData.video1, formData.video2, formData.video3].filter(
        (url) => url.trim().length > 0
      );

      const res = await fetch('/api/marketing/creators/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: formData.fullName.trim(),
          email: formData.email.toLowerCase().trim(),
          country: formData.country,
          preferredContact: formData.preferredContact,
          tiktokUsername: formData.tiktokUsername.trim(),
          followerRange: formData.followerRange,
          averageViews: formData.averageViews,
          postingFrequency: formData.postingFrequency,
          niche: formData.niche,
          accountsManagedCount: Number(formData.accountsManagedCount),
          sampleVideoUrls,
          currentWorkflow: formData.contentType || 'N/A',
          timeConsumingPart: timeConsumingText || 'N/A',
          videosPerWeek: 5,
          whyJoin: `Hardest: ${hardestText || 'N/A'}`,
          biggestProblem: hardestText || 'N/A',
          workflowToRemove: takeOffPlateText || 'N/A',
          willingToTest7Days: formData.willingToTest7Days,
          willingAutopilotChallenge: formData.willingAutopilotChallenge,
          videoParticipation: formData.videoParticipation,
          utmSource: attribution.utmSource || undefined,
          utmMedium: attribution.utmMedium || undefined,
          utmCampaign: attribution.utmCampaign || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Couldn’t send your application. Try again.');
      }

      setResult(data);
    } catch (err) {
      setError(errorText(err) || 'That didn’t go through. Try again.');
    } finally {
      setLoading(false);
    }
  };

  if (result?.isExisting) {
    return (
      <div className="lp-card p-8 md:p-10 w-full max-w-2xl mx-auto text-center space-y-4">
        <h2 className="lp-heading-display text-2xl md:text-3xl font-bold" style={{ color: 'var(--lp-text-primary)' }}>
          Application already received
        </h2>
        <p className="text-sm max-w-md mx-auto" style={{ color: 'var(--lp-text-secondary)' }}>
          {result.message || 'We already have an application from this email.'}
        </p>
      </div>
    );
  }

  if (result) {
    const status = result.application.status;
    return (
      <div className="lp-card p-8 md:p-10 w-full max-w-2xl mx-auto text-center space-y-6">
        <div className="inline-flex p-4 rounded-2xl" style={{ background: 'var(--lp-cyan-soft)', color: 'var(--lp-cyan)' }}>
          <Trophy className="w-10 h-10" />
        </div>

        <h2 className="lp-heading-display text-2xl md:text-3xl font-bold" style={{ color: 'var(--lp-text-primary)' }}>
          {status === 'ACCEPTED'
            ? "You’re an Oyinca founding creator."
            : status === 'CREATOR_REVIEW'
            ? 'Application under review'
            : 'Application received'}
        </h2>

        <p className="text-sm max-w-md mx-auto" style={{ color: 'var(--lp-text-secondary)' }}>
          {status === 'ACCEPTED'
            ? 'You’re in the first 25 founding creators. We’ll message you on ' +
              result.application.preferredContact +
              ' soon.'
            : 'We review each application for our first 25 creators, and we’ll contact you if you’re selected.'}
        </p>

        <div className="pt-4 border-t text-xs" style={{ borderColor: 'var(--lp-border)', color: 'var(--lp-text-muted)' }}>
          Application ID: <code className="font-mono" style={{ color: 'var(--lp-text-primary)' }}>{result.application.id}</code>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-2xl mx-auto text-left space-y-8 sm:space-y-10">
      {/* Subtle Step Progress Header */}
      <div className="flex items-center justify-between border-b pb-4" style={{ borderColor: 'var(--lp-border)' }}>
        <div className="text-xs font-bold tracking-widest text-[var(--lp-cyan)]">
          0{currentStep} / 0{totalSteps}
        </div>
        <div className="flex items-center gap-1.5">
          {Array.from({ length: totalSteps }).map((_, idx) => (
            <div
              key={idx}
              className="h-1.5 rounded-full transition-all duration-300"
              style={{
                width: currentStep === idx + 1 ? '28px' : '8px',
                background: currentStep >= idx + 1 ? 'var(--lp-cyan)' : 'var(--lp-border)',
              }}
            />
          ))}
        </div>
      </div>

      {error && (
        <div
          className="p-4 rounded-2xl border flex items-center gap-3 text-xs font-semibold"
          style={{ background: 'rgba(239, 68, 68, 0.1)', borderColor: 'rgba(239, 68, 68, 0.3)', color: '#F87171' }}
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleNext} className="space-y-8">
        {/* STEP 01: ABOUT YOU */}
        {currentStep === 1 && (
          <div className="space-y-6 animate-fadeIn">
            <div>
              <span className="text-xs uppercase tracking-widest text-[var(--lp-cyan)]">
                01 / About you
              </span>
              <h2 className="lp-heading-display text-3xl sm:text-4xl font-bold mt-2" style={{ color: 'var(--lp-text-primary)' }}>
                Creator information
              </h2>
            </div>

            <div className="space-y-5 pt-2">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold mb-2 text-[var(--lp-text-primary)]">
                    Full name *
                  </label>
                  <input
                    type="text"
                    name="fullName"
                    required
                    value={formData.fullName}
                    onChange={handleChange}
                    placeholder="e.g. Jordan Reed"
                    className="w-full px-5 py-4 rounded-2xl text-base outline-none"
                    style={{ background: 'var(--lp-bg-soft)', border: '1px solid var(--lp-border)', color: 'var(--lp-text-primary)' }}
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold mb-2 text-[var(--lp-text-primary)]">
                    Email address *
                  </label>
                  <input
                    type="email"
                    name="email"
                    required
                    value={formData.email}
                    onChange={handleChange}
                    placeholder="jordan@creator.com"
                    className="w-full px-5 py-4 rounded-2xl text-base outline-none"
                    style={{ background: 'var(--lp-bg-soft)', border: '1px solid var(--lp-border)', color: 'var(--lp-text-primary)' }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold mb-2 text-[var(--lp-text-primary)]">
                    Country *
                  </label>
                  <select
                    name="country"
                    value={formData.country}
                    onChange={handleChange}
                    className="w-full px-4 py-4 rounded-2xl text-base outline-none cursor-pointer"
                    style={{ background: 'var(--lp-bg-soft)', border: '1px solid var(--lp-border)', color: 'var(--lp-text-primary)' }}
                  >
                    <option value="Nigeria">🇳🇬 Nigeria</option>
                    <option value="United States">🇺🇸 United States</option>
                    <option value="United Kingdom">🇬🇧 United Kingdom</option>
                    <option value="Canada">🇨🇦 Canada</option>
                    <option value="Ghana">🇬🇭 Ghana</option>
                    <option value="South Africa">🇿🇦 South Africa</option>
                    <option value="Kenya">🇰🇪 Kenya</option>
                    <option value="United Arab Emirates">🇦🇪 United Arab Emirates</option>
                    <option value="Germany">🇩🇪 Germany</option>
                    <option value="Other International">Other</option>
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-semibold mb-2 text-[var(--lp-text-primary)]">
                    Preferred contact channel *
                  </label>
                  <select
                    name="preferredContact"
                    value={formData.preferredContact}
                    onChange={handleChange}
                    className="w-full px-4 py-4 rounded-2xl text-base outline-none cursor-pointer"
                    style={{ background: 'var(--lp-bg-soft)', border: '1px solid var(--lp-border)', color: 'var(--lp-text-primary)' }}
                  >
                    <option value="WhatsApp">WhatsApp</option>
                    <option value="Email">Email</option>
                    <option value="Telegram">Telegram</option>
                    <option value="TikTok DM">TikTok Direct Message</option>
                  </select>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* STEP 02: YOUR TIKTOK (NO PROFILE URL) */}
        {currentStep === 2 && (
          <div className="space-y-6 animate-fadeIn">
            <div>
              <span className="text-xs uppercase tracking-widest text-[var(--lp-cyan)]">
                02 / Your TikTok
              </span>
              <h2 className="lp-heading-display text-3xl sm:text-4xl font-bold mt-2" style={{ color: 'var(--lp-text-primary)' }}>
                Your channel
              </h2>
            </div>

            <div className="space-y-5 pt-2">
              <div>
                <label className="block text-sm font-semibold mb-2 text-[var(--lp-text-primary)]">
                  TikTok username *
                </label>
                <div className="relative">
                  <span className="absolute left-4 top-4 text-sm text-[var(--lp-text-secondary)]">@</span>
                  <input
                    type="text"
                    name="tiktokUsername"
                    required
                    value={formData.tiktokUsername}
                    onChange={handleChange}
                    placeholder="username"
                    className="w-full pl-9 pr-4 py-4 rounded-2xl text-base outline-none"
                    style={{ background: 'var(--lp-bg-soft)', border: '1px solid var(--lp-border)', color: 'var(--lp-text-primary)' }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-semibold mb-2 text-[var(--lp-text-primary)]">
                    Follower range *
                  </label>
                  <select
                    name="followerRange"
                    value={formData.followerRange}
                    onChange={handleChange}
                    className="w-full px-4 py-4 rounded-2xl text-base outline-none cursor-pointer"
                    style={{ background: 'var(--lp-bg-soft)', border: '1px solid var(--lp-border)', color: 'var(--lp-text-primary)' }}
                  >
                    <option value="Under 1K">Under 1K</option>
                    <option value="1K–5K">1K–5K</option>
                    <option value="5K–10K">5K–10K</option>
                    <option value="10K–50K">10K–50K</option>
                    <option value="50K–100K">50K–100K</option>
                    <option value="100K–500K">100K–500K</option>
                    <option value="500K+">500K+</option>
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-semibold mb-2 text-[var(--lp-text-primary)]">
                    Average views *
                  </label>
                  <select
                    name="averageViews"
                    value={formData.averageViews}
                    onChange={handleChange}
                    className="w-full px-4 py-4 rounded-2xl text-base outline-none cursor-pointer"
                    style={{ background: 'var(--lp-bg-soft)', border: '1px solid var(--lp-border)', color: 'var(--lp-text-primary)' }}
                  >
                    <option value="Under 1K">Under 1K</option>
                    <option value="1K–5K">1K–5K</option>
                    <option value="5K–20K">5K–20K</option>
                    <option value="20K–100K">20K–100K</option>
                    <option value="100K+">100K+</option>
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-semibold mb-2 text-[var(--lp-text-primary)]">
                    Posting frequency *
                  </label>
                  <select
                    name="postingFrequency"
                    value={formData.postingFrequency}
                    onChange={handleChange}
                    className="w-full px-4 py-4 rounded-2xl text-base outline-none cursor-pointer"
                    style={{ background: 'var(--lp-bg-soft)', border: '1px solid var(--lp-border)', color: 'var(--lp-text-primary)' }}
                  >
                    <option value="Multiple times daily">Multiple times daily</option>
                    <option value="Daily">Daily</option>
                    <option value="3-5 times a week">3-5 times a week</option>
                    <option value="1-2 times a week">1-2 times a week</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold mb-2 text-[var(--lp-text-primary)]">
                    Content niche *
                  </label>
                  <input
                    type="text"
                    name="niche"
                    required
                    value={formData.niche}
                    onChange={handleChange}
                    placeholder="e.g. SaaS Founder, Tech Reviews, Fashion, Fitness"
                    className="w-full px-5 py-4 rounded-2xl text-base outline-none"
                    style={{ background: 'var(--lp-bg-soft)', border: '1px solid var(--lp-border)', color: 'var(--lp-text-primary)' }}
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold mb-2 text-[var(--lp-text-primary)]">
                    TikTok accounts managed *
                  </label>
                  <select
                    name="accountsManagedCount"
                    value={formData.accountsManagedCount}
                    onChange={handleChange}
                    className="w-full px-4 py-4 rounded-2xl text-base outline-none cursor-pointer"
                    style={{ background: 'var(--lp-bg-soft)', border: '1px solid var(--lp-border)', color: 'var(--lp-text-primary)' }}
                  >
                    <option value={1}>1 Account</option>
                    <option value={2}>2 Accounts</option>
                    <option value={3}>3+ Accounts</option>
                  </select>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* STEP 03: YOUR CONTENT */}
        {currentStep === 3 && (
          <div className="space-y-6 animate-fadeIn">
            <div>
              <span className="text-xs uppercase tracking-widest text-[var(--lp-cyan)]">
                03 / Your content
              </span>
              <h2 className="lp-heading-display text-3xl sm:text-4xl font-bold mt-2" style={{ color: 'var(--lp-text-primary)' }}>
                What do you create?
              </h2>
            </div>

            <div className="space-y-6 pt-2">
              <div>
                <label className="block text-sm font-bold mb-1" style={{ color: 'var(--lp-text-primary)' }}>
                  What kind of content do you create?
                </label>
                <p className="text-xs mb-2" style={{ color: 'var(--lp-text-secondary)' }}>One or two sentences is enough.</p>
                <textarea
                  name="contentType"
                  required
                  rows={3}
                  value={formData.contentType}
                  onChange={handleChange}
                  placeholder="Your video style, themes or focus"
                  className="w-full p-4 rounded-2xl text-sm outline-none leading-relaxed"
                  style={{ background: 'var(--lp-bg-soft)', border: '1px solid var(--lp-border)', color: 'var(--lp-text-primary)' }}
                />
              </div>

              <div>
                <label className="block text-sm font-bold mb-1" style={{ color: 'var(--lp-text-primary)' }}>
                  Share 1–3 TikToks you’re proud of.
                </label>
                <p className="text-xs mb-2" style={{ color: 'var(--lp-text-secondary)' }}>Paste the links.</p>
                <div className="space-y-3">
                  <input
                    type="url"
                    name="video1"
                    required
                    value={formData.video1}
                    onChange={handleChange}
                    placeholder="TikTok video link (required)"
                    className="w-full px-5 py-3.5 rounded-2xl text-sm outline-none"
                    style={{ background: 'var(--lp-bg-soft)', border: '1px solid var(--lp-border)', color: 'var(--lp-text-primary)' }}
                  />
                  <input
                    type="url"
                    name="video2"
                    value={formData.video2}
                    onChange={handleChange}
                    placeholder="TikTok video link (optional)"
                    className="w-full px-5 py-3.5 rounded-2xl text-sm outline-none"
                    style={{ background: 'var(--lp-bg-soft)', border: '1px solid var(--lp-border)', color: 'var(--lp-text-primary)' }}
                  />
                  <input
                    type="url"
                    name="video3"
                    value={formData.video3}
                    onChange={handleChange}
                    placeholder="TikTok video link (optional)"
                    className="w-full px-5 py-3.5 rounded-2xl text-sm outline-none"
                    style={{ background: 'var(--lp-bg-soft)', border: '1px solid var(--lp-border)', color: 'var(--lp-text-primary)' }}
                  />
                </div>
              </div>

              <div className="pt-2">
                <label className="block text-sm font-bold mb-1" style={{ color: 'var(--lp-text-primary)' }}>
                  What’s the hardest part of keeping your TikTok running?
                </label>
                <p className="text-xs text-[var(--lp-cyan)] mb-2">Select all that apply.</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {HARD_PART_OPTIONS.map((opt) => {
                    const isSelected = formData.hardestParts.includes(opt);
                    return (
                      <button
                        type="button"
                        key={opt}
                        onClick={() => toggleArrayOption('hardestParts', opt)}
                        className="p-4 rounded-2xl text-left border transition-all flex items-center justify-between cursor-pointer"
                        style={{
                          background: isSelected ? 'var(--lp-cyan)' : 'var(--lp-bg-soft)',
                          color: isSelected ? 'var(--text-on-accent)' : 'var(--lp-text-primary)',
                          borderColor: isSelected ? 'var(--lp-cyan)' : 'var(--lp-border)',
                          fontWeight: isSelected ? 700 : 500,
                        }}
                      >
                        <span className="text-xs sm:text-sm">{opt}</span>
                        {isSelected && <Check className="w-4 h-4 shrink-0 text-[var(--text-on-accent)]" />}
                      </button>
                    );
                  })}
                </div>

                {formData.hardestParts.includes('Other') && (
                  <input
                    type="text"
                    value={formData.customHardestPart}
                    onChange={(e) => setFormData((prev) => ({ ...prev, customHardestPart: e.target.value }))}
                    placeholder="Specify what is hardest for you"
                    className="w-full px-5 py-3.5 rounded-2xl text-sm outline-none mt-2"
                    style={{ background: 'var(--lp-bg-soft)', border: '1px solid var(--lp-border)', color: 'var(--lp-text-primary)' }}
                  />
                )}
              </div>
            </div>
          </div>
        )}

        {/* STEP 04: WHAT SHOULD OYINCA HANDLE? (MULTI-SELECT) */}
        {currentStep === 4 && (
          <div className="space-y-8 animate-fadeIn">
            <div>
              <span className="text-xs uppercase tracking-widest text-[var(--lp-cyan)]">
                04 / What Oyinca handles
              </span>
              <h2 className="lp-heading-display text-3xl sm:text-4xl font-bold mt-2" style={{ color: 'var(--lp-text-primary)' }}>
                Your workflow
              </h2>
            </div>

            {/* Question 1: What takes up most of your time on TikTok? */}
            <div className="space-y-3">
              <div>
                <h3 className="text-lg sm:text-xl font-bold" style={{ color: 'var(--lp-text-primary)' }}>
                  What takes up most of your time on TikTok?
                </h3>
                <p className="text-xs text-[var(--lp-cyan)] mt-0.5">Select all that apply.</p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                {TIME_OPTIONS.map((opt) => {
                  const isSelected = formData.timeConsumingParts.includes(opt);
                  return (
                    <button
                      type="button"
                      key={opt}
                      onClick={() => toggleArrayOption('timeConsumingParts', opt)}
                      className="p-4 rounded-2xl text-left border transition-all flex items-center justify-between cursor-pointer"
                      style={{
                        background: isSelected ? 'var(--lp-cyan)' : 'var(--lp-bg-soft)',
                        color: isSelected ? 'var(--text-on-accent)' : 'var(--lp-text-primary)',
                        borderColor: isSelected ? 'var(--lp-cyan)' : 'var(--lp-border)',
                        fontWeight: isSelected ? 700 : 500,
                      }}
                    >
                      <span className="text-xs sm:text-sm">{opt}</span>
                      {isSelected && <Check className="w-4 h-4 shrink-0 text-[var(--text-on-accent)]" />}
                    </button>
                  );
                })}
              </div>

              {formData.timeConsumingParts.includes('Other') && (
                <input
                  type="text"
                  value={formData.customTimePart}
                  onChange={(e) => setFormData((prev) => ({ ...prev, customTimePart: e.target.value }))}
                  placeholder="Specify what takes up most of your time"
                  className="w-full px-5 py-3.5 rounded-2xl text-sm outline-none mt-2"
                  style={{ background: 'var(--lp-bg-soft)', border: '1px solid var(--lp-border)', color: 'var(--lp-text-primary)' }}
                />
              )}
            </div>

            {/* Question 2: What would you love Oyinca to take off your plate? */}
            <div className="space-y-3 pt-4 border-t" style={{ borderColor: 'var(--lp-border)' }}>
              <div>
                <h3 className="text-lg sm:text-xl font-bold" style={{ color: 'var(--lp-text-primary)' }}>
                  What would you love Oyinca to take off your plate?
                </h3>
                <p className="text-xs text-[var(--lp-cyan)] mt-0.5">Select all that apply.</p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                {TAKE_OFF_PLATE_OPTIONS.map((opt) => {
                  const isSelected = formData.takeOffPlateWishes.includes(opt);
                  return (
                    <button
                      type="button"
                      key={opt}
                      onClick={() => toggleArrayOption('takeOffPlateWishes', opt)}
                      className="p-4 rounded-2xl text-left border transition-all flex items-center justify-between cursor-pointer"
                      style={{
                        background: isSelected ? 'var(--lp-cyan)' : 'var(--lp-bg-soft)',
                        color: isSelected ? 'var(--text-on-accent)' : 'var(--lp-text-primary)',
                        borderColor: isSelected ? 'var(--lp-cyan)' : 'var(--lp-border)',
                        fontWeight: isSelected ? 700 : 500,
                      }}
                    >
                      <span className="text-xs sm:text-sm">{opt}</span>
                      {isSelected && <Check className="w-4 h-4 shrink-0 text-[var(--text-on-accent)]" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* STEP 05: READY TO BUILD WITH US? */}
        {currentStep === 5 && (
          <div className="space-y-8 animate-fadeIn">
            <div>
              <span className="text-xs uppercase tracking-widest text-[var(--lp-cyan)]">
                05 / Commitment
              </span>
              <h2 className="lp-heading-display text-3xl sm:text-4xl font-bold mt-2" style={{ color: 'var(--lp-text-primary)' }}>
                Commitment
              </h2>
            </div>

            {/* Question 1: If selected, can you commit to trying Oyinca for 7 days? */}
            <div className="space-y-3">
              <h3 className="text-base sm:text-lg font-bold" style={{ color: 'var(--lp-text-primary)' }}>
                If selected, can you commit to trying Oyinca for 7 days?
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {["Yes, I'm in", 'Maybe', "I'm not sure yet"].map((opt) => {
                  const isSelected = formData.willingToTest7Days === opt;
                  return (
                    <button
                      type="button"
                      key={opt}
                      onClick={() => setFormData((prev) => ({ ...prev, willingToTest7Days: opt }))}
                      className="p-4 rounded-2xl text-left border transition-all flex items-center justify-between cursor-pointer"
                      style={{
                        background: isSelected ? 'var(--lp-cyan)' : 'var(--lp-bg-soft)',
                        color: isSelected ? 'var(--text-on-accent)' : 'var(--lp-text-primary)',
                        borderColor: isSelected ? 'var(--lp-cyan)' : 'var(--lp-border)',
                        fontWeight: isSelected ? 700 : 500,
                      }}
                    >
                      <span className="text-xs sm:text-sm">{opt}</span>
                      {isSelected && <Check className="w-4 h-4 shrink-0 text-[var(--text-on-accent)]" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Question 2: Would you join the 7-day challenge? */}
            <div className="space-y-3 pt-4 border-t" style={{ borderColor: 'var(--lp-border)' }}>
              <h3 className="text-base sm:text-lg font-bold" style={{ color: 'var(--lp-text-primary)' }}>
                Would you join the 7-day challenge?
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {["Yes, I'm in", 'Maybe', 'Not this time'].map((opt) => {
                  const isSelected = formData.willingAutopilotChallenge === opt;
                  return (
                    <button
                      type="button"
                      key={opt}
                      onClick={() => setFormData((prev) => ({ ...prev, willingAutopilotChallenge: opt }))}
                      className="p-4 rounded-2xl text-left border transition-all flex items-center justify-between cursor-pointer"
                      style={{
                        background: isSelected ? 'var(--lp-cyan)' : 'var(--lp-bg-soft)',
                        color: isSelected ? 'var(--text-on-accent)' : 'var(--lp-text-primary)',
                        borderColor: isSelected ? 'var(--lp-cyan)' : 'var(--lp-border)',
                        fontWeight: isSelected ? 700 : 500,
                      }}
                    >
                      <span className="text-xs sm:text-sm">{opt}</span>
                      {isSelected && <Check className="w-4 h-4 shrink-0 text-[var(--text-on-accent)]" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Question 3: 15-20 Second Video Question */}
            <div className="space-y-3 pt-4 border-t" style={{ borderColor: 'var(--lp-border)' }}>
              <div>
                <h3 className="text-base sm:text-lg font-bold" style={{ color: 'var(--lp-text-primary)' }}>
                  If selected, would you make a 15 to 20 second video about using Oyinca?
                </h3>
                <p className="text-xs mt-1" style={{ color: 'var(--lp-text-secondary)' }}>Nothing polished. Your honest take is enough.</p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                {["Yes, I'm in", 'Maybe', 'Not this time'].map((opt) => {
                  const isSelected = formData.videoParticipation === opt;
                  return (
                    <button
                      type="button"
                      key={opt}
                      onClick={() => setFormData((prev) => ({ ...prev, videoParticipation: opt }))}
                      className="p-4 rounded-2xl text-left border transition-all flex items-center justify-between cursor-pointer"
                      style={{
                        background: isSelected ? 'var(--lp-cyan)' : 'var(--lp-bg-soft)',
                        color: isSelected ? 'var(--text-on-accent)' : 'var(--lp-text-primary)',
                        borderColor: isSelected ? 'var(--lp-cyan)' : 'var(--lp-border)',
                        fontWeight: isSelected ? 700 : 500,
                      }}
                    >
                      <span className="text-xs sm:text-sm">{opt}</span>
                      {isSelected && <Check className="w-4 h-4 shrink-0 text-[var(--text-on-accent)]" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Step Navigation Bar */}
        <div className="flex items-center justify-between pt-6 border-t border-slate-800">
          {currentStep > 1 ? (
            <button
              type="button"
              onClick={handleBack}
              className="ls-btn ls-btn-quiet"
            >
              <ArrowLeft className="w-4 h-4" />
              Back
            </button>
          ) : (
            <div />
          )}

          <button
            type="submit"
            disabled={loading}
            className="ls-btn ls-btn-primary ml-auto disabled:opacity-60"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Submitting…
              </>
            ) : currentStep < totalSteps ? (
              <>
                Continue
                <ArrowRight className="w-4 h-4" />
              </>
            ) : (
              <>
                Submit application
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}
