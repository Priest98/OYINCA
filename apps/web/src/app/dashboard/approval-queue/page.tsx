"use client";

import { showIsland } from '@/lib/island';
import { errorText, errorStatus } from '@/lib/errors';
import { useDashboardData } from '@/lib/DashboardDataContext';
import { LoadingStatus, SkeletonPostCards } from '@/components/ui/Skeleton';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import PendingRepliesList from './PendingRepliesList';
import SectionHeader from '@/components/ui/SectionHeader';
import EmptyState from '@/components/ui/EmptyState';
import { motion, AnimatePresence } from 'framer-motion';
import { listItemExit, notice } from '@/lib/motion';
import { apiFetch, brandFetch } from '@/lib/api';
import RetryPanel from '@/components/ui/RetryPanel';
import { capture } from '@/lib/posthog';
import { useEngineEvents } from '@/lib/useEngineEvents';
import { INSTAGRAM_ENABLED } from '@/lib/featureFlags';
import { platformLabel } from '@/lib/platform';
import TikTokPostSettings, { TikTokBatchSettings, rememberTikTokChoices, type TikTokPanelState, type TikTokBatchState } from '@/components/tiktok/TikTokPostSettings';
import Modal from '@/components/ui/Modal';
import {
  CheckCircle2,
  XCircle,
  Instagram,
  Video,
  Gem,
  Edit3,
  Send,
  Calendar,
  Loader2,
  Zap,
  Save,
  ListChecks,
  X,
  TrendingUp,
  FlaskConical,
} from 'lucide-react';

interface QueuePost {
  id: string;
  caption: string;
  hashtags: string[];
  ctaText?: string | null;
  status: 'NEEDS_APPROVAL';
  createdAt: string;
  scheduledAt?: string | null;
  /** Why Oyinca picked this time, from measured results (null when the general table decided). */
  scheduleReason?: string | null;
  /** Where this post sits in the creator's experiments (Oyinca Brain). */
  experimentNote?: string | null;
  targets?: { platform: string; socialAccountId?: string }[];
  media?: { order?: number; asset: { blobUrl: string | null; mimeType: string } }[];
  postType?: 'SINGLE' | 'CAROUSEL';
}

interface ConnectedAccount {
  id: string;
  platform: string;
  handle: string;
  status: string;
}

// Instagram stays out of every user-facing target picker while V1 is
// TikTok-first (see lib/featureFlags.ts) -- the backend still accepts an
// INSTAGRAM target for any post that already has one, this only controls
// what a user can newly select here.
const EDITABLE_PLATFORMS: { platform: string; label: string; icon: React.ElementType }[] = [
  { platform: 'TIKTOK', label: 'TikTok', icon: Video },
  ...(INSTAGRAM_ENABLED ? [{ platform: 'INSTAGRAM', label: 'Instagram', icon: Instagram }] : []),
];

function pad(n: number) {
  return String(n).padStart(2, '0');
}

