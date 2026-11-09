"use client";

import { errorText } from '@/lib/errors';
import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { apiFetch, brandFetch, getCurrentUser, logout } from '@/lib/api';
import PageStatus from '@/components/ui/PageStatus';
import SectionHeader from '@/components/ui/SectionHeader';
import { getBillingSummary, startCheckout, openBillingPortal, devSetPlan, getPlans, getBillingMarket, BillingSummary, type BillingMarket, type PlanEntitlements, PlanPricing, PlanTier as BillingPlanTier } from '@/lib/billing';
import { formatPrice, type Currency } from '@/lib/currency';
import BillingPanel from '@/components/billing/BillingPanel';
import ProductsManager from '@/components/products/ProductsManager';
import { useOnboarding } from '@/components/onboarding/OnboardingContext';
import {
  User,
  Check,
  Zap,
  LifeBuoy,
  RotateCcw,
  Brain,
  CreditCard,
  Wand2,
  Lock,
  X,
} from 'lucide-react';

type ApprovalMode = 'MANUAL' | 'AUTO';

interface BusinessBrain {
  businessDescription: string | null;
  targetAudience: string | null;
  audienceAgeRange: string | null;
  audienceLocation: string | null;
  brandVoice: string | null;
  brandPersonality: string[];
  writingSamples: string[];
  contentPillars: string[];
  goals: string[];
  competitiveContext: string | null;
  competitorHandles: string[];
  avoidTopics: string[];
  bannedPhrases: string[];
  websiteUrl: string | null;
  hashtagCount: number;
  useEmojis: boolean;
  ctaStyle: string | null;
}

interface MemoryEntry {
  id: string;
  type: string;
  key: string;
  value: string;
  confidence: number;
  source: string | null;
  createdAt: string;
}

const EMPTY_BRAIN: BusinessBrain = {
  businessDescription: '',
  targetAudience: '',
  audienceAgeRange: '',
  audienceLocation: '',
  brandVoice: '',
  brandPersonality: [],
  writingSamples: [],
  contentPillars: [],
  goals: [],
  competitiveContext: '',
  competitorHandles: [],
  avoidTopics: [],
  bannedPhrases: [],
  websiteUrl: '',
  hashtagCount: 5,
  useEmojis: true,
  ctaStyle: '',
};

/** Free-text "paste your past captions" -> array, split on blank lines so multi-line captions survive intact. */
function parseSampleList(value: string): string[] {
  return value.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
}

/** "a, b,  c" -> ["a", "b", "c"] -- trims, drops empties, keeps input forgiving. */
function parseTagList(value: string): string[] {
  return value.split(',').map((s) => s.trim()).filter(Boolean);
}

/**
 * One labelled field. Extracted so every Business Brain input gets the same
 * label -> helper -> control rhythm and the same accessibility wiring
 * (htmlFor/id plus aria-describedby pointing at the helper) rather than each
 * field re-implementing it. Previously the placeholder was carrying the
 * explanation, which is what made the form read as a questionnaire: the
 * purpose of a field vanished the moment you started typing in it.
 */
function BrainField({
  id,
  label,
  helper,
  optional,
  locked,
  children,
}: {
  id: string;
  label: string;
  helper?: string;
  optional?: boolean;
  /** Pro/Agency-only field (businessBrainLevel: 'advanced') -- dims the field and swaps the helper for an upgrade nudge. The input itself still needs its own disabled prop passed at the call site; this just handles the surrounding chrome. */
  locked?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={locked ? 'opacity-70' : undefined}>
      <div className="flex items-baseline gap-2">
        <label htmlFor={id} className="text-body-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          {label}
        </label>
        {optional && !locked && (
          <span className="text-caption" style={{ color: 'var(--text-muted)' }}>Optional</span>
        )}
        {locked && (
          <span
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider"
            style={{ backgroundColor: 'var(--accent-warning-subtle)', color: 'var(--accent-warning)' }}
          >
            <Lock className="h-2.5 w-2.5" />
            Pro
          </span>
        )}
      </div>
      {locked ? (
        <p id={`${id}-helper`} className="text-body-sm mt-1" style={{ color: 'var(--text-muted)' }}>
          <Link href="/dashboard/settings?tab=billing" className="underline font-semibold">Upgrade to Pro</Link> to unlock this.
        </p>
      ) : helper && (
        <p id={`${id}-helper`} className="text-body-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
          {helper}
        </p>
      )}
      <div className="mt-2.5">{children}</div>
    </div>
  );
}

/** Groups related fields under a quiet section heading so the form scans as three short blocks instead of one wall of inputs. */
function BrainSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-5">
      <h4 className="text-overline" style={{ color: 'var(--text-muted)' }}>{title}</h4>
      {children}
    </section>
  );
}

/** Which plan + post limit to suggest once the current one is maxed out -- FREE/PRO/CREATOR each point at the next tier up; AGENCY has nowhere further to go, so it just explains the reset. */
const NEXT_TIER_POST_LIMIT: Partial<Record<BillingPlanTier, { name: string; posts: number }>> = {
  FREE: { name: 'Pro', posts: 150 },
  PRO: { name: 'Creator', posts: 300 },
  CREATOR: { name: 'Agency', posts: 500 },
};

