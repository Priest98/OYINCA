"use client";

import { useEffect, useMemo, useState } from 'react';
import { BarChart3, Eye, Heart, MessageCircle, Share2 } from 'lucide-react';
import { brandFetch } from '@/lib/api';
import { MobilePost, TopBar } from '@/components/mobile/parts';

interface Summary { hasData: boolean; sinceDays: number; views: number; likes: number; comments: number; shares: number; topPost: { id: string; caption: string; viewsDelta: number } | null }
type Locked = { locked: true; requiredPlan: string };

const fmt = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}K` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n));

/** Last seven days: how many posts went out each day, and what they earned. */
export default function MobileInsights() {
  const [summary, setSummary] = useState<Summary | Locked | null>(null);
  const [published, setPublished] = useState<MobilePost[] | null>(null);
  useEffect(() => {
    brandFetch<Summary | Locked>('/posts/performance-summary').then(setSummary).catch(() => setSummary(null));
    brandFetch<MobilePost[]>('/posts?status=PUBLISHED').then((p) => setPublished(Array.isArray(p) ? p : [])).catch(() => setPublished([]));
  }, []);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => {
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (6 - i));
    const n = (published || []).filter((p) => new Date(p.publishedAt || p.scheduledAt || 0).toDateString() === d.toDateString()).length;
    return { d, n };
  }), [published]);
  const max = Math.max(1, ...days.map((x) => x.n));
  const total = days.reduce((s, x) => s + x.n, 0);
  const best = days.reduce((b, x) => (x.n > b.n ? x : b), days[0]);
  const s = summary && !('locked' in summary) ? summary : null;

  return (
    <main className="m-screen">
      <TopBar back="/app/profile" title="Insights" />
      <h1 className="m-h1 mt-2 m-fadein">This week</h1>

      <section className="m-section m-group p-5" aria-label="Posts published per day">
        <div className="flex items-baseline justify-between">
          <div><div className="m-big m-num" style={{ fontSize: 40, fontWeight: 700, letterSpacing: '-0.03em' }}>{published === null ? '–' : total}</div><div className="m-label">posts published in 7 days</div></div>
          <span className="m-chip on" style={{ minHeight: 34, fontSize: 13 }}>Last 7 days</span>
        </div>
        <div className="m-bars mt-6" role="img" aria-label={days.map((x) => `${x.d.toLocaleDateString(undefined, { weekday: 'short' })}: ${x.n}`).join(', ')}>
          {days.map((x, i) => <div key={x.d.toISOString()} className={`m-bar ${total > 0 && x === best ? 'on' : ''}`} style={{ height: `${Math.max(8, (x.n / max) * 100)}%`, ['--i' as string]: i }} />)}
        </div>
        <div className="grid grid-cols-7 gap-[10px]">{days.map((x) => <div key={x.d.toISOString()} className="m-bar-day">{x.d.toLocaleDateString(undefined, { weekday: 'narrow' })}</div>)}</div>
      </section>

      <section className="m-section" aria-label="Results">
        <h2 className="m-h2 mb-3">Results on TikTok</h2>
        {summary && 'locked' in summary ? (
          <div className="m-empty"><BarChart3 className="mx-auto h-7 w-7" style={{ color: 'var(--m-muted)' }} aria-hidden /><p className="m-sub mt-2">Detailed results are part of the Pro plan.</p></div>
        ) : !s || !s.hasData ? (
          <div className="m-empty"><BarChart3 className="mx-auto h-7 w-7" style={{ color: 'var(--m-muted)' }} aria-hidden /><p className="m-sub mt-2">Results appear here after your published posts sync with TikTok.</p></div>
        ) : (
          <>
            <div className="m-tiles">
              {([[Eye, 'Views', s.views, true], [Heart, 'Likes', s.likes], [MessageCircle, 'Comments', s.comments], [Share2, 'Shares', s.shares]] as const).map(([Icon, l, v, dark]) => (
                <div key={l} className={`m-tile ${dark ? 'forest' : ''}`}>
                  <span className="flex items-center gap-2 m-label"><Icon className="h-4 w-4" aria-hidden />{l}</span>
                  <span className="m-big m-num">{fmt(v)}</span>
                </div>
              ))}
            </div>
            {s.topPost && (
              <div className="m-row mt-3" style={{ minHeight: 76 }}>
                <span className="m-row-body"><span className="m-label">Top post · last {s.sinceDays} days</span><span className="m-row-title mt-1 block">{s.topPost.caption || 'Untitled post'}</span></span>
                <span className="text-right"><span className="block text-[20px] font-bold m-num">+{fmt(s.topPost.viewsDelta)}</span><span className="m-label">views</span></span>
              </div>
            )}
          </>
        )}
      </section>
    </main>
  );
}
