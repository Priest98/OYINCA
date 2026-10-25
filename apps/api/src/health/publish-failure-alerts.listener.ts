import { Injectable, Logger } from '@nestjs/common';
import { publishTrace } from '../common/publish-trace';
import { OnEvent } from '@nestjs/event-emitter';
import { EngineEventType } from '@prisma/client';
import { TelegramService } from '../common/telegram.service';

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
const escapeHtml = (text: string) => text.replace(/[&<>]/g, (c) => HTML_ESCAPES[c] ?? c);
/** Bounded memory of posts alerted recently in this instance, so one failure reported by several passes alerts once. */
const MAX_REMEMBERED = 500;
/** A post that fails again after this long (for example after a retry) alerts again. */
const REPEAT_AFTER_MS = 30 * 60_000;

/**
 * Real-time operator alert for publish failures (audit F10). Every failure
 * path in PublishingService records a PUBLISH_FAILED EngineEvent and emits it
 * as 'engine.activity'; this turns each into one Telegram message, instead
 * of waiting for the next daily report. Best effort: a Telegram outage never
 * affects publishing. The message carries ids and Oyinca's own reason text,
 * never captions or media.
 */
@Injectable()
export class PublishFailureAlertsListener {
  private readonly logger = new Logger(PublishFailureAlertsListener.name);
  private readonly alerted = new Map<string, number>();

  constructor(private readonly telegram: TelegramService) {}

  @OnEvent('engine.activity')
  async onActivity(event: { type?: string; brandId?: string; postId?: string | null; message?: string | null } | null): Promise<void> {
    if (!event || event.type !== EngineEventType.PUBLISH_FAILED) return;
    const key = event.postId || `${event.brandId}:${event.message}`;
    const now = Date.now();
    const last = this.alerted.get(key);
    if (last !== undefined && now - last < REPEAT_AFTER_MS) return;
    this.alerted.delete(key); // re-insert so the oldest entry is evicted first
    this.alerted.set(key, now);
    if (this.alerted.size > MAX_REMEMBERED) {
      const oldest = this.alerted.keys().next();
      if (!oldest.done) this.alerted.delete(oldest.value);
    }
    const t = publishTrace.current();
    const trace = t ? [t.pass, t.attempt].filter(Boolean).join(' ') : '';
    const text = [
      '<b>Oyinca: a post didn’t publish</b>',
      `Brand: <code>${escapeHtml(String(event.brandId || 'unknown'))}</code>`,
      event.postId ? `Post: <code>${escapeHtml(event.postId)}</code>` : null,
      `Reason: ${escapeHtml(String(event.message || 'No reason recorded.').slice(0, 400))}`,
      // Search the logs for this to see the whole attempt (F13).
      trace ? `Trace: <code>${escapeHtml(trace)}</code>` : null,
    ].filter(Boolean).join('\n');
    await this.telegram.send(text).catch((error: unknown) => {
      this.logger.warn(`Publish failure alert not sent: ${error instanceof Error ? error.message : 'unknown error'}`);
    });
  }
}
