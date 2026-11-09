import { BadRequestException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { KayoConversationStatus, KayoMessageRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { EmailService } from '../email/email.service';
import { StorageService } from '../storage/storage.service';
import { KayoContextService } from './kayo-context.service';
import { buildKayoMessages, fallbackReply, parseKayoReply, type KayoSnapshot } from './kayo-prompt';
import { isKayoActionId, toActions } from './kayo-actions';
import type { KayoAccountData } from './kayo-account';
import type { PlatformData } from './kayo-platform';
import { wantsPlatform } from './kayo-platform';
import { buildProposalDrafts, PROPOSAL_TTL_MS, type KayoRefs } from './kayo-proposals';

export type ProposalStatus = 'pending' | 'done' | 'failed' | 'expired' | 'dismissed';
export function proposalView(p: { id: string; action: string; summary: string; expiresAt: Date; consumedAt: Date | null; result: string | null }, now = Date.now()) {
  const status: ProposalStatus = p.consumedAt ? (p.result === 'done' ? 'done' : p.result === 'dismissed' ? 'dismissed' : 'failed') : p.expiresAt.getTime() <= now ? 'expired' : 'pending';
  return { id: p.id, action: p.action, summary: p.summary, expiresAt: p.expiresAt, status, needsNotPublishedCheck: p.action === 'retry_post', result: status === 'failed' ? (p.result || '').replace(/^failed:\s*/, '') : null };
}

/** Screenshots: PNG, JPEG or WebP, under the serverless request cap. */
export const KAYO_MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const KAYO_ATTACHMENT_DAYS = 30;
const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/** Message limits per user per rolling 24 hours; numbers are configuration, not code. */
export function dailyLimitFor(planName: string | null | undefined): number {
  const free = Number(process.env.KAYO_DAILY_LIMIT_FREE) || 15;
  const paid = Number(process.env.KAYO_DAILY_LIMIT_PAID) || 100;
  return !planName || planName === 'FREE' ? free : paid;
}

/** The file's own bytes must say PNG, JPEG or WebP, whatever its name or declared type claims. */
export function sniffImageType(buf: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

const escapeHtml = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/**
 * Help with Kayo. Every query is scoped to the signed-in user AND the brand
 * in the URL (already membership-checked by BrandAccessGuard): one user can
 * never read, write or delete another user's conversation, even inside the
 * same workspace. Kayo explains, and may suggest a change as a proposal
 * (kayo-proposals.ts). A proposal is only a stored suggestion bound to this
 * user; nothing runs until that user confirms it through
 * KayoActionsController, which re-checks role, brand and the record's state.
 */
@Injectable()
export class KayoService {
  private readonly logger = new Logger(KayoService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
    private readonly email: EmailService,
    private readonly storage: StorageService,
    private readonly context: KayoContextService,
  ) {}

  listConversations(userId: string, brandId: string) {
    return this.prisma.kayoConversation.findMany({
      where: { userId, brandId },
      orderBy: { updatedAt: 'desc' },
      take: 20,
      select: { id: true, title: true, status: true, updatedAt: true },
    });
  }

  async getConversation(userId: string, brandId: string, id: string) {
    const convo = await this.prisma.kayoConversation.findFirst({
      where: { id, userId, brandId },
      select: {
        id: true, title: true, status: true, updatedAt: true,
        messages: {
          orderBy: { createdAt: 'asc' },
          select: { id: true, role: true, content: true, actions: true, createdAt: true, attachments: { select: { id: true, blobUrl: true } }, proposals: { where: { userId, brandId }, orderBy: { createdAt: 'asc' }, select: { id: true, action: true, summary: true, expiresAt: true, consumedAt: true, result: true } } },
        },
      },
    });
    if (!convo) throw new NotFoundException('That conversation doesn’t exist.');
    return {
      ...convo,
      messages: convo.messages.map((m) => ({
        id: m.id, role: m.role, content: m.content, createdAt: m.createdAt,
        actions: toActions(m.actions.filter(isKayoActionId)),
        attachments: m.attachments.map((a) => ({ id: a.id, url: a.blobUrl })),
        proposals: m.proposals.map((p) => proposalView(p)),
      })),
    };
  }

  createConversation(userId: string, brandId: string) {
    return this.prisma.kayoConversation.create({ data: { userId, brandId }, select: { id: true, title: true, status: true, updatedAt: true } });
  }

  private async owned(userId: string, brandId: string, id: string) {
    const convo = await this.prisma.kayoConversation.findFirst({ where: { id, userId, brandId }, select: { id: true, title: true, status: true, escalatedAt: true } });
    if (!convo) throw new NotFoundException('That conversation doesn’t exist.');
    return convo;
  }

  async deleteConversation(userId: string, brandId: string, id: string) {
    await this.owned(userId, brandId, id);
    const files = await this.prisma.kayoAttachment.findMany({ where: { conversationId: id }, select: { blobUrl: true } });
    await Promise.allSettled(files.map((f) => this.storage.deleteFile(f.blobUrl)));
    await this.prisma.kayoConversation.delete({ where: { id } });
    return { deleted: true };
  }

  async messagesToday(userId: string): Promise<number> {
    return this.prisma.kayoMessage.count({
      where: { role: KayoMessageRole.USER, createdAt: { gte: new Date(Date.now() - 86_400_000) }, conversation: { userId } },
    });
  }

  async sendMessage(userId: string, brandId: string, id: string, body: { text?: string; page?: string | null; postId?: string | null; attachmentIds?: string[] }, role: string | null = null) {
    const convo = await this.owned(userId, brandId, id);
    const text = (body.text || '').trim();
    const attachmentIds = Array.isArray(body.attachmentIds) ? body.attachmentIds.filter((x) => typeof x === 'string').slice(0, 2) : [];
    if (!text && attachmentIds.length === 0) throw new BadRequestException('Type a message or attach a screenshot.');
    if (text.length > 2000) throw new BadRequestException('Keep your message under 2,000 characters.');
    const page = typeof body.page === 'string' && body.page.startsWith('/') ? body.page.slice(0, 120) : null;
    const postId = typeof body.postId === 'string' ? body.postId.slice(0, 64) : null;

    const snapshot = await this.context.snapshot(userId, brandId, page, postId);
    const limit = dailyLimitFor(snapshot.plan?.name);
    if ((await this.messagesToday(userId)) >= limit) {
      // Rolling 24 hours: the oldest message in the window frees up first.
      const oldest = await this.prisma.kayoMessage.findFirst({
        where: { role: KayoMessageRole.USER, createdAt: { gte: new Date(Date.now() - 86_400_000) }, conversation: { userId } },
        orderBy: { createdAt: 'asc' }, select: { createdAt: true },
      }).catch(() => null);
      const hours = oldest ? Math.max(1, Math.ceil((oldest.createdAt.getTime() + 86_400_000 - Date.now()) / 3_600_000)) : 24;
      throw new HttpException(`You’ve used your ${limit} messages to Kayo for the last 24 hours. You can send more in about ${hours} ${hours === 1 ? 'hour' : 'hours'}, or email hello@oyinca.com.`, HttpStatus.TOO_MANY_REQUESTS);
    }

    // Only this user's unused screenshots in this conversation.
    const attachments = attachmentIds.length
      ? await this.prisma.kayoAttachment.findMany({ where: { id: { in: attachmentIds }, conversationId: id, userId, messageId: null } })
      : [];
    if (attachments.length !== attachmentIds.length) throw new BadRequestException('A screenshot is missing. Attach it again.');

    const history = await this.prisma.kayoMessage.findMany({
      where: { conversationId: id },
      orderBy: { createdAt: 'desc' },
      take: 8,
      select: { role: true, content: true },
    });

    const userMessage = await this.prisma.kayoMessage.create({
      data: { conversationId: id, role: KayoMessageRole.USER, content: text || '(screenshot)', pagePath: page },
    });
    if (attachments.length) {
      await this.prisma.kayoAttachment.updateMany({ where: { id: { in: attachments.map((a) => a.id) } }, data: { messageId: userMessage.id } });
    }

    const account = await Promise.resolve().then(() => this.context.accountData(brandId, text, page)).catch(() => null);
    // Staff-only platform context: the role comes from the database, never the request.
    let staffRole: string | null = null;
    const platform = await Promise.resolve().then(async () => {
      const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { platformRole: true } });
      staffRole = u?.platformRole ?? null;
      return wantsPlatform(u?.platformRole, text) ? this.context.platformData(userId, 7, text) : null;
    }).catch(() => null);
    const timezone = await Promise.resolve().then(() => this.prisma.brand.findUnique({ where: { id: brandId }, select: { timezone: true } })).then((b) => b?.timezone ?? null).catch(() => null);
    const answer = await this.answer(userId, brandId, snapshot, text, history.reverse(), attachments.map((a) => a.blobUrl), account, timezone, platform);
    // Validate suggested changes before the reply is stored, so the text never
    // promises a confirm button that will not exist.
    const drafts = buildProposalDrafts(answer.proposals, { refs: (account?.refs ?? {}) as KayoRefs, role, autopilotState: snapshot.engineState, timezone, platformRole: staffRole, platformRefs: platform?.refs });
    let content = answer.reply;
    if (answer.proposals.length > 0 && drafts.length === 0) {
      content = `${content}\n\nI couldn’t set that change up from here, so please make it on the page itself.`.slice(0, 1700);
    }
    const reply = await this.prisma.kayoMessage.create({
      data: { conversationId: id, role: KayoMessageRole.ASSISTANT, content, actions: answer.actions },
    });
    const proposals = [];
    for (const d of drafts) {
      try {
        const row = await this.prisma.kayoProposal.create({
          data: { messageId: reply.id, userId, brandId, action: d.action, targetId: d.targetId, params: d.params as any, summary: d.summary, expiresAt: new Date(Date.now() + PROPOSAL_TTL_MS) },
          select: { id: true, action: true, summary: true, expiresAt: true, consumedAt: true, result: true },
        });
        proposals.push(proposalView(row));
      } catch (e: any) {
        this.logger.warn(`Kayo proposal not stored: ${e?.message || e}`);
      }
    }
    await this.prisma.kayoConversation.update({
      where: { id },
      data: { title: convo.title ?? ((text || 'Screenshot').slice(0, 60)), updatedAt: new Date() },
    });

    return {
      message: { id: userMessage.id, role: 'USER', content: userMessage.content, createdAt: userMessage.createdAt, actions: [], attachments: attachments.map((a) => ({ id: a.id, url: a.blobUrl })) },
      reply: { id: reply.id, role: 'ASSISTANT', content: reply.content, createdAt: reply.createdAt, actions: toActions(answer.actions), attachments: [], proposals },
      degraded: answer.degraded,
      remainingToday: Math.max(0, limit - (await this.messagesToday(userId))),
    };
  }

  private async answer(userId: string, brandId: string, snapshot: KayoSnapshot, text: string, history: { role: KayoMessageRole; content: string }[], imageUrls: string[], account: KayoAccountData | null = null, timezone: string | null = null, platform: PlatformData | null = null) {
    const messages = buildKayoMessages({ snapshot, question: text, history, imageUrls, account, timezone, platform });
    try {
      const raw = await this.ai.generateChat(imageUrls.length ? 'kayo support (vision)' : 'kayo support', messages, 700, brandId, userId, 25_000);
      if (raw) return { ...parseKayoReply(raw, snapshot), degraded: false };
    } catch (e: any) {
      this.logger.warn(`Kayo answer failed: ${e?.message || e}`);
    }
    return { ...fallbackReply(snapshot), degraded: true };
  }

  /** Stores one screenshot against the user's conversation. It is read only when sent with a message. */
  async addAttachment(userId: string, brandId: string, id: string, file: { buffer: Buffer; size: number; mimetype: string; originalname?: string } | undefined) {
    await this.owned(userId, brandId, id);
    if (!file?.buffer?.length) throw new BadRequestException('Choose a screenshot to attach.');
    if (file.size > KAYO_MAX_IMAGE_BYTES) throw new BadRequestException('That image is over 4 MB. Take a smaller screenshot and try again.');
    const sniffed = sniffImageType(file.buffer);
    if (!sniffed || !ALLOWED_IMAGE_TYPES.includes(sniffed)) throw new BadRequestException('Attach a PNG, JPEG or WebP screenshot.');
    const pending = await this.prisma.kayoAttachment.count({ where: { conversationId: id, userId, messageId: null } });
    if (pending >= 4) throw new BadRequestException('Send your message before attaching more screenshots.');
    const ext = sniffed === 'image/png' ? 'png' : sniffed === 'image/webp' ? 'webp' : 'jpg';
    const stored = await this.storage.uploadBuffer(file.buffer, `screenshot.${ext}`, sniffed, `support/${brandId}`);
    const row = await this.prisma.kayoAttachment.create({
      data: {
        conversationId: id, userId, blobUrl: stored.url, mimeType: sniffed, size: file.size,
        expiresAt: new Date(Date.now() + KAYO_ATTACHMENT_DAYS * 86_400_000),
      },
      select: { id: true, blobUrl: true },
    });
    return { id: row.id, url: row.blobUrl };
  }

  /** Deletes an unsent screenshot (file, then row). Sent screenshots stay with their message. */
  async removePendingAttachment(userId: string, brandId: string, id: string, attachmentId: string) {
    await this.owned(userId, brandId, id);
    const row = await this.prisma.kayoAttachment.findFirst({ where: { id: attachmentId, conversationId: id, userId, messageId: null }, select: { id: true, blobUrl: true } });
    if (!row) throw new NotFoundException('That screenshot is already gone.');
    await this.storage.deleteFile(row.blobUrl);
    await this.prisma.kayoAttachment.delete({ where: { id: row.id } });
    return { deleted: true };
  }

  /** Hands the conversation to the Oyinca team by email, with the user's consent. */
  async escalate(user: { id: string; email?: string; fullName?: string | null }, brandId: string, id: string, consent: boolean, note?: string) {
    if (consent !== true) throw new BadRequestException('Confirm that Oyinca can share this conversation with the support team.');
    const convo = await this.owned(user.id, brandId, id);
    if (convo.escalatedAt && Date.now() - convo.escalatedAt.getTime() < 10 * 60_000) {
      return { sent: true, alreadySent: true };
    }
    const [messages, snapshot] = await Promise.all([
      this.prisma.kayoMessage.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'asc' }, take: 40, select: { role: true, content: true, createdAt: true, attachments: { select: { blobUrl: true } } } }),
      this.context.snapshot(user.id, brandId, null),
    ]);
    const to = process.env.KAYO_SUPPORT_EMAIL || 'hello@oyinca.com';
    const transcript = messages.map((m) => `<p><b>${m.role === 'USER' ? 'Customer' : 'Kayo'}</b> <small>${m.createdAt.toISOString()}</small><br>${escapeHtml(m.content).replace(/\n/g, '<br>')}${m.attachments.map((a) => `<br><a href="${escapeHtml(a.blobUrl)}">Screenshot</a>`).join('')}</p>`).join('');
    const html = `<h2>Kayo support request</h2>
<p><b>From:</b> ${escapeHtml(user.fullName || '')} &lt;${escapeHtml(user.email || 'unknown')}&gt;<br><b>Brand:</b> ${escapeHtml(brandId)}<br><b>Conversation:</b> ${escapeHtml(id)}</p>
${note ? `<p><b>Customer note:</b> ${escapeHtml(note.slice(0, 1000))}</p>` : ''}
<h3>Conversation</h3>${transcript}
<h3>Status when sent</h3><pre>${escapeHtml(JSON.stringify(snapshot, null, 2))}</pre>`;
    const sent = await this.email.sendEmail(to, `Kayo support request from ${user.email || 'a customer'}`, html).catch((e) => { this.logger.warn(`escalation email failed: ${e?.message || e}`); return false; });
    if (!sent) throw new HttpException('The message to the support team didn’t send. Email hello@oyinca.com instead.', HttpStatus.BAD_GATEWAY);
    await this.prisma.kayoConversation.update({ where: { id }, data: { status: KayoConversationStatus.ESCALATED, escalatedAt: new Date() } });
    await this.prisma.kayoMessage.create({
      data: { conversationId: id, role: KayoMessageRole.ASSISTANT, content: 'I’ve sent this conversation to the Oyinca team. They’ll reply by email.', actions: [] },
    });
    return { sent: true, alreadySent: false };
  }

  /** Daily: delete screenshots past their retention date (files first, then rows). */
  async deleteExpiredAttachments(now = new Date()): Promise<{ deleted: number }> {
    const expired = await this.prisma.kayoAttachment.findMany({ where: { expiresAt: { lt: now } }, take: 500, select: { id: true, blobUrl: true } });
    if (!expired.length) return { deleted: 0 };
    const results = await Promise.allSettled(expired.map((a) => this.storage.deleteFile(a.blobUrl)));
    const removable = expired.filter((_, i) => results[i].status === 'fulfilled').map((a) => a.id);
    if (removable.length) await this.prisma.kayoAttachment.deleteMany({ where: { id: { in: removable } } });
    return { deleted: removable.length };
  }
}
