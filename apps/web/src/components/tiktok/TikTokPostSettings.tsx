"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, History, Info, Loader2, Pencil, RefreshCw, Video } from 'lucide-react';
import { apiFetch } from '@/lib/api';

/**
 * TikTok Direct Post settings.
 *
 * Implements TikTok's Content Sharing Guidelines for Direct Post: the
 * creator's nickname and a preview of exactly what will post, a visibility
 * choice from the creator's own options with no default, interaction
 * toggles that start off and respect what the creator disabled in TikTok,
 * commercial-content disclosure, and the music / branded-content
 * declaration. The server re-validates every choice; this only collects them.
 *
 * Built for speed: every choice is one tap (chips, not dropdowns), and
 * "Same as last time" re-applies the creator's previous explicit choices in
 * one more tap. Nothing is pre-selected: each post still starts empty and the
 * creator decides. TikTokBatchSettings collects one set of choices for
 * several posts, showing every post it will apply to.
 *
 * When Direct Post isn't enabled, it explains that TikTok will ask the
 * creator to finish the post in the TikTok app instead.
 */

export type TikTokPrivacyLevel = 'PUBLIC_TO_EVERYONE' | 'MUTUAL_FOLLOW_FRIENDS' | 'FOLLOWER_OF_CREATOR' | 'SELF_ONLY';

export interface TikTokSettingsPayload {
  privacyLevel: TikTokPrivacyLevel;
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  commercialContent: boolean;
  yourBrand: boolean;
  brandedContent: boolean;
  isAigc: boolean;
  autoAddMusic: boolean;
  consentAcknowledged: true;
  videoDurationSec?: number;
}

export interface TikTokPanelState {
  /** loading → fetching account; direct → settings required; inbox → TikTok app finishes; blocked → cannot post. */
  mode: 'loading' | 'direct' | 'inbox' | 'blocked';
  ready: boolean;
  settings: TikTokSettingsPayload | null;
  /** Why posting is unavailable; shown on hover/focus of the post actions. */
  blockReason: string | null;
}

export interface TikTokBatchState extends Omit<TikTokPanelState, 'settings'> {
  /** One payload per post (Direct Post only), adjusted to each post's kind. */
  settingsByPost: Record<string, TikTokSettingsPayload> | null;
}

