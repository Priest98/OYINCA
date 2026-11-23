import { BadRequestException, Body, Controller, Delete, Get, Headers, Param, Patch, Post, Query, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { timingSafeEqual } from 'crypto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PlatformAdminGuard } from '../auth/platform-admin.guard';
import { AuditLogService } from '../admin/audit-log.service';
import { GrowthOsService } from './growth-os.service';
import { AGENT_KEYS, type AgentKey } from './growth-os.agents';
import * as knowledge from './growth-os.knowledge';
import * as learning from './growth-os.learning';
import * as evals from './growth-os.evals';

const agentKey = (k: string): AgentKey => { if (!(AGENT_KEYS as readonly string[]).includes(k)) throw new BadRequestException('Unknown agent.'); return k as AgentKey; };

/**
 * Oyinca Growth OS, admin only. PlatformAdminGuard lets read-only admin roles
 * look but only OWNER and ADMIN change anything. There is deliberately no route
 * that sends a message or publishes a post: agents draft, a person sends.
 * Every change is written to the admin audit log.
 */
@UseGuards(JwtAuthGuard, PlatformAdminGuard)
@Controller('admin/growth-os')
export class GrowthOsController {
  constructor(private readonly growth: GrowthOsService, private readonly audit: AuditLogService) {}

  private async log(req: any, action: string, resourceId: string | undefined, newState?: unknown) {
    await this.audit.record({ adminUserId: req.user.id, action: `growth_os.${action}`, resourceType: 'GrowthOs', resourceId, newState });
  }

  @Get('overview') overview() { return this.growth.overview(); }
  @Get('agents') agents() { return this.growth.listAgents(); }
  @Get('settings') settings() { return this.growth.settings(); }
  @Get('campaigns') campaigns() { return this.growth.listCampaigns(); }
  @Get('approvals') approvals() { return this.growth.approvals(); }
  @Get('suppression') suppression() { return this.growth.listSuppression(); }

  @Get('tasks')
  tasks(@Query('status') status?: string, @Query('agent') agent?: string) { return this.growth.listTasks({ status, agent }); }

  @Get('tasks/:id') task(@Param('id') id: string) { return this.growth.getTask(id); }

  @Get('leads')
  leads(@Query('status') status?: string, @Query('q') q?: string, @Query('campaignId') campaignId?: string, @Query('minScore') minScore?: string, @Query('skip') skip?: string) {
    return this.growth.listLeads({ status, q: q?.slice(0, 80), campaignId, minScore: minScore ? Number(minScore) : undefined, skip: skip ? Math.max(0, Number(skip)) : 0 });
  }

  @Get('metrics') metrics() { return this.growth.metrics(); }
  @Get('metrics/history') history(@Query('days') days?: string) { return this.growth.metricHistory(days ? Math.min(90, Math.max(1, Number(days) || 30)) : 30); }
  @Get('alerts') alerts() { return this.growth.alerts(); }
  @Get('artifacts') artifacts(@Query('kind') kind?: string, @Query('status') status?: string) { return this.growth.listArtifacts({ kind, status }); }
  @Get('artifacts/counts') artifactCounts() { return this.growth.artifactCounts(); }
  @Get('campaigns/progress') campaignProgress() { return this.growth.campaignProgressAll(); }

  @Get('leads/export') exportLeads() { return this.growth.exportLeadsCsv(); }
  @Get('drafts') drafts(@Query('status') status?: string) { return this.growth.listDrafts(status); }

  @Post('instruct')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async instruct(@Req() req: any, @Body() body: { objective: string; name?: string; markets?: string[]; niches?: string[] }) {
    const out = await this.growth.instruct(body, req.user.id);
    await this.log(req, 'instruct', out.campaign.id, { objective: out.campaign.objective });
    return out;
  }

  @Post('agents/:key/run')
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  async runAgent(@Req() req: any, @Param('key') key: string, @Body() body: Record<string, unknown>) {
    const task = await this.growth.runAgent(key, body ?? {}, req.user.id);
    await this.log(req, 'run_agent', task.id, { agent: key, status: task.status });
    return task;
  }

  /** Creates the "First 100 paying customers" campaign as a draft. Nothing runs until it is launched. */
  @Post('campaigns/first-100') async first100(@Req() req: any) { const c = await this.growth.createFirst100(req.user.id); await this.log(req, 'create_first_100', c.id); return c; }
  /** Launching a campaign is an approval action, so it is a human click on this route and nothing else. */
  @Post('campaigns/:id/launch') async launch(@Req() req: any, @Param('id') id: string) { const c = await this.growth.launchCampaign(id, req.user.id); await this.log(req, 'launch_campaign', id); return c; }
  @Post('campaigns/:id/pause') async pause(@Req() req: any, @Param('id') id: string) { const c = await this.growth.pauseCampaign(id); await this.log(req, 'pause_campaign', id); return c; }
  @Post('campaigns/:id/discover')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  async discover(@Req() req: any, @Param('id') id: string, @Body() body: { rounds?: number }) { const r = await this.growth.queueDiscovery(id, Number(body?.rounds) || 1, req.user.id); await this.log(req, 'queue_discovery', id, r); return r; }

  @Post('artifacts/:id/:action')
  async reviewArtifact(@Req() req: any, @Param('id') id: string, @Param('action') action: string) {
    if (action !== 'approve' && action !== 'reject' && action !== 'done') throw new BadRequestException('Unknown action.');
    const r = await this.growth.reviewArtifact(id, action, req.user.id);
    await this.log(req, `artifact_${action}`, id);
    return r;
  }

  /** Runs the next queued task once (one task per call so it fits a serverless time limit). */
  @Post('run-next')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async runNext(@Req() req: any) {
    const out = await this.growth.tick();
    if (out.taskId) await this.log(req, 'run_task', out.taskId, out);
    return out;
  }

  @Post('tasks/:id/approve') async approve(@Req() req: any, @Param('id') id: string) { const r = await this.growth.approveTask(id, req.user.id); await this.log(req, 'approve_task', id); return r; }
  @Post('tasks/:id/cancel') async cancel(@Req() req: any, @Param('id') id: string) { const r = await this.growth.cancelTask(id, req.user.id); await this.log(req, 'cancel_task', id); return r; }
  @Post('tasks/:id/retry') async retry(@Req() req: any, @Param('id') id: string) { const r = await this.growth.retryTask(id, req.user.id); await this.log(req, 'retry_task', id); return r; }

  @Post('prospects/import')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async importProspects(@Req() req: any, @Body() body: { text: string; campaignId?: string; taskId?: string }) {
    const r = await this.growth.importProspects({ text: String(body?.text ?? '').slice(0, 120_000), campaignId: body?.campaignId, taskId: body?.taskId }, req.user.id);
    await this.log(req, 'import_prospects', undefined, { prospects: r.prospects, tasksQueued: r.tasksQueued });
    return r;
  }

  @Patch('leads/:id') async updateLead(@Req() req: any, @Param('id') id: string, @Body() body: any) { const r = await this.growth.updateLead(id, body ?? {}); await this.log(req, 'update_lead', id); return r; }
  @Post('leads/:id/reply') async reply(@Req() req: any, @Param('id') id: string, @Body() body: { text?: string; interested?: boolean }) { const r = await this.growth.recordReply(id, body ?? {}); await this.log(req, 'record_reply', id, { outcome: r.outcome }); return r; }

  @Patch('drafts/:id') async editDraft(@Req() req: any, @Param('id') id: string, @Body() body: { subject?: string; body?: string }) { const r = await this.growth.updateDraft(id, body ?? {}); await this.log(req, 'edit_draft', id); return r; }
  @Post('drafts/:id/approve') async approveDraft(@Req() req: any, @Param('id') id: string) { const r = await this.growth.reviewDraft(id, 'approve', req.user.id); await this.log(req, 'approve_draft', id); return r; }
  @Post('drafts/:id/reject') async rejectDraft(@Req() req: any, @Param('id') id: string) { const r = await this.growth.reviewDraft(id, 'reject', req.user.id); await this.log(req, 'reject_draft', id); return r; }
  @Post('drafts/:id/sent') async sent(@Req() req: any, @Param('id') id: string) { const r = await this.growth.markSent(id, req.user.id); await this.log(req, 'mark_sent', id); return r; }

  @Post('suppression') async suppress(@Req() req: any, @Body() body: { value: string; reason?: string }) { const r = await this.growth.addSuppression(body ?? ({} as any)); await this.log(req, 'add_suppression', r.id); return r; }

  // ---- activation ------------------------------------------------------------------------------
  /** Switches every agent on with its constitution and standing missions. Outward work still waits for approval. */
  @Post('activate')
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  async activate(@Req() req: any, @Body() body: { launchFirst100?: boolean }) {
    const r = await this.growth.activateAll(req.user.id, { launchFirst100: body?.launchFirst100 !== false });
    await this.log(req, 'activate_all', undefined, r);
    return r;
  }

  // ---- knowledge library -------------------------------------------------------------------------
  @Get('knowledge/docs') docs() { return this.growth.prisma.growthOsDoc.findMany({ orderBy: [{ source: 'asc' }, { title: 'asc' }] }); }
  @Get('knowledge/docs/:id') async doc(@Param('id') id: string) {
    const doc = await this.growth.prisma.growthOsDoc.findUnique({ where: { id } });
    if (!doc) throw new BadRequestException('Document not found.');
    const chunks = await this.growth.prisma.growthOsChunk.findMany({ where: { docId: id }, orderBy: { idx: 'asc' }, take: 200, select: { id: true, idx: true, heading: true, text: true } });
    return { doc, chunks };
  }
  @Post('knowledge/seed') async seed(@Req() req: any) { const r = await knowledge.seedDoctrine(this.growth); await this.log(req, 'knowledge_seed', undefined, r); return r; }
  @Post('knowledge/docs')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async startUpload(@Req() req: any, @Body() body: any) { const d = await knowledge.startUpload(this.growth, body ?? {}, req.user.id); await this.log(req, 'knowledge_upload', d.id, { title: d.title, rightsBasis: d.rightsBasis }); return d; }
  @Post('knowledge/docs/:id/parts')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  addPart(@Param('id') id: string, @Body() body: any) { return knowledge.addPart(this.growth, id, body ?? {}); }
  @Post('knowledge/docs/:id/finish') async finish(@Req() req: any, @Param('id') id: string, @Body() body: any) { const d = await knowledge.finishUpload(this.growth, id, body ?? {}); await this.log(req, 'knowledge_processed', id, { status: d.status, quality: d.quality }); return d; }
  @Patch('knowledge/docs/:id') async updateDoc(@Req() req: any, @Param('id') id: string, @Body() body: any) { const d = await knowledge.updateDoc(this.growth, id, { ...(body ?? {}), by: req.user.id }); await this.log(req, 'knowledge_update', id, body); return d; }
  /** Paste a knowledge pack (front matter + one block per book) to set an agent's books and doctrine line. */
  @Post('knowledge/packs')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async importPack(@Req() req: any, @Body() body: any) { const r = await knowledge.importPack(this.growth, body ?? {}, req.user.id); await this.log(req, 'knowledge_pack', r.agent, { books: r.books.map((b) => `${b.title}:${b.action}`), constitutionVersion: r.constitutionVersion }); return r; }
  @Get('knowledge/retrievals') retrievals(@Query('taskId') taskId?: string, @Query('agent') agent?: string) {
    return this.growth.prisma.growthOsRetrieval.findMany({ where: { ...(taskId ? { taskId } : {}), ...(agent ? { agentKey: agentKey(agent) } : {}) }, orderBy: { createdAt: 'desc' }, take: 100 });
  }

  // ---- constitutions and learning ------------------------------------------------------------------
  @Get('constitutions/:key') constitution(@Param('key') key: string) { return learning.constitutionView(this.growth, agentKey(key)); }
  @Patch('constitutions/:key') async saveConstitution(@Req() req: any, @Param('key') key: string, @Body() body: any) {
    const r = await learning.saveConstitution(this.growth, agentKey(key), body ?? {}, req.user.id, String(body?.reason ?? 'Edited by an admin'));
    await this.log(req, 'constitution_edit', key, { version: r.version, refused: r.refused.length });
    return r;
  }
  @Get('learning') learningOverview() { return learning.learningOverview(this.growth); }
  @Get('learning/:key/stats') stats(@Param('key') key: string) { return learning.agentStats(this.growth, agentKey(key)); }
  @Get('proposals') proposals(@Query('status') status?: string) { return learning.listProposals(this.growth, status); }
  @Post('proposals/:id/:decision') async reviewProposal(@Req() req: any, @Param('id') id: string, @Param('decision') decision: string, @Body() body: { change?: string }) {
    if (decision !== 'approve' && decision !== 'reject') throw new BadRequestException('Unknown decision.');
    const r = await learning.reviewProposal(this.growth, id, decision, req.user.id, body?.change);
    await this.log(req, `proposal_${decision}`, id);
    return r;
  }

  // ---- evaluations ------------------------------------------------------------------------------
  @Get('evals') evalResults() { return evals.evalResults(this.growth); }
  @Post('evals/run')
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  async runEvals(@Req() req: any, @Body() body: { keys?: string[] }) { const r = await evals.queueEvals(this.growth, req.user.id, Array.isArray(body?.keys) ? body.keys : undefined); await this.log(req, 'evals_queued', r.batchId, r); return r; }

  @Patch('settings') async updateSettings(@Req() req: any, @Body() body: Record<string, unknown>) { const r = await this.growth.updateSettings(body ?? {}); await this.log(req, 'update_settings', 'default', body); return r; }
  @Patch('agents/:key') async setAgent(@Req() req: any, @Param('key') key: string, @Body() body: { enabled?: boolean; dailyTokenBudget?: number | null }) { const r = await this.growth.setAgent(key, body ?? {}); await this.log(req, 'update_agent', key, body); return r; }
}

/**
 * Lets the existing scheduler (QStash, or Vercel Cron) run queued Growth OS
 * tasks without anyone signed in. Same secret check as the other cron routes.
 * It only runs tasks that already exist and passed their approvals, and it
 * stops by itself when Growth OS is paused or a budget is spent.
 */
@SkipThrottle()
@Controller('cron')
export class GrowthOsCronController {
  constructor(private readonly growth: GrowthOsService) {}

  private assertAuthorized(authHeader?: string) {
    const secret = process.env.CRON_SECRET;
    const expected = Buffer.from(`Bearer ${secret || ''}`);
    const provided = Buffer.from(authHeader || '');
    if (!secret || provided.length !== expected.length || !timingSafeEqual(provided, expected)) throw new UnauthorizedException('Invalid or missing cron secret.');
  }

  @Get('growth-os-tick') tickGet(@Headers('authorization') auth?: string) { this.assertAuthorized(auth); return this.growth.tick(); }
  @Post('growth-os-tick') tickPost(@Headers('authorization') auth?: string) { this.assertAuthorized(auth); return this.growth.tick(); }
}