/** Native date/time inputs work in local time — format from local getters, not toISOString (UTC), to avoid a timezone-shifted default. */
function toDateInputValue(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function toTimeInputValue(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function combineDateTime(dateStr: string, timeStr: string): string | undefined {
  if (!dateStr || !timeStr) return undefined;
  const [y, m, d] = dateStr.split('-').map(Number);
  const [h, min] = timeStr.split(':').map(Number);
  if (!y || !m || !d || Number.isNaN(h) || Number.isNaN(min)) return undefined;
  return new Date(y, m - 1, d, h, min, 0, 0).toISOString();
}

/** Default slot when editing a post that has no time yet. Called from click handlers only. */
function oneHourFromNow(): Date {
  return new Date(Date.now() + 60 * 60 * 1000);
}

export default function ApprovalQueuePage() {
  const [activeTab, setActiveTab] = useState<'posts' | 'replies'>('posts');
  const [posts, setPosts] = useState<QueuePost[]>([]);
  // Home keeps the queue preview and counts from when the dashboard was first
  // opened. Once the server has answered an action here, refresh that shared
  // copy so Home is already current when the person goes back to it.
  const { refreshStats, bootstrap } = useDashboardData();
  const nextAt = bootstrap?.stats.nextScheduled?.scheduledAt;
  const nextPostLabel = nextAt ? new Date(nextAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : null;
  const syncHome = () => { void refreshStats(); };
  const [accounts, setAccounts] = useState<ConnectedAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [editCaption, setEditCaption] = useState('');
  const [editHashtags, setEditHashtags] = useState('');
  const [editCta, setEditCta] = useState('');
  const [editPlatforms, setEditPlatforms] = useState<Set<string>>(new Set());
  const [editDate, setEditDate] = useState('');
  const [editTime, setEditTime] = useState('');
  const [message, setMessage] = useState('');
  const [messageTone, setMessageTone] = useState<'success' | 'warning' | 'error'>('success');
  const [loadError, setLoadError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [liveProgress, setLiveProgress] = useState<string | null>(null);
  // The post being shared right now. Its card leaves the list when Share is
  // pressed, so its progress is shown in one status line above the queue.
  const [publishing, setPublishing] = useState<{ id: string; caption: string; platform: string; phase: 'preparing' | 'sending' | 'checking' } | null>(null);
  // Share sits at the bottom of a long edit form on phones; bring the status
  // line into view so the person sees what happened to their post.
  const publishingRef = useRef<HTMLDivElement>(null);
  const publishingId = publishing?.id;
  useEffect(() => {
    if (!publishingId) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    publishingRef.current?.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
  }, [publishingId]);
  // Per-post TikTok panel state: Direct Post needs the creator's explicit
  // choices before any approve/schedule/publish action is allowed.
  const [tiktokByPost, setTiktokByPost] = useState<Record<string, TikTokPanelState>>({});
  const setTikTokState = useCallback((postId: string, state: TikTokPanelState) => {
    setTiktokByPost((prev) => (prev[postId] === state ? prev : { ...prev, [postId]: state }));
  }, []);
  // Approve several at once: the creator picks the posts, then makes one set
  // of TikTok choices for all of them in a dialog that previews every post.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchState, setBatchState] = useState<TikTokBatchState | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);

  const loadPosts = useCallback(async () => {
    setLoadError('');
    try {
      const data = await brandFetch<QueuePost[]>('/posts?status=NEEDS_APPROVAL');
      setPosts(Array.isArray(data) ? data : []);
    } catch {
      setLoadError('Your review queue could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadAccounts = useCallback(async () => {
    try {
      const data = await apiFetch<{ socialAccounts: ConnectedAccount[] }>('/oauth/accounts');
      setAccounts((data.socialAccounts || []).filter((a) => a.status === 'CONNECTED'));
    } catch {
      // Non-fatal — platform toggles just show as unavailable.
    }
  }, []);

  useEffect(() => { loadPosts(); loadAccounts(); }, [loadPosts, loadAccounts]);

  useEngineEvents((event) => {
    if (['APPROVAL_QUEUED', 'POST_APPROVED', 'POST_REJECTED', 'POST_EDITED'].includes(event.type)) {
      loadPosts();
    }
    // Live "Oyinca running…" progress while a Publish Now request is
    // in flight — these events are broadcast by the real backend publisher
    // as it actually talks to Instagram/TikTok, not a simulated timeline.
    if (event.postId === busyId && ['PUBLISH_STARTED', 'PUBLISH_UPLOADING'].includes(event.type)) {
      setLiveProgress(event.message || event.type);
      setPublishing((current) => (current && current.id === event.postId && current.phase === 'preparing' ? { ...current, phase: 'sending' } : current));
    }
  });

  // Successes clear themselves; warnings and errors stay until dismissed so they can be read.
  const flash = (msg: string, tone: 'success' | 'warning' | 'error' = 'success') => {
    setMessage(msg);
    setMessageTone(tone);
    if (tone === 'success') setTimeout(() => setMessage((current) => (current === msg ? '' : current)), 3500);
  };

  const accountFor = (platform: string) => accounts.find((a) => a.platform === platform);

  const buildTargetsPayload = () => {
    return Array.from(editPlatforms)
      .map((platform) => {
        const acc = accountFor(platform);
        return acc ? { platform, socialAccountId: acc.id } : null;
      })
      .filter((t): t is { platform: string; socialAccountId: string } => t !== null);
  };

  const parseHashtags = (raw: string): string[] => {
    return Array.from(
      new Set(
        raw
          .split(/\s+/)
          .map((h) => h.trim())
          .filter(Boolean)
          .map((h) => (h.startsWith('#') ? h : `#${h}`)),
      ),
    );
  };

  /** The TikTok account a post will publish to, if TikTok is a target. */
  const tiktokAccountFor = (post: QueuePost, editing: boolean): string | null => {
    if (editing) return editPlatforms.has('TIKTOK') ? accountFor('TIKTOK')?.id ?? null : null;
    // A post prepared before any platform was connected has no targets;
    // approval attaches the brand's connected accounts, so show TikTok's.
    if (!post.targets?.length) return accountFor('TIKTOK')?.id ?? null;
    const target = post.targets.find((t) => t.platform === 'TIKTOK');
    if (!target) return null;
    return target.socialAccountId || accountFor('TIKTOK')?.id || null;
  };

  /** Adds the creator's TikTok choices to an approve body (Direct Post only). */
  const withTikTok = (postId: string, body: Record<string, unknown>) => {
    const state = tiktokByPost[postId];
    return state?.mode === 'direct' && state.settings ? { ...body, tiktokSettings: state.settings } : body;
  };

  /** After a successful approve, keep the creator's choices for "Same as last time". */
  const rememberChoices = (post: QueuePost | undefined, editing: boolean) => {
    if (!post) return;
    const accountId = tiktokAccountFor(post, editing);
    const state = tiktokByPost[post.id];
    if (accountId && state?.mode === 'direct') rememberTikTokChoices(accountId, state.settings);
  };

  /** Non-null when TikTok settings still block the post's actions. */
  const tiktokBlock = (post: QueuePost, editing: boolean): string | null => {
    if (!tiktokAccountFor(post, editing)) return null;
    const state = tiktokByPost[post.id];
    if (!state) return 'Loading your TikTok account…';
    return state.ready ? null : state.blockReason;
  };

  /**
   * Optimistic UI: the post leaves the visible queue the instant the button
   * is clicked, not after the network round-trip resolves. Safe to do
   * unconditionally here because a genuine request-level failure (network
   * error, 500 before the DB write commits) is the only case where the post
   * is still actually NEEDS_APPROVAL server-side — that's exactly the case
   * the catch block restores the snapshot for. A successful response never
   * needs undoing since the post really did leave the queue.
   */
  const handleReject = async (id: string) => {
    const snapshot = posts;
    setPosts((prev) => prev.filter((p) => p.id !== id));
    setEditingPostId((cur) => (cur === id ? null : cur));
    setBusyId(id); setBusyAction('reject');
    try {
      await brandFetch(`/posts/${id}/reject`, { method: 'POST' });
      flash('Post rejected and removed from the queue.');
    } catch (e) {
      setPosts(snapshot);
      flash(errorText(e) || 'Couldn’t reject this post. Try again.', 'error');
    } finally {
      setBusyId(null); setBusyAction(null);
      syncHome();
    }
  };

  /** "Approve & Continue" — approves using whatever is currently stored (AI-selected time, or a previous edit), no form required. Optimistic, see handleReject's note. */
  const handleApprove = async (id: string) => {
    const snapshot = posts;
    setPosts((prev) => prev.filter((p) => p.id !== id));
    setEditingPostId((cur) => (cur === id ? null : cur));
    setBusyId(id); setBusyAction('approve');
    showIsland({ id: `approve:${id}`, kind: 'progress', title: 'Approving' });
    try {
      await brandFetch(`/posts/${id}/approve`, { method: 'POST', body: JSON.stringify(withTikTok(id, {})) });
      rememberChoices(snapshot.find((p) => p.id === id), false);
      showIsland({ id: `approve:${id}`, kind: 'success', title: 'Approved' });
      capture('post_approved', { via: 'approve' });
      flash('Post approved and scheduled.');
    } catch (e) {
      showIsland({ id: `approve:${id}`, kind: 'error', title: 'Couldn’t approve', detail: 'Nothing changed.', ttl: 8000 });
      setPosts(snapshot);
      flash(errorText(e) || 'Couldn’t approve this post. Try again.', 'error');
    } finally {
      setBusyId(null); setBusyAction(null);
      syncHome();
    }
  };

  const startEdit = (post: QueuePost) => {
    setEditingPostId(post.id);
    setEditCaption(post.caption);
    setEditHashtags(post.hashtags?.join(' ') || '');
    setEditCta(post.ctaText || '');
    setEditPlatforms(new Set((post.targets || []).map((t) => t.platform)));
    const base = post.scheduledAt ? new Date(post.scheduledAt) : oneHourFromNow();
    setEditDate(toDateInputValue(base));
    setEditTime(toTimeInputValue(base));
  };

  const cancelEdit = () => setEditingPostId(null);

  const togglePlatform = (platform: string) => {
    setEditPlatforms((prev) => {
      const next = new Set(prev);
      if (next.has(platform)) next.delete(platform);
      else next.add(platform);
      return next;
    });
  };

  const buildEditBody = () => ({
    caption: editCaption,
    hashtags: parseHashtags(editHashtags),
    ctaText: editCta.trim() || null,
    scheduledAt: combineDateTime(editDate, editTime),
    targets: buildTargetsPayload(),
  });

  /** Saves the edited fields without approving — post stays in the queue. */
  const handleSaveChanges = async (id: string) => {
    setBusyId(id); setBusyAction('save');
    try {
      const updated = await brandFetch<QueuePost>(`/posts/${id}`, { method: 'PATCH', body: JSON.stringify(buildEditBody()) });
      setPosts((prev) => prev.map((p) => (p.id === id ? { ...p, ...updated } : p)));
      flash('Changes saved.');
    } catch (e) {
      flash(errorText(e) || 'Couldn’t save your changes. Try again.', 'error');
    } finally {
      setBusyId(null); setBusyAction(null);
      syncHome();
    }
  };

  /** Saves the edited fields and schedules the post for the chosen date/time. Optimistic, see handleReject's note. */
  const handleSchedule = async (id: string) => {
    const snapshot = posts;
    setPosts((prev) => prev.filter((p) => p.id !== id));
    setEditingPostId((cur) => (cur === id ? null : cur));
    setBusyId(id); setBusyAction('schedule');
    showIsland({ id: `approve:${id}`, kind: 'progress', title: 'Scheduling' });
    try {
      await brandFetch(`/posts/${id}/approve`, { method: 'POST', body: JSON.stringify(withTikTok(id, buildEditBody())) });
      rememberChoices(snapshot.find((p) => p.id === id), true);
      showIsland({ id: `approve:${id}`, kind: 'success', title: 'Scheduled' });
      capture('post_approved', { via: 'schedule' });
      flash('Post scheduled.');
    } catch (e) {
      showIsland({ id: `approve:${id}`, kind: 'error', title: 'Couldn’t schedule', detail: 'Nothing changed.', ttl: 8000 });
      setPosts(snapshot);
      flash(errorText(e) || 'Couldn’t schedule this post. Try again.', 'error');
    } finally {
      setBusyId(null); setBusyAction(null);
      syncHome();
    }
  };

  /**
   * Saves the edited fields and publishes immediately instead of waiting
   * for the scheduled time. The post leaves the visible queue the instant
   * this is clicked (optimistic — see handleReject's note; still valid here
   * since /approve moves the post out of NEEDS_APPROVAL server-side before
   * the platform API call even starts, win or lose). The request itself
   * still genuinely awaits the real Instagram/TikTok API calls on the
   * backend (fixed a prior bug where the request returned before publishing
   * had genuinely completed, so the UI could claim success on a post that
   * was never actually posted) — that can legitimately take up to ~30-40s
   * for video, but the queue and the rest of the dashboard no longer wait
   * on it: the "Oyinca running…" status below updates live from real
   * backend events as they happen, and every other page (Scheduled,
   * Published, Analytics) now hears about the outcome over the same
   * Supabase Realtime-backed SSE stream in real time regardless of how long
   * this one request takes.
   */
  /** After an unclear Share, find out from the server whether the post left the queue. */
  const settleUncertainPublish = async (id: string, snapshot: QueuePost[]) => {
    try {
      const fresh = await brandFetch<QueuePost[]>('/posts?status=NEEDS_APPROVAL');
      const stillWaiting = Array.isArray(fresh) && fresh.some((p) => p.id === id);
      if (Array.isArray(fresh)) setPosts(fresh);
      if (stillWaiting) {
        flash('It didn’t send. Nothing was posted, so you can share it again.', 'error');
      } else {
        flash('The connection dropped, but Oyinca had already started publishing this post. It won’t be sent twice. See Scheduled for its status.', 'warning');
      }
    } catch {
      // Still can't reach the server: keep Share hidden for this post rather
      // than risk a duplicate; the queue reloads from the server next time.
      setPosts(snapshot.filter((p) => p.id !== id));
      flash('Couldn’t confirm whether this post was sent. Check your connection, then refresh before sharing it again.', 'warning');
    }
  };

  const handlePublishNow = async (id: string) => {
    const snapshot = posts;
    setPosts((prev) => prev.filter((p) => p.id !== id));
    setEditingPostId((cur) => (cur === id ? null : cur));
    setBusyId(id); setBusyAction('publish');
    setLiveProgress(null);
    const sharing = snapshot.find((p) => p.id === id);
    const sharingPlatform = sharing?.targets?.some((t) => t.platform !== 'TIKTOK') && !sharing?.targets?.some((t) => t.platform === 'TIKTOK')
      ? platformLabel(sharing.targets[0].platform)
      : 'TikTok';
    setPublishing({ id, caption: sharing?.caption || '', platform: sharingPlatform, phase: 'preparing' });
    showIsland({ id: `publish:${id}`, kind: 'progress', title: `Posting to ${sharingPlatform}` });
    try {
      const result = await brandFetch<{ status: string; publishErrors?: { platform: string; error: string }[] }>(
        `/posts/${id}/approve`,
        { method: 'POST', body: JSON.stringify(withTikTok(id, { ...buildEditBody(), publishNow: true })) },
      );

      rememberChoices(snapshot.find((p) => p.id === id), true);
      // The real outcome, not the click: PUBLISHED, FAILED, or a TikTok handoff still in progress.
      capture('post_approved', { via: 'publish_now' });
      capture('publish_result', { status: result.status, inbox: tiktokByPost[id]?.mode === 'inbox' });
      const reasons = (result.publishErrors || []).map((e) => `${e.platform}: ${e.error}`).join(' · ');
      showIsland(result.status === 'PUBLISHED'
        ? { id: `publish:${id}`, kind: 'success', title: 'Posted to TikTok' }
        : result.status === 'FAILED'
          ? { id: `publish:${id}`, kind: 'error', title: 'Didn’t publish', detail: 'See why on this page.', ttl: 12000 }
          : { id: `publish:${id}`, kind: 'info', title: 'Not posted yet', detail: 'See the message on this page.' });
      if (result.status === 'PUBLISHED') {
        flash('Published. It’s live on TikTok.');
      } else if (result.status === 'FAILED') {
        // Every target exhausted its retries — a real, terminal failure.
        flash(`Publishing failed. ${reasons || 'Check your TikTok connection on the Accounts page and try again.'}`, 'error');
      } else if (reasons) {
        // Hit a retriable error on this attempt (e.g. a transient platform
        // timeout) — the backend already reverted it to SCHEDULED and will
        // retry automatically on the next publish pass, this is not a fake
        // success message.
        flash(`Oyinca will retry this post on its next run. ${reasons}`, 'warning');
      } else if (tiktokByPost[id]?.mode === 'inbox') {
        flash('Sent to your TikTok inbox. Open the notification in TikTok to finish posting.');
      } else {
        flash('Sent to TikTok. It can take a few minutes to go live.');
      }
    } catch (e) {
      showIsland({ id: `publish:${id}`, kind: 'error', title: 'Couldn’t post', detail: 'See the message on this page.', ttl: 12000 });
      const status = errorStatus(e);
      if (status !== undefined && status < 500) {
        // A clear refusal (validation, plan limit, conflict): nothing was sent.
        setPosts(snapshot);
        flash(errorText(e) || 'Couldn’t publish this post. Try again.', 'error');
      } else {
        // Connection lost or the server timed out: the post may already have
        // gone out. Ask the server before offering Share again, so an unclear
        // result never turns into a second post.
        setPublishing((current) => (current ? { ...current, phase: 'checking' } : current));
        await settleUncertainPublish(id, snapshot);
      }
    } finally {
      setBusyId(null); setBusyAction(null); setLiveProgress(null); setPublishing(null);
      syncHome();
    }
  };

  const mediaOf = (post: QueuePost) =>
    [...(post.media || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((m) => ({ url: m.asset.blobUrl, mimeType: m.asset.mimeType }));
  const captionOf = (post: QueuePost) => post.caption + (post.hashtags?.length ? `\n\n${post.hashtags.join(' ')}` : '');

  // Only posts still in the queue count as selected.
  const selectedPosts = posts.filter((p) => selected.has(p.id));
  const batchTikTokPosts = selectedPosts.filter((p) => tiktokAccountFor(p, false));
  const batchAccounts = Array.from(new Set(batchTikTokPosts.map((p) => tiktokAccountFor(p, false)!)));
  const batchAccountId = batchAccounts.length === 1 ? batchAccounts[0] : null;
  const batchBlock = batchAccounts.length > 1
    ? 'These posts go to different TikTok accounts. Approve one account at a time.'
    : batchAccountId && !batchState?.ready ? (batchState?.blockReason || 'Loading your TikTok account…') : null;

  const toggleSelected = (id: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  /**
   * Approves the selected posts one after another with the choices made in
   * the dialog. Each card leaves the queue only when its own approve call
   * succeeds; the bar counts real completed calls. Failures stay in the queue.
   */
  const handleBatchApprove = async () => {
    const batch = selectedPosts;
    const settingsByPost = batchState?.mode === 'direct' ? batchState.settingsByPost : null;
    setBatchOpen(false);
    setBatchProgress({ done: 0, total: batch.length });
    const failures: string[] = [];
    let approved = 0;
    for (const post of batch) {
      const settings = settingsByPost?.[post.id];
      try {
        const approve = () => brandFetch(`/posts/${post.id}/approve`, { method: 'POST', body: JSON.stringify(settings ? { tiktokSettings: settings } : {}) });
        try {
          await approve();
        } catch (first: unknown) {
          // TikTok rate-limits account lookups; one pause and retry clears a brief limit.
          if (!(first instanceof Error) || !/TikTok account details/i.test(first.message)) throw first;
          await new Promise((r) => setTimeout(r, 5000));
          await approve();
        }
        approved += 1;
        setPosts((prev) => prev.filter((p) => p.id !== post.id));
      } catch (e: unknown) {
        failures.push(e instanceof Error && e.message ? e.message : 'Couldn’t approve this post. Try again.');
      }
      setBatchProgress({ done: approved + failures.length, total: batch.length });
      showIsland({ id: 'approve:batch', kind: 'progress', title: 'Approving', progress: ((approved + failures.length) / batch.length) * 100 });
    }
    showIsland(failures.length
      ? { id: 'approve:batch', kind: 'error', title: `${approved} of ${batch.length} approved`, detail: 'See what needs fixing.', ttl: 8000 }
      : { id: 'approve:batch', kind: 'success', title: `${approved} approved` });
    if (batchAccountId && settingsByPost && approved) rememberTikTokChoices(batchAccountId, Object.values(settingsByPost)[0]);
    setBatchProgress(null);
    setSelected(new Set());
    syncHome();
    flash(failures.length
      ? `Approved ${approved} of ${batch.length}. ${failures[0]}`
      : `${approved} ${approved === 1 ? 'post' : 'posts'} approved and scheduled.`,
      failures.length ? 'warning' : 'success');
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-[calc(var(--kayo-fab-clearance,5rem)+1rem)]">
      <SectionHeader
        title="Review"
        subtitle="Read each post, then approve it."
      />

      <AnimatePresence>
      {publishing && (
        <motion.div key="publishing" ref={publishingRef} {...notice} role="status" aria-live="polite" className="exec-card p-3.5 flex items-center gap-3 scroll-mt-24">
          <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" style={{ color: 'var(--accent-warm)' }} />
          <div className="min-w-0">
            <p className="text-body-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              {publishing.phase === 'checking'
                ? 'Checking whether it was sent…'
                : publishing.phase === 'sending'
                  ? `Publishing to ${publishing.platform}…`
                  : 'Preparing post…'}
            </p>
            <p className="text-caption line-clamp-1" style={{ color: 'var(--text-muted)' }}>
              {publishing.phase === 'sending' && liveProgress ? liveProgress : publishing.caption || 'Your post'}
            </p>
          </div>
        </motion.div>
      )}
      {message && (
        <motion.div key="notice" role="status" {...notice} className="p-3.5 rounded-[var(--radius-lg)] border text-xs font-semibold flex justify-between items-center" style={{ backgroundColor: `var(--accent-${messageTone}-subtle)`, borderColor: `var(--accent-${messageTone})`, color: `var(--accent-${messageTone})` }}>
          <span role={messageTone === 'error' ? 'alert' : undefined}>{message}</span>
          <button type="button" aria-label="Dismiss message" onClick={() => setMessage('')} className="touch-target -my-2 -mr-2 inline-flex items-center justify-center hover:opacity-70"><X className="h-4 w-4" aria-hidden="true" /></button>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Comment replies arrive only from Instagram webhooks, and approving one does not
          send it yet; the tab stays hidden while Instagram is off (V1 is TikTok-first). */}
      {INSTAGRAM_ENABLED && (
      <div className="flex flex-wrap items-center gap-2 border-b pb-3" style={{ borderColor: 'var(--card-border)' }}>
        <button
          aria-pressed={activeTab === 'posts'}
          onClick={() => setActiveTab('posts')}
          className="px-3 border-b-2 text-xs font-semibold transition-colors flex items-center space-x-2 touch-target"
          style={activeTab === 'posts'
            ? { color: 'var(--text-primary)', borderColor: 'var(--action-secondary)' }
            : { color: 'var(--text-muted)', borderColor: 'transparent' }}
        >
          <Send className="h-3.5 w-3.5" />
          <span>Posts ({posts.length})</span>
        </button>

        <button
          aria-pressed={activeTab === 'replies'}
          onClick={() => setActiveTab('replies')}
          className="px-3 border-b-2 text-xs font-semibold transition-colors flex items-center space-x-2 touch-target"
          style={activeTab === 'replies'
            ? { color: 'var(--text-primary)', borderColor: 'var(--action-secondary)' }
            : { color: 'var(--text-muted)', borderColor: 'transparent' }}
        >
          <Gem className="h-3.5 w-3.5" />
          <span>Comment replies</span>
        </button>
      </div>
      )}

      {INSTAGRAM_ENABLED && activeTab === 'replies' ? (
        <PendingRepliesList />
      ) : loadError ? (
        <RetryPanel message={loadError} onRetry={() => { setLoading(true); void loadPosts(); }} label="Retry queue" />
      ) : loading ? (
        <LoadingStatus label="Loading posts to review…"><SkeletonPostCards count={2} /></LoadingStatus>
      ) : (
        <div className="space-y-4">
          {posts.length === 0 ? (
            <div className="exec-card p-12">
              <EmptyState
                icon={<CheckCircle2 className="h-6 w-6" />}
                title="All caught up"
                description={nextPostLabel
                  ? `Nothing needs your OK. Your next post goes out ${nextPostLabel}. Upload another video and Oyinca prepares a draft here.`
                  : 'Upload a video or photo and Oyinca prepares a draft here for you to review.'}
              />
            </div>
          ) : (
            // Approve/reject remove a card optimistically; it slides out and the rest close the gap.
            // initial={false}: cards are simply there at first paint. A failed call restores the card.
            <>
            {posts.length > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{posts.length} posts waiting for you</p>
                  {/* The fast path: choose TikTok settings once for many posts (TikTok requires
                      a person to choose them; nothing is pre-filled). */}
                  <p className="text-caption" style={{ color: 'var(--text-muted)' }}>Approve them together: select, choose TikTok settings once, done.</p>
                </div>
                <button
                  type="button"
                  className="tt-chip"
                  disabled={!!batchProgress}
                  onClick={() => setSelected(selectedPosts.length === posts.length ? new Set() : new Set(posts.map((p) => p.id)))}
                >
                  <ListChecks className="h-4 w-4" aria-hidden />
                  {selectedPosts.length === posts.length ? 'Clear selection' : 'Select all to approve'}
                </button>
              </div>
            )}
            <AnimatePresence initial={false}>
            {posts.map((post) => {
              const platform = post.targets?.[0]?.platform || 'TIKTOK';
              const scheduledLabel = post.scheduledAt
                ? new Date(post.scheduledAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
                : 'Suggested time';
              const isEditing = editingPostId === post.id;
              const isBusy = busyId === post.id;
              const tiktokAccountId = tiktokAccountFor(post, isEditing);
              const blockedReason = tiktokBlock(post, isEditing);
              const tiktokCaption = isEditing
                ? editCaption + (parseHashtags(editHashtags).length ? `\n\n${parseHashtags(editHashtags).join(' ')}` : '')
                : post.caption + (post.hashtags?.length ? `\n\n${post.hashtags.join(' ')}` : '');
              const tiktokPanel = tiktokAccountId ? (
                <TikTokPostSettings
                  key={`${post.id}-${tiktokAccountId}`}
                  accountId={tiktokAccountId}
                  media={[...(post.media || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((m) => ({ url: m.asset.blobUrl, mimeType: m.asset.mimeType }))}
                  caption={tiktokCaption}
                  onChange={(state) => setTikTokState(post.id, state)}
                  onEditCaption={isEditing ? undefined : () => startEdit(post)}
                />
              ) : null;

              return (
                <motion.div
                  key={post.id}
                  layout="position"
                  exit={listItemExit.exit}
                  className="exec-card p-5 space-y-4"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2.5">
                      {posts.length > 1 && !isEditing && (
                        <label className="touch-target -ml-2 inline-flex items-center justify-center cursor-pointer" title="Select for Approve all">
                          <input
                            type="checkbox"
                            className="h-[18px] w-[18px] accent-[var(--accent-primary)]"
                            checked={selected.has(post.id)}
                            disabled={!!batchProgress}
                            onChange={() => toggleSelected(post.id)}
                            aria-label={`Select post: ${post.caption.slice(0, 60) || 'untitled'}`}
                          />
                        </label>
                      )}
                      <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold border" style={{ background: 'var(--surface-recessed)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}>
                        <Video className="h-3.5 w-3.5" aria-hidden />
                        <span>{platformLabel(platform)}</span>
                      </span>

                      <span className="text-xs font-semibold flex items-center space-x-1" style={{ color: 'var(--text-secondary)' }}>
                        <Calendar className="h-3 w-3" />
                        <span>Planned for {scheduledLabel}</span>
                      </span>
                    </div>

                    <div className="flex items-center space-x-2">
                      {!isEditing && (
                        <button
                          onClick={() => startEdit(post)}
                          className="touch-target inline-flex items-center gap-1.5 px-3 rounded-[var(--radius-md)] border text-xs font-semibold transition-colors hover:border-[var(--border-interactive)]"
                          style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}
                          aria-label="Edit post"
                        >
                          <Edit3 className="h-3.5 w-3.5" aria-hidden />
                          <span>Edit</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {post.scheduleReason && !isEditing && (
                    <p className="text-xs flex items-start gap-1.5 -mt-1" style={{ color: 'var(--text-secondary)' }}>
                      <TrendingUp className="h-3.5 w-3.5 shrink-0 mt-px" style={{ color: 'var(--accent-success)' }} aria-hidden />
                      <span>{post.scheduleReason}</span>
                    </p>
                  )}
                  {post.experimentNote && !isEditing && (
                    <p className="text-xs flex items-start gap-1.5 -mt-1" style={{ color: 'var(--text-secondary)' }}>
                      <FlaskConical className="h-3.5 w-3.5 shrink-0 mt-px" style={{ color: 'var(--accent-primary)' }} aria-hidden />
                      <span>{post.experimentNote}</span>
                    </p>
                  )}

                  {/* Media preview — shows every item (photo or video, any
                      mix) in the order the composer/AI pipeline arranged
                      them, so a carousel post is visibly distinct from a
                      single-media one right in the queue, not just a
                      caption with no way to tell how many items (or which
                      platform-specific derivative) will actually publish. */}
                  {post.media && post.media.length > 0 && (
                    <div className="flex items-center gap-2 overflow-x-auto pb-1">
                      {[...post.media]
                        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
                        .map((m, i) =>
                          m.asset.blobUrl ? (
                            m.asset.mimeType?.startsWith('video') ? (
                              <video key={i} src={m.asset.blobUrl} muted preload="metadata" className="h-32 w-[72px] rounded-[var(--radius-md)] object-cover border shrink-0" style={{ borderColor: 'var(--card-border)' }} />
                            ) : (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img key={i} src={m.asset.blobUrl} alt={`Image ${i + 1}`} className="h-32 w-[72px] rounded-[var(--radius-md)] object-cover border shrink-0" style={{ borderColor: 'var(--card-border)' }} />
                            )
                          ) : null,
                        )}
                      {post.postType === 'CAROUSEL' && (
                        <span className="text-[11px] font-bold px-2 py-1 rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20 shrink-0">
                          Carousel · {post.media.length} items
                        </span>
                      )}
                    </div>
                  )}

                  {/* Same tree position in view and edit mode, so the
                      creator's TikTok choices survive opening the editor. */}
                  {tiktokPanel}
                  {isEditing ? (
                    <div className="space-y-4 pt-2">
                      <div className="space-y-1.5">
                        <label className="block text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Caption</label>
                        <textarea
                          rows={4}
                          aria-label="Caption" value={editCaption}
                          onChange={(e) => setEditCaption(e.target.value)}
                          className="w-full rounded-xl p-3 text-xs border outline-none focus:border-blue-500/50 transition"
                          style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                          <label className="block text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Hashtags</label>
                          <input
                            type="text"
                            aria-label="Hashtags" value={editHashtags}
                            onChange={(e) => setEditHashtags(e.target.value)}
                            placeholder="#oyinca #contentcreator"
                            className="w-full rounded-xl p-2.5 text-xs font-mono border outline-none focus:border-blue-500/50 transition"
                            style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Call to action</label>
                          <input
                            type="text"
                            aria-label="Call to action" value={editCta}
                            onChange={(e) => setEditCta(e.target.value)}
                            placeholder="Link in bio"
                            className="w-full rounded-xl p-2.5 text-xs border outline-none focus:border-blue-500/50 transition"
                            style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Post to</label>
                        <div className="flex items-center gap-2">
                          {EDITABLE_PLATFORMS.map(({ platform: p, label, icon: Icon }) => {
                            const connected = !!accountFor(p);
                            const selected = editPlatforms.has(p);
                            return (
                              <button
                                key={p}
                                type="button"
                                disabled={!connected}
                                onClick={() => togglePlatform(p)}
                                title={connected ? undefined : `Connect ${label} on the Accounts page first`}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold border flex items-center space-x-1.5 transition disabled:opacity-40 disabled:cursor-not-allowed ${
                                  selected ? 'bg-blue-500/15 text-blue-400 border-blue-500/40' : ''
                                }`}
                                style={!selected ? { backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)', color: 'var(--text-secondary)' } : undefined}
                              >
                                <Icon className="h-3.5 w-3.5" />
                                <span>{label}</span>
                                {!connected && <span className="text-[11px] opacity-70">(not connected)</span>}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                          <label className="block text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Date</label>
                          <input
                            type="date"
                            aria-label="Publish date" value={editDate}
                            onChange={(e) => setEditDate(e.target.value)}
                            className="w-full rounded-xl p-2.5 text-xs border outline-none focus:border-blue-500/50 transition touch-target"
                            style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Time</label>
                          <input
                            type="time"
                            aria-label="Publish time" value={editTime}
                            onChange={(e) => setEditTime(e.target.value)}
                            className="w-full rounded-xl p-2.5 text-xs border outline-none focus:border-blue-500/50 transition touch-target"
                            style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap justify-end gap-2 pt-1">
                        <button
                          onClick={cancelEdit}
                          disabled={isBusy}
                          className="px-3 py-2 rounded-lg text-xs font-bold border disabled:opacity-50"
                          style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)', color: 'var(--text-secondary)' }}
                        >
                          Cancel
                        </button>
                        <button
                          onClick={() => handleSaveChanges(post.id)}
                          disabled={isBusy}
                          className="px-3 py-2 rounded-lg text-xs font-bold border flex items-center space-x-1.5 disabled:opacity-50"
                          style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}
                        >
                          {isBusy && busyAction === 'save' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                          <span>{isBusy && busyAction === 'save' ? 'Saving…' : 'Save changes'}</span>
                        </button>
                        <button
                          onClick={() => handleSchedule(post.id)}
                          disabled={isBusy || !!blockedReason}
                          title={blockedReason || undefined}
                          className="px-3 py-2 rounded-lg text-xs font-bold text-blue-600 dark:text-blue-400 border border-blue-500/30 bg-blue-500/10 hover:bg-blue-500/20 flex items-center space-x-1.5 transition disabled:opacity-50"
                        >
                          {isBusy && busyAction === 'schedule' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Calendar className="h-3.5 w-3.5" />}
                          <span>{isBusy && busyAction === 'schedule' ? 'Scheduling…' : 'Schedule'}</span>
                        </button>
                        <button
                          onClick={() => handlePublishNow(post.id)}
                          disabled={isBusy || !!blockedReason}
                          title={blockedReason || undefined}
                          className="px-4 py-2 rounded-xl text-xs font-bold bg-[var(--accent-success)] hover:bg-[var(--accent-success)]/90 text-white transition flex items-center space-x-1.5 shadow-md btn-emerald-cta disabled:opacity-50"
                        >
                          {isBusy && busyAction === 'publish' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
                          <span>{isBusy && busyAction === 'publish' ? 'Sharing…' : 'Share'}</span>
                        </button>
                      </div>

                      {/* Real progress from the backend as it actually talks to
                          Instagram/TikTok — driven by PUBLISH_STARTED /
                          PUBLISH_UPLOADING SSE events, not a fake timer. */}
                      {blockedReason && tiktokByPost[post.id]?.mode === 'direct' && (
                        <p className="text-xs text-right" style={{ color: 'var(--text-muted)' }}>{blockedReason}</p>
                      )}

                    </div>
                  ) : tiktokByPost[post.id]?.mode === 'direct' && tiktokAccountId ? (
                    // The TikTok panel above already previews the exact caption.
                    post.ctaText ? <p className="text-xs font-semibold text-blue-500">{post.ctaText}</p> : null
                  ) : (
                    <>
                      <p className="text-xs leading-relaxed whitespace-pre-line" style={{ color: 'var(--text-primary)' }}>
                        {post.caption}
                      </p>
                      {post.ctaText && (
                        <p className="text-xs font-semibold text-blue-500">{post.ctaText}</p>
                      )}
                      {post.hashtags?.length > 0 && (
                        <p className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
                          {post.hashtags.join(' ')}
                        </p>
                      )}
                    </>
                  )}

                  {/* Actions */}
                  {!isEditing && (
                    <div className="flex flex-wrap items-center justify-end gap-3 pt-4 border-t" style={{ borderColor: 'var(--card-border)' }}>
                      {blockedReason && tiktokByPost[post.id]?.mode === 'direct' && (
                        <p className="text-xs mr-auto" style={{ color: 'var(--text-muted)' }}>{blockedReason}</p>
                      )}
                      <button
                        onClick={() => handleReject(post.id)}
                        disabled={isBusy}
                        className="touch-target px-4 rounded-[var(--radius-md)] text-xs font-semibold border transition flex items-center space-x-1.5 disabled:opacity-50"
                        style={{ color: 'var(--accent-error)', borderColor: 'var(--accent-error)', backgroundColor: 'var(--accent-error-subtle)' }}
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Reject</span>
                      </button>

                      <button
                        onClick={() => handleApprove(post.id)}
                        disabled={isBusy || !!blockedReason}
                        title={blockedReason || undefined}
                        className="touch-target px-5 rounded-[var(--radius-md)] text-xs font-semibold text-white transition flex items-center space-x-1.5 btn-emerald-cta disabled:opacity-50"
                      >
                        {isBusy && busyAction === 'approve' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                        <span>{isBusy && busyAction === 'approve' ? 'Approving…' : 'Approve'}</span>
                      </button>
                    </div>
                  )}
                </motion.div>
              );
            })}
            </AnimatePresence>

            {/* Approve all: appears once something is selected */}
            <AnimatePresence>
            {(selectedPosts.length > 0 || batchProgress) && (
              <motion.div
                key="batch-bar"
                {...notice}
                className="sticky z-20 exec-card px-4 py-3 flex flex-wrap items-center gap-3"
                style={{ bottom: 'var(--kayo-fab-clearance, 1rem)' }}
                role="region"
                aria-label="Approve selected posts"
              >
                {batchProgress ? (
                  <p role="status" className="text-sm font-semibold flex items-center gap-2 mr-auto" style={{ color: 'var(--text-primary)' }}>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    Approving {Math.min(batchProgress.done + 1, batchProgress.total)} of {batchProgress.total}…
                  </p>
                ) : (
                  <>
                    <p className="text-sm font-semibold mr-auto" style={{ color: 'var(--text-primary)' }}>{selectedPosts.length} selected</p>
                    <button type="button" className="tt-chip tt-chip-quiet" onClick={() => setSelected(new Set())}>Clear</button>
                    <button
                      type="button"
                      onClick={() => { setBatchState(null); setBatchOpen(true); }}
                      className="touch-target px-5 rounded-[var(--radius-md)] text-sm font-semibold text-white transition flex items-center gap-1.5 btn-emerald-cta"
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden />
                      Approve {selectedPosts.length}
                    </button>
                  </>
                )}
              </motion.div>
            )}
            </AnimatePresence>
            </>
          )}
        </div>
      )}

      <Modal open={batchOpen} onClose={() => setBatchOpen(false)} title={`Approve ${selectedPosts.length} ${selectedPosts.length === 1 ? 'post' : 'posts'}`} maxWidth="640px">
        <div className="space-y-4">
          {batchAccounts.length > 1 ? (
            <p role="alert" className="text-sm" style={{ color: 'var(--accent-warning)' }}>{batchBlock}</p>
          ) : batchAccountId ? (
            <TikTokBatchSettings
              key={`${batchAccountId}-${selectedPosts.map((p) => p.id).join(',')}`}
              accountId={batchAccountId}
              items={batchTikTokPosts.map((p) => ({ id: p.id, media: mediaOf(p), caption: captionOf(p) }))}
              onChange={setBatchState}
            />
          ) : (
            <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>Each post is scheduled for its suggested time.</p>
          )}
          {batchAccountId && batchTikTokPosts.length < selectedPosts.length && (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {selectedPosts.length - batchTikTokPosts.length} of these {selectedPosts.length === 1 ? 'is' : 'are'} not going to TikTok and will be approved as prepared.
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-3 pt-3 border-t" style={{ borderColor: 'var(--card-border)' }}>
            {batchBlock && batchAccounts.length <= 1 && batchState?.mode === 'direct' && (
              <p className="text-xs mr-auto" style={{ color: 'var(--text-muted)' }}>{batchBlock}</p>
            )}
            <button type="button" className="btn-secondary touch-target px-4 rounded-[var(--radius-md)] text-sm" onClick={() => setBatchOpen(false)}>Cancel</button>
            <button
              type="button"
              onClick={handleBatchApprove}
              disabled={!!batchBlock || selectedPosts.length === 0}
              title={batchBlock || undefined}
              className="touch-target px-5 rounded-[var(--radius-md)] text-sm font-semibold text-white transition flex items-center gap-1.5 btn-emerald-cta disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden />
              Approve all {selectedPosts.length}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
