/**
 * TikTok Content Posting API — per-post creator choices.
 *
 * TikTok's Direct Post guidelines require that every Direct Post carries
 * choices the creator made explicitly for that post: a privacy level picked
 * from the creator's own `privacy_level_options` (no default), interaction
 * toggles (off by default, unavailable when the creator disabled them),
 * commercial-content disclosure, and an acknowledged music/branded-content
 * declaration. This module is the single deterministic owner of those rules:
 * the approval endpoint validates with it, PublishingService builds the
 * `post_info` payload from what it stored, and nothing in between invents a
 * value. Pure functions only — no I/O — so the rules are unit-testable.
 */

export const TIKTOK_PRIVACY_LEVELS = [
  'PUBLIC_TO_EVERYONE',
  'MUTUAL_FOLLOW_FRIENDS',
  'FOLLOWER_OF_CREATOR',
  'SELF_ONLY',
] as const;
export type TikTokPrivacyLevel = (typeof TIKTOK_PRIVACY_LEVELS)[number];

export type TikTokMediaKind = 'VIDEO' | 'PHOTO';

/** Normalized `/v2/post/publish/creator_info/query/` result. */
export interface TikTokCreatorInfo {
  creatorNickname: string | null;
  creatorUsername: string | null;
  creatorAvatarUrl: string | null;
  privacyLevelOptions: string[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxVideoPostDurationSec: number | null;
  /** False when TikTok says this creator cannot post right now. */
  canPost: boolean;
  cannotPostReason: string | null;
}

/** What the creator chose in the TikTok panel for one post. */
export interface TikTokPostSettingsInput {
  privacyLevel?: string | null;
  allowComment?: boolean;
  allowDuet?: boolean;
  allowStitch?: boolean;
  commercialContent?: boolean;
  yourBrand?: boolean;
  brandedContent?: boolean;
  isAigc?: boolean;
  autoAddMusic?: boolean;
  /** The creator ticked/accepted the music (and branded content) declaration. */
  consentAcknowledged?: boolean;
  /** Duration the browser measured from the media, for the max-duration check. */
  videoDurationSec?: number | null;
}

/** Persisted under PostTarget.platformSpecificMetadata → `tiktok`. */
export interface StoredTikTokPostSettings {
  version: 1;
  mediaKind: TikTokMediaKind;
  privacyLevel: TikTokPrivacyLevel;
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  yourBrand: boolean;
  brandedContent: boolean;
  isAigc: boolean;
  autoAddMusic: boolean;
  creatorNickname: string | null;
  /** The exact caption the creator saw when confirming. */
  confirmedCaption: string;
  confirmedAt: string;
}

const CREATOR_ERROR_MESSAGES: Record<string, string> = {
  spam_risk_too_many_posts:
    'TikTok has temporarily limited how many posts this account can make today. Try again later.',
  spam_risk_user_banned_from_posting:
    'TikTok is not allowing this account to post right now. Check the account in the TikTok app.',
  reached_active_user_cap:
    'Oyinca has reached TikTok’s daily posting limit for this app. Try again later.',
  access_token_invalid: 'Your TikTok connection has expired. Reconnect TikTok on the Accounts page.',
  scope_not_authorized: 'TikTok publishing access was not granted. Reconnect TikTok and approve posting access.',
};

export const TIKTOK_COMMERCIAL_REQUIRED_MESSAGE =
  'You need to indicate if your content promotes yourself, a third party, or both.';
export const TIKTOK_BRANDED_PRIVATE_MESSAGE = 'Branded content visibility cannot be set to private.';

export function describeTikTokCreatorError(code: string | undefined, fallback?: string): string {
  if (code && CREATOR_ERROR_MESSAGES[code]) return CREATOR_ERROR_MESSAGES[code];
  return fallback || 'TikTok could not confirm this account can post right now. Try again shortly.';
}

/** Turns TikTok's raw creator_info response into the normalized shape. */
export function parseTikTokCreatorInfo(json: any): TikTokCreatorInfo {
  const code: string | undefined = json?.error?.code;
  const d = json?.data || {};
  const ok = code === 'ok';
  const options = Array.isArray(d.privacy_level_options)
    ? d.privacy_level_options.filter((o: unknown): o is string => typeof o === 'string')
    : [];
  const maxDuration = Number(d.max_video_post_duration_sec);
  return {
    creatorNickname: typeof d.creator_nickname === 'string' ? d.creator_nickname : null,
    creatorUsername: typeof d.creator_username === 'string' ? d.creator_username : null,
    creatorAvatarUrl: typeof d.creator_avatar_url === 'string' ? d.creator_avatar_url : null,
    privacyLevelOptions: options,
    commentDisabled: d.comment_disabled === true,
    duetDisabled: d.duet_disabled === true,
    stitchDisabled: d.stitch_disabled === true,
    maxVideoPostDurationSec: Number.isFinite(maxDuration) && maxDuration > 0 ? maxDuration : null,
    canPost: ok && options.length > 0,
    cannotPostReason: ok
      ? options.length > 0 ? null : 'TikTok returned no visibility options for this account.'
      : describeTikTokCreatorError(code, json?.error?.message),
  };
}

/**
 * Validates the creator's choices against TikTok's live creator info.
 * Returns either normalized settings ready to store, or the user-facing
 * reasons approval must be refused. Never fills in a missing choice.
 */
export function validateTikTokPostSettings(
  input: TikTokPostSettingsInput | null | undefined,
  creator: TikTokCreatorInfo,
  mediaKind: TikTokMediaKind,
  context: { caption: string; contentAudited: boolean; now?: Date },
): { ok: true; settings: StoredTikTokPostSettings } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!creator.canPost) {
    return { ok: false, errors: [creator.cannotPostReason || describeTikTokCreatorError(undefined)] };
  }
  if (!input) return { ok: false, errors: ['Choose your TikTok post settings before approving.'] };

  const privacy = input.privacyLevel || '';
  if (!privacy) {
    errors.push('Choose who can view this TikTok post.');
  } else if (!(TIKTOK_PRIVACY_LEVELS as readonly string[]).includes(privacy) || !creator.privacyLevelOptions.includes(privacy)) {
    errors.push('That TikTok visibility option is not available for this account.');
  } else if (!context.contentAudited && privacy !== 'SELF_ONLY') {
    errors.push('Until TikTok finishes reviewing Oyinca, posts can only be visible to you (Only me).');
  }

  const allowComment = input.allowComment === true;
  const allowDuet = mediaKind === 'VIDEO' && input.allowDuet === true;
  const allowStitch = mediaKind === 'VIDEO' && input.allowStitch === true;
  if (allowComment && creator.commentDisabled) errors.push('Comments are turned off for this TikTok account.');
  if (allowDuet && creator.duetDisabled) errors.push('Duet is turned off for this TikTok account.');
  if (allowStitch && creator.stitchDisabled) errors.push('Stitch is turned off for this TikTok account.');

  const commercial = input.commercialContent === true;
  const yourBrand = commercial && input.yourBrand === true;
  const brandedContent = commercial && input.brandedContent === true;
  if (commercial && !yourBrand && !brandedContent) errors.push(TIKTOK_COMMERCIAL_REQUIRED_MESSAGE);
  if (brandedContent && privacy === 'SELF_ONLY') errors.push(TIKTOK_BRANDED_PRIVATE_MESSAGE);

  if (input.consentAcknowledged !== true) {
    errors.push(
      brandedContent
        ? 'Confirm you agree to TikTok’s Branded Content Policy and Music Usage Confirmation.'
        : 'Confirm you agree to TikTok’s Music Usage Confirmation.',
    );
  }

  if (mediaKind === 'VIDEO' && creator.maxVideoPostDurationSec && input.videoDurationSec != null) {
    if (Number(input.videoDurationSec) > creator.maxVideoPostDurationSec + 0.5) {
      errors.push(
        `This video is ${Math.round(Number(input.videoDurationSec))}s long. This TikTok account can post videos up to ${creator.maxVideoPostDurationSec}s.`,
      );
    }
  }

  const caption = context.caption || '';
  if (mediaKind === 'VIDEO' && caption.length > 2200) errors.push('TikTok video captions can be at most 2,200 characters.');
  if (mediaKind === 'PHOTO' && caption.length > 4000) errors.push('TikTok photo descriptions can be at most 4,000 characters.');

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    settings: {
      version: 1,
      mediaKind,
      privacyLevel: privacy as TikTokPrivacyLevel,
      allowComment,
      allowDuet,
      allowStitch,
      yourBrand,
      brandedContent,
      isAigc: input.isAigc === true,
      autoAddMusic: mediaKind === 'PHOTO' && input.autoAddMusic === true,
      creatorNickname: creator.creatorNickname,
      confirmedCaption: caption,
      confirmedAt: (context.now || new Date()).toISOString(),
    },
  };
}

