/**
 * Changes Kayo can suggest. The model never executes anything and never names
 * a record id: it names an action type and a short ref (D1, S2, F1) from the
 * ACCOUNT block. The server maps the ref to a real post it loaded for this
 * brand in the same request, validates every parameter, writes the plain
 * summary itself from the real record, and stores a single-use proposal bound
 * to one user. Only that user's own button press (the confirm endpoint) runs
 * it. Pure functions: tests/kayo-proposals.test.cjs.
 */

import { roleCan, type BrandPermission } from '../auth/permissions';
import { isStaffWriter } from './kayo-platform';

export const PROPOSAL_ACTIONS = [
  'approve_post', 'reject_post', 'reschedule_post', 'retry_post', 'edit_caption',
  'pause_autopilot', 'resume_autopilot', 'add_avoid_topic', 'add_banned_phrase', 'retry_upload',
] as const;
export type ProposalAction = (typeof PROPOSAL_ACTIONS)[number];

/** 'staff' = Oyinca platform OWNER/ADMIN (User.platformRole), not a workspace role. */
export const PROPOSAL_PERMISSION: Record<ProposalAction, BrandPermission | 'staff'> = {
  retry_upload: 'staff',
  approve_post: 'publish', reject_post: 'publish', reschedule_post: 'publish', retry_post: 'publish',
  pause_autopilot: 'publish', resume_autopilot: 'publish',
  edit_caption: 'edit', add_avoid_topic: 'edit', add_banned_phrase: 'edit',
};

/** Which post states each action may start from (re-checked again at confirm time). */
export const PROPOSAL_STATES: Partial<Record<ProposalAction, string[]>> = {
  approve_post: ['NEEDS_APPROVAL'],
  reject_post: ['NEEDS_APPROVAL', 'SCHEDULED'],
  reschedule_post: ['NEEDS_APPROVAL', 'SCHEDULED'],
  edit_caption: ['NEEDS_APPROVAL', 'SCHEDULED'],
  retry_post: ['FAILED'],
};

export const PROPOSAL_TTL_MS = 10 * 60_000;
export const MAX_PROPOSALS = 2;
export const CAPTION_MAX = 2200;
export const RULE_TEXT_MAX = 60;
export const BRAIN_LIST_MAX = 30;

export interface RefEntry { id: string; status: string; caption: string; scheduledAt: string | null; /** A TikTok target while Direct Post is on: approving or re-wording without the settings card sends it through the TikTok inbox. */ tiktokInbox?: boolean }
export type KayoRefs = Record<string, RefEntry>;

export interface ProposalDraft {
  action: ProposalAction;
  targetId: string | null;
  params: Record<string, unknown>;
  summary: string;
  /** retry only: the post may already be live, so the card must make the user confirm they checked. */
  needsNotPublishedCheck?: boolean;
}

const POST_ACTIONS: ProposalAction[] = ['approve_post', 'reject_post', 'reschedule_post', 'retry_post', 'edit_caption'];
const REF_PREFIX: Partial<Record<ProposalAction, RegExp>> = {
  approve_post: /^D\d+$/, reject_post: /^[DS]\d+$/, reschedule_post: /^[DS]\d+$/, edit_caption: /^[DS]\d+$/, retry_post: /^F\d+$/,
};

const quote = (t: string, n = 80) => `“${t.replace(/\s+/g, ' ').trim().slice(0, n)}${t.length > n ? '…' : ''}”`;
const oneLine = (t: unknown) => (typeof t === 'string' ? t.replace(/\s+/g, ' ').trim() : '');

function fmtWhen(iso: string, timezone?: string | null): string {
  const d = new Date(iso);
  for (const tz of [timezone, 'UTC']) {
    if (!tz) continue;
    try {
      return new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZoneName: 'short' }).format(d);
    } catch { /* unknown zone: try UTC */ }
  }
  return d.toISOString();
}

export interface DraftContext { refs: KayoRefs; role: string | null; now?: number; autopilotState?: string | null; timezone?: string | null; platformRole?: string | null; platformRefs?: Record<string, { id: string; file: string; status: string }> }

