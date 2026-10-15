"use client";

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import Modal from '@/components/ui/Modal';
import { motion, AnimatePresence } from 'framer-motion';
import GlassmorphicToggle from '@/components/ui/GlassmorphicToggle';
import EngineWorkflowVisualization from '@/components/engine/EngineWorkflowVisualization';
import { brandFetch } from '@/lib/api';
import { useEngineEvents, EngineEvent } from '@/lib/useEngineEvents';
import ControlCenter from '@/components/engine/ControlCenter';
import { INSTAGRAM_ENABLED } from '@/lib/featureFlags';
import { getBillingSummary, type BillingSummary } from '@/lib/billing';
import {
  Zap,
  Pause,
  CheckCircle2,
  Users,
  AlertTriangle,
  Activity,
  CalendarClock,
  Globe2,
  Lock,
} from 'lucide-react';

type EngineState = 'ACTIVE' | 'PAUSED';
type ApprovalMode = 'MANUAL' | 'AUTO';
type ScheduleStartOption = 'TODAY' | 'TOMORROW' | 'CUSTOM';
type SchedulingPlatform = 'INSTAGRAM' | 'TIKTOK' | 'BOTH';

interface EngineConfig {
  id: string;
  brandId: string;
  state: EngineState;
  approvalMode: ApprovalMode;
  defaultTone: string;
  postsPerDay: number;
  scheduleStartFrom: ScheduleStartOption;
  customStartDate: string | null;
  timeZone: string;
  schedulingPlatform: SchedulingPlatform;
}

const COMMON_TIME_ZONES = [
  'UTC', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
  'America/Sao_Paulo', 'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'Europe/Moscow',
  'Africa/Lagos', 'Africa/Cairo', 'Africa/Johannesburg', 'Asia/Dubai', 'Asia/Kolkata',
  'Asia/Bangkok', 'Asia/Singapore', 'Asia/Shanghai', 'Asia/Tokyo', 'Australia/Sydney',
];

function timeZoneOptions(): string[] {
  try {
    // @ts-ignore -- supportedValuesOf isn't in older TS lib targets
    const all: string[] = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
    return all.length > 0 ? all : COMMON_TIME_ZONES;
  } catch {
    return COMMON_TIME_ZONES;
  }
}

const PERSONAS = [
  '👗 Fashion Designer', '🛍️ Small Business', '🍽️ Restaurant', '🏡 Real Estate', '💄 Beauty', '💪 Fitness', '🎥 Content Creator',
];

