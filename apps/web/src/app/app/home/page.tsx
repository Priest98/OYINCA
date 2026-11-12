"use client";

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CalendarClock, CircleCheck, Flame, Inbox, Sparkles, Video } from 'lucide-react';
import { brandFetch, getCurrentUser } from '@/lib/api';
import { useDashboardData } from '@/lib/DashboardDataContext';
import { openKayo } from '@/lib/kayo';
import { platformLabel } from '@/lib/platform';
import { Cta, MobilePost, PostMedia, greeting, stagger, when } from '@/components/mobile/parts';
import PullToRefresh from '@/components/mobile/PullToRefresh';
import type { Momentum } from '@/components/dashboard/MomentumCard';

const KAYO_PROMPTS = ['What does Approve do?', 'When does it post?', 'Make captions sound like me'];

export default function MobileHome() {
  const { bootstrap, bootstrapLoading, bootstrapError, refreshBootstrap } = useDashboardData();
  const [user, setUser] = useState<{ name?: string } | null>(null);
  const [failed, setFailed] = useState<MobilePost[]>([]);
  useEffect(() => { setUser(getCurrentUser()); }, []);
  const loadFailed = useCallback(() => brandFetch<MobilePost[]>('/posts?status=FAILED').then((p) => setFailed(Array.isArray(p) ? p : [])).catch(() => {}), []);
  useEffect(() => { void loadFailed(); }, [loadFailed]);
  const [momentum, setMomentum] = useState<Momentum | null>(null);
  // Same once-a-day limit as the desktop nudge.
  const [nudgeHidden, setNudgeHidden] = useState(true);
  useEffect(() => { try { setNudgeHidden(window.localStorage.getItem('oyinca.streakNudge') === new Date().toDateString()); } catch { setNudgeHidden(false); } }, []);
  const loadMomentum = useCallback(() => brandFetch<Momentum>('/engine/momentum').then(setMomentum).catch(() => {}), []);
  useEffect(() => { void loadMomentum(); }, [loadMomentum]);
  const refresh = useCallback(() => Promise.all([refreshBootstrap(), loadFailed(), loadMomentum()]), [refreshBootstrap, loadFailed, loadMomentum]);

  const stats = bootstrap?.stats;
  const waiting = stats?.needsApprovalCount ?? 0;
  const next = stats?.pendingPreview?.[0] ?? null;
  const upcoming = stats?.nextScheduled ?? null;
  const tiktok = bootstrap?.accounts.socialAccounts.find((a) => a.platform === 'TIKTOK');
  const first = (user?.name || '').trim().split(/\s+/)[0];

  return (
    <main className="m-screen">
      <PullToRefresh onRefresh={refresh} />
      <div className="m-top">
        <div className="m-label">{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</div>
        <Link href="/app/profile" className="m-avatar" aria-label="Profile">{(first || 'O').charAt(0).toUpperCase()}</Link>
      </div>

      <h1 className="m-display m-fadein" style={{ fontSize: 'clamp(46px, 13vw, 60px)', marginTop: 6 }}>
        {greeting()},<br /><em>{first || 'there'}.</em>
      </h1>
      <p className="m-sub mt-3">
        {bootstrapLoading ? 'Checking…' : waiting > 0 ? `${waiting} to review.` : 'All clear.'}
      </p>

      {bootstrapError && (
        <div role="alert" className="m-banner err mt-5">Couldn’t load. <button type="button" className="m-link ml-auto" onClick={() => void refreshBootstrap()}>Retry</button></div>
      )}

      {failed.length > 0 && (
        <Link href="/app/calendar?view=failed" className="m-banner err mt-5" style={{ textDecoration: 'none' }}>
          <AlertTriangle className="h-5 w-5 flex-none" aria-hidden />
          <span><b>{failed.length} didn’t publish.</b> See why</span>
        </Link>
      )}

      {/* Hero: the next thing that needs you, or what goes out next. */}
      <section className="m-hero mt-6 m-fadein" aria-label={next ? 'Next post to review' : 'Next scheduled post'}>
        <div className="flex items-center justify-between px-1 pb-3">
          <span className="m-label">{next ? 'To review' : upcoming ? 'Up next' : 'Next post'}</span>
          {(next || upcoming) && <span className="text-[13px] font-semibold" style={{ color: 'var(--m-cream)' }}>{platformLabel((next || upcoming)?.targets?.[0]?.platform || 'TIKTOK')}</span>}
        </div>
        <div className="m-hero-media">
          {next || upcoming ? <PostMedia post={(next || upcoming)!} className="h-full w-full object-cover" /> : (
            <div className="relative h-full w-full"><div className="m-hero-grid" /><div className="absolute inset-0 grid place-items-center text-center px-6" style={{ color: 'var(--m-on-dark-2)' }}>Add a photo or video.</div></div>
          )}
          {(next || upcoming) && (
            <div className="absolute left-3 right-3 bottom-3 rounded-[18px] px-4 py-3 text-[14px] leading-snug" style={{ background: 'rgba(18,26,22,.72)', backdropFilter: 'blur(8px)' }}>
              <span className="line-clamp-2">{(next || upcoming)!.caption || 'No caption yet'}</span>
              <span className="mt-1 block text-[12px]" style={{ color: 'var(--m-on-dark-2)' }}>{when((next || upcoming)!.scheduledAt)}</span>
            </div>
          )}
        </div>
        <div className="mt-4">
          {next ? <Cta href={`/app/review?id=${encodeURIComponent(next.id)}`} title="Review" sub={waiting > 1 ? `${waiting - 1} more waiting` : 'Takes seconds'} />
            : <Cta href="/app/create" title="New post" sub="Photo or video" />}
        </div>
      </section>

      {/* Briefing tiles */}
      <section className="m-section" aria-label="Your numbers">
        <div className="m-tiles m-stagger">
          <Link href="/app/queue" className="m-tile forest" style={stagger(0)}>
            <span className="m-tile-head"><span className="m-label">To review</span><span className="m-tile-ic"><Inbox className="h-[18px] w-[18px]" aria-hidden /></span></span>
            <span><span className="m-big m-num">{stats?.needsApprovalCount ?? '–'}</span><span className="m-tile-note">{waiting > 0 ? 'Waiting' : 'All clear'}</span></span>
          </Link>
          <Link href="/app/calendar" className="m-tile" style={stagger(1)}>
            <span className="m-tile-head"><span className="m-label">Scheduled</span><span className="m-tile-ic"><CalendarClock className="h-[18px] w-[18px]" aria-hidden /></span></span>
            <span><span className="m-big m-num">{stats?.scheduledCount ?? '–'}</span><span className="m-tile-note">{upcoming?.scheduledAt ? `Next ${when(upcoming.scheduledAt).replace(/^T/, 't')}` : 'Nothing queued'}</span></span>
          </Link>
          <Link href="/app/calendar?view=published" className="m-tile" style={stagger(2)}>
            <span className="m-tile-head"><span className="m-label">Published</span><span className="m-tile-ic"><CircleCheck className="h-[18px] w-[18px]" aria-hidden /></span></span>
            <span><span className="m-big m-num">{stats?.publishedCount ?? '–'}</span><span className="m-tile-note">All time</span></span>
          </Link>
          <Link href="/app/profile" className="m-tile sage" style={stagger(3)}>
            <span className="m-tile-head"><span className="m-label">TikTok</span><span className="m-tile-ic"><Video className="h-[18px] w-[18px]" aria-hidden /></span></span>
            <span><span className="flex items-center gap-2 text-[16px] font-bold"><span className="m-dot" style={{ background: tiktok?.status === 'CONNECTED' && !tiktok?.needsReauth ? '#2F8A5F' : '#C98552' }} />{tiktok ? (tiktok.needsReauth ? 'Reconnect' : 'Linked') : 'Not linked'}</span><span className="m-tile-note truncate">{tiktok?.handle || 'Tap to link'}</span></span>
          </Link>
        </div>
      </section>

      {/* Momentum: real streak and next-week fill, shown only once there is something to show. */}
      {momentum && (momentum.streak.best > 0 || momentum.calendarFill.scheduled > 0) && (
        <section className="m-section" aria-label="Your momentum">
          {momentum.streak.atRisk && waiting > 0 && !nudgeHidden && (
            <Link href="/app/queue" onClick={() => { try { window.localStorage.setItem('oyinca.streakNudge', new Date().toDateString()); } catch { /* per-visit only */ } }} className="m-banner mt-0 mb-3" style={{ textDecoration: 'none' }}>
              <Flame className="h-5 w-5 flex-none" aria-hidden />
              <span><b>Your {momentum.streak.current}-day streak needs a post today.</b> Review a draft</span>
            </Link>
          )}
          <div className="m-tiles">
            <div className="m-tile">
              <span className="m-tile-head"><span className="m-label">Streak</span><span className="m-tile-ic"><Flame className="h-[18px] w-[18px]" aria-hidden /></span></span>
              <span><span className="m-big m-num">{momentum.streak.current}</span><span className="m-tile-note">{momentum.streak.postedToday ? 'Posted today' : momentum.streak.scheduledToday ? 'Post queued today' : momentum.streak.current > 0 ? 'Post today' : 'days'}</span></span>
            </div>
            <div className="m-tile">
              <span className="m-tile-head"><span className="m-label">Next 7 days</span><span className="m-tile-ic"><CalendarClock className="h-[18px] w-[18px]" aria-hidden /></span></span>
              <span><span className="m-big m-num">{momentum.calendarFill.filled}/{momentum.calendarFill.capacity}</span><span className="m-tile-note">{momentum.calendarFill.filled >= momentum.calendarFill.capacity ? 'Every slot filled' : `${momentum.calendarFill.capacity - momentum.calendarFill.filled} open`}</span></span>
            </div>
          </div>
          {momentum.learned && <p className="m-sub mt-3"><b>Oyinca learned:</b> {momentum.learned.text}</p>}
        </section>
      )}

      {/* Kayo, the in-app assistant */}
      <section className="m-section m-kayo" aria-label="Ask Kayo">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/kayo/kayo-avatar.webp" alt="" width={44} height={44} className="h-11 w-11 rounded-full object-cover" style={{ boxShadow: '0 0 0 2px rgba(245,241,234,.3)' }} />
          <div><div className="text-[18px] font-bold">Kayo</div><div className="text-[13px]" style={{ color: 'var(--m-on-dark-2)' }}>Assistant</div></div>
          <Sparkles className="ml-auto h-5 w-5" style={{ color: 'var(--m-cream)' }} aria-hidden />
        </div>
        <div className="m-kayo-chips">
          {KAYO_PROMPTS.map((p) => <button key={p} type="button" className="m-kayo-chip" onClick={() => openKayo({ question: p, from: 'app-home' })}>{p}</button>)}
        </div>
        <button type="button" className="m-kayo-input" onClick={() => openKayo({ from: 'app-home' })}>Ask Kayo…<span className="go" aria-hidden><Sparkles className="h-5 w-5" /></span></button>
      </section>
    </main>
  );
}
