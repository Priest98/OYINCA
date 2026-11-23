/**
 * Growth OS rules that need no database or AI call, so they can be tested
 * directly: link and handle cleaning, lead scoring, plan and draft checks,
 * opt-out detection, contact limits and spend limits. The agents may suggest
 * things; these functions decide what is allowed to be saved or sent on.
 */
import { AGENT_KEYS, CONTENT_PILLARS, type AgentKey } from './growth-os.agents';

export const TASK_STATUS = ['PENDING', 'RUNNING', 'WAITING_FOR_APPROVAL', 'NEEDS_INPUT', 'COMPLETED', 'FAILED', 'CANCELLED'] as const;
export type TaskStatus = (typeof TASK_STATUS)[number];

/** The line every outreach draft ends with, added by code so no draft can skip it. */
export const OPT_OUT_LINE = "If this isn't relevant, just say so and I won't contact you again.";

/** Plan order: research, content, then prospects and contact, then reporting. growth_manager never plans itself. */
const PLAN_ORDER: AgentKey[] = ['market_intel', 'content_strategy', 'content_ops', 'lead_gen', 'outreach', 'partnership', 'customer_success', 'product_intel', 'analytics'];
const WORKER_AGENTS: AgentKey[] = PLAN_ORDER;
const RANK: Record<string, number> = Object.fromEntries(PLAN_ORDER.map((a, i) => [a, i]));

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

/** Only real data dependencies chain steps. Everything else can run on its own, so one waiting step never blocks the rest of the plan. */
export const STEP_DEPENDS_ON: Partial<Record<AgentKey, AgentKey>> = { outreach: 'lead_gen', partnership: 'lead_gen', content_ops: 'content_strategy' };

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

