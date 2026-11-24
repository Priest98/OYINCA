"use client";
import { errorText } from '@/lib/errors';
import { LoadingStatus, SkeletonWeek } from '@/components/ui/Skeleton';
import Modal from "@/components/ui/Modal";
import TikTokPostSettings, { type TikTokPanelState } from "@/components/tiktok/TikTokPostSettings";

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { motion, LayoutGroup } from 'framer-motion';
import { spring } from '@/lib/motion';
import SectionHeader from '@/components/ui/SectionHeader';
import Badge from '@/components/ui/Badge';
import CalendarInsights from '@/components/calendar/CalendarInsights';
import { Reveal } from '@/components/ui/Reveal';
import RetryPanel from '@/components/ui/RetryPanel';
import { brandFetch } from '@/lib/api';
import { useEngineEvents } from '@/lib/useEngineEvents';
import {
  ChevronLeft,
  ChevronRight,
  Video,
  Image as ImageIcon,
  Loader2,
  Trash2,
  Save,
  CheckCircle2,
  GripVertical,
  CalendarClock,
  X,
} from 'lucide-react';

type PostStatus = 'NEEDS_APPROVAL' | 'SCHEDULED' | 'PUBLISHED' | 'FAILED';

interface CalendarPost {
  id: string;
  caption: string;
  hashtags: string[];
  status: PostStatus;
  scheduledAt: string | null;
  targets?: { platform: string; status?: string; socialAccountId?: string }[];
  media?: { asset: { blobUrl: string | null; mimeType: string; filename?: string } }[];
}

interface EngineConfig {
  timeZone: string;
  postsPerDay: number;
}

const STATUS_LABEL: Record<PostStatus, string> = {
  NEEDS_APPROVAL: 'Awaiting approval',
  SCHEDULED: 'Scheduled',
  PUBLISHED: 'Published',
  FAILED: 'Failed',
};

const STATUS_COLOR: Record<PostStatus, string> = {
  NEEDS_APPROVAL: 'text-[var(--accent-warning)] border-[var(--accent-warning)]/30 bg-[var(--accent-warning)]/10',
  SCHEDULED: 'text-blue-400 border-blue-500/30 bg-blue-500/10',
  PUBLISHED: 'text-[var(--accent-success)] border-[var(--accent-success)]/30 bg-[var(--accent-success)]/10',
  FAILED: 'text-[var(--accent-error)] border-[var(--accent-error)]/30 bg-[var(--accent-error)]/10',
};

const DAYS_VISIBLE = 7;
/** Day view shows these hours, plus any earlier hour that already holds a post. */
const DAY_FIRST_HOUR = 6;
const DAY_LAST_HOUR = 23;

/** The hour (0-23) of an instant on the brand's clock. */
function hourIn(date: Date, timeZone: string): number {
  const h = new Intl.DateTimeFormat('en-US', { timeZone, hour12: false, hour: '2-digit' }).formatToParts(date).find((p) => p.type === 'hour')?.value ?? '0';
  return Number(h) % 24;
}

/** "9 AM" for an hour of the day, in the viewer's locale. */
function hourLabel(hour: number): string {
  return new Date(2000, 0, 1, hour).toLocaleTimeString(undefined, { hour: 'numeric' });
}

function civilKey(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

function addDays(base: Date, days: number): Date {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  return d;
}

/** Converts a civil wall-clock Y-M-D + H:M in `timeZone` to the correct UTC instant. Mirrors the backend's SchedulingService helper. */
function zonedTimeToUtc(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const asUTC = Date.UTC(year, month - 1, day, hour, minute, 0);
  const guess = new Date(asUTC);
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const parts = fmt.formatToParts(guess).reduce((acc: Record<string, string>, p) => { acc[p.type] = p.value; return acc; }, {});
  const hh = parts.hour === '24' ? 0 : Number(parts.hour);
  const asIfLocal = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), hh, Number(parts.minute), Number(parts.second));
  return new Date(asUTC - (asIfLocal - asUTC));
}

