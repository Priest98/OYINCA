'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, CalendarClock, Check, Sparkles } from 'lucide-react';
import { useEngineEvents, type EngineEvent } from '@/lib/EngineEventsContext';
import { platformLabel } from '@/lib/platform';

/**
 * Dynamic Island for live activity. When Oyinca does something the person
 * should know about (a post is ready for review, goes live, fails, or
 * Autopilot schedules it), a black pill drops from the top centre, springs
 * open with the news, holds, and settles away. Tapping it opens the page
 * that owns the item. Driven only by real engine events from the shared
 * live stream (EngineEventsProvider); nothing is invented client-side.
 */

type Tone = 'review' | 'live' | 'failed' | 'scheduled';

interface IslandItem {
  key: string;
  type: string;
  tone: Tone;
  title: string;
  detail?: string;
  href: string;
  count: number;
}

const HOLD_MS = 4600;

function describe(event: EngineEvent, count: number): Omit<IslandItem, 'key' | 'count'> | null {
  switch (event.type) {
    case 'APPROVAL_QUEUED':
      return {
        type: event.type, tone: 'review', href: '/dashboard/approval-queue',
        title: count > 1 ? `${count} posts ready for review` : 'Ready for your review',
        detail: 'Check the caption and timing.',
      };
    case 'PUBLISH_SUCCEEDED': {
      const platform = platformLabel(/Published to (\w+)/i.exec(event.message || '')?.[1]);
      return {
        type: event.type, tone: 'live', href: '/dashboard/published',
        title: count > 1 ? `${count} posts published` : platform ? `Published to ${platform}` : 'Published',
      };
    }
    case 'PUBLISH_FAILED':
      return {
        type: event.type, tone: 'failed', href: '/dashboard',
        title: count > 1 ? `${count} posts didn't publish` : "A post didn't publish",
        detail: event.message || undefined,
      };
    case 'AUTO_SCHEDULED':
      return {
        type: event.type, tone: 'scheduled', href: '/dashboard/scheduled',
        title: count > 1 ? `${count} posts scheduled` : 'Scheduled by Autopilot',
        detail: count > 1 ? undefined : event.message || undefined,
      };
    default:
      return null;
  }
}

const ICONS: Record<Tone, React.ElementType> = { review: Sparkles, live: Check, failed: AlertTriangle, scheduled: CalendarClock };

export default function NotificationIsland() {
  const router = useRouter();
  const queue = useRef<{ event: EngineEvent; count: number }[]>([]);
  const [item, setItem] = useState<IslandItem | null>(null);
  const [phase, setPhase] = useState<'hidden' | 'pill' | 'open'>('hidden');
  const [announce, setAnnounce] = useState('');
  const paused = useRef(false);
  const busy = useRef(false); // an island is on screen (state may lag within one tick of events)
  const timers = useRef<number[]>([]);

  const clearTimers = () => { timers.current.forEach((t) => window.clearTimeout(t)); timers.current = []; };
  const later = (fn: () => void, ms: number) => { timers.current.push(window.setTimeout(fn, ms)); };

  const showNext = useCallback(() => {
    const next = queue.current.shift();
    if (!next) { busy.current = false; setItem(null); return; }
    busy.current = true;
    const d = describe(next.event, next.count);
    if (!d) { showNext(); return; }
    const it: IslandItem = { ...d, key: next.event.id, count: next.count };
    setItem(it);
    setAnnounce(it.detail ? `${it.title}. ${it.detail}` : it.title);
    setPhase('pill');
    later(() => setPhase('open'), 260);
  }, []);

  const dismiss = useCallback(() => {
    clearTimers();
    setPhase('pill');
    later(() => setPhase('hidden'), 280);
    later(() => showNext(), 620);
  }, [showNext]);

  // Hold the open island, unless the pointer or focus is on it.
  useEffect(() => {
    if (phase !== 'open') return;
    const t = window.setTimeout(function tick() {
      if (paused.current) { timers.current.push(window.setTimeout(tick, 800)); return; }
      dismiss();
    }, HOLD_MS);
    timers.current.push(t);
    return () => window.clearTimeout(t);
  }, [phase, dismiss]);

  useEffect(() => () => clearTimers(), []);

  const current = useRef<IslandItem | null>(null);
  current.current = item;

  useEngineEvents((event) => {
    if (!describe(event, 1)) return;
    // Same kind as the island on screen: fold it in and keep it open longer.
    const cur = current.current;
    if (cur && cur.type === event.type && phase !== 'hidden') {
      const count = cur.count + 1;
      const d = describe(event, count);
      if (d) { setItem({ ...d, key: cur.key, count }); setAnnounce(d.title); }
      return;
    }
    // Coalesce bursts (a folder of uploads, a batch publish) into one island.
    const last = queue.current[queue.current.length - 1];
    if (last && last.event.type === event.type) { last.count += 1; last.event = event; }
    else queue.current.push({ event, count: 1 });
    // a short gathering window so a burst arriving together shows as one
    if (!busy.current) { busy.current = true; later(() => showNext(), 350); }
  });

  const Icon = item ? ICONS[item.tone] : Check;

  return (
    <>
      <div className="sr-only" role="status" aria-live="polite">{announce}</div>
      <div className="oy-island-host" data-phase={phase} aria-hidden={phase === 'hidden'}>
        {item && (
          <button
            type="button"
            className="oy-island"
            data-tone={item.tone}
            tabIndex={phase === 'open' ? 0 : -1}
            onClick={() => { dismiss(); router.push(item.href); }}
            onKeyDown={(e) => { if (e.key === 'Escape') dismiss(); }}
            onPointerEnter={() => { paused.current = true; }}
            onPointerLeave={() => { paused.current = false; }}
            onFocus={() => { paused.current = true; }}
            onBlur={() => { paused.current = false; }}
          >
            <span className="oy-island-icon" aria-hidden="true"><Icon className="h-4 w-4" strokeWidth={2.4} /></span>
            <span className="oy-island-text">
              <span className="oy-island-title">{item.title}</span>
              {item.detail && <span className="oy-island-detail">{item.detail}</span>}
            </span>
            <span className="oy-island-open" aria-hidden="true">View</span>
          </button>
        )}
      </div>
    </>
  );
}
