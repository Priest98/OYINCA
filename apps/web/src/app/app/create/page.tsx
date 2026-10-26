"use client";

import Link from 'next/link';
import { useState } from 'react';
import { CheckCircle2, Clapperboard, Hash, Images, Sparkles } from 'lucide-react';
import { useDashboardData } from '@/lib/DashboardDataContext';
import UploadDropzone from '@/components/media/UploadDropzone';
import { Cta, TopBar } from '@/components/mobile/parts';

/**
 * Create: a banner that says what happens, then the same uploader the website
 * uses (Vercel Blob upload, the live preparation checklist, Oyinca's pipeline).
 */
export default function MobileCreate() {
  const { refreshStats } = useDashboardData();
  const [ready, setReady] = useState<{ terminal: 'approval' | 'scheduled' } | null>(null);

  return (
    <main className="m-screen">
      <TopBar />
      <section className="m-hero m-fadein" aria-label="How it works">
        <div className="px-1 pt-1">
          <span className="m-label">New post</span>
          <h1 className="m-display mt-2" style={{ fontSize: 40, color: 'var(--m-on-dark)' }}>Film it. <em style={{ color: 'var(--m-cream)' }}>We’ll do the rest.</em></h1>
          <p className="mt-3 text-[15px] leading-relaxed" style={{ color: 'var(--m-on-dark-2)' }}>Add a photo or video. Oyinca writes the caption and hashtags and suggests a time. You approve it.</p>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {[[Clapperboard, 'Video or photo'], [Sparkles, 'AI caption'], [Hash, 'Hashtags']].map(([Icon, l]) => {
            const I = Icon as typeof Sparkles;
            return <span key={l as string} className="inline-flex flex-none items-center gap-2 rounded-full px-3 py-2 text-[13px] font-semibold" style={{ background: 'rgba(245,241,234,.12)' }}><I className="h-4 w-4" aria-hidden />{l as string}</span>;
          })}
        </div>
      </section>

      <section className="m-section" aria-label="Upload">
        <div className="m-group p-4">
          <UploadDropzone touch onDraftReady={({ terminal }) => { setReady({ terminal }); void refreshStats(); }} />
        </div>
      </section>

      {ready && (
        <section className="m-section m-fadein" aria-live="polite">
          <div className="m-banner ok mb-3"><CheckCircle2 className="h-5 w-5 flex-none" aria-hidden />{ready.terminal === 'approval' ? 'Your post is ready for review.' : 'Autopilot scheduled your post.'}</div>
          <Cta href={ready.terminal === 'approval' ? '/app/queue' : '/app/calendar'} dark title={ready.terminal === 'approval' ? 'Review it now' : 'See your calendar'} />
        </section>
      )}

      <section className="m-section">
        <Link href="/dashboard/media" className="m-row" style={{ minHeight: 76 }}>
          <span className="m-thumb" style={{ width: 52, height: 52, borderRadius: 16 }}><Images className="h-5 w-5" aria-hidden /></span>
          <span className="m-row-body"><span className="m-row-title">Carousel and media library</span><span className="m-row-meta block">Several photos in one post, and everything you’ve uploaded</span></span>
        </Link>
      </section>
    </main>
  );
}
