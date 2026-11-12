"use client";

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Flame, Trophy, CalendarCheck2 } from 'lucide-react';
import { brandFetch } from '@/lib/api';

interface Milestone { key: string; label: string; achieved: boolean; current: number; target: number; achievedAt: string | null }
export interface Momentum {
  streak: { current: number; best: number; postedToday: boolean; scheduledToday: boolean; nextTodayAt: string | null; atRisk: boolean; freezeAvailable: boolean };
  milestones: Milestone[];
  nextMilestone: Milestone | null;
  calendarFill: { filled: number; capacity: number; scheduled: number };
  learned: { text: string; seenTimes: number; lastObservedAt: string; fromEdits: boolean } | null;
}

const NUDGE_KEY = 'oyinca.streakNudge';

function Bar({ value, max, label }: { value: number; max: number; label: string }) {
  const pct = Math.max(0, Math.min(100, max > 0 ? (value / max) * 100 : 0));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(value, max)}
      className="h-2 w-full overflow-hidden rounded-full"
      style={{ background: 'var(--surface-recessed)' }}
    >
      <div className="h-full rounded-full" style={{ width: `${pct}%`, background: 'var(--action-secondary)' }} />
    </div>
  );
}

/**
 * Small, true signals of progress: the posting streak (one missed day a week
 * is forgiven), how full the next 7 days are, and the closest milestone.
 * Every figure comes from GET /engine/momentum (real posts and synced TikTok
 * numbers). Hidden until there is something real to show, and when the
 * request fails, rather than showing zeros.
 */
export default function MomentumCard({ pendingCount }: { pendingCount: number }) {
  const [data, setData] = useState<Momentum | null>(null);
  const [nudgeHidden, setNudgeHidden] = useState(true);

  useEffect(() => {
    let active = true;
    brandFetch<Momentum>('/engine/momentum').then((m) => { if (active) setData(m); }).catch(() => { /* card stays hidden */ });
    return () => { active = false; };
  }, []);

  // One nudge a day, and only while a draft is actually waiting.
  useEffect(() => {
    try {
      setNudgeHidden(window.localStorage.getItem(NUDGE_KEY) === new Date().toDateString());
    } catch { setNudgeHidden(false); }
  }, []);

  if (!data) return null;
  const { streak, calendarFill, nextMilestone, milestones } = data;
  const learned = data.learned;
  const hasSomething = streak.best > 0 || calendarFill.scheduled > 0 || Boolean(learned);
  if (!hasSomething) return null;

  const showNudge = streak.atRisk && pendingCount > 0 && !nudgeHidden;
  const earned = milestones.filter((m) => m.achieved);
  const dismissNudge = () => {
    setNudgeHidden(true);
    try { window.localStorage.setItem(NUDGE_KEY, new Date().toDateString()); } catch { /* per-visit only */ }
  };

  return (
    <section aria-labelledby="momentum-title" className="exec-card p-5 sm:p-6 space-y-5">
      <h2 id="momentum-title" className="sr-only">Your momentum</h2>

      {showNudge && (
        <div className="surface-tile p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3" role="status">
          <p className="text-body-sm" style={{ color: 'var(--text-primary)' }}>
            Your {streak.current}-day streak needs a post today. {pendingCount === 1 ? 'A draft is' : `${pendingCount} drafts are`} ready to review.
          </p>
          <span className="flex items-center gap-2 shrink-0">
            <Link href="/dashboard/approval-queue" className="btn-primary-gradient touch-target px-4 py-2 text-body-sm">Review now</Link>
            <button type="button" className="link-neutral text-body-sm font-semibold hover:underline touch-target px-2" onClick={dismissNudge}>Not now</button>
          </span>
        </div>
      )}

      <div className="grid gap-5 sm:grid-cols-2">
        <div className="space-y-2">
          <p className="flex items-center gap-2 text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>
            <Flame className="h-4 w-4" aria-hidden /> Posting streak
          </p>
          <p className="text-numeric text-3xl font-bold" style={{ color: 'var(--text-primary)' }}>
            {streak.current} {streak.current === 1 ? 'day' : 'days'}
          </p>
          <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
            {streak.postedToday
              ? 'You have posted today.'
              : streak.scheduledToday && streak.nextTodayAt
                ? `Your ${new Date(streak.nextTodayAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} post keeps it going.`
                : streak.current > 0 ? 'Post today to keep it going.' : 'Post today to start a streak.'}
            {' '}
            {streak.best > streak.current ? `Best: ${streak.best}. ` : ''}
            {streak.freezeAvailable ? 'One missed day a week is forgiven.' : 'This week’s missed-day pass is used.'}
          </p>
        </div>

        <div className="space-y-2">
          <p className="flex items-center gap-2 text-body-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>
            <CalendarCheck2 className="h-4 w-4" aria-hidden /> Next 7 days
          </p>
          <p className="text-numeric text-3xl font-bold" style={{ color: 'var(--text-primary)' }}>
            {calendarFill.filled} of {calendarFill.capacity}
          </p>
          <Bar value={calendarFill.filled} max={calendarFill.capacity} label="Posting slots filled in the next 7 days" />
          <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
            {calendarFill.filled >= calendarFill.capacity ? 'Every slot this week has a post.' : `${calendarFill.capacity - calendarFill.filled} slots still open.`}{' '}
            {calendarFill.filled < calendarFill.capacity && <Link href="/dashboard/media" className="link-neutral font-semibold hover:underline">Upload a video</Link>}
          </p>
        </div>
      </div>

      {learned && (
        <div className="surface-tile p-4 space-y-1">
          <p className="text-caption font-semibold" style={{ color: 'var(--text-muted)' }}>What Oyinca learned recently</p>
          <p className="text-body-sm" style={{ color: 'var(--text-primary)' }}>{learned.text}</p>
          <p className="text-caption" style={{ color: 'var(--text-muted)' }}>{learned.fromEdits ? `Based on ${learned.seenTimes} of your caption edits and choices.` : `Based on ${learned.seenTimes} observations.`} <Link href="/dashboard/brain" className="link-neutral font-semibold hover:underline">See what it knows</Link></p>
        </div>
      )}

      {(nextMilestone || earned.length > 0) && (
        <div className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
          {nextMilestone && (
            <div className="space-y-1.5">
              <p className="flex items-center justify-between gap-3 text-body-sm">
                <span className="flex items-center gap-2 font-semibold" style={{ color: 'var(--text-primary)' }}><Trophy className="h-4 w-4" aria-hidden /> Next: {nextMilestone.label}</span>
                <span className="text-numeric" style={{ color: 'var(--text-muted)' }}>{Math.min(nextMilestone.current, nextMilestone.target).toLocaleString()} / {nextMilestone.target.toLocaleString()}</span>
              </p>
              <Bar value={nextMilestone.current} max={nextMilestone.target} label={nextMilestone.label} />
            </div>
          )}
          {earned.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="Milestones reached">
              {earned.map((m) => (
                <li key={m.key} className="tt-chip" style={{ cursor: 'default' }}>{m.label}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
