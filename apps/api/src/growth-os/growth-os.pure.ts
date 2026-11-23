/**
 * Growth OS rules that need no database or AI call, so they can be tested
 * directly: link and handle cleaning, lead scoring, plan and draft checks,
 * opt-out detection, contact limits and spend limits. The agents may suggest
 * things; these functions decide what is allowed to be saved or sent on.
 */
import { AGENT_KEYS, type AgentKey } from './growth-os.agents';

export const TASK_STATUS = ['PENDING', 'RUNNING', 'WAITING_FOR_APPROVAL', 'NEEDS_INPUT', 'COMPLETED', 'FAILED', 'CANCELLED'] as const;
export type TaskStatus = (typeof TASK_STATUS)[number];

/** The line every outreach draft ends with, added by code so no draft can skip it. */
export const OPT_OUT_LINE = "If this isn't relevant, just say so and I won't contact you again.";

const WORKER_AGENTS: AgentKey[] = ['market_intel', 'lead_gen', 'outreach'];
const RANK: Record<string, number> = { market_intel: 0, lead_gen: 1, outreach: 2 };

export function clip(value: unknown, max: number): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function parseJsonLoose<T = any>(text: string): T | null {
  if (!text) return null;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)) as T; } catch { return null; }
}

export function normalizeHandle(handle: unknown): string | null {
  const h = String(handle ?? '').trim().replace(/^@+/, '').toLowerCase();
  return /^[a-z0-9._-]{1,60}$/.test(h) ? h : null;
}

