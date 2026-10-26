"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { CalendarDays } from 'lucide-react';
import { brandFetch } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { platformLabel } from '@/lib/platform';
import FailedPosts from '@/components/dashboard/FailedPosts';
import { MiniCard, MobilePost, PostMedia, RowSkeleton, TopBar, stagger, when } from '@/components/mobile/parts';
import PullToRefresh from '@/components/mobile/PullToRefresh';

type View = 'scheduled' | 'published' | 'failed';

const dayKey = (iso?: string | null) => (iso ? new Date(iso).toDateString() : 'Unscheduled');

/** Agenda by day (scheduled), history (published), and posts that didn't go out (with Retry). */
function Calendar() {
  const initial = (useSearchParams().get('view') as View) || 'scheduled';
  const [view, setView] = useState<View>(['scheduled', 'published', 'failed'].includes(initial) ? initial : 'scheduled');
  const [posts, setPosts] = useState<MobilePost[] | null>(null);
  const [error, setError] = useState('');
  const [day, setDay] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (view === 'failed') { setPosts([]); return; }
    setPosts(null); setError('');
    try {
      const data = await brandFetch<MobilePost[]>(`/posts?status=${view === 'scheduled' ? 'SCHEDULED' : 'PUBLISHED'}`);
      const list = Array.isArray(data) ? data : [];
      const t = (p: MobilePost) => new Date((view === 'published' ? p.publishedAt : p.scheduledAt) || p.scheduledAt || p.createdAt || 0).getTime();
      list.sort((a, b) => (view === 'scheduled' ? t(a) - t(b) : t(b) - t(a)));
      setPosts(list);
    } catch (e) { setError(errorText(e) || 'Your posts couldn’t load.'); setPosts([]); }
  }, [view]);
  useEffect(() => { void load(); setDay(null); }, [load]);

  const timeOf = (p: MobilePost) => (view === 'published' ? p.publishedAt || p.scheduledAt : p.scheduledAt);
  /** The next 14 days as a strip (scheduled view), each with its count. */
  const strip = useMemo(() => {
    const out: { key: string; d: Date; n: number }[] = [];
    for (let i = 0; i < 14; i++) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + i); out.push({ key: d.toDateString(), d, n: (posts || []).filter((p) => dayKey(p.scheduledAt) === d.toDateString()).length }); }
    return out;
  }, [posts]);
  const shown = (posts || []).filter((p) => !day || dayKey(timeOf(p)) === day);
  const groups = shown.reduce<Record<string, MobilePost[]>>((acc, p) => { const k = dayKey(timeOf(p)); (acc[k] ||= []).push(p); return acc; }, {});

  return (
    <main className="m-screen">
      {view !== 'failed' && <PullToRefresh onRefresh={load} />}
      <TopBar />
      <h1 className="m-h1 m-fadein">Calendar</h1>
      <div className="m-chips mt-5" role="group" aria-label="Show">
        {([['scheduled', 'Scheduled'], ['published', 'Published'], ['failed', 'Didn’t publish']] as const).map(([k, l]) => (
          <button key={k} type="button" className="m-chip" aria-pressed={view === k} onClick={() => setView(k)}>{l}</button>
        ))}
      </div>

      {view === 'scheduled' && (
        <div className="m-chips mt-3" role="group" aria-label="Day">
          {strip.map(({ key, d, n }) => (
            <button key={key} type="button" aria-pressed={day === key} onClick={() => setDay(day === key ? null : key)} className="m-chip" style={{ flexDirection: 'column', gap: 2, minHeight: 76, width: 60, padding: 0, justifyContent: 'center' }}>
              <span className="text-[12px] font-medium opacity-70">{d.toLocaleDateString(undefined, { weekday: 'short' })}</span>
              <span className="text-[20px] font-bold m-num">{d.getDate()}</span>
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: n ? 'var(--m-terra)' : 'transparent' }} aria-label={n ? `${n} posts` : undefined} />
            </button>
          ))}
        </div>
      )}

      <div className="mt-5">
        {view === 'failed' ? <div className="m-group p-4"><FailedPosts variant="section" /></div>
          : error ? <div role="alert" className="m-banner err">{error} <button type="button" className="m-link ml-auto" onClick={() => void load()}>Retry</button></div>
          : posts === null ? <RowSkeleton />
          : shown.length === 0 ? (
            <div className="m-empty"><CalendarDays className="mx-auto h-8 w-8" style={{ color: 'var(--m-muted)' }} aria-hidden /><h2 className="m-h3 mt-3">{view === 'scheduled' ? (day ? 'Nothing on this day' : 'Nothing scheduled yet') : 'Nothing published yet'}</h2><p className="m-sub mt-1">{view === 'scheduled' ? 'Approved posts appear here with their time.' : 'Posts appear here once they go out.'}</p></div>
          ) : view === 'published' ? (
            <ul className="m-grid m-stagger" aria-label="Published posts">
              {shown.map((p, i) => <li key={p.id} style={stagger(i)}><MiniCard post={p} badge="Live" time={new Date(timeOf(p) || 0).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} /></li>)}
            </ul>
          ) : Object.entries(groups).map(([k, list]) => (
            <section key={k} className="mb-6">
              <h2 className="m-label mb-3 ml-1">{k === 'Unscheduled' ? k : new Date(k).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
              <ul className="m-list m-stagger">
                {list.map((p, i) => (
                  <li key={p.id} className="m-row" style={stagger(i)}>
                    <span className="m-thumb"><PostMedia post={p} /></span>
                    <span className="m-row-body">
                      <span className="m-row-title">{p.caption || 'No caption'}</span>
                      <span className="m-row-meta block">{platformLabel(p.targets?.[0]?.platform || 'TIKTOK')}</span>
                    </span>
                    <span className="m-time-pill m-num">{when(timeOf(p), false)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
      </div>
    </main>
  );
}

export default function MobileCalendar() {
  return <Suspense fallback={<main className="m-screen" />}><Calendar /></Suspense>;
}