/** Reads stored settings; null when absent or malformed. */
export function readStoredTikTokSettings(platformSpecificMetadata: string | null | undefined): StoredTikTokPostSettings | null {
  if (!platformSpecificMetadata) return null;
  try {
    const parsed = JSON.parse(platformSpecificMetadata);
    const s = parsed?.tiktok;
    if (!s || s.version !== 1 || !(TIKTOK_PRIVACY_LEVELS as readonly string[]).includes(s.privacyLevel)) return null;
    return s as StoredTikTokPostSettings;
  } catch {
    return null;
  }
}

/** Merges settings into existing metadata JSON (or removes them with null). */
export function writeStoredTikTokSettings(
  platformSpecificMetadata: string | null | undefined,
  settings: StoredTikTokPostSettings | null,
): string | null {
  let base: Record<string, unknown> = {};
  if (platformSpecificMetadata) {
    try {
      const parsed = JSON.parse(platformSpecificMetadata);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) base = parsed;
    } catch {
      base = {};
    }
  }
  if (settings) base.tiktok = settings;
  else delete base.tiktok;
  return Object.keys(base).length ? JSON.stringify(base) : null;
}

/**
 * Re-checks stored choices against creator info fetched at publish time
 * (settings may have been chosen hours earlier for a scheduled post).
 * Returns a user-facing reason when the post must not go out as chosen.
 * Never widens a choice: a now-unavailable privacy level fails rather
 * than being swapped for another.
 */
