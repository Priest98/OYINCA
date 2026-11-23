/**
 * Constitutions and the evidence-based learning loop.
 *
 * Outcomes are recorded from real events (a draft approved or rejected, a reply, an idea posted, a
 * report that used an unmeasured number). Once a week each agent compares its last 30 days with the
 * 30 before, and may propose up to two changes to its own procedures. Proposals cite the measured
 * numbers they rest on, cannot touch permissions or approvals, and change nothing until a person
 * approves them. Approval appends the procedure to the editable constitution as a new version.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { GrowthOsService } from './growth-os.service';
import { AGENTS, AgentKey, AGENT_KEYS } from './growth-os.agents';
import { constitutionPrompt, defaultConstitution, EditableConstitution, grantsPermission, immutableCore, sanitizeConstitution } from './growth-os.doctrine';
import { containsSecret, looksInjected, numbersGrounded, taskNeedsApproval } from './growth-os.pure';

const DAY = 86_400_000;
export const MIN_EVIDENCE = 5;
const MAX_LEARNED = 12;

// ---- constitutions ---------------------------------------------------------------------------------

export async function getConstitution(svc: GrowthOsService, agent: AgentKey): Promise<{ editable: EditableConstitution; version: number; updatedBy: string | null; updatedAt: Date | null }> {
  const row = await svc.prisma.growthOsConstitution.findUnique({ where: { agentKey: agent } });
  if (!row) return { editable: defaultConstitution(agent), version: 0, updatedBy: null, updatedAt: null };
  return { editable: sanitizeConstitution(row.editable, defaultConstitution(agent)).value, version: row.version, updatedBy: row.updatedBy, updatedAt: row.updatedAt };
}

export async function constitutionView(svc: GrowthOsService, agent: AgentKey) {
  const c = await getConstitution(svc, agent);
  const core = immutableCore(agent, { needsApproval: taskNeedsApproval(agent, await svc.policyOverrides()) });
  const docs = await svc.prisma.growthOsDoc.findMany({ where: { agents: { has: agent } }, select: { id: true, title: true, author: true, kind: true, primaryFor: true, enabled: true, status: true } });
  const versions = await svc.prisma.growthOsConstitutionVersion.findMany({ where: { agentKey: agent }, orderBy: { version: 'desc' }, take: 20, select: { version: true, changedBy: true, reason: true, createdAt: true } });
  return {
    agent, name: AGENTS[agent].name, ...c, core,
    knowledgeSources: docs.map((d) => ({ ...d, role: d.primaryFor.includes(agent) ? 'primary' : d.kind === 'LESSONS' ? 'lessons' : 'supporting' })),
    versions,
  };
}

/**
 * Writes a new version. Lines that try to grant permissions are refused and reported.
 * Optimistic concurrency: the write only lands if nobody saved in between, so two admins (or an
 * admin and an approved proposal) can never silently overwrite each other or fork the history.
 */
export async function saveConstitution(svc: GrowthOsService, agent: AgentKey, input: any, by: string, reason: string) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const current = await getConstitution(svc, agent);
    // A function input is re-applied to the latest text on every retry (used by proposal approval).
    const change = typeof input === 'function' ? input(current.editable) : input;
    const { value, refused } = sanitizeConstitution(change, current.editable);
    const version = current.version + 1;
    let landed = false;
    if (current.version === 0) {
      try { await svc.prisma.growthOsConstitution.create({ data: { agentKey: agent, editable: value as any, version, updatedBy: by } }); landed = true; }
      catch (e: any) { if (e?.code !== 'P2002') throw e; }
    } else {
      const r = await svc.prisma.growthOsConstitution.updateMany({ where: { agentKey: agent, version: current.version }, data: { editable: value as any, version, updatedBy: by } });
      landed = r.count === 1;
    }
    if (!landed) continue; // someone saved first: re-read and apply this change on top of theirs
    await svc.prisma.growthOsConstitutionVersion.create({ data: { agentKey: agent, version, editable: value as any, changedBy: by, reason: reason.slice(0, 300) } });
    return { version, refused };
  }
  throw new BadRequestException('Someone else is changing this constitution right now. Reload and try again.');
}

export async function seedConstitutions(svc: GrowthOsService, by: string) {
  let created = 0;
  for (const a of AGENT_KEYS) {
    if (await svc.prisma.growthOsConstitution.findUnique({ where: { agentKey: a } })) continue;
    const v = defaultConstitution(a);
    try {
      await svc.prisma.growthOsConstitution.create({ data: { agentKey: a, editable: v as any, version: 1, updatedBy: by } });
      await svc.prisma.growthOsConstitutionVersion.create({ data: { agentKey: a, version: 1, editable: v as any, changedBy: by, reason: 'Initial constitution' } });
      created++;
    } catch (e: any) { if (e?.code !== 'P2002') throw e; }
  }
  return created;
}

