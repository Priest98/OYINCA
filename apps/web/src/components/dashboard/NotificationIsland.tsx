'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertTriangle, CalendarClock, Check, Sparkles } from 'lucide-react';
import { useEngineEvents, type EngineEvent } from '@/lib/EngineEventsContext';
import { platformLabel } from '@/lib/platform';

/**
 * The dashboard header is a Dynamic Island: one black pill at the top centre.
 * At rest it holds the brand, the menu, notifications and the theme switch.
 * The moment Oyinca does something the person should know about (a post is
 * ready for review, goes live, fails, or Autopilot schedules it), the same
 * pill morphs open with the news, holds, and settles back. Tapping the news
 * opens the page that owns the item. Driven only by real engine events from
 * the shared live stream; nothing is invented client-side.
 *
 * Instant: the first event opens the island immediately. Events of the same
 * kind that arrive while it is open fold into it ("3 posts ready for
 * review"); a different kind waits its turn and opens as soon as the current
 * one settles.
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
const SETTLE_MS = 380;
const SPRING = { type: 'spring' as const, bounce: 0.22, duration: 0.5 };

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

export default function NotificationIsland({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  const router = useRouter();
  const queue = useRef<{ event: EngineEvent; count: number }[]>([]);
  const [item, setItem] = useState<IslandItem | null>(null);
  const [phase, setPhase] = useState<'rest' | 'open'>('rest');
  const [announce, setAnnounce] = useState('');
  const paused = useRef(false);
  const busy = useRef(false); // news is on screen or settling (state can lag events by a tick)
  const current = useRef<IslandItem | null>(null);
  const phaseRef = useRef<'rest' | 'open'>('rest');
  const timers = useRef<number[]>([]);

  const clearTimers = () => { timers.current.forEach((t) => window.clearTimeout(t)); timers.current = []; };
  const later = (fn: () => void, ms: number) => { timers.current.push(window.setTimeout(fn, ms)); };

  const show = useCallback((entry: { event: EngineEvent; count: number }) => {
    const d = describe(entry.event, entry.count);
    if (!d) return false;
    const it: IslandItem = { ...d, key: entry.event.id, count: entry.count };
    busy.current = true;
    current.current = it;
    phaseRef.current = 'open';
    setItem(it);
    setAnnounce(it.detail ? `${it.title}. ${it.detail}` : it.title);
    setPhase('open');
    return true;
  }, []);

  const dismiss = useCallback(() => {
    clearTimers();
    phaseRef.current = 'rest';
    current.current = null;
    paused.current = false;
    setPhase('rest');
    later(() => {
      let next = queue.current.shift();
      while (next && !show(next)) next = queue.current.shift();
      if (!next) { busy.current = false; setItem(null); }
    }, SETTLE_MS);
  }, [show]);

  // Hold the open island, unless the pointer or focus is on it.
  useEffect(() => {
    if (phase !== 'open') return;
    const t = window.setTimeout(function tick() {
      if (paused.current) { timers.current.push(window.setTimeout(tick, 800)); return; }
      dismiss();
    }, HOLD_MS);
    timers.current.push(t);
    return () => window.clearTimeout(t);
  }, [phase, item?.key, dismiss]);

  useEffect(() => () => clearTimers(), []);

  useEngineEvents((event) => {
    if (!describe(event, 1)) return;
    // Same kind as the news on screen: fold it in.
    const cur = current.current;
    if (cur && phaseRef.current === 'open' && cur.type === event.type) {
      const count = cur.count + 1;
      const d = describe(event, count);
      if (d) {
        const it = { ...d, key: cur.key, count };
        current.current = it;
        setItem(it);
        setAnnounce(d.title);
      }
      return;
    }
    // Something else is showing or settling: wait its turn (same kinds coalesce).
    if (busy.current) {
      const last = queue.current[queue.current.length - 1];
      if (last && last.event.type === event.type) { last.count += 1; last.event = event; }
      else queue.current.push({ event, count: 1 });
      return;
    }
    // Nothing on screen: open now.
    show({ event, count: 1 });
  });

  const open = phase === 'open' && item;
  const Icon = item ? ICONS[item.tone] : Check;

  return (
    <div className="oy-island-row">
      <div className="sr-only" role="status" aria-live="polite">{announce}</div>
      <div className="oy-island-host" data-phase={phase}>
        <motion.header
          layout
          transition={SPRING}
          className="oy-island"
          data-tone={open ? item.tone : undefined}
          style={{ borderRadius: 28 }}
        >
          <AnimatePresence mode="popLayout" initial={false}>
            {open ? (
              <motion.button
                key={`news-${item.key}`}
                type="button"
                className="oy-island-news"
                initial={{ opacity: 0, filter: 'blur(4px)' }}
                animate={{ opacity: 1, filter: 'blur(0px)', transition: { delay: 0.08, duration: 0.2 } }}
                exit={{ opacity: 0, transition: { duration: 0.12 } }}
                onClick={() => { const href = item.href; dismiss(); router.push(href); }}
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
              </motion.button>
            ) : (
              <motion.div
                key="rest"
                className="oy-island-rest"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1, transition: { delay: 0.1, duration: 0.2 } }}
                exit={{ opacity: 0, transition: { duration: 0.1 } }}
              >
                {children}
              </motion.div>
            )}
          </AnimatePresence>
        </motion.header>
      </div>
      {aside}
    </div>
  );
}
