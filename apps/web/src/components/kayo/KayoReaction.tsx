'use client';
import Link from 'next/link';
import { X } from 'lucide-react';
import KayoArt from '@/components/kayo/KayoArt';
import { useEngineEvents } from '@/lib/EngineEventsContext';
import { activityFromEngineEvent, kayoPose, pickActivity } from '@/lib/island';
import { useActivities } from '@/lib/useActivities';
import '@/styles/kayo.css';

/**
 * Kayo on the website: appears while something is happening (upload, caption,
 * approval, posting), shows how it ended, then leaves. The mobile app shows the
 * same activities in its status island instead.
 */
export default function KayoReaction() {
  const { items, put, drop } = useActivities();
  useEngineEvents((e) => { const a = activityFromEngineEvent(e); if (a) put(a); });
  const current = pickActivity(items);
  const pct = current?.kind === 'progress' && current.progress != null ? Math.min(100, Math.max(0, current.progress)) : null;

  return (
    <>
      {/* Screen readers hear each new title once, not every percent. */}
      <span className="sr-only" role="status" aria-live="polite">{current ? `${current.title}${current.detail ? `. ${current.detail}` : ''}` : ''}</span>
      {current && (
        <div className="kayo-react">
          <KayoArt key={`${current.id}-${current.kind}`} pose={kayoPose(current)} />
          <div className="min-w-0">
            <p className="kayo-react-title">{current.title}{pct != null && ` ${Math.round(pct)}%`}</p>
            {current.detail && <p className="kayo-react-detail">{current.detail}</p>}
            {pct != null && <div className="kayo-react-bar" aria-hidden="true"><span style={{ transform: `scaleX(${pct / 100})` }} /></div>}
            {current.href && <Link href={current.href} onClick={() => drop(current.id)}>{current.actionLabel || 'Open'}</Link>}
          </div>
          <button type="button" className="kayo-icon-btn" aria-label="Dismiss" onClick={() => drop(current.id)}><X className="h-4 w-4" aria-hidden="true" /></button>
        </div>
      )}
    </>
  );
}