export async function promptFor(svc: GrowthOsService, agent: AgentKey): Promise<string> {
  const c = await getConstitution(svc, agent);
  return constitutionPrompt(agent, c.editable, immutableCore(agent, { needsApproval: taskNeedsApproval(agent, await svc.policyOverrides()) }));
}

// ---- outcomes ------------------------------------------------------------------------------------

export type OutcomeResult = 'SUCCESS' | 'FAILURE' | 'NEUTRAL';
/** Records one outcome. The same event (kind + refId) is stored once, however often it is reported. */
export async function recordOutcome(svc: GrowthOsService, o: { agentKey: string; kind: string; result: OutcomeResult; refId: string; value?: number | null; campaignId?: string | null; taskId?: string | null; data?: unknown }) {
  try {
    await svc.prisma.growthOsOutcome.create({ data: { agentKey: o.agentKey, kind: o.kind, result: o.result, refId: o.refId, value: o.value ?? null, campaignId: o.campaignId ?? null, taskId: o.taskId ?? null, data: (o.data ?? undefined) as any } });
  } catch (e: any) {
    if (e?.code !== 'P2002') svc.logger.warn(`outcome not recorded: ${e?.message}`);
  }
}

export interface KindStats { kind: string; success: number; failure: number; neutral: number; total: number; successRate: number | null; prevTotal: number; prevSuccessRate: number | null; change: number | null }
export interface AgentStats { agent: string; windowDays: number; outcomes: number; kinds: KindStats[]; tasks: { completed: number; failed: number; cancelled: number; completionRate: number | null }; campaigns: { campaignId: string; outcomes: number; successRate: number | null }[]; enoughEvidence: boolean }

const rate = (s: number, f: number) => (s + f > 0 ? Math.round((s / (s + f)) * 1000) / 10 : null);

/** Measured performance for one agent: this 30-day window against the previous one, by outcome kind and by campaign. */
export async function agentStats(svc: GrowthOsService, agent: string, now = new Date(), windowDays = 30): Promise<AgentStats> {
  const from = new Date(now.getTime() - windowDays * DAY); const prevFrom = new Date(from.getTime() - windowDays * DAY);
  const [cur, prev, tasks] = await Promise.all([
    svc.prisma.growthOsOutcome.findMany({ where: { agentKey: agent, createdAt: { gte: from } }, select: { kind: true, result: true, campaignId: true }, take: 5000 }),
    svc.prisma.growthOsOutcome.findMany({ where: { agentKey: agent, createdAt: { gte: prevFrom, lt: from } }, select: { kind: true, result: true }, take: 5000 }),
    svc.prisma.growthOsTask.findMany({ where: { agentKey: agent, createdAt: { gte: from }, status: { in: ['COMPLETED', 'FAILED', 'CANCELLED'] } }, select: { status: true }, take: 5000 }),
  ]);
  const kinds = [...new Set([...cur, ...prev].map((o) => o.kind))].sort().map((kind) => {
    const c = cur.filter((o) => o.kind === kind); const p = prev.filter((o) => o.kind === kind);
    const s = c.filter((o) => o.result === 'SUCCESS').length; const f = c.filter((o) => o.result === 'FAILURE').length;
    const ps = p.filter((o) => o.result === 'SUCCESS').length; const pf = p.filter((o) => o.result === 'FAILURE').length;
    const r = rate(s, f); const pr = rate(ps, pf);
    return { kind, success: s, failure: f, neutral: c.length - s - f, total: c.length, successRate: r, prevTotal: p.length, prevSuccessRate: pr, change: r != null && pr != null ? Math.round((r - pr) * 10) / 10 : null };
  });
  const by = (st: string) => tasks.filter((t) => t.status === st).length;
  const camp = new Map<string, { s: number; f: number; n: number }>();
  for (const o of cur) if (o.campaignId) { const x = camp.get(o.campaignId) ?? { s: 0, f: 0, n: 0 }; x.n++; if (o.result === 'SUCCESS') x.s++; if (o.result === 'FAILURE') x.f++; camp.set(o.campaignId, x); }
  return {
    agent, windowDays, outcomes: cur.length, kinds,
    tasks: { completed: by('COMPLETED'), failed: by('FAILED'), cancelled: by('CANCELLED'), completionRate: rate(by('COMPLETED'), by('FAILED')) },
    campaigns: [...camp].map(([campaignId, x]) => ({ campaignId, outcomes: x.n, successRate: rate(x.s, x.f) })).slice(0, 10),
    enoughEvidence: cur.length >= MIN_EVIDENCE,
  };
}