interface CreatorInfo {
  creatorNickname: string | null;
  creatorUsername: string | null;
  creatorAvatarUrl: string | null;
  privacyLevelOptions: string[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxVideoPostDurationSec: number | null;
  canPost: boolean;
  cannotPostReason: string | null;
}

interface CreatorInfoResponse {
  directPostEnabled: boolean;
  contentAudited: boolean;
  creator: CreatorInfo | null;
}

type Media = { url: string | null; mimeType: string };

export const TIKTOK_COMMERCIAL_REQUIRED_MESSAGE =
  'You need to indicate if your content promotes yourself, a third party, or both.';
export const TIKTOK_BRANDED_PRIVATE_MESSAGE = 'Branded content visibility cannot be set to private.';

const PRIVACY_LABELS: Record<string, string> = {
  PUBLIC_TO_EVERYONE: 'Everyone',
  MUTUAL_FOLLOW_FRIENDS: 'Friends',
  FOLLOWER_OF_CREATOR: 'Followers',
  SELF_ONLY: 'Only me',
};

const MUSIC_USAGE_URL = 'https://www.tiktok.com/legal/page/global/music-usage-confirmation/en';
const BRANDED_CONTENT_POLICY_URL = 'https://www.tiktok.com/legal/page/global/bc-policy/en';

// TikTok rate-limits creator_info per user token, so the queue shares one
// short-lived result per account instead of one request per card.
const CREATOR_CACHE_MS = 60_000;
const creatorCache = new Map<string, { at: number; promise: Promise<CreatorInfoResponse> }>();

function loadCreatorInfo(accountId: string, force = false): Promise<CreatorInfoResponse> {
  const cached = creatorCache.get(accountId);
  if (!force && cached && Date.now() - cached.at < CREATOR_CACHE_MS) return cached.promise;
  const promise = apiFetch<CreatorInfoResponse>(`/oauth/tiktok/${encodeURIComponent(accountId)}/creator-info`);
  creatorCache.set(accountId, { at: Date.now(), promise });
  promise.catch(() => creatorCache.delete(accountId));
  return promise;
}

/* ---------------- Last choices ("Same as last time") ----------------
   Only what the creator explicitly chose on a post that was then approved:
   who can view, and which interactions. Disclosure and the AI label are about
   one specific post's content, so they are never carried over. Kept in this
   browser only; it is applied only when the creator taps the chip. */

interface LastChoices { privacyLevel: TikTokPrivacyLevel; allowComment: boolean; allowDuet: boolean; allowStitch: boolean }
const lastKey = (accountId: string) => `oy:tiktok-last:${accountId}`;

export function rememberTikTokChoices(accountId: string, s: TikTokSettingsPayload | null | undefined) {
  if (!s) return;
  const value: LastChoices = { privacyLevel: s.privacyLevel, allowComment: s.allowComment, allowDuet: s.allowDuet, allowStitch: s.allowStitch };
  try { localStorage.setItem(lastKey(accountId), JSON.stringify(value)); } catch { /* storage unavailable */ }
}

function recallTikTokChoices(accountId: string): LastChoices | null {
  try {
    const raw = localStorage.getItem(lastKey(accountId));
    if (!raw) return null;
    const v = JSON.parse(raw);
    return v && typeof v.privacyLevel === 'string' ? v as LastChoices : null;
  } catch { return null; }
}

/* ---------------- Shared state ---------------- */

interface Choices {
  privacy: string;
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  commercial: boolean;
  yourBrand: boolean;
  brandedContent: boolean;
  isAigc: boolean;
  autoAddMusic: boolean;
}

const EMPTY: Choices = {
  privacy: '', allowComment: false, allowDuet: false, allowStitch: false,
  commercial: false, yourBrand: false, brandedContent: false, isAigc: false, autoAddMusic: false,
};

function useCreatorInfo(accountId: string) {
  const [info, setInfo] = useState<CreatorInfoResponse | null>(null);
  const [loadError, setLoadError] = useState('');
  // Incremented by "Try again"; the effect below owns the actual request.
  const [reloadToken, setReloadToken] = useState(0);
  useEffect(() => {
    let cancelled = false;
    loadCreatorInfo(accountId, reloadToken > 0).then(
      (result) => { if (!cancelled) setInfo(result); },
      (e: unknown) => {
        if (!cancelled) setLoadError(e instanceof Error && e.message ? e.message : 'TikTok account details could not be loaded.');
      },
    );
    return () => { cancelled = true; };
  }, [accountId, reloadToken]);
  const reload = useCallback(() => { setLoadError(''); setInfo(null); setReloadToken((n) => n + 1); }, []);
  return { info, loadError, reload };
}

const isVideoMedia = (media: Media[]) => media.length === 1 && !!media[0].mimeType?.startsWith('video');

/** A privacy option the creator may pick right now, and why not if locked. */
function privacyLock(option: string, contentAudited: boolean, brandedContent: boolean): string | null {
  if (!contentAudited && option !== 'SELF_ONLY') return 'Available after TikTok review';
  if (brandedContent && option === 'SELF_ONLY') return 'Not available for branded content';
  return null;
}

function blockReasonFor(c: Choices, kindWord: string, tooLong: string | null): string | null {
  if (tooLong) return tooLong;
  if (!c.privacy) return `Choose who can view this ${kindWord} on TikTok.`;
  if (c.commercial && !c.yourBrand && !c.brandedContent) return TIKTOK_COMMERCIAL_REQUIRED_MESSAGE;
  if (c.brandedContent && c.privacy === 'SELF_ONLY') return TIKTOK_BRANDED_PRIVATE_MESSAGE;
  return null;
}

function payloadFor(c: Choices, creator: CreatorInfo, isVideo: boolean, durationSec: number | null): TikTokSettingsPayload {
  return {
    privacyLevel: c.privacy as TikTokPrivacyLevel,
    allowComment: c.allowComment && !creator.commentDisabled,
    allowDuet: isVideo && c.allowDuet && !creator.duetDisabled,
    allowStitch: isVideo && c.allowStitch && !creator.stitchDisabled,
    commercialContent: c.commercial,
    yourBrand: c.commercial && c.yourBrand,
    brandedContent: c.commercial && c.brandedContent,
    isAigc: isVideo && c.isAigc,
    autoAddMusic: !isVideo && c.autoAddMusic,
    consentAcknowledged: true,
    ...(isVideo && durationSec != null ? { videoDurationSec: Math.round(durationSec * 10) / 10 } : {}),
  };
}

const panelStyle = { backgroundColor: 'var(--surface-recessed)', borderColor: 'var(--border-subtle)' };

/** Loading, error, inbox and cannot-post states. Returns null when Direct Post is ready. */
function StatusPanel({ info, loadError, reload, kindWord, blockReason }: {
  info: CreatorInfoResponse | null; loadError: string; reload: () => void; kindWord: string; blockReason: string | null;
}) {
  if (loadError || (info?.directPostEnabled && (!info.creator || !info.creator.canPost))) {
    return (
      <section aria-label="TikTok post settings" className="rounded-[var(--radius-md)] border p-3 space-y-2" style={panelStyle}>
        <p role="alert" className="text-sm flex items-start gap-2" style={{ color: 'var(--accent-error)' }}>
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden />
          <span>{loadError || blockReason}</span>
        </p>
        <button type="button" onClick={reload} className="btn-secondary touch-target px-3 text-sm inline-flex items-center gap-1.5 rounded-[var(--radius-md)]">
          <RefreshCw className="h-3.5 w-3.5" aria-hidden /> {loadError ? 'Try again' : 'Check again'}
        </button>
      </section>
    );
  }
  if (!info) {
    return (
      <section aria-label="TikTok post settings" className="rounded-[var(--radius-md)] border p-3 text-sm flex items-center gap-2" style={{ ...panelStyle, color: 'var(--text-secondary)' }}>
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading your TikTok account…
      </section>
    );
  }
  if (!info.directPostEnabled) {
    return (
      <section aria-label="TikTok post settings" className="rounded-[var(--radius-md)] border p-3 text-sm flex items-start gap-2" style={{ ...panelStyle, color: 'var(--text-secondary)' }}>
        <Info className="h-4 w-4 shrink-0 mt-0.5" aria-hidden />
        <span>TikTok will send this {kindWord} to your TikTok inbox. Open TikTok to choose who can see it and finish posting.</span>
      </section>
    );
  }
  return null;
}

function baseState(info: CreatorInfoResponse | null, loadError: string): TikTokPanelState | null {
  if (loadError) return { mode: 'blocked', ready: false, settings: null, blockReason: loadError };
  if (!info) return { mode: 'loading', ready: false, settings: null, blockReason: 'Loading your TikTok account…' };
  if (!info.directPostEnabled) return { mode: 'inbox', ready: true, settings: null, blockReason: null };
  if (!info.creator) return { mode: 'blocked', ready: false, settings: null, blockReason: 'TikTok account details are unavailable.' };
  if (!info.creator.canPost) {
    return { mode: 'blocked', ready: false, settings: null, blockReason: info.creator.cannotPostReason || 'This TikTok account cannot post right now.' };
  }
  return null;
}

function CreatorRow({ creator }: { creator: CreatorInfo }) {
  const nickname = creator.creatorNickname || creator.creatorUsername || 'your TikTok account';
  return (
    <div className="flex items-center gap-2.5 min-w-0">
      {creator.creatorAvatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={creator.creatorAvatarUrl} alt="" className="h-7 w-7 rounded-full object-cover border shrink-0" style={{ borderColor: 'var(--border-subtle)' }} />
      ) : (
        <span className="h-7 w-7 rounded-full grid place-items-center border shrink-0" style={{ borderColor: 'var(--border-subtle)' }}><Video className="h-3.5 w-3.5" aria-hidden /></span>
      )}
      <p className="text-sm truncate" style={{ color: 'var(--text-primary)' }}>
        Posting to TikTok as <strong>{nickname}</strong>
      </p>
    </div>
  );
}