/** https/http profile link, lower-cased host without www, no query, hash or trailing slash. Anything else is rejected. */
export function normalizeProfileUrl(raw: unknown): string | null {
  let url: URL;
  try { url = new URL(String(raw ?? '').trim()); } catch { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (!host.includes('.') || host === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return null;
  const path = url.pathname.replace(/\/+$/, '');
  return `https://${host}${path}`;
}

export function platformOf(profileUrl: string): string {
  const host = profileUrl.replace(/^https:\/\//, '').split('/')[0];
  if (host.endsWith('tiktok.com')) return 'TIKTOK';
  if (host.endsWith('instagram.com')) return 'INSTAGRAM';
  if (host.endsWith('linkedin.com')) return 'LINKEDIN';
  if (host.endsWith('youtube.com') || host === 'youtu.be') return 'YOUTUBE';
  if (host === 'x.com' || host.endsWith('twitter.com')) return 'X';
  return 'WEB';
}

export function handleFromUrl(profileUrl: string): string | null {
  const m = profileUrl.match(/\/@([a-z0-9._-]+)/i) || profileUrl.match(/(?:instagram\.com|linkedin\.com\/in|x\.com|twitter\.com)\/([a-z0-9._-]+)/i);
  return m ? normalizeHandle(m[1]) : null;
}

/** One person, one key: the same profile never becomes two leads. */
export function leadDedupeKey(profileUrl: string, handle?: string | null): string {
  const platform = platformOf(profileUrl);
  const h = normalizeHandle(handle) || handleFromUrl(profileUrl);
  return h ? `${platform.toLowerCase()}:${h}` : profileUrl;
}

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
export function isEmail(value: unknown): boolean {
  return EMAIL.test(String(value ?? '')) && !/\s/.test(String(value ?? '').trim());
}

/**
 * A contact is only kept when a person supplied it or it appears in the public
 * text they pasted. An AI model is never a source of contact details.
 */
export function pickPublicContact(provided: unknown, publicText: unknown): string | null {
  const p = String(provided ?? '').trim();
  if (p && (isEmail(p) || normalizeProfileUrl(p))) return p.slice(0, 200);
  const found = String(publicText ?? '').match(EMAIL);
  return found ? found[0].toLowerCase() : null;
}

export interface ScoreInput { aiFit: number; hasContact: boolean; audienceSize: number | null; nicheMatch: boolean }
/**
 * 0-100. Fit judged by the model counts for at most 50; the rest is rules:
 * a legitimate contact channel (15), an audience size someone gave us in the
 * useful range (15) and a niche the campaign targets (20).
 */
export function scoreLead(input: ScoreInput): { score: number; reason: string } {
  const fit = Math.max(0, Math.min(100, Math.round(Number(input.aiFit) || 0)));
  const parts: string[] = [`fit ${Math.round(fit / 2)}/50`];
  let score = Math.round(fit / 2);
  if (input.hasContact) { score += 15; parts.push('public contact 15/15'); } else parts.push('no public contact 0/15');
  const size = input.audienceSize;
  if (size && size >= 1_000 && size <= 500_000) { score += 15; parts.push('audience in range 15/15'); } else parts.push('audience unknown or out of range 0/15');
  if (input.nicheMatch) { score += 20; parts.push('target niche 20/20'); } else parts.push('not a target niche 0/20');
  return { score: Math.min(100, score), reason: parts.join(', ') };
}

export function nicheMatches(niche: string | null | undefined, targets: string[]): boolean {
  const n = String(niche ?? '').toLowerCase();
  if (!n || !targets.length) return false;
  return targets.some((t) => t && (n.includes(t.toLowerCase()) || t.toLowerCase().includes(n)));
}

export interface PlanStep { agent: AgentKey; objective: string; expectedOutput: string }
export interface Plan { summary: string; steps: PlanStep[]; usedFallback: boolean }

export function fallbackPlan(objective: string): Plan {
  return {
    summary: 'Default plan: research the market, find prospects, draft outreach for approval.',
    usedFallback: true,
    steps: [
      { agent: 'market_intel', objective: `Assess the market for: ${clip(objective, 300)}`, expectedOutput: 'Findings with sources and confidence, and recommended niches.' },
      { agent: 'lead_gen', objective: `Qualify prospects for: ${clip(objective, 300)}`, expectedOutput: 'Qualified, de-duplicated leads with a score and the reason.' },
      { agent: 'outreach', objective: `Draft personalised messages for the qualified leads of: ${clip(objective, 300)}`, expectedOutput: 'Message drafts waiting for human approval.' },
    ],
  };
}

/** Accepts only known worker agents, in market > leads > outreach order, within the step limit. Anything else falls back to the default plan. */
export function validatePlan(raw: any, objective: string, maxSteps: number): Plan {
  const steps: PlanStep[] = Array.isArray(raw?.steps) ? raw.steps : [];
  const clean = steps
    .filter((s) => s && WORKER_AGENTS.includes(s.agent))
    .map((s) => ({ agent: s.agent as AgentKey, objective: clip(s.objective, 400), expectedOutput: clip(s.expectedOutput, 300) }))
    .filter((s) => s.objective)
    .sort((a, b) => RANK[a.agent] - RANK[b.agent])
    .slice(0, Math.max(1, maxSteps));
  if (!clean.length) return fallbackPlan(objective);
  return { summary: clip(raw?.summary, 400) || 'Plan from the Growth Manager.', steps: clean, usedFallback: false };
}

export interface Finding { claim: string; sourceId: string | null; confidence: 'high' | 'medium' | 'low'; verified: boolean }
/** A claim counts as sourced only if it points at a source that was actually supplied. Everything else is marked unverified and low confidence. */
export function validateFindings(raw: any, sourceIds: string[]): { findings: Finding[]; niches: string[]; caveats: string } {
  const known = new Set(sourceIds);
  const findings: Finding[] = (Array.isArray(raw?.findings) ? raw.findings : []).slice(0, 15).map((f: any) => {
    const sid = f?.sourceId != null && known.has(String(f.sourceId)) ? String(f.sourceId) : null;
    const wanted = ['high', 'medium', 'low'].includes(f?.confidence) ? f.confidence : 'low';
    return { claim: clip(f?.claim, 400), sourceId: sid, confidence: sid ? wanted : 'low', verified: !!sid };
  }).filter((f: Finding) => f.claim);
  const niches = (Array.isArray(raw?.recommendedNiches) ? raw.recommendedNiches : []).slice(0, 8).map((n: unknown) => clip(n, 60)).filter(Boolean);
  return { findings, niches, caveats: clip(raw?.caveats, 500) };
}

const BANNED_CLAIMS: RegExp[] = [
  /\b(generat\w*|creat\w*|mak\w*|produc\w*)\s+(your\s+|original\s+|ai\s+)*videos?\b/i,
  /\bai\s+video\s+(generator|generation|creation|maker)\b/i,
  /\bguarantee\w*\b/i,
  /\b(100%|double your|10x|10 times)\b/i,
];

export function violatesClaims(text: string): string | null {
  for (const rx of BANNED_CLAIMS) if (rx.test(text)) return rx.source;
  return null;
}

export interface DraftOut { subject: string | null; body: string }
/** A draft must be a sensible length, make no banned claim, and always carries the opt-out line. */
export function validateDraft(raw: any, channel: string): DraftOut | null {
  const body = String(raw?.body ?? '').replace(/\r/g, '').trim();
  if (body.length < 40 || body.length > 900) return null;
  const subject = channel === 'EMAIL' ? clip(raw?.subject, 120) : '';
  if (channel === 'EMAIL' && !subject) return null;
  if (violatesClaims(`${subject} ${body}`)) return null;
  const withOptOut = body.includes(OPT_OUT_LINE) ? body : `${body}\n\n${OPT_OUT_LINE}`;
  return { subject: subject || null, body: withOptOut };
}

export function isOptOut(reply: string): boolean {
  return /\b(stop|unsubscribe|remove me|not interested|no thanks|opt[- ]?out|leave me alone|don'?t (contact|message|email|dm)|do not (contact|message|email))\b/i.test(String(reply ?? ''));
}

export interface ContactCheck { channel: string; outreachStatus: string; suppressed: boolean; publicContact: string | null; profileUrl: string; lastDraftAt: Date | null }
/** Whether a draft may be prepared for this lead now. Never decides to send. */
export function canDraftFor(lead: ContactCheck, cooldownDays: number, now = new Date()): { ok: boolean; reason: string } {
  if (lead.suppressed) return { ok: false, reason: 'opted out' };
  if (lead.outreachStatus !== 'NEW') return { ok: false, reason: `already ${lead.outreachStatus.toLowerCase()}` };
  if (lead.channel === 'EMAIL' && !isEmail(lead.publicContact)) return { ok: false, reason: 'no public email' };
  if (!lead.profileUrl) return { ok: false, reason: 'no profile link' };
  if (lead.lastDraftAt && now.getTime() - lead.lastDraftAt.getTime() < cooldownDays * 86_400_000) return { ok: false, reason: 'contacted too recently' };
  return { ok: true, reason: 'eligible' };
}

export interface Limits { paused: boolean; dailyTokenBudget: number | null; monthlyTokenBudget: number | null; dailyUsdBudget: number | null; monthlyUsdBudget: number | null }
export interface Spend { dayTokens: number; monthTokens: number; dayUsd: number; monthUsd: number; agentDayTokens: number }
/** Allows a run only while every configured limit still has room. A paused system or a spent budget stops AI calls. */
export function budgetGate(limits: Limits, spend: Spend, agentDailyTokenBudget: number | null): { allowed: boolean; reason: string } {
  if (limits.paused) return { allowed: false, reason: 'Growth OS is paused.' };
  if (limits.dailyTokenBudget != null && spend.dayTokens >= limits.dailyTokenBudget) return { allowed: false, reason: 'Daily token budget reached.' };
  if (limits.monthlyTokenBudget != null && spend.monthTokens >= limits.monthlyTokenBudget) return { allowed: false, reason: 'Monthly token budget reached.' };
  if (limits.dailyUsdBudget != null && spend.dayUsd >= limits.dailyUsdBudget) return { allowed: false, reason: 'Daily spending limit reached.' };
  if (limits.monthlyUsdBudget != null && spend.monthUsd >= limits.monthlyUsdBudget) return { allowed: false, reason: 'Monthly spending limit reached.' };
  if (agentDailyTokenBudget != null && spend.agentDayTokens >= agentDailyTokenBudget) return { allowed: false, reason: "This agent's daily token budget is reached." };
  return { allowed: true, reason: 'ok' };
}

export interface Candidate { profileUrl: string; name: string; country: string | null; niche: string | null; publicContact: string | null; audienceSize: number | null; notes: string; handle: string | null }
/**
 * One prospect per line: profile link | name | country | niche | public contact | notes.
 * Only the link is required. Lines with a bad link are reported, not guessed at.
 */
export function parseProspectLines(text: string, max = 200): { candidates: Candidate[]; rejected: { line: number; reason: string }[] } {
  const candidates: Candidate[] = [];
  const rejected: { line: number; reason: string }[] = [];
  const seen = new Set<string>();
  String(text ?? '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    if (candidates.length >= max) { rejected.push({ line: i + 1, reason: `more than ${max} lines` }); return; }
    const [link, name, country, niche, contact, ...rest] = line.split('|').map((x) => x.trim());
    const url = normalizeProfileUrl(link);
    if (!url) { rejected.push({ line: i + 1, reason: 'not a valid profile link' }); return; }
    const key = leadDedupeKey(url);
    if (seen.has(key)) { rejected.push({ line: i + 1, reason: 'duplicate in this list' }); return; }
    seen.add(key);
    const notes = clip(rest.join(' | '), 1200);
    const sizeMatch = notes.match(/\b(\d[\d,.]*)\s*(k|m)?\s*followers\b/i);
    let audienceSize: number | null = null;
    if (sizeMatch) {
      const n = parseFloat(sizeMatch[1].replace(/,/g, ''));
      if (Number.isFinite(n)) audienceSize = Math.round(n * (sizeMatch[2]?.toLowerCase() === 'm' ? 1_000_000 : sizeMatch[2]?.toLowerCase() === 'k' ? 1_000 : 1));
    }
    candidates.push({ profileUrl: url, name: clip(name, 120) || (handleFromUrl(url) ?? url), country: clip(country, 60) || null, niche: clip(niche, 80) || null, publicContact: contact || null, audienceSize, notes, handle: handleFromUrl(url) });
  });
  return { candidates, rejected };
}

export function isAgentKey(value: string): value is AgentKey {
  return (AGENT_KEYS as readonly string[]).includes(value);
}