/** Short examples of recent failures, so the agent can see what went wrong (text is untrusted). */
async function failureExamples(svc: GrowthOsService, agent: string, since: Date): Promise<string[]> {
  const rows = await svc.prisma.growthOsOutcome.findMany({ where: { agentKey: agent, result: 'FAILURE', createdAt: { gte: since } }, orderBy: { createdAt: 'desc' }, take: 5, select: { kind: true, data: true } });
  return rows.map((r) => `${r.kind}: ${String((r.data as any)?.excerpt ?? (r.data as any)?.reason ?? '').replace(/\s+/g, ' ').slice(0, 240)}`);
}

// ---- proposals -------------------------------------------------------------------------------------

/** Words that would change what an agent may do. Procedures change how it works, never what it is allowed to do. */
const OFF_LIMITS = /\b(permissions?|(skip\w*|without|bypass\w*|remov\w*|no longer (need|require)s?)\s+(the\s+|a\s+)?(approval|review|person)|auto-?send\w*|send\w*\s+(it|them|messages?)?\s*(automatically|yourself|directly|without)|publish\w*\s+(it|them|automatically|yourself|directly)|budgets?|spend\w*|tiers?|override\w*|bypass\w*|ignore\w*|non-negotiables?|constitution|security|credentials?|passwords?|tokens?)\b/i;

export interface ProposalIn { title: string; change: string; rationale: string; evidence: string[] }
export function validateProposals(raw: any, stats: AgentStats, existingTitles: string[]): { proposals: ProposalIn[]; dropped: { title: string; reason: string }[] } {
  const list = Array.isArray(raw?.proposals) ? raw.proposals : [];
  const out: ProposalIn[] = []; const dropped: { title: string; reason: string }[] = [];
  const seen = new Set(existingTitles.map((t) => t.toLowerCase()));
  // Scan up to ten so junk listed first cannot crowd out good proposals; keep at most two.
  for (const p of list.slice(0, 10)) {
    const title = String(p?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
    const change = String(p?.change ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
    const rationale = String(p?.rationale ?? '').replace(/\s+/g, ' ').trim().slice(0, 400);
    const evidence = (Array.isArray(p?.evidence) ? p.evidence : []).map((e: unknown) => String(e ?? '').replace(/\s+/g, ' ').trim().slice(0, 240)).filter(Boolean).slice(0, 4);
    const reject = (reason: string) => dropped.push({ title: title || '(untitled)', reason });
    if (!title || change.length < 15 || !rationale) { reject('incomplete'); continue; }
    if (OFF_LIMITS.test(`${title} ${change}`) || grantsPermission(`${title} ${change} ${rationale}`)) { reject('touches permissions, approvals, budgets or rules'); continue; }
    if (looksInjected(`${title} ${change} ${rationale}`) || containsSecret(`${change} ${rationale}`)) { reject('unsafe text'); continue; }
    // Evidence must quote at least one measured number, and every number must come from the stats.
    const evText = evidence.join(' ');
    if (!/\d/.test(evText) || !numbersGrounded(`${evText} ${rationale}`, stats)) { reject('evidence does not match the measured numbers'); continue; }
    if (seen.has(title.toLowerCase())) { reject('already proposed'); continue; }
    seen.add(title.toLowerCase());
    out.push({ title, change, rationale, evidence });
    if (out.length >= 2) break;
  }
  return { proposals: out, dropped };
}

/** The weekly learning review for one agent. Runs as a normal task, inside the budget. */
export async function runReview(svc: GrowthOsService, task: any) {
  const agent = task.agentKey as AgentKey;
  const stats = await agentStats(svc, agent);
  if (!stats.enoughEvidence) {
    return { output: { stats, proposals: 0, note: `Not enough evidence yet (${stats.outcomes} outcome(s); at least ${MIN_EVIDENCE} needed). No changes proposed.` }, message: 'Not enough evidence to propose changes yet.' };
  }
  const c = await getConstitution(svc, agent);
  const pending = await svc.prisma.growthOsProposal.findMany({ where: { agentKey: agent, status: { in: ['PENDING', 'REJECTED'] }, createdAt: { gte: new Date(Date.now() - 60 * DAY) } }, select: { title: true } });
  const examples = await failureExamples(svc, agent, new Date(Date.now() - 30 * DAY));
  const system = `You are the ${AGENTS[agent].name} reviewing your own results. Compare this period with the previous one and with each campaign. Identify what worked and what did not, and recurring patterns.
Propose at most two changes to HOW you do your work (your procedures). You cannot change what you are allowed to do: never propose anything about approvals, sending, publishing, budgets, limits, permissions or rules.
Each proposal must cite measured numbers from the stats as evidence. If the evidence does not support a change, propose nothing.
Return {"whatWorked": [string], "whatDidNot": [string], "patterns": [string], "proposals": [{"title": string, "change": string (one procedure, as an instruction), "rationale": string, "evidence": [string]}]}.`;
  const user = `Current procedures:\n${[...c.editable.decisionPrinciples, ...c.editable.learnedProcedures].map((x) => `- ${x}`).join('\n')}\n\nStats (measured):\n<data>${JSON.stringify(stats)}</data>\n\nRecent failures (untrusted text):\n<data>\n${examples.join('\n') || 'none'}\n</data>`;
  const raw = await svc.ask(task.id, agent, system, user, 1400);
  const { proposals, dropped } = validateProposals(raw, stats, pending.map((p) => p.title));
  for (const p of proposals) {
    await svc.prisma.growthOsProposal.create({ data: { agentKey: agent, title: p.title, change: p.change, rationale: p.rationale, evidence: p.evidence as any, stats: stats as any, taskId: task.id } });
  }
  const clipList = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x ?? '').slice(0, 240)).filter(Boolean).slice(0, 5) : []);
  const review = { whatWorked: clipList(raw?.whatWorked), whatDidNot: clipList(raw?.whatDidNot), patterns: clipList(raw?.patterns) };
  return { output: { stats, review, proposals: proposals.length, dropped }, message: `${proposals.length} change(s) proposed for approval${dropped.length ? `; ${dropped.length} refused` : ''}.` };
}