export default function AmaiEnginePage() {
  const [config, setConfig] = useState<EngineConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [loadError, setLoadError] = useState(false);
  const [showAutoConfirm, setShowAutoConfirm] = useState(false);
  const [activity, setActivity] = useState<EngineEvent[]>([]);
  const [billing, setBilling] = useState<BillingSummary | null>(null);

  const load = useCallback(async () => {
    setLoadError(false);
    setLoading(true);

    // Engine state is the only request required to make this page useful.
    // Activity and billing enrich the view independently so a slow secondary
    // service cannot hold the entire control surface behind a loading screen.
    void brandFetch<EngineEvent[]>('/engine/activity')
      .then(setActivity)
      .catch(() => {});
    void getBillingSummary()
      .then(setBilling)
      .catch(() => setBilling(null));

    try {
      const cfg = await brandFetch<EngineConfig>('/engine/state');
      setConfig(cfg);
    } catch (e: any) {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  // Autopilot (hands-off, auto-publish) is a Pro/Agency entitlement --
  // Free is capped at Assisted mode. Mirrors the server-side check in
  // EngineService.setApprovalMode; this just lets the UI show the lock
  // up front instead of letting the user hit a 403.
  const autopilotLocked = billing ? billing.entitlements.autopilotLevel !== 'advanced' : false;

  useEffect(() => { load(); }, [load]);

  useEngineEvents((event) => {
    setActivity((prev) => [event, ...prev].slice(0, 30));
  });

  const showToast = (msg: string) => {
    setMessage(msg);

  };

  const toggleState = async (checked: boolean) => {
    if (!config || saving) return;
    const next: EngineState = checked ? 'ACTIVE' : 'PAUSED';
    setSaving(true);
    try {
      await brandFetch('/engine/state', { method: 'PATCH', body: JSON.stringify({ state: next }) });
      setConfig({ ...config, state: next });
      showToast(next === 'ACTIVE' ? 'Oyinca is now Active.' : 'Oyinca is now Paused.');
    } catch (e: any) {
      showToast(e.message || 'Could not update Oyinca.');
      setConfig(config); // revert on failure
    } finally {
      setSaving(false);
    }
  };

  const applyApprovalMode = async (mode: ApprovalMode) => {
    if (!config || saving) return;
    const previous = config.approvalMode;
    setSaving(true);
    try {
      await brandFetch('/engine/approval-mode', { method: 'PATCH', body: JSON.stringify({ approvalMode: mode }) });
      setConfig({ ...config, approvalMode: mode });
      setShowAutoConfirm(false);
      showToast(mode === 'AUTO' ? 'Autopilot enabled.' : 'Assistant mode enabled.');
    } catch (e: any) {
      showToast(e.message || 'Could not update approval mode.');
      setConfig((c) => (c ? { ...c, approvalMode: previous } : c)); // revert the optimistic flip -- e.g. a Free plan 403
    } finally {
      setSaving(false);
    }
  };

  const setApprovalMode = (mode: ApprovalMode) => {
    if (saving) return;
    if (mode === 'AUTO' && !billing) { showToast('Plan details could not be verified. Reload the page before enabling Autopilot.'); return; }
    if (mode === 'AUTO' && autopilotLocked) {
      showToast("Autopilot is a Pro feature. Upgrade to let Oyinca schedule and publish for you.");
      return;
    }
    if (mode === 'AUTO' && config?.approvalMode !== 'AUTO') {
      setMessage('');
      setShowAutoConfirm(true);
      return;
    }
    applyApprovalMode(mode);
  };

  const setTone = async (tone: string) => {
    if (!config || saving) return;
    setSaving(true);
    try {
      await brandFetch('/engine/config', { method: 'PATCH', body: JSON.stringify({ defaultTone: tone }) });
      setConfig({ ...config, defaultTone: tone });
    } catch (e: any) {
      showToast(e.message || 'Could not update persona.');
    } finally { setSaving(false); }
  };

  // One-time nudge: if the saved time zone is still the default (meaning
  // it's never been explicitly set), suggest the browser's detected zone.
  // Doesn't fire again once the config actually has a real value saved.
  useEffect(() => {
    if (!config || config.timeZone !== 'UTC') return;
    try {
      const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (detected && detected !== 'UTC') {
        savePostingSchedule({ timeZone: detected });
      }
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config?.id]);

  const savePostingSchedule = async (patch: Partial<Pick<EngineConfig, 'postsPerDay' | 'scheduleStartFrom' | 'customStartDate' | 'timeZone' | 'schedulingPlatform'>>) => {
    if (!config || saving) return;
    const next = { ...config, ...patch };
    setConfig(next);
    setSaving(true);
    try {
      await brandFetch('/engine/posting-schedule', { method: 'PATCH', body: JSON.stringify(patch) });
    } catch (e: any) {
      showToast(e.message || 'Could not update the Posting Schedule.');
      setConfig(config); // revert on failure
    } finally {
      setSaving(false);
    }
  };

  if (loading || loadError || !config) return <section className="max-w-4xl mx-auto p-6 space-y-4" aria-busy={loading}><h1 className="text-h1">Oyinca Autopilot</h1><p role={loadError ? 'alert' : 'status'}>{loadError ? 'Publishing status could not be loaded. No settings have been changed.' : 'Loading publishing controls…'}</p>{loadError && <button className="btn-secondary touch-target px-4" onClick={() => void load()}>Retry status</button>}</section>;

  const isActive = config?.state === 'ACTIVE';

  return (
    <div className="oy-engine-console space-y-6 max-w-5xl mx-auto pb-24 sm:pb-12">
      <div>
        <h1 className="text-h1" style={{ color: 'var(--text-primary)' }}>Oyinca Autopilot</h1>
        <p className="text-body-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
          Control how Oyinca prepares, reviews and publishes your content.
        </p>
      </div>

      {/* Live pipeline + subsystem health. Placed directly under the
          heading because "is Oyinca working right now" is the first question
          this page exists to answer. */}
      {saving && <p className="text-body-sm" role="status">Saving settings…</p>}
      {!billing && <p role="status" className="text-sm">Plan details are unavailable. Reload to verify access before enabling Autopilot.</p>}
      <ControlCenter />

      <AnimatePresence>
        {message && (
          <motion.div
            initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
            role="status" className="p-3.5 rounded-xl border text-sm"
          >
            {message}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Oyinca live workflow — the product's visual centerpiece ── */}
      <div data-tour="tour-engine-activity">
        <EngineWorkflowVisualization />
      </div>

      {/* ── Main Engine State Card ──
          Kept intentionally compact: ControlCenter directly above this
          already states "AutoPilot running/paused" plus what that means
          for the approval queue, so a second full paragraph here was just
          restating the same idea. This card's actual job is the one thing
          ControlCenter can't do -- the toggle itself. */}
      <div className="exec-card p-5 sm:p-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div
            className="h-10 w-10 rounded-[var(--radius-md)] flex items-center justify-center shrink-0"
            style={{ backgroundColor: isActive ? 'rgba(0,230,118,0.12)' : 'rgba(255,255,255,0.06)' }}
          >
            {isActive ? <Zap className="h-5 w-5 text-emerald-400" /> : <Pause className="h-5 w-5 text-slate-400" />}
          </div>
          <div>
            <p className="text-caption">Workflow status</p>
            <h2 className="text-h3" style={{ color: 'var(--text-primary)' }}>{isActive ? 'Active' : 'Paused'}</h2>
          </div>
        </div>

        <GlassmorphicToggle
          checked={isActive}
          onChange={toggleState}
          ariaLabel="Toggle Oyinca"
        />
      </div>

      {/* ── Oyinca Autopilot: exactly two modes, matching the real
          ApprovalMode enum (MANUAL | AUTO) -- no third "semi-auto" option
          is implied anywhere here. ── */}
      <div data-tour="tour-engine-mode" className="exec-card p-5 sm:p-6 space-y-4">
        <div>
          <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>Publishing mode</h3>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
            Decide whether every prepared post needs your review, or publishes automatically.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            disabled={saving}
            aria-pressed={config?.approvalMode === 'MANUAL'}
            onClick={() => setApprovalMode('MANUAL')}
            className={`flex flex-col p-4 rounded-xl border text-left transition touch-target ${
              config?.approvalMode === 'MANUAL' ? 'border-emerald-500/60 bg-emerald-500/10' : ''
            }`}
            style={{ backgroundColor: config?.approvalMode === 'MANUAL' ? undefined : 'var(--bg-surface-raised)', borderColor: config?.approvalMode === 'MANUAL' ? undefined : 'var(--card-border)' }}
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-sm font-semibold leading-snug" style={{ color: 'var(--text-primary)' }}>Assistant mode</span>
              {config?.approvalMode === 'MANUAL' && <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-success)' }} />}
            </div>
            <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              I prepare your content. You approve it before publishing.
            </p>
          </button>

          <button
            disabled={saving || !billing}
            aria-pressed={config?.approvalMode === 'AUTO'}
            onClick={() => setApprovalMode('AUTO')}
            className={`flex flex-col p-4 rounded-xl border text-left transition touch-target ${
              config?.approvalMode === 'AUTO' ? 'border-amber-500/60 bg-amber-500/10' : ''
            } ${autopilotLocked ? 'opacity-70' : ''}`}
            style={{ backgroundColor: config?.approvalMode === 'AUTO' ? undefined : 'var(--bg-surface-raised)', borderColor: config?.approvalMode === 'AUTO' ? undefined : 'var(--card-border)' }}
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-sm font-semibold leading-snug" style={{ color: 'var(--text-primary)' }}>Autopilot</span>
              {autopilotLocked ? (
                <span
                  className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider"
                  style={{ backgroundColor: 'var(--accent-warning-subtle)', color: 'var(--accent-warning)' }}
                >
                  <Lock className="h-2.5 w-2.5" />
                  Pro
                </span>
              ) : (
                config?.approvalMode === 'AUTO' && <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-warning)' }} />
              )}
            </div>
            <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              {autopilotLocked
                ? 'Hands-off scheduling and publishing. Upgrade to Pro to unlock.'
                : 'I create, schedule and publish according to your rules. TikTok posts wait for your one-tap OK.'}
            </p>
          </button>
        </div>

        {autopilotLocked && (
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            Your Free plan uses Assistant mode.{' '}
            <Link href="/dashboard/settings?tab=billing" className="underline font-semibold">Upgrade to Pro</Link>{' '}
            to let Oyinca publish automatically.
          </p>
        )}
      </div>

      {/* ── Persona / Tone ── */}
      <div className="exec-card p-5 sm:p-6 space-y-4">
        <div>
          <h3 className="text-sm font-extrabold tracking-tight" style={{ color: 'var(--text-primary)' }}>Brand Persona</h3>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
            Shapes the tone, vocabulary, and hashtags Oyinca uses when writing your captions.
          </p>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {PERSONAS.map((p) => {
            const tone = p.replace(/^[^\s]+\s/, '');
            const active = config?.defaultTone === tone;
            return (
              <button
                key={p}
                onClick={() => setTone(tone)}
                className={`p-3 rounded-xl border text-xs font-bold transition text-left touch-target ${active ? 'border-amber-500/60 bg-amber-500/10 text-amber-400' : ''}`}
                style={{ backgroundColor: active ? undefined : 'var(--bg-surface-raised)', borderColor: active ? undefined : 'var(--card-border)', color: active ? undefined : 'var(--text-primary)' }}
              >
                {p}
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Posting Schedule (AI publishing calendar) ── */}
      <div className="exec-card p-5 sm:p-6 space-y-5">
        <div className="flex items-center space-x-2">
          <CalendarClock className="h-4 w-4 text-blue-400" />
          <div>
            <h3 className="text-sm font-extrabold tracking-tight" style={{ color: 'var(--text-primary)' }}>Posting Schedule</h3>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              How many posts to publish per day and when. Oyinca builds the full calendar automatically as you upload media.
            </p>
          </div>
        </div>

        {/* Posts per day */}
        <div>
          <label className="text-[11px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>Posts per day</label>
          <div className="grid grid-cols-5 gap-2 mt-2">
            {[1, 2, 3, 4, 5].map((n) => {
              const active = config?.postsPerDay === n;
              return (
                <button
                  key={n}
                  onClick={() => savePostingSchedule({ postsPerDay: n })}
                  className={`py-2.5 rounded-xl border text-sm font-extrabold transition touch-target ${active ? 'border-blue-500/60 bg-blue-500/10 text-blue-400' : ''}`}
                  style={{ backgroundColor: active ? undefined : 'var(--bg-surface-raised)', borderColor: active ? undefined : 'var(--card-border)', color: active ? undefined : 'var(--text-primary)' }}
                >
                  {n}
                </button>
              );
            })}
          </div>
          <p className="text-[10px] mt-1.5" style={{ color: 'var(--text-muted)' }}>Maximum 5 posts per day.</p>
        </div>

        {/* Start scheduling from */}
        <div>
          <label className="text-[11px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>Start scheduling from</label>
          <div className="grid grid-cols-3 gap-2 mt-2">
            {(['TODAY', 'TOMORROW', 'CUSTOM'] as ScheduleStartOption[]).map((opt) => {
              const active = config?.scheduleStartFrom === opt;
              return (
                <button
                  key={opt}
                  onClick={() => savePostingSchedule({ scheduleStartFrom: opt })}
                  className={`py-2.5 px-2 rounded-xl border text-xs font-extrabold transition touch-target ${active ? 'border-blue-500/60 bg-blue-500/10 text-blue-400' : ''}`}
                  style={{ backgroundColor: active ? undefined : 'var(--bg-surface-raised)', borderColor: active ? undefined : 'var(--card-border)', color: active ? undefined : 'var(--text-primary)' }}
                >
                  {opt === 'TODAY' ? 'Today' : opt === 'TOMORROW' ? 'Tomorrow' : 'Custom Date'}
                </button>
              );
            })}
          </div>
          {config?.scheduleStartFrom === 'CUSTOM' && (
            <input
              type="date"
              value={config?.customStartDate ? config.customStartDate.slice(0, 10) : ''}
              onChange={(e) => savePostingSchedule({ customStartDate: e.target.value ? new Date(`${e.target.value}T00:00:00`).toISOString() : null })}
              className="mt-2 w-full px-3 py-2 rounded-xl border text-xs font-semibold"
              style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}
            />
          )}
        </div>

        {/* Time zone */}
        <div>
          <label className="text-[11px] font-bold uppercase tracking-wide flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
            <Globe2 className="h-3 w-3" /> Time zone
          </label>
          <select
            value={config?.timeZone || 'UTC'}
            onChange={(e) => savePostingSchedule({ timeZone: e.target.value })}
            className="mt-2 w-full px-3 py-2 rounded-xl border text-xs font-semibold"
            style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}
          >
            {timeZoneOptions().map((tz) => (
              <option key={tz} value={tz}>{tz.replace(/_/g, ' ')}</option>
            ))}
          </select>
        </div>

        {/* Platforms -- Instagram/Both stay out of the picker while V1 is
            TikTok-first (see lib/featureFlags.ts). A brand whose
            schedulingPlatform is already INSTAGRAM or BOTH from before this
            flag existed keeps working exactly as configured; this only
            controls what a user can newly pick. */}
        <div>
          <label className="text-[11px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>Platforms</label>
          {INSTAGRAM_ENABLED ? (
            <>
              <div className="grid grid-cols-3 gap-2 mt-2">
                {(['INSTAGRAM', 'TIKTOK', 'BOTH'] as SchedulingPlatform[]).map((p) => {
                  const active = config?.schedulingPlatform === p;
                  return (
                    <button
                      key={p}
                      onClick={() => savePostingSchedule({ schedulingPlatform: p })}
                      className={`py-2.5 px-2 rounded-xl border text-xs font-extrabold transition touch-target ${active ? 'border-blue-500/60 bg-blue-500/10 text-blue-400' : ''}`}
                      style={{ backgroundColor: active ? undefined : 'var(--bg-surface-raised)', borderColor: active ? undefined : 'var(--card-border)', color: active ? undefined : 'var(--text-primary)' }}
                    >
                      {p === 'INSTAGRAM' ? 'Instagram' : p === 'TIKTOK' ? 'TikTok' : 'Both'}
                    </button>
                  );
                })}
              </div>
              <p className="text-[10px] mt-1.5 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                "Both" alternates between Instagram's and TikTok's best-time tables across your calendar.
              </p>
            </>
          ) : (
            <div className="mt-2 py-2.5 px-3 rounded-xl border text-xs font-extrabold" style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}>
              TikTok
            </div>
          )}
        </div>
      </div>

      {/* ── Activity history ── */}
      <div className="exec-card p-5 sm:p-6 space-y-3">
        <div className="flex items-center space-x-2">
          <Activity className="h-4 w-4" style={{ color: 'var(--accent-success)' }} />
          <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>What Oyinca has been doing</h3>
        </div>
        {activity.length === 0 ? (
          <p className="text-body-sm py-4 text-center" style={{ color: 'var(--text-secondary)' }}>
            Nothing yet. Upload media and I&rsquo;ll start working.
          </p>
        ) : (
          <ul className="space-y-1 max-h-80 overflow-y-auto">
            {activity.map((e) => {
              // A failed publish is a real problem, not routine progress --
              // it should read differently in the log than "caption
              // generated" or "published", not blend in as the same neutral
              // text color (see also EngineWorkflowVisualization's live
              // widget, fixed the same way).
              const isFailure = e.type === 'PUBLISH_FAILED';
              return (
                <li
                  key={e.id}
                  className="text-body-sm flex items-start justify-between gap-3 py-2 border-b last:border-b-0"
                  style={{ borderColor: 'var(--card-border)' }}
                >
                  <span className="flex items-center gap-1.5" style={{ color: isFailure ? 'var(--accent-error)' : 'var(--text-primary)' }}>
                    {isFailure && <AlertTriangle className="h-3.5 w-3.5 shrink-0" />}
                    <span>{e.message || e.type}</span>
                  </span>
                  <span className="shrink-0 text-caption font-mono" style={{ color: 'var(--text-muted)' }}>
                    {new Date(e.createdAt).toLocaleTimeString()}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <Modal open={showAutoConfirm} onClose={() => { if (!saving) setShowAutoConfirm(false); }} title="Enable Autopilot?">
        <p className="text-body-sm mb-4">New posts will publish automatically according to your schedule, without a review step. You can switch back to Assistant mode anytime.</p>
        <p className="text-sm mb-4">Schedule: {config.postsPerDay} posts per day · {config.timeZone} · {config.schedulingPlatform}</p>
        {message && <p role="status" className="text-sm mb-4">{message}</p>}
        <div className="flex flex-wrap justify-end gap-3">
          <button disabled={saving} onClick={() => setShowAutoConfirm(false)} className="btn-secondary touch-target px-4">Cancel</button>
          <button disabled={saving} aria-busy={saving} onClick={() => applyApprovalMode('AUTO')} className="btn-primary-gradient touch-target px-4">{saving ? 'Saving…' : 'Enable Autopilot'}</button>
        </div>
      </Modal>
    </div>
  );
}
