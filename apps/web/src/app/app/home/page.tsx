"use client";

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CalendarClock, CircleCheck, Inbox, Sparkles, Video } from 'lucide-react';
import { brandFetch, getCurrentUser } from '@/lib/api';
import { useDashboardData } from '@/lib/DashboardDataContext';
import { openKayo } from '@/lib/kayo';
import { platformLabel } from '@/lib/platform';
import { Cta, MobilePost, PostMedia, greeting, stagger, when } from '@/components/mobile/parts';
import PullToRefresh from '@/components/mobile/PullToRefresh';

const KAYO_PROMPTS = ['What happens when I approve a post?', 'When will my post go out?', 'How do I make captions sound like me?'];

export default function MobileHome() {
  const { bootstrap, bootstrapLoading, bootstrapError, refreshBootstrap } = useDashboardData();
  const [user, setUser] = useState<{ name?: string } | null>(null);
  const [failed, setFailed] = useState<MobilePost[]>([]);
  useEffect(() => { setUser(getCurrentUser()); }, []);
  const loadFailed = useCallback(() => brandFetch<MobilePost[]>('/posts?status=FAILED').then((p) => setFailed(Array.isArray(p) ? p : [])).catch(() => {}), []);
  useEffect(() => { void loadFailed(); }, [loadFailed]);
  const refresh = useCallback(() => Promise.all([refreshBootstrap(), loadFailed()]), [refreshBootstrap, loadFailed]);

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
        {bootstrapLoading ? 'Checking your posts…' : waiting > 0 ? `${waiting} ${waiting === 1 ? 'post is' : 'posts are'} ready for your review.` : 'Nothing is waiting for you right now.'}
      </p>

      {bootstrapError && (
        <div role="alert" className="m-banner err mt-5">Your home couldn’t load. <button type="button" className="m-link ml-auto" onClick={() => void refreshBootstrap()}>Retry</button></div>
      )}

      {failed.length > 0 && (
        <Link href="/app/calendar?view=failed" className="m-banner err mt-5" style={{ textDecoration: 'none' }}>
          <AlertTriangle className="h-5 w-5 flex-none" aria-hidden />
          <span><b>{failed.length} {failed.length === 1 ? 'post didn’t' : 'posts didn’t'} publish.</b> See why and retry.</span>
        </Link>
      )}

      {/* Hero: the next thing that needs you, or what goes out next. */}
      <section className="m-hero mt-6 m-fadein" aria-label={next ? 'Next post to review' : 'Next scheduled post'}>
        <div className="flex items-center justify-between px-1 pb-3">
          <span className="m-label">{next ? 'Ready for your review' : upcoming ? 'Up next' : 'Your next post'}</span>
          {(next || upcoming) && <span className="text-[13px] font-semibold" style={{ color: 'var(--m-cream)' }}>{platformLabel((next || upcoming)?.targets?.[0]?.platform || 'TIKTOK')}</span>}
        </div>
        <div className="m-hero-media">
          {next || upcoming ? <PostMedia post={(next || upcoming)!} className="h-full w-full object-cover" /> : (
            <div className="relative h-full w-full"><div className="m-hero-grid" /><div className="absolute inset-0 grid place-items-center text-center px-6" style={{ color: 'var(--m-on-dark-2)' }}>Upload a photo or video and Oyinca prepares the post.</div></div>
          )}
          {(next || upcoming) && (
            <div className="absolute left-3 right-3 bottom-3 rounded-[18px] px-4 py-3 text-[14px] leading-snug" style={{ background: 'rgba(18,26,22,.72)', backdropFilter: 'blur(8px)' }}>
              <span className="line-clamp-2">{(next || upcoming)!.caption || 'No caption yet'}</span>
              <span className="mt-1 block text-[12px]" style={{ color: 'var(--m-on-dark-2)' }}>{when((next || upcoming)!.scheduledAt)}</span>
            </div>
          )}
        </div>
        <div className="mt-4">
          {next ? <Cta href={`/app/review?id=${encodeURIComponent(next.id)}`} title="Review and approve" sub={waiting > 1 ? `${waiting - 1} more after this` : 'Takes a few seconds'} />
            : <Cta href="/app/create" title="Create a post" sub="Photo or video" />}
        </div>
      </section>

      {/* Briefing tiles */}
      <section className="m-section" aria-label="Your numbers">
        <div className="m-tiles m-stagger">
          <Link href="/app/queue" className="m-tile forest" style={stagger(0)}>
            <span className="m-tile-head"><span className="m-label">To review</span><span className="m-tile-ic"><Inbox className="h-[18px] w-[18px]" aria-hidden /></span></span>
            <span><span className="m-big m-num">{stats?.needsApprovalCount ?? '–'}</span><span className="m-tile-note">{waiting > 0 ? 'Waiting for you' : 'All caught up'}</span></span>
          </Link>
          <Link href="/app/calendar" className="m-tile" style={stagger(1)}>
            <span className="m-tile-head"><span className="m-label">Scheduled</span><span className="m-tile-ic"><CalendarClock className="h-[18px] w-[18px]" aria-hidden /></span></span>
            <span><span className="m-big m-num">{stats?.scheduledCount ?? '–'}</span><span className="m-tile-note">{upcoming?.scheduledAt ? `Next ${when(upcoming.scheduledAt).replace(/^T/, 't')}` : 'Nothing queued'}</span></span>
          </Link>
          <Link href="/app/calendar?view=published" className="m-tile" style={stagger(2)}>
            <span className="m-tile-head"><span className="m-label">Published</span><span className="m-tile-ic"><CircleCheck className="h-[18px] w-[18px]" aria-hidden /></span></span>
            <span><span className="m-big m-num">{stats?.publishedCount ?? '–'}</span><span className="m-tile-note">On TikTok so far</span></span>
          </Link>
          <Link href="/app/profile" className="m-tile sage" style={stagger(3)}>
            <span className="m-tile-head"><span className="m-label">TikTok</span><span className="m-tile-ic"><Video className="h-[18px] w-[18px]" aria-hidden /></span></span>
            <span><span className="flex items-center gap-2 text-[16px] font-bold"><span className="m-dot" style={{ background: tiktok?.status === 'CONNECTED' && !tiktok?.needsReauth ? '#2F8A5F' : '#C98552' }} />{tiktok ? (tiktok.needsReauth ? 'Reconnect' : 'Linked') : 'Not linked'}</span><span className="m-tile-note truncate">{tiktok?.handle || 'Connect your account'}</span></span>
          </Link>
        </div>
      </section>

      {/* Kayo, the in-app assistant */}
      <section className="m-section m-kayo" aria-label="Ask Kayo">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/kayo/kayo-avatar.webp" alt="" width={44} height={44} className="h-11 w-11 rounded-full object-cover" style={{ boxShadow: '0 0 0 2px rgba(245,241,234,.3)' }} />
          <div><div className="text-[18px] font-bold">Kayo</div><div className="text-[13px]" style={{ color: 'var(--m-on-dark-2)' }}>Your Oyinca assistant</div></div>
          <Sparkles className="ml-auto h-5 w-5" style={{ color: 'var(--m-cream)' }} aria-hidden />
        </div>
        <div className="m-kayo-chips">
          {KAYO_PROMPTS.map((p) => <button key={p} type="button" className="m-kayo-chip" onClick={() => openKayo({ question: p, from: 'app-home' })}>{p}</button>)}
        </div>
        <button type="button" className="m-kayo-input" onClick={() => openKayo({ from: 'app-home' })}>Ask Kayo anything…<span className="go" aria-hidden><Sparkles className="h-5 w-5" /></span></button>
      </section>
    </main>
  );
}