export function recheckStoredTikTokSettings(
  settings: StoredTikTokPostSettings,
  creator: TikTokCreatorInfo,
): string | null {
  if (!creator.canPost) return creator.cannotPostReason || describeTikTokCreatorError(undefined);
  if (!creator.privacyLevelOptions.includes(settings.privacyLevel)) {
    return 'The TikTok visibility you chose is no longer available for this account. Review the post and choose again.';
  }
  return null;
}

/** Builds TikTok `post_info` exactly from the creator's stored choices. */
export function buildTikTokPostInfo(
  settings: StoredTikTokPostSettings,
  caption: string,
  creator?: Pick<TikTokCreatorInfo, 'commentDisabled' | 'duetDisabled' | 'stitchDisabled'> | null,
): Record<string, unknown> {
  // Interactions the creator has since disabled in TikTok are forced off —
  // this only ever narrows what the creator allowed, never widens it.
  const disableComment = !settings.allowComment || !!creator?.commentDisabled;
  if (settings.mediaKind === 'PHOTO') {
    return {
      title: caption.length > 90 ? `${caption.slice(0, 87)}...` : caption,
      description: caption.slice(0, 4000),
      privacy_level: settings.privacyLevel,
      disable_comment: disableComment,
      auto_add_music: settings.autoAddMusic,
      brand_content_toggle: settings.brandedContent,
      brand_organic_toggle: settings.yourBrand,
    };
  }
  return {
    title: caption.slice(0, 2200),
    privacy_level: settings.privacyLevel,
    disable_comment: disableComment,
    disable_duet: !settings.allowDuet || !!creator?.duetDisabled,
    disable_stitch: !settings.allowStitch || !!creator?.stitchDisabled,
    brand_content_toggle: settings.brandedContent,
    brand_organic_toggle: settings.yourBrand,
    is_aigc: settings.isAigc,
  };
}

/** Composes the caption TikTok receives (caption + hashtags). */
export function composeTikTokCaption(caption: string, hashtags: string[] | null | undefined): string {
  return caption + (hashtags?.length ? `\n\n${hashtags.join(' ')}` : '');
}

export function isTikTokContentAudited(): boolean {
  return process.env.TIKTOK_CONTENT_AUDITED === 'true';
}
