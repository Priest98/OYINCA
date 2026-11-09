import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { EngineState } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EngineService } from '../engine/engine.service';
import { BusinessBrainService } from '../business-brain/business-brain.service';
import { OperationsService } from '../admin-ops/operations.service';
import { isStaffWriter } from './kayo-platform';
import { roleCan } from '../auth/permissions';
import { mergeRule, PROPOSAL_PERMISSION, PROPOSAL_STATES, CAPTION_MAX, type ProposalAction } from './kayo-proposals';

const failText = (e: any): string => {
  const r = e?.response;
  const m = (typeof r === 'string' ? r : r?.message) ?? e?.message ?? 'It could not be done.';
  return String(Array.isArray(m) ? m[0] : m).slice(0, 200);
};

/**
 * Confirms a stored Kayo proposal. The order is the security argument:
 *   1. the proposal must belong to this user AND this brand (else "not found");
 *   2. the user's CURRENT role must allow the action (a demoted member is refused);
 *   3. it is claimed atomically (consumedAt null, not expired) so a double
 *      click, a replay or two tabs run it at most once;
 *   4. the target post is re-read for this brand and must still be in a state
 *      the action allows;
 *   5. the existing service does the work, with its own checks.
 * Nothing the model wrote is trusted: params were validated at creation and
 * are validated again here.
 */
@Injectable()
export class KayoActionsService {
  private readonly logger = new Logger(KayoActionsService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: EngineService,
    private readonly brain: BusinessBrainService,
    private readonly operations?: OperationsService,
  ) {}

  async dismiss(userId: string, brandId: string, id: string) {
    const r = await this.prisma.kayoProposal.updateMany({
      where: { id, userId, brandId, consumedAt: null },
      data: { consumedAt: new Date(), result: 'dismissed' },
    });
    if (r.count === 0) throw new NotFoundException('That suggestion is no longer available.');
    return { ok: true };
  }

  async confirm(userId: string, brandId: string, role: string | null, id: string, confirmNotPublished: boolean) {
    const proposal = await this.prisma.kayoProposal.findFirst({ where: { id, userId, brandId } });
    if (!proposal) throw new NotFoundException('That suggestion is no longer available.');
    const action = proposal.action as ProposalAction;
    const needed = PROPOSAL_PERMISSION[action];
    if (!needed) throw new BadRequestException('That suggestion is no longer available.');
    if (needed === 'staff') {
      // Oyinca staff action: the platform role comes from the database right now, never the request.
      const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { platformRole: true } });
      if (!isStaffWriter(u?.platformRole)) throw new ForbiddenException('Your role does not allow this action.');
    } else if (!roleCan(role, needed)) throw new ForbiddenException('Your role does not allow this action.');
    if (action === 'retry_post' && !confirmNotPublished) {
      // Not claimed: the user can still tick the box and confirm.
      throw new BadRequestException('Check TikTok first. Confirm the post is not already live, then confirm again.');
    }

    const now = new Date();
    const claimed = await this.prisma.kayoProposal.updateMany({
      where: { id, userId, brandId, consumedAt: null, expiresAt: { gt: now } },
      data: { consumedAt: now },
    });
    if (claimed.count === 0) throw new BadRequestException('This suggestion has expired or was already used. Ask Kayo again.');

    try {
      await this.execute(brandId, action, proposal.targetId, (proposal.params ?? {}) as Record<string, any>, confirmNotPublished, userId);
    } catch (e: any) {
      const reason = failText(e);
      await this.prisma.kayoProposal.update({ where: { id }, data: { result: `failed: ${reason}` } }).catch(() => undefined);
      throw new BadRequestException(reason);
    }
    await this.prisma.kayoProposal.update({ where: { id }, data: { result: 'done' } }).catch(() => undefined);
    this.logger.log(`[KAYO_CONFIRMED] ${JSON.stringify({ proposalId: id, action, brandId, userId })}`);
    return { ok: true, message: 'Done.' };
  }

  private async execute(brandId: string, action: ProposalAction, targetId: string | null, params: Record<string, any>, confirmNotPublished: boolean, actorId = '') {
    if (action === 'retry_upload') {
      if (!targetId || !this.operations) throw new BadRequestException('That upload is no longer available.');
      // Same method, checks and audit entry as the admin Operations page.
      return this.operations.retryUpload(targetId, { id: actorId });
    }
    const states = PROPOSAL_STATES[action];
    if (states) {
      if (!targetId) throw new BadRequestException('That post is no longer available.');
      // Brand-scoped re-read: a post id from anywhere else cannot match.
      const post = await this.prisma.post.findFirst({ where: { id: targetId, brandId }, select: { status: true } });
      if (!post) throw new BadRequestException('That post is no longer available.');
      if (!states.includes(post.status)) throw new BadRequestException('That post changed since Kayo suggested this, so nothing was done. Open it to see where it stands.');
    }
    switch (action) {
      case 'approve_post': return this.engine.approvePost(brandId, targetId!, {});
      case 'reject_post': return this.engine.rejectPost(brandId, targetId!);
      case 'retry_post': return this.engine.retryPost(brandId, targetId!, { confirmNotPublished });
      case 'edit_caption': {
        const caption = typeof params.caption === 'string' ? params.caption.trim() : '';
        if (!caption || caption.length > CAPTION_MAX) throw new BadRequestException('That caption is not valid.');
        return this.engine.editPost(brandId, targetId!, { caption });
      }
      case 'reschedule_post': {
        const at = new Date(params.scheduledAt);
        const delta = at.getTime() - Date.now();
        if (Number.isNaN(at.getTime()) || delta < 60_000 || delta > 61 * 86_400_000) throw new BadRequestException('That time is no longer valid. Ask Kayo for a new one.');
        return this.engine.editPost(brandId, targetId!, { scheduledAt: at.toISOString() });
      }
      case 'pause_autopilot': return this.engine.setState(brandId, EngineState.PAUSED);
      case 'resume_autopilot': return this.engine.setState(brandId, EngineState.ACTIVE);
      case 'add_avoid_topic':
      case 'add_banned_phrase': {
        const field = action === 'add_avoid_topic' ? 'avoidTopics' : 'bannedPhrases';
        const text = typeof params.text === 'string' ? params.text.replace(/\s+/g, ' ').trim() : '';
        if (!text || text.length > 60) throw new BadRequestException('That rule is not valid.');
        const current = await this.prisma.businessBrain.findUnique({ where: { brandId }, select: { avoidTopics: true, bannedPhrases: true } });
        const merged = mergeRule((current as any)?.[field], text);
        if (!merged) throw new BadRequestException('That is already on the list, or the list is full.');
        return this.brain.update(brandId, { [field]: merged } as any);
      }
      default: throw new BadRequestException('That suggestion is no longer available.');
    }
  }
}