function postLimitReachedMessage(billing: BillingSummary): string {
  const next = NEXT_TIER_POST_LIMIT[billing.entitlements.tier];
  return next
    ? `You've reached your ${billing.usage.posts.limit}-post monthly limit. Upgrade to ${next.name} for up to ${next.posts} posts per month.`
    : `You've reached your ${billing.usage.posts.limit}-post monthly limit. Your allowance resets at the start of your next billing period.`;
}

type SettingsTabId = 'publishing' | 'brain' | 'billing' | 'profile' | 'help';
const SETTINGS_TABS: { id: SettingsTabId; label: string; icon: React.ElementType }[] = [
  { id: 'publishing', label: 'Publishing', icon: Zap },
  { id: 'brain', label: 'Business Brain', icon: Brain },
  { id: 'billing', label: 'Billing', icon: CreditCard },
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'help', label: 'Help', icon: LifeBuoy },
];

const isSettingsTab = (value: string | null): value is SettingsTabId => !!value && SETTINGS_TABS.some((tab) => tab.id === value);

export default function SettingsPage() {
  const searchParams = useSearchParams();
  const tabParam = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<SettingsTabId>(isSettingsTab(tabParam) ? tabParam : 'publishing');
  // Links to ?tab=… (Kayo's actions, "Upgrade to Pro") arrive while this page
  // is already mounted, so follow the address, not just its first value.
  const [seenTabParam, setSeenTabParam] = useState(tabParam);
  if (tabParam !== seenTabParam) {
    setSeenTabParam(tabParam);
    if (isSettingsTab(tabParam)) setActiveTab(tabParam);
  }
  // Tab clicks write the address too, so a later link to the same ?tab=
  // (Kayo, "Upgrade to Pro") is still a change this page can see.
  const router = useRouter();
  const pathname = usePathname();
  const selectTab = (id: SettingsTabId) => {
    setActiveTab(id);
    setSeenTabParam(id);
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', id);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };
  const onboarding = useOnboarding();

  const [billing, setBilling] = useState<BillingSummary | null>(null);
  const [billingLoading, setBillingLoading] = useState(true);
  const [billingError, setBillingError] = useState(false);
  const [checkoutLoading, setCheckoutLoading] = useState<'PRO' | 'CREATOR' | 'AGENCY' | null>(null);
  const [portalLoading, setPortalLoading] = useState(false);
  const [devPlanLoading, setDevPlanLoading] = useState(false);

  // The real functional difference behind PlanEntitlements.businessBrainLevel
  // -- mirrors BusinessBrainService.ADVANCED_ONLY_FIELDS server-side, which
  // silently strips these same four fields from a Free org's PATCH. This
  // just lets the UI show the lock up front instead of a save that quietly
  // didn't apply. Defaults to unlocked (false) while billing hasn't loaded
  // yet, so the fields don't flash locked-then-unlocked on every page load.
  const businessBrainLocked = billing ? billing.entitlements.businessBrainLevel !== 'advanced' : false;

  // The billing market (and so the currency and price table) is decided by
  // the server: an existing paid subscription's currency, else the visitor's
  // country, else USD. There is no currency picker; when the location is
  // unknown the customer can confirm their billing country instead.
  const [market, setMarket] = useState<BillingMarket | null>(null);
  const [plans, setPlans] = useState<PlanEntitlements[] | null>(null);
  const checkoutCurrency: Currency = market?.currency ?? 'USD';
  const [planPricing, setPlanPricing] = useState<Record<BillingPlanTier, Record<Currency, PlanPricing>> | null>(null);
  // Annual = 10x monthly (2 months free), same discount rule for every plan
  // and currency -- see plans.config.ts.
  const [checkoutInterval, setCheckoutInterval] = useState<'MONTHLY' | 'ANNUAL'>('MONTHLY');

  const loadBilling = () => {
    setBillingLoading(true);
    setBillingError(false);
    getBillingSummary()
      .then(setBilling)
      .catch(() => setBillingError(true))
      .finally(() => setBillingLoading(false));
  };

  useEffect(() => {
    getPlans().then((d) => { setPlanPricing(d.pricing); setPlans(d.plans); }).catch(() => {});
  }, []);
  useEffect(() => {
    let active = true;
    getBillingMarket().then((m) => { if (active) setMarket(m); }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(loadBilling, []);

  // LOCAL DEV / QA ONLY -- see lib/billing.ts's devSetPlan doc comment.
  const handleDevSetPlan = async (plan: 'FREE' | 'PRO' | 'CREATOR' | 'AGENCY') => {
    setDevPlanLoading(true);
    try {
      await devSetPlan(plan);
      loadBilling();
    } catch (e) {
      flash(errorText(e) || 'Couldn’t switch plans. Try again.');
    } finally {
      setDevPlanLoading(false);
    }
  };

  /** The price string to show next to an upgrade button, matching whatever startCheckout will actually charge (currency + interval both read from the same selectors). */
  const displayPrice = (tier: 'PRO' | 'CREATOR' | 'AGENCY'): string | null => {
    const p = planPricing?.[tier]?.[checkoutCurrency];
    if (!p) return null;
    if (checkoutInterval === 'ANNUAL') {
      const annual = p.newUserAnnual ?? p.regularAnnual ?? 0;
      // What annual saves against twelve monthly payments at the same price tier.
      const monthlyEquivalent = (p.newUserAnnual != null ? p.newUserMonthly : p.regularMonthly) ?? 0;
      const saved = monthlyEquivalent * 12 - annual;
      return `${formatPrice(annual, checkoutCurrency)}/year${saved > 0 ? ` · save ${formatPrice(saved, checkoutCurrency)}` : ''}`;
    }
    const monthly = p.newUserMonthly ?? p.regularMonthly ?? 0;
    return `${formatPrice(monthly, checkoutCurrency)}/month`;
  };

  const handleUpgrade = async (plan: 'PRO' | 'CREATOR' | 'AGENCY') => {
    setCheckoutLoading(plan);
    try {
      await startCheckout(plan, checkoutInterval);
    } catch (e) {
      flash(errorText(e) || 'Couldn’t start checkout. Try again.');
      setCheckoutLoading(null);
    }
  };

  const handleManageBilling = async () => {
    setPortalLoading(true);
    try {
      await openBillingPortal();
    } catch (e) {
      flash(errorText(e) || 'Couldn’t open billing. Try again.');
      setPortalLoading(false);
    }
  };
  const [approvalMode, setApprovalModeState] = useState<ApprovalMode>('MANUAL');
  const [globalPersona, setGlobalPersona] = useState<string>('Fashion Designer');
  const [userEmail, setUserEmail] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retrySettings, setRetrySettings] = useState(0);
  const [digestOn, setDigestOn] = useState<boolean | null>(null);
  const [digestSaving, setDigestSaving] = useState(false);
  const [privacyAction, setPrivacyAction] = useState<'export' | 'delete' | null>(null);

  const [brain, setBrain] = useState<BusinessBrain>(EMPTY_BRAIN);
  const [brainSaving, setBrainSaving] = useState(false);
  // Tag-list fields are edited as free text and only parsed into arrays on
  // save/blur, so typing "fitness, nutrit" doesn't fight the user mid-word.
  const [personalityText, setPersonalityText] = useState('');
  const [writingSamplesText, setWritingSamplesText] = useState('');
  const [pillarsText, setPillarsText] = useState('');
  const [goalsText, setGoalsText] = useState('');
  const [avoidText, setAvoidText] = useState('');
  const [bannedPhrasesText, setBannedPhrasesText] = useState('');
  const [competitorHandlesText, setCompetitorHandlesText] = useState('');

  const [contentIdeas, setContentIdeas] = useState<{ pillar: string | null; idea: string; why: string }[] | null>(null);
  const [ideasLoading, setIdeasLoading] = useState(false);
  const [ideasMessage, setIdeasMessage] = useState('');
  const [memoryEntries, setMemoryEntries] = useState<MemoryEntry[]>([]);

  useEffect(() => {
    setLoading(true);
    setLoadError(false);
    const user = getCurrentUser();
    if (user) setUserEmail(user.email);
    apiFetch<{ weeklyDigestOptOut?: boolean }>('/auth/me')
      .then((me) => setDigestOn(me.weeklyDigestOptOut !== true))
      .catch(() => setDigestOn(null));

    Promise.all([
      brandFetch<{ approvalMode: ApprovalMode; defaultTone: string }>('/engine/state'),
      brandFetch<BusinessBrain>('/business-brain'),
      brandFetch<MemoryEntry[]>('/business-brain/memory'),
    ])
      .then(([cfg, brainData, memories]) => {
        setApprovalModeState(cfg.approvalMode);
        if (cfg.defaultTone) setGlobalPersona(cfg.defaultTone);

        setBrain(brainData);
        setPersonalityText((brainData.brandPersonality || []).join(', '));
        setWritingSamplesText((brainData.writingSamples || []).join('\n\n'));
        setPillarsText((brainData.contentPillars || []).join(', '));
        setGoalsText((brainData.goals || []).join(', '));
        setAvoidText((brainData.avoidTopics || []).join(', '));
        setBannedPhrasesText((brainData.bannedPhrases || []).join(', '));
        setCompetitorHandlesText((brainData.competitorHandles || []).join(', '));
        setMemoryEntries(memories);
      })
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
  }, [retrySettings]);

  const saveBrain = async () => {
    if (loading || loadError || brainSaving) return;
    setBrainSaving(true);
    try {
      const dto = {
        businessDescription: brain.businessDescription || null,
        targetAudience: brain.targetAudience || null,
        audienceAgeRange: brain.audienceAgeRange || null,
        audienceLocation: brain.audienceLocation || null,
        brandVoice: brain.brandVoice || null,
        competitiveContext: brain.competitiveContext || null,
        websiteUrl: brain.websiteUrl || null,
        hashtagCount: brain.hashtagCount,
        useEmojis: brain.useEmojis,
        ctaStyle: brain.ctaStyle || null,
        brandPersonality: parseTagList(personalityText),
        writingSamples: parseSampleList(writingSamplesText),
        contentPillars: parseTagList(pillarsText),
        goals: parseTagList(goalsText),
        avoidTopics: parseTagList(avoidText),
        bannedPhrases: parseTagList(bannedPhrasesText),
        competitorHandles: parseTagList(competitorHandlesText),
      };
      const updated = await brandFetch<BusinessBrain>('/business-brain', { method: 'PATCH', body: JSON.stringify(dto) });
      setBrain(updated);
      flash('Saved. New captions will use this.');
    } catch {
      flash("Couldn't save changes. Try again.");
    } finally {
      setBrainSaving(false);
    }
  };

  const flash = (msg: string) => setMessage(msg);

  const toggleDigest = async () => {
    if (digestOn === null || digestSaving) return;
    const next = !digestOn;
    setDigestSaving(true);
    try {
      await apiFetch('/auth/weekly-digest', { method: 'PATCH', body: JSON.stringify({ optOut: !next }) });
      setDigestOn(next);
      flash(next ? 'Weekly summary email is on.' : 'Weekly summary email is off.');
    } catch (error) {
      flash(errorText(error) || "Couldn't update the weekly summary email.");
    } finally {
      setDigestSaving(false);
    }
  };

  const exportMyData = async () => {
    setPrivacyAction('export');
    try {
      const data = await apiFetch('/auth/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `oyinca-data-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      flash('Your data is downloaded.');
    } catch (error) {
      flash(errorText(error) || "Couldn't export your data.");
    } finally {
      setPrivacyAction(null);
    }
  };

  const deleteMyAccount = async () => {
    const confirmation = window.prompt('This permanently deletes your Oyinca account and solo workspaces. Type DELETE to continue.');
    if (confirmation !== 'DELETE') return;
    setPrivacyAction('delete');
    try {
      await apiFetch('/auth/account', { method: 'DELETE' });
      await logout();
    } catch (error) {
      flash(errorText(error) || "Couldn't delete your account.");
      setPrivacyAction(null);
    }
  };

  const dismissMemory = async (id: string) => {
    const previous = memoryEntries;
    setMemoryEntries((entries) => entries.filter((entry) => entry.id !== id));
    try {
      await brandFetch(`/business-brain/memory/${id}/dismiss`, { method: 'POST', body: JSON.stringify({}) });
      flash('Removed. Oyinca won’t use it again.');
    } catch {
      setMemoryEntries(previous);
      flash("Couldn't remove that memory. Try again.");
    }
  };

  /**
   * P1 AI content intelligence: concrete ideas grounded in whatever's
   * actually saved to the Business Brain right now. Saves first if there
   * are unsaved edits, so ideas are never generated from stale context.
   */
  const handleGetContentIdeas = async () => {
    setIdeasLoading(true);
    setIdeasMessage('');
    try {
      await saveBrain();
      const result = await brandFetch<{ ideas: { pillar: string | null; idea: string; why: string }[]; reason?: string }>(
        '/business-brain/content-ideas',
        { method: 'POST', body: JSON.stringify({}) },
      );
      setContentIdeas(result.ideas);
      if (result.ideas.length === 0) {
        setIdeasMessage(result.reason || "Couldn’t get ideas. Try again in a minute.");
      }
    } catch (e) {
      setContentIdeas(null);
      setIdeasMessage(errorText(e) || "Couldn't generate content ideas. Try again.");
    } finally {
      setIdeasLoading(false);
    }
  };

  if (loadError || loading) {
    return (
      <PageStatus
        className="page-shell space-y-6"
        title="Settings"
        subtitle="Your brand knowledge, plan, profile and help."
        error={loadError ? 'Your settings couldn’t load. Your saved details are unchanged.' : null}
        onRetry={() => setRetrySettings((value) => value + 1)}
        retryLabel="Retry settings"
      />
    );
  }


  // page-shell caps the measure at 960px (up from max-w-4xl / 896px) so
  // large monitors get a bit more usable width without the content
  // stretching into an uncomfortable reading line. Bottom padding now comes
  // from the dashboard layout, which accounts for the fixed mobile tab bar,
  // so it isn't duplicated here.
  return (
    <div className="page-shell space-y-6">
      <SectionHeader title="Settings" subtitle="Your brand knowledge, plan, profile and help." />

      <AnimatePresence>
        {message && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            role="status" className="p-3.5 rounded-[var(--radius-lg)] border text-sm flex items-center space-x-2"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}
          >
            <span>{message}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Tab Navigation
          Five tabs previously shared one flex row with flex-1 + truncate, so
          on anything narrow the labels were clipped to a few characters and
          the hit areas shrank below a comfortable tap. Now the row scrolls
          horizontally on small screens (tabs keep their full label and a
          real tap target) and only stretches to fill the row from md up,
          where there's genuinely space for five equal tabs. */}
      {/* Mobile: a compact grouped list (one row per section, 48px rows,
          clear selected state). Desktop keeps the pill tab bar below. Both
          read SETTINGS_TABS and set the same state. */}
      <nav aria-label="Settings sections" className="md:hidden exec-card overflow-hidden">
        <ul className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
          {SETTINGS_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <li key={tab.id} style={{ borderColor: 'var(--border-subtle)' }}>
                <button
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => selectTab(tab.id)}
                  className="w-full min-h-[48px] px-4 flex items-center gap-3 text-left text-body-sm font-semibold transition-colors"
                  style={{
                    color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                    backgroundColor: isActive ? 'var(--accent-secondary-subtle)' : 'transparent',
                    boxShadow: isActive ? 'inset 3px 0 0 var(--accent-secondary)' : 'none',
                  }}
                >
                  <Icon className="h-4 w-4 shrink-0" style={{ color: isActive ? 'var(--accent-secondary)' : 'var(--text-muted)' }} aria-hidden />
                  <span className="flex-1 min-w-0">{tab.label}</span>
                  {isActive && <Check className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-secondary)' }} aria-hidden />}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <div
        className="surface-tile p-1.5 hidden md:flex gap-1.5"
        role="tablist"
        aria-label="Settings sections"
      >
        {SETTINGS_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              tabIndex={isActive ? 0 : -1}
              onKeyDown={(event) => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                event.preventDefault();
                const tabs = Array.from(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]') || []);
                const index = tabs.indexOf(event.currentTarget);
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
                tabs[next]?.focus();
                tabs[next]?.click();
              }}
              onClick={() => selectTab(tab.id)}
              className="relative shrink-0 md:shrink md:flex-1 py-2.5 px-3.5 rounded-[var(--radius-md)] text-body-sm font-bold transition-all duration-200 flex items-center justify-center gap-2 touch-target whitespace-nowrap"
              style={{ color: isActive ? 'var(--text-primary)' : 'var(--text-muted)' }}
            >
              {isActive && (
                <motion.div
                  layoutId="settingsTabPill"
                  className="absolute inset-0 rounded-[var(--radius-md)]"
                  style={{ backgroundColor: 'var(--bg-surface-raised)', boxShadow: 'var(--elevation-1)' }}
                  transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                />
              )}
              <Icon className="h-4 w-4 relative z-10 shrink-0" style={{ color: isActive ? 'var(--accent-secondary)' : 'var(--text-muted)' }} />
              <span className="relative z-10">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === 'publishing' && (
        // Publishing mode, brand persona and posting schedule have one home:
        // the Autopilot page. Two editable copies of the same settings (with
        // different names and option lists) confused which one applied.
        <div className="exec-card card-pad space-y-4">
          <div>
            <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>Publishing</h3>
            <p className="text-body-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
              Approval mode, brand persona and posting schedule are set on the Autopilot page.
            </p>
          </div>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="surface-tile p-4">
              <dt className="text-caption" style={{ color: 'var(--text-muted)' }}>Approval</dt>
              <dd className="text-body-sm font-semibold mt-1" style={{ color: 'var(--text-primary)' }}>
                {approvalMode === 'AUTO' ? 'Autopilot (TikTok posts still need your OK)' : 'You approve every post'}
              </dd>
            </div>
            <div className="surface-tile p-4">
              <dt className="text-caption" style={{ color: 'var(--text-muted)' }}>Brand persona</dt>
              <dd className="text-body-sm font-semibold mt-1" style={{ color: 'var(--text-primary)' }}>{globalPersona || 'Not set'}</dd>
            </div>
          </dl>
          <Link href="/dashboard/engine" className="btn-secondary touch-target inline-flex items-center gap-2 px-4 font-semibold">
            Open Autopilot settings
          </Link>
        </div>
      )}

      {activeTab === 'brain' && (
        <div className="space-y-6">
          <div className="exec-card card-pad space-y-5">
            <div>
              <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>Business Brain</h3>
              <p className="text-body-sm mt-2" style={{ color: 'var(--text-secondary)' }}>
                Tell Oyinca about your business once. Every caption uses it.
              </p>
            </div>

            {/* NOTE -- "Let Oyinca fill this in" (spec §6) is intentionally NOT
                implemented here. It needs a real backend route
                (POST /brands/:brandId/business-brain/suggest) plus a generic
                text-generation method on AiService, which currently only
                exposes analyzeImage / generateCaption / generateHashtags /
                predictBestPostingTime. That is backend work, and the brief
                for this pass says not to change backend logic. Shipping the
                button without the route would give users a control that
                always errors, so the UI is left out until the endpoint
                exists rather than faked. */}

            {/* Three short groups instead of one uninterrupted column of ten
                inputs. Only the first group is needed to make Oyinca useful --
                everything after it is explicitly optional, so the form reads
                as a few minutes of work rather than a questionnaire. */}
            <div className="space-y-8">
              <BrainSection title="About your business">
                <BrainField
                  id="bb-description"
                  label="What does your business do?"
                  helper="Tell Oyinca what you sell and who you serve."
                >
                  <textarea
                    id="bb-description"
                    aria-describedby="bb-description-helper"
                    className="input-field w-full min-h-[76px] px-3.5 py-2.5"
                    placeholder="e.g. We make handmade leather bags."
                    value={brain.businessDescription || ''}
                    onChange={(e) => setBrain({ ...brain, businessDescription: e.target.value })}
                  />
                </BrainField>

                <BrainField
                  id="bb-audience"
                  label="Who's your target audience?"
                  helper="Describe the people you want to reach."
                >
                  <textarea
                    id="bb-audience"
                    aria-describedby="bb-audience-helper"
                    className="input-field w-full min-h-[64px] px-3.5 py-2.5"
                    placeholder="e.g. Professionals who value quality."
                    value={brain.targetAudience || ''}
                    onChange={(e) => setBrain({ ...brain, targetAudience: e.target.value })}
                  />
                </BrainField>

                <BrainField id="bb-audience-details" label="Audience details" optional helper="Age range and location, if you know them.">
                  <div className="flex gap-3">
                    <input
                      id="bb-audience-details"
                      aria-describedby="bb-audience-details-helper"
                      type="text"
                      className="input-field w-full h-11 px-3.5"
                      placeholder="e.g. 18-24"
                      value={brain.audienceAgeRange || ''}
                      onChange={(e) => setBrain({ ...brain, audienceAgeRange: e.target.value })}
                    />
                    <input
                      type="text"
                      className="input-field w-full h-11 px-3.5"
                      placeholder="e.g. US, urban"
                      value={brain.audienceLocation || ''}
                      onChange={(e) => setBrain({ ...brain, audienceLocation: e.target.value })}
                    />
                  </div>
                </BrainField>

                <BrainField id="bb-website" label="Website URL" optional helper="Optional.">
                  <input
                    id="bb-website"
                    aria-describedby="bb-website-helper"
                    type="url"
                    inputMode="url"
                    className="input-field w-full h-11 px-3.5"
                    placeholder="https://yourbusiness.com"
                    value={brain.websiteUrl || ''}
                    onChange={(e) => setBrain({ ...brain, websiteUrl: e.target.value })}
                  />
                </BrainField>
              </BrainSection>

              <BrainSection title="Your brand">
                <BrainField id="bb-voice" label="Brand voice" optional helper="How should Oyinca sound when writing for you?">
                  <input
                    id="bb-voice"
                    aria-describedby="bb-voice-helper"
                    type="text"
                    className="input-field w-full h-11 px-3.5"
                    placeholder="e.g. Calm, confident, playful"
                    value={brain.brandVoice || ''}
                    onChange={(e) => setBrain({ ...brain, brandVoice: e.target.value })}
                  />
                </BrainField>

                <BrainField id="bb-personality" label="Brand personality" optional helper="A few words that describe your brand. Separate with commas.">
                  <input
                    id="bb-personality"
                    aria-describedby="bb-personality-helper"
                    type="text"
                    className="input-field w-full h-11 px-3.5"
                    placeholder="e.g. Witty, premium, confident"
                    value={personalityText}
                    onChange={(e) => setPersonalityText(e.target.value)}
                  />
                </BrainField>

                <BrainField id="bb-writing-samples" label="Sample posts" optional locked={businessBrainLocked} helper="Paste 2 or 3 of your best captions, with a blank line between each. Oyinca copies their voice.">
                  <textarea
                    id="bb-writing-samples"
                    aria-describedby="bb-writing-samples-helper"
                    disabled={businessBrainLocked}
                    className="input-field w-full min-h-[96px] px-3.5 py-2.5 disabled:cursor-not-allowed"
                    placeholder={'e.g. New drop just landed 👀 Handmade, limited run, gone by Friday.\n\n(blank line between each sample)'}
                    value={writingSamplesText}
                    onChange={(e) => setWritingSamplesText(e.target.value)}
                  />
                </BrainField>

                <BrainField id="bb-avoid" label="Never mention" optional helper="Topics Oyinca should always stay away from.">
                  <input
                    id="bb-avoid"
                    aria-describedby="bb-avoid-helper"
                    type="text"
                    className="input-field w-full h-11 px-3.5"
                    placeholder="e.g. Competitor names, pricing"
                    value={avoidText}
                    onChange={(e) => setAvoidText(e.target.value)}
                  />
                </BrainField>

                <BrainField id="bb-banned-phrases" label="Never use these words or phrases" optional helper="Exact wording to avoid. Different from topics above, which are subjects, not specific words.">
                  <input
                    id="bb-banned-phrases"
                    aria-describedby="bb-banned-phrases-helper"
                    type="text"
                    className="input-field w-full h-11 px-3.5"
                    placeholder="e.g. cheap, guaranteed, best in the world"
                    value={bannedPhrasesText}
                    onChange={(e) => setBannedPhrasesText(e.target.value)}
                  />
                </BrainField>
              </BrainSection>

              <BrainSection title="Your content">
                <BrainField id="bb-pillars" label="Content pillars" optional helper="The themes you post about. Oyinca tags each post with the closest match.">
                  <input
                    id="bb-pillars"
                    aria-describedby="bb-pillars-helper"
                    type="text"
                    className="input-field w-full h-11 px-3.5"
                    placeholder="e.g. Product tips, customer stories, behind the scenes"
                    value={pillarsText}
                    onChange={(e) => setPillarsText(e.target.value)}
                  />
                </BrainField>

                <BrainField id="bb-goals" label="Current goals" optional locked={businessBrainLocked} helper="What you want your content to achieve right now.">
                  <input
                    id="bb-goals"
                    aria-describedby="bb-goals-helper"
                    type="text"
                    disabled={businessBrainLocked}
                    className="input-field w-full h-11 px-3.5 disabled:cursor-not-allowed"
                    placeholder="e.g. Grow followers, drive sales"
                    value={goalsText}
                    onChange={(e) => setGoalsText(e.target.value)}
                  />
                </BrainField>

                <BrainField id="bb-competitive" label="Competitive context" optional locked={businessBrainLocked} helper="What makes you different from others in your space.">
                  <textarea
                    id="bb-competitive"
                    aria-describedby="bb-competitive-helper"
                    disabled={businessBrainLocked}
                    className="input-field w-full min-h-[64px] px-3.5 py-2.5 disabled:cursor-not-allowed"
                    placeholder="e.g. We're the only local brand doing custom fits."
                    value={brain.competitiveContext || ''}
                    onChange={(e) => setBrain({ ...brain, competitiveContext: e.target.value })}
                  />
                </BrainField>

                <BrainField id="bb-competitors" label="Competitors" optional locked={businessBrainLocked} helper="Names or handles Oyinca should know. It mentions them only in comparison posts.">
                  <input
                    id="bb-competitors"
                    aria-describedby="bb-competitors-helper"
                    type="text"
                    disabled={businessBrainLocked}
                    className="input-field w-full h-11 px-3.5 disabled:cursor-not-allowed"
                    placeholder="e.g. @otherbrand, Acme Co"
                    value={competitorHandlesText}
                    onChange={(e) => setCompetitorHandlesText(e.target.value)}
                  />
                </BrainField>
              </BrainSection>

              <BrainSection title="Content preferences">
                <BrainField id="bb-hashtag-count" label="Hashtag count" optional helper="How many hashtags Oyinca should include per caption.">
                  <input
                    id="bb-hashtag-count"
                    aria-describedby="bb-hashtag-count-helper"
                    type="number"
                    min={0}
                    max={15}
                    className="input-field w-24 h-11 px-3.5"
                    value={brain.hashtagCount}
                    onChange={(e) => setBrain({ ...brain, hashtagCount: Math.max(0, Math.min(15, Number(e.target.value) || 0)) })}
                  />
                </BrainField>

                <BrainField id="bb-emojis" label="Emojis" optional helper="Whether Oyinca should use emojis in captions.">
                  <label className="flex items-center gap-2.5 text-body-sm" style={{ color: 'var(--text-primary)' }}>
                    <input
                      id="bb-emojis"
                      type="checkbox"
                      className="h-4 w-4"
                      checked={brain.useEmojis}
                      onChange={(e) => setBrain({ ...brain, useEmojis: e.target.checked })}
                    />
                    Use emojis where they fit
                  </label>
                </BrainField>

                <BrainField id="bb-cta-style" label="Call-to-action style" optional helper="How Oyinca should close out a caption.">
                  <input
                    id="bb-cta-style"
                    aria-describedby="bb-cta-style-helper"
                    type="text"
                    className="input-field w-full h-11 px-3.5"
                    placeholder="e.g. Question to spark comments, soft no-pressure ask"
                    value={brain.ctaStyle || ''}
                    onChange={(e) => setBrain({ ...brain, ctaStyle: e.target.value })}
                  />
                </BrainField>
              </BrainSection>

              <BrainSection title="Products &amp; services">
                <p className="text-body-sm -mt-2" style={{ color: 'var(--text-secondary)' }}>
                  What you sell, so captions can mention real products, prices and offers.
                </p>
                <ProductsManager />
              </BrainSection>

              <BrainSection title="What Oyinca has learned">
                <p className="text-body-sm -mt-2" style={{ color: 'var(--text-secondary)' }}>
                  What Oyinca picked up from your edits and approvals. Remove anything that no longer applies.
                </p>
                {memoryEntries.length === 0 ? (
                  <div className="surface-tile p-4 text-body-sm" style={{ color: 'var(--text-muted)' }}>
                    Nothing yet. Oyinca learns when you edit, approve or reject drafts.
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {memoryEntries.map((entry) => (
                      <li key={entry.id} className="surface-tile p-3.5 flex items-start gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-caption font-bold uppercase" style={{ color: 'var(--accent-secondary)' }}>{entry.type.replaceAll('_', ' ')}</span>
                            <span className="text-caption" style={{ color: 'var(--text-muted)' }}>{Math.round(entry.confidence * 100)}% confidence</span>
                          </div>
                          <p className="text-body-sm mt-1 break-words" style={{ color: 'var(--text-primary)' }}>{entry.value}</p>
                        </div>
                        <button type="button" onClick={() => dismissMemory(entry.id)} className="btn-icon-glass h-9 w-9 shrink-0 flex items-center justify-center" aria-label="Remove learned preference">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </BrainSection>
            </div>

            {/* Content idea suggestions -- grounded in the Business Brain
                context above, not generic advice. Empty by default; only
                populated once the user asks, so this never looks like Oyinca
                is claiming to have already generated something. */}
            <div className="pt-2 border-t" style={{ borderColor: 'var(--card-border)' }}>
              <div className="flex flex-wrap items-center justify-between gap-3 pt-5">
                <div>
                  <h4 className="text-body font-bold" style={{ color: 'var(--text-primary)' }}>Content ideas</h4>
                  <p className="text-caption mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    A few concrete post ideas based on your business, audience and pillars above.
                  </p>
                </div>
                <button
                  onClick={handleGetContentIdeas}
                  disabled={ideasLoading}
                  className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target flex items-center gap-2 disabled:opacity-60"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  {ideasLoading ? 'Thinking…' : 'Get content ideas'}
                </button>
              </div>

              {ideasMessage && (
                <p className="text-caption mt-3" style={{ color: 'var(--text-secondary)' }}>{ideasMessage}</p>
              )}

              {contentIdeas && contentIdeas.length > 0 && (
                <ul className="mt-4 space-y-2.5">
                  {contentIdeas.map((idea, i) => (
                    <li key={i} className="surface-tile p-3.5">
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-body-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{idea.idea}</p>
                        {idea.pillar && (
                          <span className="text-caption font-bold px-2 py-0.5 rounded-full shrink-0" style={{ backgroundColor: 'color-mix(in srgb, var(--accent-secondary) 14%, transparent)', color: 'var(--accent-secondary)' }}>
                            {idea.pillar}
                          </span>
                        )}
                      </div>
                      {idea.why && (
                        <p className="text-caption mt-1.5" style={{ color: 'var(--text-muted)' }}>{idea.why}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Save row. Status is announced next to the button rather than
                only via the page-level toast, so the outcome is visible right
                where the action happened. */}
            <div className="pt-2 flex flex-wrap items-center gap-3">
              <button
                onClick={saveBrain}
                disabled={brainSaving}
                className="btn-primary-gradient px-5 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold flex items-center gap-2 touch-target disabled:opacity-60"
              >
                <Brain className="h-4 w-4" />
                <span>{brainSaving ? 'Saving…' : 'Save changes'}</span>
              </button>
              <span aria-live="polite" className="text-body-sm" style={{ color: 'var(--text-muted)' }}>
                {brainSaving ? 'Saving…' : ''}
              </span>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'billing' && (
        <div className="space-y-6">
          {billingLoading && (
            <div className="exec-card p-8 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>Loading billing…</div>
          )}
          {!billingLoading && billingError && <div role="alert" className="exec-card p-6 space-y-3"><p>Billing couldn’t load. Your plan and payments are unchanged.</p><button className="btn-secondary touch-target px-4" onClick={loadBilling}>Retry billing</button></div>}
          {!billingLoading && !billingError && billing && (
            <BillingPanel
              billing={billing}
              plans={plans}
              displayPrice={displayPrice}
              interval={checkoutInterval}
              onIntervalChange={setCheckoutInterval}
              onUpgrade={handleUpgrade}
              checkoutLoading={checkoutLoading}
              onManage={handleManageBilling}
              portalLoading={portalLoading}
              postLimitMessage={postLimitReachedMessage(billing)}
              devTools={process.env.NODE_ENV === 'development' ? (
                /* LOCAL DEV / QA ONLY -- the backend independently enforces NODE_ENV=development on this endpoint (BillingController.devSetPlan), so this is inert in any deployed environment. */
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-caption font-bold" style={{ color: 'var(--text-muted)' }}>DEV: set plan →</span>
                  {(['FREE', 'PRO', 'CREATOR', 'AGENCY'] as const).map((p) => (
                    <button key={p} type="button" onClick={() => handleDevSetPlan(p)} disabled={devPlanLoading || billing.plan === p} className="btn-secondary px-3 py-1.5 rounded-[var(--radius-md)] text-caption font-bold touch-target disabled:opacity-40">{p}</button>
                  ))}
                </div>
              ) : null}
            />
          )}
        </div>
      )}

      {activeTab === 'profile' && (
        <div className="space-y-6">
        <div className="exec-card card-pad space-y-5">
          <div className="space-y-4">
            <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>Your account</h3>
            <div>
              <label className="block text-overline mb-2" style={{ color: 'var(--text-muted)' }}>Email address</label>
              <input
                type="email"
                value={userEmail}
                disabled
                className="input-field w-full opacity-70 cursor-not-allowed"
              />
            </div>
          </div>
        </div>
        {digestOn !== null && (
          <div className="exec-card card-pad space-y-3">
            <div>
              <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>Weekly summary email</h3>
              <p className="text-body-sm mt-2" style={{ color: 'var(--text-secondary)' }}>A Monday email with last week&apos;s posts, what is waiting for approval and what is scheduled. Sent only to owners, admins and managers.</p>
            </div>
            <button type="button" role="switch" aria-checked={digestOn} onClick={toggleDigest} disabled={digestSaving} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">
              {digestSaving ? 'Saving…' : digestOn ? 'On — turn off' : 'Off — turn on'}
            </button>
          </div>
        )}
        <div className="exec-card card-pad space-y-5">
          <div>
            <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>Privacy &amp; data</h3>
            <p className="text-body-sm mt-2" style={{ color: 'var(--text-secondary)' }}>Download your data or delete your account.</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={exportMyData} disabled={privacyAction !== null} className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target disabled:opacity-60">
              {privacyAction === 'export' ? 'Preparing…' : 'Download my data'}
            </button>
            <button type="button" onClick={deleteMyAccount} disabled={privacyAction !== null} className="px-4 py-2.5 rounded-[var(--radius-md)] text-body-sm font-bold touch-target border disabled:opacity-60" style={{ color: 'var(--accent-error)', borderColor: 'var(--accent-error)', backgroundColor: 'transparent' }}>
              {privacyAction === 'delete' ? 'Deleting…' : 'Delete account'}
            </button>
          </div>
          <p className="text-caption" style={{ color: 'var(--text-muted)' }}>Cancel any paid plan first. Transfer or empty shared workspaces before you delete.</p>
        </div>
        </div>
      )}

      {activeTab === 'help' && (
        <div className="exec-card card-pad space-y-5">
          <div className="space-y-1">
            <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>Help</h3>
            <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>Run setup again with Kayo, or replay the dashboard tour.</p>
          </div>
          <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => { void apiFetch('/auth/onboarding', { method: 'PATCH', body: JSON.stringify({ restart: true }) }).finally(() => { window.location.href = '/welcome'; }); }}
            className="btn-primary-gradient px-4 py-2.5 rounded-[var(--radius-md)] text-xs font-bold touch-target"
          >
            Run setup again
          </button>
          <button
            type="button"
            onClick={() => onboarding?.restartTour()}
            className="btn-secondary px-4 py-2.5 rounded-[var(--radius-md)] text-xs font-bold flex items-center space-x-2 touch-target"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Replay the tour</span>
          </button>
          </div>
          <div className="pt-4 border-t space-y-1" style={{ borderColor: 'var(--card-border)' }}>
            <h4 className="text-body-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Need a person?</h4>
            <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>
              Email <a href="mailto:hello@oyinca.com" className="font-semibold underline underline-offset-4" style={{ color: 'var(--text-primary)' }}>hello@oyinca.com</a>. Tell us what you were trying to do and what you saw; a screenshot helps.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