function MediaThumb({ m, label, onDuration, size }: { m: Media; label: string; onDuration?: (d: number) => void; size: 'sm' | 'md' }) {
  const cls = size === 'md' ? 'w-24 sm:w-28' : 'w-16';
  if (!m.url) return null;
  return m.mimeType?.startsWith('video') ? (
    <video
      src={m.url}
      controls={size === 'md'}
      muted
      playsInline
      preload="metadata"
      onLoadedMetadata={(e) => {
        const d = e.currentTarget.duration;
        if (Number.isFinite(d)) onDuration?.(d);
      }}
      className={`${cls} shrink-0 aspect-[9/16] rounded-[var(--radius-md)] object-cover bg-black`}
      aria-label={label}
    />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={m.url} alt={label} className={`${cls} shrink-0 aspect-[3/4] rounded-[var(--radius-md)] object-cover`} />
  );
}

/** The one-tap choices: who can view, interactions, disclosure, labels. */
function Choosers({
  id, creator, contentAudited, choices, set, hasVideo, hasPhoto, kindWord, last, onSameAsLast,
}: {
  id: string;
  creator: CreatorInfo;
  contentAudited: boolean;
  choices: Choices;
  set: (patch: Partial<Choices>) => void;
  hasVideo: boolean;
  hasPhoto: boolean;
  kindWord: string;
  last: LastChoices | null;
  onSameAsLast: () => void;
}) {
  const c = choices;
  const labelText = c.brandedContent ? 'Paid partnership' : c.yourBrand ? 'Promotional content' : null;
  const lastSummary = last ? [
    PRIVACY_LABELS[last.privacyLevel] || last.privacyLevel,
    ...(last.allowComment ? ['Comment'] : []),
    ...(hasVideo && last.allowDuet ? ['Duet'] : []),
    ...(hasVideo && last.allowStitch ? ['Stitch'] : []),
  ].join(', ') : '';
  const lastAvailable = !!last && creator.privacyLevelOptions.includes(last.privacyLevel) && !privacyLock(last.privacyLevel, contentAudited, c.brandedContent);
  const legendId = `tt-privacy-${id}`;

  return (
    <div className="space-y-3">
      {/* Who can view: no default */}
      <div role="radiogroup" aria-labelledby={legendId} className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span id={legendId} className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Who can view this {kindWord}</span>
          {lastAvailable && (
            <button type="button" className="tt-chip tt-chip-quiet" onClick={onSameAsLast} title={`Same as last time: ${lastSummary}`}>
              <History className="h-3.5 w-3.5" aria-hidden />
              <span>Same as last time</span>
              <span className="tt-chip-note">{lastSummary}</span>
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {creator.privacyLevelOptions.map((option) => {
            const lock = privacyLock(option, contentAudited, c.brandedContent);
            return (
              <label key={option} className="tt-chip" data-on={c.privacy === option || undefined} data-locked={lock ? '' : undefined} title={lock || undefined}>
                <input
                  type="radio"
                  name={`tt-privacy-${id}`}
                  value={option}
                  checked={c.privacy === option}
                  disabled={!!lock}
                  onChange={() => set({ privacy: option })}
                  className="sr-only"
                  aria-describedby={lock ? `${legendId}-lock` : undefined}
                />
                <span>{PRIVACY_LABELS[option] || option}</span>
              </label>
            );
          })}
        </div>
        {!contentAudited && (
          <p id={`${legendId}-lock`} className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Until TikTok finishes reviewing Oyinca, posts can only be visible to you.
          </p>
        )}
        {contentAudited && c.brandedContent && (
          <p id={`${legendId}-lock`} className="text-xs" style={{ color: 'var(--text-muted)' }}>{TIKTOK_BRANDED_PRIVATE_MESSAGE}</p>
        )}
      </div>

      {/* Interactions: off by default */}
      <fieldset className="space-y-1.5">
        <legend className="text-sm font-semibold mb-1.5" style={{ color: 'var(--text-primary)' }}>
          Allow users to{hasVideo && hasPhoto ? <span className="font-normal text-xs" style={{ color: 'var(--text-muted)' }}> (Duet and Stitch apply to videos)</span> : null}
        </legend>
        <div className="flex flex-wrap gap-2">
          <Toggle label="Comment" checked={c.allowComment} disabled={creator.commentDisabled} onChange={(v) => set({ allowComment: v })} />
          {hasVideo && <Toggle label="Duet" checked={c.allowDuet} disabled={creator.duetDisabled} onChange={(v) => set({ allowDuet: v })} />}
          {hasVideo && <Toggle label="Stitch" checked={c.allowStitch} disabled={creator.stitchDisabled} onChange={(v) => set({ allowStitch: v })} />}
        </div>
      </fieldset>

      {/* Disclosure and content labels */}
      <div className="rounded-[var(--radius-md)] border divide-y divide-[color:var(--border-subtle)]" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-panel)' }}>
        <div className="px-3">
          <label className="flex items-center justify-between gap-3 min-h-[44px] cursor-pointer">
            <span className="min-w-0">
              <span className="block text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Disclose {kindWord} content</span>
              <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>Promotes yourself, a brand, product or service</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              aria-checked={c.commercial}
              checked={c.commercial}
              onChange={(e) => set(e.target.checked ? { commercial: true } : { commercial: false, yourBrand: false, brandedContent: false })}
              className="tt-switch"
            />
          </label>
          {c.commercial && (
            <div className="pb-3 space-y-2">
              <div className="flex flex-wrap gap-2">
                <Toggle label="Your brand" checked={c.yourBrand} onChange={(v) => set({ yourBrand: v })} hint="You're promoting yourself or your own business. Classified as Brand Organic." />
                <Toggle
                  label="Branded content"
                  checked={c.brandedContent}
                  disabled={c.privacy === 'SELF_ONLY'}
                  disabledNote={TIKTOK_BRANDED_PRIVATE_MESSAGE}
                  onChange={(v) => set({ brandedContent: v })}
                  hint="You're promoting another brand or a third party. Classified as Branded Content."
                />
              </div>
              {labelText ? (
                <p className="text-xs flex items-start gap-1.5" style={{ color: 'var(--text-secondary)' }}>
                  <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden />
                  Your {kindWord} will be labeled &ldquo;{labelText}&rdquo;. This cannot be changed once your {kindWord} is posted.
                </p>
              ) : (
                <p className="text-xs" style={{ color: 'var(--accent-warning)' }}>{TIKTOK_COMMERCIAL_REQUIRED_MESSAGE}</p>
              )}
              {c.privacy === 'SELF_ONLY' && (
                <p className="text-xs" style={{ color: 'var(--accent-warning)' }}>{TIKTOK_BRANDED_PRIVATE_MESSAGE}</p>
              )}
            </div>
          )}
        </div>
        {hasVideo && (
          <label className="flex items-center justify-between gap-3 min-h-[44px] px-3 cursor-pointer">
            <span className="min-w-0">
              <span className="block text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>AI-generated content</span>
              <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>The video itself was made or realistically altered with AI</span>
            </span>
            <input type="checkbox" role="switch" aria-checked={c.isAigc} checked={c.isAigc} onChange={(e) => set({ isAigc: e.target.checked })} className="tt-switch" aria-label="AI-generated content" />
          </label>
        )}
        {hasPhoto && (
          <label className="flex items-center justify-between gap-3 min-h-[44px] px-3 cursor-pointer">
            <span className="min-w-0">
              <span className="block text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Add recommended music</span>
              <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>TikTok adds music to your photo post</span>
            </span>
            <input type="checkbox" role="switch" aria-checked={c.autoAddMusic} checked={c.autoAddMusic} onChange={(e) => set({ autoAddMusic: e.target.checked })} className="tt-switch" aria-label="Add recommended music" />
          </label>
        )}
      </div>
    </div>
  );
}

function Declaration({ brandedContent, kindWord }: { brandedContent: boolean; kindWord: string }) {
  return (
    <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
      {brandedContent ? (
        <>By posting, you agree to TikTok&apos;s <a href={BRANDED_CONTENT_POLICY_URL} target="_blank" rel="noopener noreferrer" className="underline">Branded Content Policy</a> and <a href={MUSIC_USAGE_URL} target="_blank" rel="noopener noreferrer" className="underline">Music Usage Confirmation</a>.</>
      ) : (
        <>By posting, you agree to TikTok&apos;s <a href={MUSIC_USAGE_URL} target="_blank" rel="noopener noreferrer" className="underline">Music Usage Confirmation</a>.</>
      )}{' '}
      After you post, TikTok may take a few minutes to process your {kindWord} before {kindWord === 'posts' ? 'they appear' : 'it appears'} on your profile.
    </p>
  );
}

function useChoices(accountId: string) {
  const [choices, setChoices] = useState<Choices>(EMPTY);
  // Panels mount only after the queue loads (client-side) and are keyed by account.
  const [last] = useState<LastChoices | null>(() => (typeof window === 'undefined' ? null : recallTikTokChoices(accountId)));
  const set = useCallback((patch: Partial<Choices>) => setChoices((prev) => ({ ...prev, ...patch })), []);
  const applyLast = useCallback(() => {
    if (!last) return;
    setChoices((prev) => ({
      ...prev,
      privacy: last.privacyLevel,
      allowComment: last.allowComment,
      allowDuet: last.allowDuet,
      allowStitch: last.allowStitch,
    }));
  }, [last]);
  return { choices, set, last, applyLast };
}

/* ---------------- Single post ---------------- */

interface Props {
  accountId: string;
  media: Media[];
  /** Exactly the text TikTok will receive (caption + hashtags). */
  caption: string;
  onChange: (state: TikTokPanelState) => void;
  /** Lets the creator edit the caption from the panel. */
  onEditCaption?: () => void;
}

export default function TikTokPostSettings({ accountId, media, caption, onChange, onEditCaption }: Props) {
  const { info, loadError, reload } = useCreatorInfo(accountId);
  const { choices, set, last, applyLast } = useChoices(accountId);
  const [durationSec, setDurationSec] = useState<number | null>(null);
  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);

  const isVideo = isVideoMedia(media);
  const kindWord = isVideo ? 'video' : 'photo';
  const creator = info?.creator ?? null;
  const contentAudited = !!info?.contentAudited;
  const tooLong =
    isVideo && creator?.maxVideoPostDurationSec != null && durationSec != null && durationSec > creator.maxVideoPostDurationSec + 0.5
      ? `This video is ${Math.round(durationSec)}s long. This TikTok account can post videos up to ${creator.maxVideoPostDurationSec}s.`
      : null;

  const state: TikTokPanelState = useMemo(() => {
    const base = baseState(info, loadError);
    if (base) return base;
    const blockReason = blockReasonFor(choices, kindWord, tooLong);
    const settings = blockReason ? null : payloadFor(choices, creator!, isVideo, durationSec);
    return { mode: 'direct', ready: !blockReason, settings, blockReason };
  }, [info, loadError, creator, choices, kindWord, tooLong, isVideo, durationSec]);

  useEffect(() => { onChangeRef.current(state); }, [state]);

  const status = <StatusPanel info={info} loadError={loadError} reload={reload} kindWord={kindWord} blockReason={state.blockReason} />;
  if (state.mode !== 'direct' || !creator) return status;

  return (
    <section aria-label="TikTok post settings" className="rounded-[var(--radius-md)] border p-3 sm:p-4 space-y-3" style={panelStyle}>
      <CreatorRow creator={creator} />

      {/* Preview of exactly what will post */}
      <div className="flex gap-3">
        <div className="flex gap-2 overflow-x-auto shrink-0 max-w-[50%]">
          {media.map((m, i) => (
            <MediaThumb key={i} m={m} size="md" label={m.mimeType?.startsWith('video') ? 'Video preview' : `Photo ${i + 1} preview`} onDuration={setDurationSec} />
          ))}
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="text-sm whitespace-pre-line break-words line-clamp-5" style={{ color: 'var(--text-secondary)' }}>{caption || 'No caption yet.'}</p>
          {onEditCaption && (
            <button type="button" onClick={onEditCaption} className="tt-chip tt-chip-quiet">
              <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit caption
            </button>
          )}
        </div>
      </div>

      <Choosers
        id={accountId}
        creator={creator}
        contentAudited={contentAudited}
        choices={choices}
        set={set}
        hasVideo={isVideo}
        hasPhoto={!isVideo}
        kindWord={kindWord}
        last={last}
        onSameAsLast={applyLast}
      />

      {tooLong && (
        <p role="alert" className="text-sm flex items-start gap-2" style={{ color: 'var(--accent-error)' }}>
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden />
          <span>{tooLong}</span>
        </p>
      )}

      <Declaration brandedContent={choices.commercial && choices.brandedContent} kindWord={kindWord} />
    </section>
  );
}

