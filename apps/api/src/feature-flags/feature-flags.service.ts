import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Runtime on/off switches the founder can flip from the admin dashboard
 * without a redeploy. Server-enforced: each switch is checked where the
 * feature runs (see FLAG_DEFINITIONS), never only in the UI.
 *
 * A missing row means ON. Reads are cached per instance for CACHE_MS, so a
 * change reaches every server within that window. If the table can't be
 * read, the last known state is kept (fresh instances default to ON) so a
 * database hiccup can't switch the product off.
 */
export const FLAG_DEFINITIONS = {
  NEW_SIGNUPS: { label: 'New sign-ups', help: 'Off: email and TikTok sign-up are refused. Existing users can still log in.' },
  NEW_PURCHASES: { label: 'New purchases', help: 'Off: checkout is refused. Existing subscriptions keep working.' },
  PUBLISHING: { label: 'Publishing to TikTok', help: 'Emergency stop. Off: no post is sent; scheduled posts wait and go out once it is back on.' },
  AUTOPILOT: { label: 'AutoPilot', help: 'Off: nothing is approved automatically; every new post waits in the approval queue.' },
  GROWTH_OS: { label: 'Growth OS automation', help: 'Off: Growth OS runs nothing, scheduled or manual. Drafts and records stay as they are.' },
  AI_PROCESSING: { label: 'AI processing of uploads', help: 'Off: new uploads are not sent to the AI; they wait and can be retried once it is back on.' },
} as const;
export type FlagKey = keyof typeof FLAG_DEFINITIONS;
export const FLAG_KEYS = Object.keys(FLAG_DEFINITIONS) as FlagKey[];

const CACHE_MS = 30_000;

@Injectable()
export class FeatureFlagsService {
  private readonly logger = new Logger(FeatureFlagsService.name);
  private cache: { at: number; values: Partial<Record<FlagKey, boolean>> } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  private async load(): Promise<Partial<Record<FlagKey, boolean>>> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.values;
    try {
      const rows = (await this.prisma.featureFlag.findMany({ select: { key: true, enabled: true } })) as { key: string; enabled: boolean }[];
      const values: Partial<Record<FlagKey, boolean>> = {};
      for (const r of rows) if ((FLAG_KEYS as string[]).includes(r.key)) values[r.key as FlagKey] = r.enabled;
      this.cache = { at: Date.now(), values };
    } catch (e: any) {
      this.logger.warn(`Feature flags unavailable, keeping last known state: ${e?.message || e}`);
      this.cache = { at: Date.now(), values: this.cache?.values ?? {} };
    }
    return this.cache.values;
  }

  async isEnabled(key: FlagKey): Promise<boolean> {
    const values = await this.load();
    return values[key] !== false;
  }

  /** Throws a clear 503 when the switch is off. */
  async assertEnabled(key: FlagKey, message: string): Promise<void> {
    if (!(await this.isEnabled(key))) throw new ServiceUnavailableException({ code: `FEATURE_OFF_${key}`, message });
  }

  async list(): Promise<{ key: FlagKey; label: string; help: string; enabled: boolean; note: string | null; updatedBy: string | null; updatedAt: Date | null }[]> {
    const rows = (await this.prisma.featureFlag.findMany()) as { key: string; enabled: boolean; note: string | null; updatedBy: string | null; updatedAt: Date }[];
    return FLAG_KEYS.map((key) => {
      const row = rows.find((r) => r.key === key);
      return { key, ...FLAG_DEFINITIONS[key], enabled: row ? row.enabled : true, note: row?.note ?? null, updatedBy: row?.updatedBy ?? null, updatedAt: row?.updatedAt ?? null };
    });
  }

  async set(key: FlagKey, enabled: boolean, note: string, updatedBy: string): Promise<{ previous: boolean; enabled: boolean }> {
    const existing = (await this.prisma.featureFlag.findUnique({ where: { key } })) as { enabled: boolean } | null;
    await this.prisma.featureFlag.upsert({ where: { key }, create: { key, enabled, note, updatedBy }, update: { enabled, note, updatedBy } });
    this.cache = null; // this instance sees it at once; others within CACHE_MS
    return { previous: existing ? existing.enabled : true, enabled };
  }
}