/** Applies a target civil date's Y-M-D to an existing instant's hour/minute (in the given time zone), used for drag-and-drop reschedules. */
function retimeToDay(original: Date, targetDayKey: string, timeZone: string): Date {
  const timeParts = new Intl.DateTimeFormat('en-US', { timeZone, hour12: false, hour: '2-digit', minute: '2-digit' }).formatToParts(original);
  const hour = Number(timeParts.find((p) => p.type === 'hour')?.value ?? '12') % 24;
  const minute = Number(timeParts.find((p) => p.type === 'minute')?.value ?? '0');
  const [y, m, d] = targetDayKey.split('-').map(Number);
  return zonedTimeToUtc(y, m, d, hour, minute, timeZone);
}

function parseHashtags(raw: string): string[] {
  return Array.from(new Set(raw.split(/\s+/).map((h) => h.trim()).filter(Boolean).map((h) => (h.startsWith('#') ? h : `#${h}`))));
}

export default function CalendarPage() {
  const [config, setConfig] = useState<EngineConfig | null>(null);
  const [posts, setPosts] = useState<CalendarPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [weekStart, setWeekStart] = useState(() => new Date());
  const [message, setMessage] = useState('');
  const [messageTone, setMessageTone] = useState<'success' | 'warning' | 'error'>('success');
  const [loadError, setLoadError] = useState('');
  // Week shows seven days; Day shows one day by the hour, so a post can be dropped on a time.
  const [view, setView] = useState<'week' | 'day'>('week');
  const [dayDate, setDayDate] = useState(() => new Date());
  // Dragging works with mouse and touch (pointer events). `dropKey` is the slot under the pointer.
  const [dragging, setDragging] = useState<CalendarPost | null>(null);
  const [dropKey, setDropKey] = useState<string | null>(null);
  // A move waiting for the server. The card sits in its new slot marked "Saving" and only
  // counts as moved once the scheduling API confirms; a refusal sends it back.
  const [pendingMove, setPendingMove] = useState<{ id: string; iso: string } | null>(null);
  // The clock the day view uses to grey out hours that have passed; refreshed each minute.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const ghostRef = useRef<HTMLDivElement>(null);
  const suppressClick = useRef(false);
  const [editPost, setEditPost] = useState<CalendarPost | null>(null);
  const [tiktokState, setTikTokState] = useState<TikTokPanelState | null>(null);
  const [editCaption, setEditCaption] = useState('');
  const [editHashtags, setEditHashtags] = useState('');
  const [editTime, setEditTime] = useState('');
  const [originalTime, setOriginalTime] = useState('');
  const [saving, setSaving] = useState(false);

  const timeZone = config?.timeZone || 'UTC';

  const flash = (msg: string, tone: 'success' | 'warning' | 'error' = 'success') => { setMessage(msg); setMessageTone(tone); };

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const [cfg, needsApproval, scheduled, published, failed] = await Promise.all([
        brandFetch<EngineConfig>('/engine/state'),
        brandFetch<CalendarPost[]>('/posts?status=NEEDS_APPROVAL'),
        brandFetch<CalendarPost[]>('/posts?status=SCHEDULED'),
        brandFetch<CalendarPost[]>('/posts?status=PUBLISHED'),
        brandFetch<CalendarPost[]>('/posts?status=FAILED'),
      ]);
      setConfig(cfg);
      setPosts([...(needsApproval || []), ...(scheduled || []), ...(published || []), ...(failed || [])]);
    } catch {
      setLoadError('Your calendar couldn’t load. Your scheduled posts are unchanged.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  useEngineEvents((event) => {
    if (['APPROVAL_QUEUED', 'AUTO_SCHEDULED', 'POST_APPROVED', 'POST_REJECTED', 'POST_EDITED', 'PUBLISH_SUCCEEDED', 'PUBLISH_FAILED'].includes(event.type)) {
      load();
    }
  });

  const days = useMemo(() => Array.from({ length: DAYS_VISIBLE }, (_, i) => addDays(weekStart, i)), [weekStart]);

  const postsByDay = useMemo(() => {
    const map: Record<string, CalendarPost[]> = {};
    const shown = pendingMove ? posts.map((p) => (p.id === pendingMove.id ? { ...p, scheduledAt: pendingMove.iso } : p)) : posts;
    for (const p of shown) {
      if (!p.scheduledAt) continue;
      const key = civilKey(new Date(p.scheduledAt), timeZone);
      if (!map[key]) map[key] = [];
      map[key].push(p);
    }
    for (const key of Object.keys(map)) {
      map[key].sort((a, b) => new Date(a.scheduledAt!).getTime() - new Date(b.scheduledAt!).getTime());
    }
    return map;
  }, [posts, timeZone, pendingMove]);

  const canMove = (post: CalendarPost) => post.status === 'SCHEDULED' || post.status === 'NEEDS_APPROVAL';

  /** Moves a post to a drop target: "day:YYYY-MM-DD" keeps its time, "slot:YYYY-MM-DD:HH" sets the hour. */
  const moveTo = async (post: CalendarPost, target: string) => {
    if (!canMove(post) || !post.scheduledAt || pendingMove) return;
    const [kind, dayKey, hour] = target.split(':');
    const [y, m, d] = dayKey.split('-').map(Number);
    const newDate = kind === 'slot'
      ? zonedTimeToUtc(y, m, d, Number(hour), 0, timeZone)
      : retimeToDay(new Date(post.scheduledAt), dayKey, timeZone);
    if (newDate.getTime() === new Date(post.scheduledAt).getTime()) return;
    // eslint-disable-next-line react-hooks/purity -- runs when a post is dropped, never while rendering
    if (newDate.getTime() <= Date.now()) { flash('That time has passed. Pick a later one.', 'warning'); return; }
    const iso = newDate.toISOString();
    setMessage('');
    setPendingMove({ id: post.id, iso });
    try {
      await brandFetch(`/posts/${post.id}`, { method: 'PATCH', body: JSON.stringify({ scheduledAt: iso }) });
      setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, scheduledAt: iso } : p)));
      flash(`Moved to ${newDate.toLocaleString(undefined, { timeZone, weekday: 'short', hour: 'numeric', minute: '2-digit' })}.`);
    } catch (e) {
      // Not moved: the card goes back to where the server still has it.
      flash(errorText(e) || 'Couldn’t move this post. It’s still at its old time.', 'error');
      void load();
    } finally {
      setPendingMove(null);
    }
  };

  /**
   * Starts a drag from a pointer (mouse anywhere on the card, touch on the grip so
   * the page still scrolls). Nothing moves until the pointer has travelled a few
   * pixels, so a plain click or tap still opens the post.
   */
  const beginDrag = (e: React.PointerEvent, post: CalendarPost, fromGrip: boolean) => {
    if (!canMove(post) || pendingMove) return;
    if (e.pointerType === 'mouse' ? e.button !== 0 : !fromGrip) return;
    const start = { x: e.clientX, y: e.clientY };
    let active = false;
    let over: string | null = null;
    let last = start;
    let frame = 0;

    const place = () => {
      const ghost = ghostRef.current;
      if (ghost) ghost.style.transform = `translate3d(${last.x + 12}px, ${last.y + 12}px, 0)`;
      const el = document.elementFromPoint(last.x, last.y);
      const key = el?.closest<HTMLElement>('[data-drop]')?.dataset.drop ?? null;
      if (key !== over) { over = key; setDropKey(key); }
    };
    // Near the top or bottom edge the page scrolls, so a far-off day can be reached on a phone.
    const tick = () => {
      const edge = 90;
      if (last.y < edge) window.scrollBy(0, -10);
      else if (last.y > window.innerHeight - edge) window.scrollBy(0, 10);
      place();
      frame = requestAnimationFrame(tick);
    };
    const onMove = (ev: PointerEvent) => {
      last = { x: ev.clientX, y: ev.clientY };
      if (!active) {
        if (Math.hypot(last.x - start.x, last.y - start.y) < 6) return;
        active = true;
        setDragging(post);
        document.body.style.userSelect = 'none';
        window.getSelection()?.removeAllRanges();
        frame = requestAnimationFrame(tick);
      }
      ev.preventDefault();
    };
    const finish = (drop: boolean) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      cancelAnimationFrame(frame);
      document.body.style.userSelect = '';
      if (!active) return;
      // the click that follows a drag must not open the editor
      suppressClick.current = true;
      setTimeout(() => { suppressClick.current = false; }, 0);
      setDragging(null);
      setDropKey(null);
      if (drop && over) void moveTo(post, over);
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const openEdit = (post: CalendarPost) => {
    setEditPost(post);
    setEditCaption(post.caption);
    setEditHashtags(post.hashtags?.join(' ') || '');
    const d = post.scheduledAt ? new Date(post.scheduledAt) : new Date();
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, hour12: false, hour: '2-digit', minute: '2-digit' }).formatToParts(d);
    const hh = parts.find((p) => p.type === 'hour')?.value ?? '12';
    const mm = parts.find((p) => p.type === 'minute')?.value ?? '00';
    setEditTime(`${hh === '24' ? '00' : hh}:${mm}`);
    setOriginalTime(`${hh === '24' ? '00' : hh}:${mm}`);
    setMessage('');
  };

  const closeEdit = () => { setEditPost(null); setTikTokState(null); };

  const saveEdit = async () => {
    if (!editPost) return;
    setSaving(true);
    try {
      const dayKey = civilKey(new Date(editPost.scheduledAt!), timeZone);
      const [y, mo, da] = dayKey.split('-').map(Number);
      const [h, m] = editTime.split(':').map(Number);
      const scheduledAt = zonedTimeToUtc(y, mo, da, h, m, timeZone).toISOString();

      await brandFetch(`/posts/${editPost.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ caption: editCaption, hashtags: parseHashtags(editHashtags), scheduledAt }),
      });
      flash('Changes saved.');
      closeEdit();
      load();
    } catch (e) {
      flash(errorText(e) || 'Couldn’t save your changes. Try again.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const deletePost = async () => {
    if (!editPost) return;
    setSaving(true);
    try {
      await brandFetch(`/posts/${editPost.id}/reject`, { method: 'POST' });
      flash('Post removed from the calendar.');
      closeEdit();
      load();
    } catch (e) {
      flash(errorText(e) || 'Couldn’t remove this post. Try again.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const approvePost = async () => {
    if (!editPost) return;
    setSaving(true);
    try {
      const body = tiktokState?.mode === 'direct' && tiktokState.settings ? { tiktokSettings: tiktokState.settings } : {};
      await brandFetch(`/posts/${editPost.id}/approve`, { method: 'POST', body: JSON.stringify(body) });
      flash('Post approved and scheduled.');
      closeEdit();
      load();
    } catch (e) {
      flash(errorText(e) || 'Couldn’t approve this post. Try again.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const tiktokAccountId = editPost?.targets?.find((t) => t.platform === 'TIKTOK')?.socialAccountId ?? null;
  const tiktokBlock = editPost?.status === 'NEEDS_APPROVAL' && tiktokAccountId
    ? (tiktokState?.ready ? null : tiktokState?.blockReason || 'Loading your TikTok account…')
    : null;

  const todayKey = civilKey(new Date(), timeZone);
  const dayKey = civilKey(dayDate, timeZone);
  const dayHours = useMemo(() => {
    const earliest = Math.min(DAY_FIRST_HOUR, ...(postsByDay[dayKey] || []).map((p) => hourIn(new Date(p.scheduledAt!), timeZone)));
    return Array.from({ length: DAY_LAST_HOUR - earliest + 1 }, (_, i) => earliest + i);
  }, [postsByDay, dayKey, timeZone]);

  /** One post, the same card in both views, so it glides between slots (layoutId) instead of jumping. */
  const renderCard = (post: CalendarPost) => {
    const movable = canMove(post);
    const saving = pendingMove?.id === post.id;
    const lifted = dragging?.id === post.id;
    const thumb = post.media?.[0]?.asset;
    const isVideo = thumb?.mimeType?.startsWith('video/');
    const timeLabel = post.scheduledAt
      ? new Date(post.scheduledAt).toLocaleTimeString(undefined, { timeZone, hour: 'numeric', minute: '2-digit' })
      : '';
    return (
      <motion.button
        key={post.id}
        layout="position"
        layoutId={`cal-${post.id}`}
        transition={spring.gentle}
        type="button"
        aria-busy={saving}
        onPointerDown={(e) => beginDrag(e, post, false)}
        onClick={() => { if (!suppressClick.current && !saving) openEdit(post); }}
        className="w-full text-left rounded-[var(--radius-md)] border p-2 space-y-1.5 hover:border-[var(--accent-secondary)]"
        style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)', boxShadow: 'var(--elevation-1)', opacity: lifted ? 0.4 : saving ? 0.7 : 1 }}
      >
        <div className="flex items-center justify-between gap-1">
          <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded border ${STATUS_COLOR[post.status]}`}>
            {saving ? 'Saving…' : STATUS_LABEL[post.status]}
          </span>
          {movable && (
            // Touch drags start here only, so the rest of the card still scrolls the page.
            <span
              aria-hidden="true"
              onPointerDown={(e) => { e.stopPropagation(); beginDrag(e, post, true); }}
              className="-m-2 p-2 shrink-0 inline-flex items-center justify-center min-h-[36px] min-w-[36px] cursor-grab"
              style={{ touchAction: 'none' }}
            >
              <GripVertical className="h-3.5 w-3.5" style={{ color: 'var(--text-muted)' }} />
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {thumb?.blobUrl && !isVideo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={thumb.blobUrl} alt="" draggable={false} className="h-8 w-8 rounded object-cover shrink-0" />
          ) : (
            <div className="h-8 w-8 rounded shrink-0 flex items-center justify-center" style={{ backgroundColor: 'var(--bg-surface)' }}>
              {isVideo ? <Video className="h-3.5 w-3.5" style={{ color: 'var(--text-muted)' }} /> : <ImageIcon className="h-3.5 w-3.5" style={{ color: 'var(--text-muted)' }} />}
            </div>
          )}
          <p className="text-[11px] leading-snug line-clamp-2" style={{ color: 'var(--text-primary)' }}>{post.caption}</p>
        </div>

        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1">
            {(post.targets || []).map((t) => (
              <span key={t.platform} className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded" style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--text-muted)' }}>{t.platform === 'TIKTOK' ? 'TikTok' : t.platform}</span>
            ))}
          </div>
          <span className="text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>{timeLabel}</span>
        </div>
      </motion.button>
    );
  };

  const totalVisible = days.reduce((sum, d) => sum + (postsByDay[civilKey(d, timeZone)]?.length || 0), 0);

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-24 sm:pb-12">
      <SectionHeader
        title="Calendar"
        subtitle="Drag a post to a new day or time. Tap it to edit."
        action={loadError ? undefined : (
          <Badge variant="success">
            <span className="flex items-center space-x-1">
              <CalendarClock className="h-3 w-3" aria-hidden="true" />
              <span>{totalVisible} {totalVisible === 1 ? 'post' : 'posts'} this week</span>
            </span>
          </Badge>
        )}
      />

      {message && (
        <div className="p-3.5 rounded-[var(--radius-lg)] border text-xs font-semibold flex justify-between items-center" style={{ backgroundColor: `var(--accent-${messageTone}-subtle)`, borderColor: `var(--accent-${messageTone})`, color: `var(--accent-${messageTone})` }}>
          <span role={messageTone === 'error' ? 'alert' : undefined}>{message}</span>
          <button type="button" aria-label="Dismiss message" onClick={() => setMessage('')} className="touch-target -my-2 -mr-2 inline-flex items-center justify-center hover:opacity-70"><X className="h-4 w-4" aria-hidden="true" /></button>
        </div>
      )}

      <CalendarInsights />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          onClick={() => (view === 'week' ? setWeekStart((d) => addDays(d, -DAYS_VISIBLE)) : setDayDate((d) => addDays(d, -1)))}
          className="surface-tile px-3 py-2 text-xs font-bold flex items-center gap-1.5 touch-target"
          style={{ color: 'var(--text-primary)' }}
        >
          <ChevronLeft className="h-3.5 w-3.5" /> Previous
        </button>
        <div className="flex flex-col items-center gap-2 order-last sm:order-none w-full sm:w-auto">
          <div role="group" aria-label="Calendar view" className="inline-flex gap-1 rounded-full border p-1" style={{ borderColor: 'var(--border-subtle)', background: 'var(--surface-panel)' }}>
            {(['week', 'day'] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setView(v)}
                className={`min-h-[36px] px-4 rounded-full text-body-sm font-semibold ${view === v ? 'choice-active' : ''}`}
                style={view === v ? undefined : { color: 'var(--text-secondary)' }}
              >
                {v === 'week' ? 'Week' : 'Day'}
              </button>
            ))}
          </div>
          <span className="text-caption" style={{ color: 'var(--text-secondary)' }}>
            {view === 'week'
              ? `${days[0].toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${days[DAYS_VISIBLE - 1].toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
              : dayDate.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })} ({timeZone.replace(/_/g, ' ')})
          </span>
        </div>
        <button
          onClick={() => (view === 'week' ? setWeekStart((d) => addDays(d, DAYS_VISIBLE)) : setDayDate((d) => addDays(d, 1)))}
          className="surface-tile px-3 py-2 text-xs font-bold flex items-center gap-1.5 touch-target"
          style={{ color: 'var(--text-primary)' }}
        >
          Next <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {loadError ? (
        <RetryPanel message={loadError} onRetry={() => { setLoading(true); void load(); }} label="Retry calendar" />
      ) : loading ? (
        <LoadingStatus label="Loading your calendar…"><SkeletonWeek /></LoadingStatus>
      ) : (
        <LayoutGroup>
          {view === 'week' ? (
            <Reveal className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-3">
              {days.map((day) => {
                const key = civilKey(day, timeZone);
                const dayPosts = postsByDay[key] || [];
                const isToday = key === todayKey;
                const isOver = dropKey === `day:${key}`;
                return (
                  <div
                    key={key}
                    data-drop={`day:${key}`}
                    className="rounded-[var(--radius-lg)] border p-2.5 min-h-[96px] sm:min-h-[180px] space-y-2 transition-colors duration-200"
                    style={{
                      backgroundColor: isOver ? 'var(--accent-secondary-subtle)' : 'var(--bg-surface)',
                      borderColor: isOver ? 'var(--accent-secondary)' : 'var(--card-border)',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => { setDayDate(day); setView('day'); }}
                      aria-label={`Open ${day.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })} by the hour`}
                      className="w-full flex items-center justify-between px-0.5 min-h-[28px] rounded-[var(--radius-sm)] hover:underline"
                    >
                      <span className="text-[11px] font-bold uppercase tracking-wide" style={{ color: isToday ? 'var(--accent-secondary)' : 'var(--text-muted)' }}>
                        {day.toLocaleDateString(undefined, { weekday: 'short' })}
                      </span>
                      <span className="text-xs font-extrabold" style={{ color: isToday ? 'var(--accent-secondary)' : 'var(--text-primary)' }}>
                        {day.getDate()}
                      </span>
                    </button>
                    {dayPosts.length === 0
                      ? <div className="py-6 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>No posts</div>
                      : dayPosts.map((post) => renderCard(post))}
                  </div>
                );
              })}
            </Reveal>
          ) : (
            <div className="exec-card overflow-hidden" role="list" aria-label={`Posts on ${dayDate.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}, by the hour`}>
              {dayHours.map((hour) => {
                const slotPosts = (postsByDay[dayKey] || []).filter((p) => hourIn(new Date(p.scheduledAt!), timeZone) === hour);
                const slot = `slot:${dayKey}:${hour}`;
                const isOver = dropKey === slot;
                const [y, m, d] = dayKey.split('-').map(Number);
                const past = zonedTimeToUtc(y, m, d, hour, 0, timeZone).getTime() <= now;
                return (
                  <div
                    key={hour}
                    role="listitem"
                    data-drop={past ? undefined : slot}
                    className="flex gap-3 border-t first:border-t-0 px-3 sm:px-4 py-2 min-h-[56px] transition-colors duration-200"
                    style={{ borderColor: 'var(--card-border)', backgroundColor: isOver ? 'var(--accent-secondary-subtle)' : 'transparent', opacity: past && slotPosts.length === 0 ? 0.55 : 1 }}
                  >
                    <span className="w-14 shrink-0 pt-1.5 text-caption text-numeric" style={{ color: 'var(--text-muted)' }}>{hourLabel(hour)}</span>
                    <div className="min-w-0 flex-1 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {slotPosts.map((post) => renderCard(post))}
                      {dragging && isOver && slotPosts.length === 0 && (
                        <span className="self-center text-caption font-semibold" style={{ color: 'var(--accent-secondary)' }}>Drop to post at {hourLabel(hour)}</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </LayoutGroup>
      )}

      {/* What is being carried, following the pointer. Moved by transform only. */}
      <div
        ref={ghostRef}
        aria-hidden="true"
        className="fixed left-0 top-0 z-[120] pointer-events-none max-w-[220px] rounded-[var(--radius-md)] border px-3 py-2 text-caption font-semibold line-clamp-2"
        style={{ display: dragging ? 'block' : 'none', backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--accent-secondary)', color: 'var(--text-primary)', boxShadow: 'var(--elevation-3)' }}
      >
        {dragging?.caption}
      </div>

      {/* ── Edit modal ── */}
      {editPost && (
        <Modal open={!!editPost} onClose={() => { if (!saving) closeEdit(); }} title="Review post" maxWidth="560px">
          <div className="space-y-4">
            {message && <p role="status" className="text-sm">{message}</p>}
            <span className={`inline-block text-[11px] font-bold px-2 py-1 rounded border ${STATUS_COLOR[editPost.status]}`}>
              {STATUS_LABEL[editPost.status]}
            </span>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>Caption</label>
              <textarea
                rows={4}
                aria-label="Caption"
                value={editCaption}
                onChange={(e) => setEditCaption(e.target.value)}
                disabled={saving || editPost.status === 'PUBLISHED' || editPost.status === 'FAILED'}
                className="w-full rounded-xl p-3 text-base border outline-none focus:border-blue-500/50 transition disabled:opacity-50"
                style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>Hashtags</label>
              <input
                type="text"
                aria-label="Hashtags"
                value={editHashtags}
                onChange={(e) => setEditHashtags(e.target.value)}
                disabled={saving || editPost.status === 'PUBLISHED' || editPost.status === 'FAILED'}
                className="w-full rounded-xl p-2.5 text-base font-mono border outline-none focus:border-blue-500/50 transition disabled:opacity-50"
                style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>Time ({timeZone})</label>
              <input
                type="time"
                aria-label="Publishing time"
                value={editTime}
                onChange={(e) => setEditTime(e.target.value)}
                disabled={saving || editPost.status === 'PUBLISHED' || editPost.status === 'FAILED'}
                className="w-full rounded-xl p-2.5 text-base border outline-none focus:border-blue-500/50 transition disabled:opacity-50 touch-target"
                style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}
              />
            </div>

            {editPost.status === 'NEEDS_APPROVAL' && tiktokAccountId && (
              <TikTokPostSettings
                key={`${editPost.id}-${tiktokAccountId}`}
                accountId={tiktokAccountId}
                media={(editPost.media || []).map((m) => ({ url: m.asset.blobUrl, mimeType: m.asset.mimeType }))}
                caption={editPost.caption + (editPost.hashtags?.length ? `\n\n${editPost.hashtags.join(' ')}` : '')}
                onChange={setTikTokState}
              />
            )}

            <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>Save your edits before you approve.</p>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              {(editPost.status === 'SCHEDULED' || editPost.status === 'NEEDS_APPROVAL') && (
                <button
                  onClick={deletePost}
                  disabled={saving}
                  className="touch-target px-3 py-2 rounded-lg text-xs font-bold border text-[var(--accent-error)] border-[var(--accent-error)]/20 bg-[var(--accent-error)]/10 hover:bg-[var(--accent-error)]/20 flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete
                </button>
              )}
              {(editPost.status === 'SCHEDULED' || editPost.status === 'NEEDS_APPROVAL') && (
                <button
                  onClick={saveEdit}
                  disabled={saving}
                  className="touch-target px-3 py-2 rounded-lg text-xs font-bold border flex items-center gap-1.5 disabled:opacity-50"
                  style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
                </button>
              )}
              {editPost.status === 'NEEDS_APPROVAL' && (
                <button
                  onClick={approvePost}
                  disabled={saving || !!tiktokBlock || editTime !== originalTime || editCaption !== editPost.caption || editHashtags !== (editPost.hashtags?.join(' ') || '')}
                  title={tiktokBlock || undefined}
                  className="touch-target px-4 py-2 rounded-xl text-xs font-bold bg-[var(--accent-success)] hover:bg-[var(--accent-success)]/90 text-white flex items-center gap-1.5 shadow-md disabled:opacity-50"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />} Approve
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