/* ---------------- Several posts at once ---------------- */

export interface BatchItem { id: string; media: Media[]; caption: string }

export function TikTokBatchSettings({ accountId, items, onChange }: {
  accountId: string;
  items: BatchItem[];
  onChange: (state: TikTokBatchState) => void;
}) {
  const { info, loadError, reload } = useCreatorInfo(accountId);
  const { choices, set, last, applyLast } = useChoices(accountId);
  const [durations, setDurations] = useState<Record<string, number>>({});
  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);

  const kinds = useMemo(() => items.map((it) => ({ id: it.id, video: isVideoMedia(it.media) })), [items]);
  const hasVideo = kinds.some((k) => k.video);
  const hasPhoto = kinds.some((k) => !k.video);
  const kindWord = items.length === 1 ? (hasVideo ? 'video' : 'photo') : 'post';
  const creator = info?.creator ?? null;
  const contentAudited = !!info?.contentAudited;
  const max = creator?.maxVideoPostDurationSec ?? null;
  const longOnes = max != null ? kinds.filter((k) => k.video && durations[k.id] != null && durations[k.id] > max + 0.5).length : 0;
  const tooLong = longOnes ? `${longOnes === 1 ? 'One video is' : `${longOnes} videos are`} longer than this TikTok account allows (${max}s). Remove ${longOnes === 1 ? 'it' : 'them'} from the selection.` : null;

  const state: TikTokBatchState = useMemo(() => {
    const base = baseState(info, loadError);
    if (base) return { mode: base.mode, ready: base.ready, blockReason: base.blockReason, settingsByPost: null };
    const blockReason = blockReasonFor(choices, items.length === 1 ? kindWord : 'post', tooLong);
    if (blockReason) return { mode: 'direct', ready: false, blockReason: blockReason.replace('this post', 'these posts'), settingsByPost: null };
    const settingsByPost: Record<string, TikTokSettingsPayload> = {};
    for (const k of kinds) settingsByPost[k.id] = payloadFor(choices, creator!, k.video, durations[k.id] ?? null);
    return { mode: 'direct', ready: true, blockReason: null, settingsByPost };
  }, [info, loadError, creator, choices, kinds, kindWord, items.length, tooLong, durations]);

  useEffect(() => { onChangeRef.current(state); }, [state]);

  if (state.mode !== 'direct' || !creator) {
    return <StatusPanel info={info} loadError={loadError} reload={reload} kindWord={items.length === 1 ? kindWord : 'post'} blockReason={state.blockReason} />;
  }

  return (
    <section aria-label="TikTok post settings" className="space-y-3">
      <CreatorRow creator={creator} />

      {/* Every post these choices will apply to */}
      <ul className="flex gap-2 overflow-x-auto pb-1" aria-label={`${items.length} posts`}>
        {items.map((it) => (
          <li key={it.id} className="w-[132px] shrink-0 space-y-1.5">
            <div className="flex gap-1 overflow-hidden">
              {it.media.slice(0, 2).map((m, i) => (
                <MediaThumb key={i} m={m} size="sm" label={m.mimeType?.startsWith('video') ? 'Video preview' : `Photo ${i + 1} preview`}
                  onDuration={(d) => setDurations((prev) => (prev[it.id] === d ? prev : { ...prev, [it.id]: d }))} />
              ))}
            </div>
            <p className="text-xs line-clamp-3 break-words" style={{ color: 'var(--text-secondary)' }}>{it.caption || 'No caption yet.'}</p>
          </li>
        ))}
      </ul>

      <Choosers
        id={`batch-${accountId}`}
        creator={creator}
        contentAudited={contentAudited}
        choices={choices}
        set={set}
        hasVideo={hasVideo}
        hasPhoto={hasPhoto}
        kindWord={items.length === 1 ? kindWord : 'post'}
        last={last}
        onSameAsLast={applyLast}
      />

      {tooLong && (
        <p role="alert" className="text-sm flex items-start gap-2" style={{ color: 'var(--accent-error)' }}>
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden />
          <span>{tooLong}</span>
        </p>
      )}

      <Declaration brandedContent={choices.commercial && choices.brandedContent} kindWord={items.length === 1 ? kindWord : 'posts'} />
    </section>
  );
}

function Toggle({ label, checked, disabled = false, disabledNote, hint, onChange }: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  disabledNote?: string;
  hint?: string;
  onChange: (value: boolean) => void;
}) {
  const note = disabled ? (disabledNote || `${label} is turned off for this account in TikTok.`) : hint;
  return (
    <label className="tt-chip" data-on={(checked && !disabled) || undefined} data-locked={disabled ? '' : undefined} title={note}>
      <input type="checkbox" checked={checked && !disabled} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="sr-only" />
      <span aria-hidden className="tt-chip-box" />
      <span>{label}</span>
      {disabled && !disabledNote && <span className="tt-chip-note">off in TikTok</span>}
    </label>
  );
}
