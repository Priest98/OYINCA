"use client";

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Inbox } from 'lucide-react';
import { brandFetch } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { platformLabel } from '@/lib/platform';
import { MobilePost, PostMedia, RowSkeleton, TopBar, firstMedia, stagger, useNotice, when } from '@/components/mobile/parts';
import PullToRefresh from '@/components/mobile/PullToRefresh';

type Filter = 'all' | 'video' | 'photo';

/** Posts waiting for approval, as calm rows (thumbnail, caption, time). */
export default function MobileQueue() {
  const [posts, setPosts] = useState<MobilePost[] | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const { show, node } = useNotice();
  useEffect(() => {
    const done = new URLSearchParams(window.location.search).get('done');
    if (done) { show(done, 'ok'); window.history.replaceState(null, '', '/app/queue'); }
  }, [show]);

  const load = useCallback(async () => {
    setError('');
    try { const data = await brandFetch<MobilePost[]>('/posts?status=NEEDS_APPROVAL'); setPosts(Array.isArray(data) ? data : []); }
    catch (e) { setError(errorText(e) || 'Your review list couldn’t load.'); setPosts([]); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const kind = (p: MobilePost) => (firstMedia(p)?.mimeType?.startsWith('video/') ? 'video' : 'photo');
  const shown = useMemo(() => (posts || []).filter((p) => filter === 'all' || kind(p) === filter), [posts, filter]);
  const counts = useMemo(() => ({ all: posts?.length ?? 0, video: (posts || []).filter((p) => kind(p) === 'video').length, photo: (posts || []).filter((p) => kind(p) === 'photo').length }), [posts]);

  return (
    <main className="m-screen">
      <PullToRefresh onRefresh={load} />
      <TopBar />
      <h1 className="m-h1 m-fadein">Review</h1>
      <p className="m-sub mt-2">Check each post, then approve it. Nothing goes out until you do.</p>
      {node}

      <div className="m-chips mt-5" role="group" aria-label="Filter">
        {([['all', 'All'], ['video', 'Videos'], ['photo', 'Photos']] as const).map(([k, l]) => (
          <button key={k} type="button" className="m-chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>
            {l}{counts[k] > 0 && <span className="m-count m-num">{counts[k]}</span>}
          </button>
        ))}
      </div>

      <div className="mt-4">
        {error && <div role="alert" className="m-banner err mb-4">{error} <button type="button" className="m-link ml-auto" onClick={() => void load()}>Retry</button></div>}
        {posts === null ? <RowSkeleton /> : shown.length === 0 ? (
          <div className="m-empty">
            <Inbox className="mx-auto h-8 w-8" style={{ color: 'var(--m-muted)' }} aria-hidden />
            <h2 className="m-h3 mt-3">You’re all caught up</h2>
            <p className="m-sub mt-1">New posts appear here when Oyinca has prepared them.</p>
            <Link href="/app/create" className="m-btn mt-5">Create a post</Link>
          </div>
        ) : (
          <ul className="m-list m-stagger">
            {shown.map((p, i) => (
              <li key={p.id} style={stagger(i)}>
                <Link href={`/app/review?id=${encodeURIComponent(p.id)}`} className="m-row">
                  <span className="m-thumb"><PostMedia post={p} /></span>
                  <span className="m-row-body">
                    <span className="m-row-title">{p.caption || 'No caption yet'}</span>
                    <span className="m-row-meta block">{platformLabel(p.targets?.[0]?.platform || 'TIKTOK')} · {when(p.scheduledAt)}</span>
                  </span>
                  <span className="m-roundbtn" aria-hidden><ArrowRight className="h-5 w-5" /></span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