/** Turn the model's suggested changes into validated drafts. Anything doubtful is dropped, never repaired. */
export function buildProposalDrafts(raw: unknown, ctx: DraftContext): ProposalDraft[] {
  if (!Array.isArray(raw)) return [];
  const now = ctx.now ?? Date.now();
  const out: ProposalDraft[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= MAX_PROPOSALS) break;
    if (!item || typeof item !== 'object') continue;
    const type = (item as any).type;
    if (typeof type !== 'string' || !(PROPOSAL_ACTIONS as readonly string[]).includes(type)) continue;
    const action = type as ProposalAction;
    const need = PROPOSAL_PERMISSION[action];
    if (need === 'staff' ? !isStaffWriter(ctx.platformRole) : !roleCan(ctx.role, need)) continue;

    let draft: ProposalDraft | null = null;
    if (action === 'retry_upload') {
      const ref = (item as any).ref;
      if (typeof ref !== 'string' || !/^U\d+$/.test(ref)) continue;
      const up = ctx.platformRefs && Object.prototype.hasOwnProperty.call(ctx.platformRefs, ref) ? ctx.platformRefs[ref] : undefined;
      if (!up) continue;
      draft = { action, targetId: up.id, params: {}, summary: `Re-run processing for the upload ${quote(up.file, 60)} (${up.status.toLowerCase()}). The customer’s post is not touched.` };
    } else if (POST_ACTIONS.includes(action)) {
      const ref = (item as any).ref;
      if (typeof ref !== 'string' || !REF_PREFIX[action]!.test(ref)) continue;
      const target = Object.prototype.hasOwnProperty.call(ctx.refs, ref) ? ctx.refs[ref] : undefined;
      if (!target || !PROPOSAL_STATES[action]!.includes(target.status)) continue;
      const label = quote(target.caption || '(no caption)');
      const inboxNote = target.tiktokInbox ? ' It will go to your TikTok inbox for you to finish there, because the TikTok privacy and disclosure choices are made on the draft itself.' : '';
      if (action === 'approve_post') draft = { action, targetId: target.id, params: {}, summary: `Approve the draft ${label} so it is scheduled.${inboxNote}` };
      else if (action === 'reject_post') draft = { action, targetId: target.id, params: {}, summary: `Reject ${label}. It will not be posted.` };
      else if (action === 'retry_post') {
        draft = { action, targetId: target.id, params: {}, summary: `Send ${label} to TikTok again.`, needsNotPublishedCheck: true };
      } else if (action === 'edit_caption') {
        const caption = typeof (item as any).caption === 'string' ? (item as any).caption.trim() : '';
        if (!caption || caption.length > CAPTION_MAX) continue;
        draft = { action, targetId: target.id, params: { caption }, summary: `Change the caption of ${label} to: ${quote(caption, 300)}${target.tiktokInbox && target.status === 'SCHEDULED' ? ' If you already confirmed TikTok settings for it, TikTok will send it to your TikTok inbox to finish instead.' : ''}` };
      } else {
        const at = typeof (item as any).scheduledAt === 'string' ? new Date((item as any).scheduledAt) : null;
        if (!at || Number.isNaN(at.getTime())) continue;
        const delta = at.getTime() - now;
        if (delta < 5 * 60_000 || delta > 60 * 86_400_000) continue;
        const iso = at.toISOString();
        draft = { action, targetId: target.id, params: { scheduledAt: iso }, summary: `Move ${label} to ${fmtWhen(iso, ctx.timezone)}.` };
      }
    } else if (action === 'pause_autopilot') {
      if (ctx.autopilotState === 'PAUSED') continue;
      draft = { action, targetId: null, params: {}, summary: 'Pause Autopilot. Content is still prepared, but nothing publishes until you approve it.' };
    } else if (action === 'resume_autopilot') {
      if (ctx.autopilotState === 'ACTIVE') continue;
      draft = { action, targetId: null, params: {}, summary: 'Resume Autopilot so Oyinca prepares and publishes automatically.' };
    } else {
      const text = oneLine((item as any).text);
      if (!text || text.length > RULE_TEXT_MAX) continue;
      draft = action === 'add_avoid_topic'
        ? { action, targetId: null, params: { text }, summary: `Add ${quote(text)} to the topics Oyinca never mentions.` }
        : { action, targetId: null, params: { text }, summary: `Add ${quote(text)} to the phrases Oyinca never uses.` };
    }
    const key = `${draft.action}:${draft.targetId ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(draft);
  }
  return out;
}

/** Add to a Brain list: case-insensitive dedupe, capped, existing entries kept. */
export function mergeRule(existing: unknown, text: string): string[] | null {
  const list = Array.isArray(existing) ? existing.filter((x): x is string => typeof x === 'string') : [];
  if (list.some((x) => x.trim().toLowerCase() === text.trim().toLowerCase())) return null;
  if (list.length >= BRAIN_LIST_MAX) return null;
  return [...list, text.trim()];
}