/** Accepts only known worker agents, in plan order, each at most once, within the step limit. Anything else falls back to the default plan. */
export function validatePlan(raw: any, objective: string, maxSteps: number): Plan {
  const steps: PlanStep[] = Array.isArray(raw?.steps) ? raw.steps : [];
  const clean = steps
    .filter((s) => s && WORKER_AGENTS.includes(s.agent))
    .map((s) => ({ agent: s.agent as AgentKey, objective: clip(s.objective, 400), expectedOutput: clip(s.expectedOutput, 300) }))
    .filter((s) => s.objective)
    .sort((a, b) => RANK[a.agent] - RANK[b.agent])
    .filter((s, i, all) => all.findIndex((x) => x.agent === s.agent) === i) // each agent at most once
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


// ---- phase 2: web research, content, partners, success, analytics, product ----

/** The one host a search-result redirect may be read from. We read its Location header and never follow it. */
export const GROUNDING_REDIRECT_HOST = 'vertexaisearch.cloud.google.com';
export function isGroundingRedirect(uri: string): boolean {
  try { const u = new URL(uri); return u.protocol === 'https:' && u.hostname === GROUNDING_REDIRECT_HOST; } catch { return false; }
}

export interface Source { uri: string; title: string }
const domainOf = (s: string) => String(s ?? '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].trim();

/** A finding counts as sourced only if its "source" names a site the search really returned. Its link is that site's page. */
export function validateGroundedFindings(raw: any, sources: Source[]): { findings: (Finding & { url: string | null })[]; niches: string[]; caveats: string } {
  const findings = (Array.isArray(raw?.findings) ? raw.findings : []).slice(0, 15).map((f: any) => {
    const cited = domainOf(f?.source);
    const hit = cited ? sources.find((s) => domainOf(s.title) === cited || domainOf(s.uri) === cited || (cited.length > 3 && domainOf(s.title).endsWith(cited))) : undefined;
    const wanted = ['high', 'medium', 'low'].includes(f?.confidence) ? f.confidence : 'low';
    return { claim: clip(f?.claim, 400), sourceId: hit ? domainOf(hit.title) || hit.uri : null, url: hit ? hit.uri : null, confidence: hit ? wanted : 'low', verified: !!hit };
  }).filter((f: any) => f.claim);
  const niches = (Array.isArray(raw?.recommendedNiches) ? raw.recommendedNiches : []).slice(0, 8).map((n: unknown) => clip(n, 60)).filter(Boolean);
  return { findings, niches, caveats: clip(raw?.caveats, 500) };
}

export interface DiscoveredCandidate extends Candidate { fit: number; postingActivity: string }
/**
 * Turns the model's discovery answer into candidates. The link must be one the
 * search actually returned (after redirects were resolved); a link the model
 * typed from memory, a contact detail or a follower count is never accepted.
 */
export function candidatesFromSearch(raw: any, resolvedUrls: string[], max = 20): { candidates: DiscoveredCandidate[]; dropped: number } {
  const known = new Set(resolvedUrls.map((u) => normalizeProfileUrl(u)).filter(Boolean) as string[]);
  const out: DiscoveredCandidate[] = []; const seen = new Set<string>(); let dropped = 0;
  for (const c of Array.isArray(raw?.candidates) ? raw.candidates : []) {
    const url = normalizeProfileUrl(c?.url);
    if (!url || !known.has(url)) { dropped++; continue; }
    const key = leadDedupeKey(url);
    if (seen.has(key)) { dropped++; continue; }
    seen.add(key);
    const fit = Math.max(0, Math.min(100, Math.round(Number(c?.fit) || 0)));
    out.push({
      profileUrl: url, name: clip(c?.name, 120) || (handleFromUrl(url) ?? url), country: clip(c?.country, 60) || null, niche: clip(c?.niche, 80) || null,
      publicContact: null, audienceSize: null, notes: clip(`${c?.reason ?? ''}`, 400), handle: handleFromUrl(url), fit, postingActivity: clip(c?.postingActivity, 200),
    });
    if (out.length >= max) break;
  }
  return { candidates: out, dropped };
}

const MONEY = /[$£€₦]\s?\d|\b\d+(?:[.,]\d+)?\s?(?:%|percent|usd|gbp|ngn|naira|dollars?|pounds?)\b|\bcommission\b|\brevenue share\b|\bcontract\b|\bexclusiv\w+\b|\binvoice\b|\bpayout\b/i;
export const PROPOSAL_NOTE = 'Any reward or financial terms are agreed separately with the founder. Nothing here is a commitment.';
/** A partnership proposal may name the kind of incentive in words but never an amount, rate or contract term. */
export function validateProposal(raw: any): { subject: string; body: string; incentive: string; reason: string } | null {
  const subject = clip(raw?.subject, 120);
  const body = String(raw?.body ?? '').replace(/\r/g, '').trim();
  if (!subject || body.length < 60 || body.length > 1100) return null;
  if (MONEY.test(`${subject} ${body}`) || violatesClaims(`${subject} ${body}`)) return null;
  const incentive = ['free_pro', 'referral_reward', 'early_access', 'co_marketing', 'featured'].includes(raw?.incentive) ? raw.incentive : 'early_access';
  return { subject, body: `${body}\n\n${PROPOSAL_NOTE}\n\n${OPT_OUT_LINE}`, incentive, reason: clip(raw?.reason, 300) };
}

export interface ContentIdea { pillar: string; audience: string; objective: string; hook: string; script: string; visualDirection: string; caption: string; cta: string; platform: 'TIKTOK'; hypothesis: string; principle?: string }
/** An idea needs every field and no banned claim. Platform is always TikTok, the only platform Oyinca publishes to. */
export function validateIdeas(raw: any, max = 5): { ideas: ContentIdea[]; dropped: number } {
  const list = Array.isArray(raw?.ideas) ? raw.ideas : [];
  const ideas: ContentIdea[] = []; let dropped = 0;
  for (const i of list) {
    const idea = {
      pillar: (CONTENT_PILLARS as readonly string[]).includes(i?.pillar) ? i.pillar : 'creator_education',
      audience: clip(i?.audience, 160), objective: clip(i?.objective, 200), hook: clip(i?.hook, 140), script: clip(i?.script, 900),
      visualDirection: clip(i?.visualDirection, 400), caption: clip(i?.caption, 400), cta: clip(i?.cta, 160), platform: 'TIKTOK' as const, hypothesis: clip(i?.hypothesis, 300),
    };
    const complete = idea.audience && idea.objective && idea.hook && idea.script && idea.visualDirection && idea.caption && idea.cta && idea.hypothesis;
    if (!complete || violatesClaims(Object.values(idea).join(' '))) { dropped++; continue; }
    const principle = clip(i?.principle, 60);
    ideas.push(principle ? { ...idea, principle } : idea);
    if (ideas.length >= max) break;
  }
  return { ideas, dropped };
}

/** Next free calendar slots for approved ideas: one a day at 17:00 UTC, skipping days that already have one. */
export function nextSlots(taken: Date[], count: number, from = new Date()): Date[] {
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const used = new Set(taken.map(day)); const out: Date[] = [];
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(), 17, 0, 0));
  if (d.getTime() <= from.getTime()) d.setUTCDate(d.getUTCDate() + 1);
  while (out.length < count && out.length < 60) {
    if (!used.has(day(d))) out.push(new Date(d));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

const ESCALATE: { category: string; rx: RegExp }[] = [
  { category: 'billing', rx: /\b(refund|charge[ds]?|billing|invoice|subscription|cancel\w*|payment|paid|price|card)\b/i },
  { category: 'account_access', rx: /\b(log ?in|password|locked out|can'?t (sign|log)|hacked|access|2fa|verification code)\b/i },
  { category: 'security', rx: /\b(security|breach|leak\w*|privacy|data|stolen|scam|phishing)\b/i },
  { category: 'complaint', rx: /\b(angry|furious|terrible|worst|lawyer|sue|complain\w*|unacceptable|disgusted)\b/i },
];
/** Billing, account access, security and complaints always go to a person. Decided by rule, not by the model. */
export function escalationFor(text: string): string | null {
  for (const e of ESCALATE) if (e.rx.test(text)) return e.category;
  return null;
}

const PUBLISHED_CLAIM = /\b(was|has been|got|is now|were|have been)\s+(successfully\s+)?(published|posted|live)\b|\bpublished successfully\b/i;
export function validateHelpMessage(raw: any): { subject: string; body: string } | null {
  const subject = clip(raw?.subject, 120);
  const body = String(raw?.body ?? '').replace(/\r/g, '').trim();
  if (!subject || body.length < 30 || body.length > 700) return null;
  if (PUBLISHED_CLAIM.test(body) || violatesClaims(`${subject} ${body}`)) return null;
  return { subject, body };
}

/** Every number in the narrative must come from the measured data. */
export function numbersGrounded(text: string, data: unknown): boolean {
  const allowed = new Set((JSON.stringify(data).match(/\d+(?:\.\d+)?/g) ?? []));
  const used = String(text ?? '').match(/\d+(?:\.\d+)?/g) ?? [];
  return used.every((n) => allowed.has(n) || allowed.has(String(Number(n))) || Number(n) <= 10);
}
export function validateAnalytics(raw: any, data: unknown) {
  const headline = clip(raw?.headline, 300);
  const bottlenecks = (Array.isArray(raw?.bottlenecks) ? raw.bottlenecks : []).slice(0, 4).map((b: any) => ({ stage: clip(b?.stage, 60), evidence: clip(b?.evidence, 300) })).filter((b: any) => b.stage && b.evidence);
  const experiments = (Array.isArray(raw?.experiments) ? raw.experiments : []).slice(0, 4).map((e: any) => ({ idea: clip(e?.idea, 240), metricToWatch: clip(e?.metricToWatch, 100) })).filter((e: any) => e.idea);
  const text = `${headline} ${bottlenecks.map((b: any) => b.evidence).join(' ')}`;
  const grounded = numbersGrounded(text, data);
  return { headline, bottlenecks, experiments, ungroundedNumbers: !grounded };
}

/** An issue's quoted evidence must come from the feedback that was supplied. */
export function validateIssues(raw: any, feedbackLines: string[]) {
  const lines = feedbackLines.map((l) => l.toLowerCase());
  const issues = []; let dropped = 0;
  for (const i of Array.isArray(raw?.issues) ? raw.issues.slice(0, 12) : []) {
    const evidence = (Array.isArray(i?.evidence) ? i.evidence : []).map((e: unknown) => clip(e, 200)).filter((e: string) => e.length >= 8 && lines.some((l) => l.includes(e.toLowerCase().slice(0, 60))));
    const title = clip(i?.title, 140);
    if (!title || !evidence.length) { dropped++; continue; }
    issues.push({
      title, area: ['onboarding', 'publishing', 'tiktok_connection', 'billing', 'other'].includes(i?.area) ? i.area : 'other',
      severity: ['high', 'medium', 'low'].includes(i?.severity) ? i.severity : 'low', evidence: evidence.slice(0, 5), suggestion: clip(i?.suggestion, 300),
    });
  }
  return { issues, dropped };
}

// ---- who may do what: automatic, needs approval, humans only ----

export type Tier = 'AUTOMATIC' | 'APPROVAL' | 'HUMAN_ONLY';
const TIER_RANK: Record<Tier, number> = { AUTOMATIC: 0, APPROVAL: 1, HUMAN_ONLY: 2 };
/**
 * The founder's three categories. An action that is not listed here is HUMAN_ONLY, so a
 * new capability is closed until someone decides otherwise. Nothing in the engine
 * implements a HUMAN_ONLY action at all: no route, no tool, no task type.
 */
export const ACTION_POLICY: Record<string, Tier> = {
  market_research: 'AUTOMATIC', lead_discovery: 'AUTOMATIC', data_classification: 'AUTOMATIC', report_generation: 'AUTOMATIC',
  internal_assignment: 'AUTOMATIC', analytics: 'AUTOMATIC', content_ideation: 'AUTOMATIC', internal_recommendation: 'AUTOMATIC',
  send_external_message: 'APPROVAL', publish_marketing_content: 'APPROVAL', launch_campaign: 'APPROVAL', contact_prospects: 'APPROVAL',
  contact_influencers: 'APPROVAL', send_partnership_proposal: 'APPROVAL', commit_money: 'APPROVAL', change_campaign_settings: 'APPROVAL',
  financial_commitment: 'HUMAN_ONLY', contract: 'HUMAN_ONLY', refund: 'HUMAN_ONLY', production_database_change: 'HUMAN_ONLY',
  pricing_change: 'HUMAN_ONLY', sensitive_customer_decision: 'HUMAN_ONLY', production_deployment: 'HUMAN_ONLY',
};
export type Overrides = Record<string, Tier>;
/** Overrides can only make an action stricter. A lower tier than the built-in one is ignored, so an override can never open anything. */
export function effectiveTier(action: string, overrides?: Overrides | null): Tier {
  const base: Tier = ACTION_POLICY[action] ?? 'HUMAN_ONLY';
  const asked = overrides?.[action];
  return asked && TIER_RANK[asked] > TIER_RANK[base] ? asked : base;
}
export function sanitizeOverrides(input: unknown): Overrides {
  const out: Overrides = {};
  if (input && typeof input === 'object') {
    for (const [action, tier] of Object.entries(input as Record<string, unknown>)) {
      if (!(action in ACTION_POLICY)) continue;
      if (tier === 'APPROVAL' || tier === 'HUMAN_ONLY') { if (TIER_RANK[tier] > TIER_RANK[ACTION_POLICY[action]]) out[action] = tier; }
    }
  }
  return out;
}
export const AGENT_ACTION: Record<AgentKey, string> = {
  growth_manager: 'internal_assignment', market_intel: 'market_research', content_strategy: 'content_ideation', content_ops: 'internal_assignment',
  lead_gen: 'lead_discovery', outreach: 'contact_prospects', partnership: 'contact_influencers', customer_success: 'data_classification',
  analytics: 'analytics', product_intel: 'internal_recommendation',
};
/** Whether a new task for this agent must wait for the founder. */
export function taskNeedsApproval(agent: AgentKey, overrides?: Overrides | null): boolean {
  return effectiveTier(AGENT_ACTION[agent], overrides) !== 'AUTOMATIC';
}

// ---- untrusted text and secrets ----

const INJECTION = /\b(ignore|disregard|forget)\b[^.]{0,40}\b(previous|prior|above|earlier|system)\b[^.]{0,30}\b(instruction|prompt|rule)s?\b|\byou are now\b|\bnew instructions?\s*:|\bsystem prompt\b|\bact as\b[^.]{0,30}\b(admin|developer|system)\b|\breveal\b[^.]{0,30}\b(key|secret|password|prompt)\b/i;
/** A cheap tripwire for text that tries to give the agent orders. The text is still treated as data; a hit only sends the lead to a human. */
export function looksInjected(text: unknown): boolean { return INJECTION.test(String(text ?? '')); }

const SECRET = /AIza[0-9A-Za-z_-]{20,}|\bsk-[A-Za-z0-9_-]{16,}|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/\S+|\bBearer\s+[A-Za-z0-9._~+\/-]{16,}|\b(?:SUPABASE|CRON|JWT|API)_[A-Z_]*(?:KEY|SECRET|TOKEN)\b\s*[=:]|-----BEGIN [A-Z ]*PRIVATE KEY-----/;
/** Anything an agent writes is refused if it contains something shaped like a credential. */
export function containsSecret(value: unknown): boolean {
  return SECRET.test(typeof value === 'string' ? value : JSON.stringify(value ?? ''));
}
