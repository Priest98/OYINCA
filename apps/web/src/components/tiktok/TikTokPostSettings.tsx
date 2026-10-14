"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Info, Loader2, RefreshCw, Video } from 'lucide-react';
import { apiFetch } from '@/lib/api';

/**
 * TikTok Direct Post settings panel.
 *
 * Implements TikTok's Content Sharing Guidelines for Direct Post: the
 * creator's nickname and a preview of exactly what will post, a visibility
 * choice from the creator's own options with no default, interaction
 * toggles that start off and respect what the creator disabled in TikTok,
 * commercial-content disclosure, and the music / branded-content
 * declaration. The server re-validates every choice; this component only
 * collects them. When Direct Post isn't enabled, it explains that TikTok
 * will ask the creator to finish the post in the TikTok app instead.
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

interface Props {
  accountId: string;
  media: { url: string | null; mimeType: string }[];
  /** Exactly the text TikTok will receive (caption + hashtags). */
  caption: string;
  onChange: (state: TikTokPanelState) => void;
  /** Lets the creator edit the caption from the panel. */
  onEditCaption?: () => void;
}

export default function TikTokPostSettings({ accountId, media, caption, onChange, onEditCaption }: Props) {
  const [info, setInfo] = useState<CreatorInfoResponse | null>(null);
  const [loadError, setLoadError] = useState('');
  const [privacy, setPrivacy] = useState<string>('');
  const [allowComment, setAllowComment] = useState(false);
  const [allowDuet, setAllowDuet] = useState(false);
  const [allowStitch, setAllowStitch] = useState(false);
  const [commercial, setCommercial] = useState(false);
  const [yourBrand, setYourBrand] = useState(false);
  const [brandedContent, setBrandedContent] = useState(false);
  const [isAigc, setIsAigc] = useState(false);
  const [autoAddMusic, setAutoAddMusic] = useState(false);
  const [durationSec, setDurationSec] = useState<number | null>(null);
  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);
  // Incremented by "Try again"; the effect below owns the actual request.
  const [reloadToken, setReloadToken] = useState(0);

  const isVideo = media.length === 1 && media[0].mimeType?.startsWith('video');
  const kindWord = isVideo ? 'video' : 'photo';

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

  const load = useCallback(() => {
    setLoadError('');
    setInfo(null);
    setReloadToken((n) => n + 1);
  }, []);

  const creator = info?.creator ?? null;
  const contentAudited = !!info?.contentAudited;
  const durationTooLong =
    isVideo && creator?.maxVideoPostDurationSec != null && durationSec != null &&
    durationSec > creator.maxVideoPostDurationSec + 0.5;

  const state: TikTokPanelState = useMemo(() => {
    if (loadError) return { mode: 'blocked', ready: false, settings: null, blockReason: loadError };
    if (!info) return { mode: 'loading', ready: false, settings: null, blockReason: 'Loading your TikTok account…' };
    if (!info.directPostEnabled) return { mode: 'inbox', ready: true, settings: null, blockReason: null };
    if (!creator) return { mode: 'blocked', ready: false, settings: null, blockReason: 'TikTok account details are unavailable.' };
    if (!creator.canPost) {
      return { mode: 'blocked', ready: false, settings: null, blockReason: creator.cannotPostReason || 'This TikTok account cannot post right now.' };
    }
    let blockReason: string | null = null;
    if (durationTooLong) {
      blockReason = `This video is ${Math.round(durationSec!)}s long. This TikTok account can post videos up to ${creator.maxVideoPostDurationSec}s.`;
    } else if (!privacy) {
      blockReason = `Choose who can view this ${kindWord} on TikTok.`;
    } else if (commercial && !yourBrand && !brandedContent) {
      blockReason = TIKTOK_COMMERCIAL_REQUIRED_MESSAGE;
    } else if (brandedContent && privacy === 'SELF_ONLY') {
      blockReason = TIKTOK_BRANDED_PRIVATE_MESSAGE;
    }
    const settings: TikTokSettingsPayload | null = privacy
      ? {
          privacyLevel: privacy as TikTokPrivacyLevel,
          allowComment: allowComment && !creator.commentDisabled,
          allowDuet: isVideo && allowDuet && !creator.duetDisabled,
          allowStitch: isVideo && allowStitch && !creator.stitchDisabled,
          commercialContent: commercial,
          yourBrand: commercial && yourBrand,
          brandedContent: commercial && brandedContent,
          isAigc: isVideo && isAigc,
          autoAddMusic: !isVideo && autoAddMusic,
          consentAcknowledged: true,
          ...(isVideo && durationSec != null ? { videoDurationSec: Math.round(durationSec * 10) / 10 } : {}),
        }
      : null;
    return { mode: 'direct', ready: !blockReason, settings: blockReason ? null : settings, blockReason };
  }, [loadError, info, creator, durationTooLong, durationSec, privacy, commercial, yourBrand, brandedContent, allowComment, allowDuet, allowStitch, isAigc, autoAddMusic, isVideo, kindWord]);

  useEffect(() => { onChangeRef.current(state); }, [state]);

  const labelText = brandedContent ? 'Paid partnership' : yourBrand ? 'Promotional content' : null;
  const declaration = commercial && brandedContent ? (
    <>By posting, you agree to TikTok&apos;s <a href={BRANDED_CONTENT_POLICY_URL} target="_blank" rel="noopener noreferrer" className="underline">Branded Content Policy</a> and <a href={MUSIC_USAGE_URL} target="_blank" rel="noopener noreferrer" className="underline">Music Usage Confirmation</a>.</>
  ) : (
    <>By posting, you agree to TikTok&apos;s <a href={MUSIC_USAGE_URL} target="_blank" rel="noopener noreferrer" className="underline">Music Usage Confirmation</a>.</>
  );

  const panelStyle = { backgroundColor: 'var(--surface-recessed)', borderColor: 'var(--border-subtle)' };

  if (loadError) {
    return (
      <section aria-label="TikTok post settings" className="rounded-[var(--radius-md)] border p-3 space-y-2" style={panelStyle}>
        <p role="alert" className="text-sm flex items-start gap-2" style={{ color: 'var(--accent-error)' }}>
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden />
          <span>{loadError}</span>
        </p>
        <button type="button" onClick={load} className="btn-secondary touch-target px-3 text-sm inline-flex items-center gap-1.5 rounded-[var(--radius-md)]">
          <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Try again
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

  if (!creator || !creator.canPost) {
    return (
      <section aria-label="TikTok post settings" className="rounded-[var(--radius-md)] border p-3 space-y-2" style={panelStyle}>
        <p role="alert" className="text-sm flex items-start gap-2" style={{ color: 'var(--accent-error)' }}>
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden />
          <span>{state.blockReason}</span>
        </p>
        <button type="button" onClick={load} className="btn-secondary touch-target px-3 text-sm inline-flex items-center gap-1.5 rounded-[var(--radius-md)]">
          <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Check again
        </button>
      </section>
    );
  }

  const nickname = creator.creatorNickname || creator.creatorUsername || 'your TikTok account';
  const checkboxRow = 'flex items-center gap-2.5 min-h-[44px] text-sm';

  return (
    <section aria-label="TikTok post settings" className="rounded-[var(--radius-md)] border p-3 sm:p-4 space-y-4" style={panelStyle}>
      {/* Creator */}
      <div className="flex items-center gap-2.5">
        {creator.creatorAvatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={creator.creatorAvatarUrl} alt="" className="h-8 w-8 rounded-full object-cover border" style={{ borderColor: 'var(--border-subtle)' }} />
        ) : (
          <span className="h-8 w-8 rounded-full grid place-items-center border" style={{ borderColor: 'var(--border-subtle)' }}><Video className="h-4 w-4" aria-hidden /></span>
        )}
        <p className="text-sm" style={{ color: 'var(--text-primary)' }}>
          Posting to TikTok as <strong>{nickname}</strong>
        </p>
      </div>

      {/* Preview of exactly what will post */}
      <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
        <div className="flex gap-2 overflow-x-auto sm:block">
          {media.filter((m) => m.url).map((m, i) =>
            m.mimeType?.startsWith('video') ? (
              <video
                key={i}
                src={m.url!}
                controls
                playsInline
                preload="metadata"
                onLoadedMetadata={(e) => {
                  const d = e.currentTarget.duration;
                  if (Number.isFinite(d)) setDurationSec(d);
                }}
                className="w-40 max-w-full aspect-[9/16] rounded-[var(--radius-md)] object-cover bg-black"
                aria-label="Video preview"
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={i} src={m.url!} alt={`Photo ${i + 1} preview`} className="w-28 sm:w-40 shrink-0 aspect-[3/4] rounded-[var(--radius-md)] object-cover mb-2" />
            ),
          )}
        </div>
        <div className="space-y-2 min-w-0">
          <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Caption</p>
          <p className="text-sm whitespace-pre-line break-words" style={{ color: 'var(--text-secondary)' }}>{caption || 'No caption yet.'}</p>
          {onEditCaption && (
            <button type="button" onClick={onEditCaption} className="btn-secondary touch-target px-3 text-sm rounded-[var(--radius-md)]">
              Edit caption
            </button>
          )}
        </div>
      </div>

      {/* Visibility — no default */}
      <div className="space-y-1.5">
        <label htmlFor={`tt-privacy-${accountId}`} className="block text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          Who can view this {kindWord}
        </label>
        <select
          id={`tt-privacy-${accountId}`}
          value={privacy}
          onChange={(e) => setPrivacy(e.target.value)}
          className="w-full min-h-[44px] rounded-[var(--radius-md)] border px-3 text-base sm:text-sm"
          style={{ backgroundColor: 'var(--surface-panel)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
        >
          <option value="" disabled>Select who can view</option>
          {creator.privacyLevelOptions.map((option) => {
            const lockedByReview = !contentAudited && option !== 'SELF_ONLY';
            const lockedByBranded = brandedContent && option === 'SELF_ONLY';
            return (
              <option key={option} value={option} disabled={lockedByReview || lockedByBranded}>
                {PRIVACY_LABELS[option] || option}
                {lockedByReview ? ' (available after TikTok review)' : ''}
                {lockedByBranded ? ' (not available for branded content)' : ''}
              </option>
            );
          })}
        </select>
        {!contentAudited && (
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Until TikTok finishes reviewing Oyinca, posts can only be visible to you.
          </p>
        )}
      </div>

      {/* Interactions — off by default */}
      <fieldset className="space-y-1">
        <legend className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Allow users to</legend>
        <div className="flex flex-wrap gap-x-5">
          <InteractionBox label="Comment" checked={allowComment} disabled={creator.commentDisabled} onChange={setAllowComment} className={checkboxRow} />
          {isVideo && <InteractionBox label="Duet" checked={allowDuet} disabled={creator.duetDisabled} onChange={setAllowDuet} className={checkboxRow} />}
          {isVideo && <InteractionBox label="Stitch" checked={allowStitch} disabled={creator.stitchDisabled} onChange={setAllowStitch} className={checkboxRow} />}
        </div>
      </fieldset>

      {/* Commercial content disclosure */}
      <div className="space-y-2">
        <label className="flex items-center justify-between gap-3 min-h-[44px] cursor-pointer">
          <span>
            <span className="block text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Disclose {kindWord} content</span>
            <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>Turn on if this {kindWord} promotes yourself, a brand, product or service.</span>
          </span>
          <input
            type="checkbox"
            role="switch"
            aria-checked={commercial}
            checked={commercial}
            onChange={(e) => {
              setCommercial(e.target.checked);
              if (!e.target.checked) { setYourBrand(false); setBrandedContent(false); }
            }}
            className="h-5 w-9 shrink-0 accent-[var(--action-primary)]"
          />
        </label>
        {commercial && (
          <div className="space-y-1 pl-1">
            {labelText ? (
              <p className="text-xs flex items-start gap-1.5" style={{ color: 'var(--text-secondary)' }}>
                <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden />
                Your {kindWord} will be labeled &ldquo;{labelText}&rdquo;. This cannot be changed once your {kindWord} is posted.
              </p>
            ) : (
              <p className="text-xs" style={{ color: 'var(--accent-warning)' }}>{TIKTOK_COMMERCIAL_REQUIRED_MESSAGE}</p>
            )}
            <label className="flex items-start gap-2.5 min-h-[44px] py-1 text-sm cursor-pointer">
              <input type="checkbox" checked={yourBrand} onChange={(e) => setYourBrand(e.target.checked)} className="mt-1 h-4 w-4" />
              <span>
                <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>Your brand</span>
                <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>You are promoting yourself or your own business. This {kindWord} will be classified as Brand Organic.</span>
              </span>
            </label>
            <label
              className={`flex items-start gap-2.5 min-h-[44px] py-1 text-sm ${privacy === 'SELF_ONLY' ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
              title={privacy === 'SELF_ONLY' ? TIKTOK_BRANDED_PRIVATE_MESSAGE : undefined}
            >
              <input
                type="checkbox"
                checked={brandedContent}
                disabled={privacy === 'SELF_ONLY'}
                onChange={(e) => setBrandedContent(e.target.checked)}
                className="mt-1 h-4 w-4"
                aria-describedby={privacy === 'SELF_ONLY' ? `tt-branded-note-${accountId}` : undefined}
              />
              <span>
                <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>Branded content</span>
                <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>You are promoting another brand or a third party. This {kindWord} will be classified as Branded Content.</span>
                {privacy === 'SELF_ONLY' && (
                  <span id={`tt-branded-note-${accountId}`} className="block text-xs" style={{ color: 'var(--accent-warning)' }}>{TIKTOK_BRANDED_PRIVATE_MESSAGE}</span>
                )}
              </span>
            </label>
          </div>
        )}
      </div>

      {/* Optional content labels */}
      {isVideo ? (
        <label className="flex items-start gap-2.5 min-h-[44px] py-1 text-sm cursor-pointer">
          <input type="checkbox" checked={isAigc} onChange={(e) => setIsAigc(e.target.checked)} className="mt-1 h-4 w-4" />
          <span>
            <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>AI-generated content</span>
            <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>Turn on if this video itself was made or realistically altered with AI. TikTok will add an AI-generated label.</span>
          </span>
        </label>
      ) : (
        <label className="flex items-start gap-2.5 min-h-[44px] py-1 text-sm cursor-pointer">
          <input type="checkbox" checked={autoAddMusic} onChange={(e) => setAutoAddMusic(e.target.checked)} className="mt-1 h-4 w-4" />
          <span>
            <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>Add recommended music</span>
            <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>TikTok adds music to your photo post.</span>
          </span>
        </label>
      )}

      {durationTooLong && (
        <p role="alert" className="text-sm flex items-start gap-2" style={{ color: 'var(--accent-error)' }}>
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden />
          <span>{state.blockReason}</span>
        </p>
      )}

      <div className="space-y-1 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>{declaration}</p>
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
          After you post, TikTok may take a few minutes to process your {kindWord} before it appears on your profile.
        </p>
      </div>
    </section>
  );
}

function InteractionBox({ label, checked, disabled, onChange, className }: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
  className: string;
}) {
  return (
    <label
      className={`${className} ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
      title={disabled ? `${label} is turned off for this account in TikTok.` : undefined}
    >
      <input type="checkbox" checked={checked && !disabled} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4" />
      <span style={{ color: 'var(--text-primary)' }}>{label}</span>
      {disabled && <span className="text-xs" style={{ color: 'var(--text-muted)' }}>(off in TikTok)</span>}
    </label>
  );
}