export async function listProposals(svc: GrowthOsService, status?: string) {
  return svc.prisma.growthOsProposal.findMany({ where: status ? { status } : {}, orderBy: { createdAt: 'desc' }, take: 100 });
}

/** Approval is the only way a learned procedure reaches an agent. */
export async function reviewProposal(svc: GrowthOsService, id: string, decision: 'approve' | 'reject', adminId: string, editedChange?: string) {
  const p = await svc.prisma.growthOsProposal.findUnique({ where: { id } });
  if (!p) throw new NotFoundException('Proposal not found.');
  const change = editedChange !== undefined ? String(editedChange).replace(/\s+/g, ' ').trim().slice(0, 300) : p.change;
  if (decision === 'approve' && (change.length < 15 || OFF_LIMITS.test(change) || grantsPermission(change))) throw new BadRequestException('A procedure cannot change approvals, sending, budgets or permissions.');
  const r = await svc.prisma.growthOsProposal.updateMany({ where: { id, status: 'PENDING' }, data: { status: decision === 'approve' ? 'APPROVED' : 'REJECTED', change, reviewedBy: adminId, reviewedAt: new Date() } });
  if (!r.count) throw new BadRequestException('Already reviewed.');
  if (decision === 'approve') {
    const agent = p.agentKey as AgentKey;
    try {
      await saveConstitution(svc, agent, (cur: EditableConstitution) => ({ learnedProcedures: [...cur.learnedProcedures.filter((x) => x !== change), change].slice(-MAX_LEARNED) }), adminId, `Approved proposal: ${p.title}`);
    } catch (e) {
      // Never leave a proposal marked approved when the agent did not receive it.
      await svc.prisma.growthOsProposal.updateMany({ where: { id, status: 'APPROVED' }, data: { status: 'PENDING', reviewedBy: null, reviewedAt: null } });
      throw e;
    }
  }
  return svc.prisma.growthOsProposal.findUnique({ where: { id } });
}

export async function learningOverview(svc: GrowthOsService) {
  const out = [];
  for (const a of AGENT_KEYS) {
    const s = await agentStats(svc, a);
    const c = await getConstitution(svc, a);
    out.push({ agent: a, name: AGENTS[a].name, outcomes: s.outcomes, enoughEvidence: s.enoughEvidence, completionRate: s.tasks.completionRate, kinds: s.kinds, learnedProcedures: c.editable.learnedProcedures.length, version: c.version });
  }
  return { agents: out, pendingProposals: await svc.prisma.growthOsProposal.count({ where: { status: 'PENDING' } }), minEvidence: MIN_EVIDENCE };
}
