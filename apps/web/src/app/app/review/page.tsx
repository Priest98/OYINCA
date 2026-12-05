"use client";

import KayoArt from '@/components/kayo/KayoArt';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Check, Loader2, Pencil, Trash2 } from 'lucide-react';
import { apiFetch, brandFetch } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { capture } from '@/lib/posthog';
import { platformLabel } from '@/lib/platform';
import { useDashboardData } from '@/lib/DashboardDataContext';
import { clearIsland, showIsland } from '@/lib/island';
import TikTokPostSettings, { rememberTikTokChoices, type TikTokPanelState } from '@/components/tiktok/TikTokPostSettings';
import { MobilePost, PostMedia, TopBar, useNotice, when } from '@/components/mobile/parts';

interface Account { id: string; platform: string; handle: string; status: string }

const parseTags = (s: string) => s.split(/[\s,]+/).map((t) => t.trim()).filter(Boolean).map((t) => (t.startsWith('#') ? t : `#${t}`));

/**
 * One post, product-page style: the media large, the caption, TikTok's own
 * choices (the same panel and rules as the website), and a sticky Approve bar.
 */
function Review() {
  const router = useRouter();
  const id = useSearchParams().get('id') || '';
  const { refreshStats } = useDashboardData();
  const [post, setPost] = useState<MobilePost | null | undefined>(undefined);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [tiktok, setTikTok] = useState<TikTokPanelState | null>(null);
  const [editing, setEditing] = useState(false);
  const [caption, setCaption] = useState('');
  const [tags, setTags] = useState('');
  const [busy, setBusy] = useState<'approve' | 'reject' | 'save' | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const { show, node } = useNotice();

  const load = useCallback(async () => {
    try {
      const [list, acc] = await Promise.all([
        brandFetch<MobilePost[]>('/posts?status=NEEDS_APPROVAL'),
        apiFetch<{ socialAccounts: Account[] }>('/oauth/accounts').catch(() => ({ socialAccounts: [] })),
      ]);
      const found = (Array.isArray(list) ? list : []).find((p) => p.id === id) || null;
      setPost(found); setAccounts(acc.socialAccounts || []);
      if (found) { setCaption(found.caption || ''); setTags((found.hashtags || []).join(' ')); }
    } catch (e) { show(errorText(e) || 'Couldn’t load.', 'err'); setPost(null); }
  }, [id, show]);
  useEffect(() => { void load(); }, [load]);

  /** Same rule as the website: TikTok target's account, or the brand's connected TikTok. */
  const tiktokAccountId = useMemo(() => {
    if (!post) return null;
    const fallback = accounts.find((a) => a.platform === 'TIKTOK')?.id ?? null;
    if (!post.targets?.length) return fallback;
    const t = post.targets.find((x) => x.platform === 'TIKTOK');
    return t ? (t.socialAccountId || fallback) : null;
  }, [post, accounts]);

  const fullCaption = `${editing ? caption : post?.caption || ''}${(editing ? parseTags(tags) : post?.hashtags || []).length ? `\n\n${(editing ? parseTags(tags) : post?.hashtags || []).join(' ')}` : ''}`;
  const blocked = tiktokAccountId ? (!tiktok ? 'Loading TikTok…' : tiktok.ready ? null : tiktok.blockReason) : null;

  const done = (msg: string) => { void refreshStats(); router.replace(`/app/queue?done=${encodeURIComponent(msg)}`); };

  const approve = async () => {
    if (!post || blocked) return;
    setBusy('approve');
    try {
      const body: Record<string, unknown> = editing ? { caption, hashtags: parseTags(tags) } : {};
      if (tiktok?.mode === 'direct' && tiktok.settings) body.tiktokSettings = tiktok.settings;
      showIsland({ id: `approved:${post.id}`, kind: 'progress', title: 'Approving' });
      await brandFetch(`/posts/${post.id}/approve`, { method: 'POST', body: JSON.stringify(body) });
      if (tiktokAccountId && tiktok?.mode === 'direct') rememberTikTokChoices(tiktokAccountId, tiktok.settings);
      capture('post_approved', { via: 'app' });
      // The island confirms it (with a drawn check) on the next screen.
      showIsland({ id: `approved:${post.id}`, kind: 'success', title: 'Approved', detail: post.scheduledAt ? `It posts ${/^(Today|Tomorrow)/.test(when(post.scheduledAt)) ? when(post.scheduledAt).replace(/^T/, 't') : `on ${when(post.scheduledAt)}`}.` : 'Posts at the best time.', href: '/app/calendar', actionLabel: 'Calendar', ttl: 4500 });
      void refreshStats(); router.replace('/app/queue');
    } catch (e) { clearIsland(`approved:${post.id}`); show(errorText(e) || 'Couldn’t approve. Try again.', 'err'); setBusy(null); }
  };

  const reject = async () => {
    if (!post) return;
    setConfirmRemove(false); setBusy('reject');
    try { await brandFetch(`/posts/${post.id}/reject`, { method: 'POST' }); done('Removed.'); }
    catch (e) { show(errorText(e) || 'Couldn’t remove. Try again.', 'err'); setBusy(null); }
  };

  const save = async () => {
    if (!post) return;
    setBusy('save');
    try {
      const updated = await brandFetch<MobilePost>(`/posts/${post.id}`, { method: 'PATCH', body: JSON.stringify({ caption, hashtags: parseTags(tags) }) });
      setPost({ ...post, ...updated, caption, hashtags: parseTags(tags) }); setEditing(false); show('Saved.');
    } catch (e) { show(errorText(e) || 'Couldn’t save. Try again.', 'err'); }
    finally { setBusy(null); }
  };

  if (post === undefined) return <main className="m-screen no-nav"><TopBar back="/app/queue" title="Review" /><div className="m-skel mt-4" style={{ aspectRatio: '4/5' }} /></main>;
  if (post === null) return (
    <main className="m-screen no-nav"><TopBar back="/app/queue" title="Review" />
      <div className="m-empty mt-6"><KayoArt pose="success" className="mx-auto mb-3 h-28 w-28" /><h2 className="m-h3">Already handled</h2><p className="m-sub mt-1">It was approved or removed.</p><button type="button" className="m-btn mt-5" onClick={() => router.replace('/app/queue')}>Back to review</button></div>
      {node}
    </main>
  );

  const media = [...(post.media || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((m) => ({ url: m.asset.blobUrl, mimeType: m.asset.mimeType }));

  return (
    <main className="m-screen no-nav" style={{ paddingBottom: 'calc(120px + env(safe-area-inset-bottom, 0px))' }}>
      <TopBar back="/app/queue" title="Review" />
      <div className="m-hero-media mt-3 m-fadein" style={{ aspectRatio: '4 / 5', borderRadius: 32, background: 'var(--m-forest)', boxShadow: 'var(--m-shadow-lg)' }}>
        <PostMedia post={post} className="h-full w-full object-cover" controls />
      </div>

      <div className="mt-5 flex items-center gap-2 text-[13px] font-semibold" style={{ color: 'var(--m-muted)' }}>
        <span className="m-chip on" style={{ minHeight: 32, padding: '0 12px', fontSize: 12 }}>{platformLabel(post.targets?.[0]?.platform || 'TIKTOK')}</span>
        <span>{when(post.scheduledAt)}</span>
      </div>

      <section className="mt-4" aria-label="Caption">
        <div className="flex items-center justify-between">
          <h2 className="m-h2">Caption</h2>
          {!editing && <button type="button" className="m-link inline-flex items-center gap-1 min-h-[44px]" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" aria-hidden />Edit</button>}
        </div>
        {editing ? (
          <div className="mt-3 grid gap-3">
            <label className="m-field"><span>Caption</span><textarea className="m-input" value={caption} onChange={(e) => setCaption(e.target.value)} /></label>
            <label className="m-field"><span>Hashtags</span><input className="m-input" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="#oyinca #smallbusiness" /></label>
            <div className="flex gap-3">
              <button type="button" className="m-btn light flex-1" onClick={() => { setEditing(false); setCaption(post.caption || ''); setTags((post.hashtags || []).join(' ')); }}>Cancel</button>
              <button type="button" className="m-btn flex-1" onClick={() => void save()} disabled={busy === 'save'}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        ) : (
          <p className="mt-2 whitespace-pre-wrap text-[16px] leading-relaxed">{post.caption || 'No caption yet.'}{post.hashtags?.length ? <span className="m-tags mt-2 block font-semibold">{post.hashtags.join(' ')}</span> : null}</p>
        )}
      </section>

      {tiktokAccountId && (
        <section className="m-section m-embed" aria-label="TikTok settings">
          <h2 className="m-h2 mb-3">On TikTok</h2>
          <TikTokPostSettings key={`${post.id}-${tiktokAccountId}`} accountId={tiktokAccountId} media={media} caption={fullCaption} onChange={setTikTok} onEditCaption={() => setEditing(true)} />
        </section>
      )}
      {node}

      <div className="m-actionbar">
        <div className="m-actionbar-inner">
          <button type="button" className="m-iconbtn" style={{ width: 60, height: 60 }} aria-label="Remove this post" onClick={() => setConfirmRemove(true)} disabled={!!busy}>
            {busy === 'reject' ? <Loader2 className="h-5 w-5 animate-spin" /> : <Trash2 className="h-5 w-5" style={{ color: '#B42318' }} />}
          </button>
          <button type="button" className="m-btn flex-1" style={{ minHeight: 60, fontSize: 17 }} onClick={() => void approve()} disabled={!!busy || !!blocked} title={blocked || undefined}>
            {busy === 'approve' ? <Loader2 className="h-5 w-5 animate-spin" /> : <Check className="h-5 w-5" />} {editing ? 'Save and approve' : 'Approve'}
          </button>
        </div>
        {blocked && <p className="mx-auto mt-2 max-w-[520px] text-center text-[13px]" style={{ color: 'var(--m-muted)' }}>{blocked}</p>}
      </div>

      {/* Removing can't be undone, so it asks first (Apple: warn before irreversible data loss). */}
      {confirmRemove && (
        <div className="m-scrim" onClick={() => setConfirmRemove(false)}>
          <div className="m-sheet" role="dialog" aria-modal="true" aria-labelledby="remove-title" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') setConfirmRemove(false); }}>
            <div className="m-grabber" aria-hidden />
            <h2 id="remove-title" className="m-h2">Remove this post?</h2>
            <p className="m-sub mt-2">It won’t post. This can’t be undone.</p>
            <div className="mt-6 grid gap-3">
              <button type="button" className="m-btn full" style={{ background: '#B42318', color: '#fff', minHeight: 56 }} onClick={() => void reject()}>Remove</button>
              <button type="button" className="m-btn light full" style={{ minHeight: 56 }} onClick={() => setConfirmRemove(false)} autoFocus>Keep</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

export default function MobileReview() {
  return <Suspense fallback={<main className="m-screen no-nav" />}><Review /></Suspense>;
}
