import { Injectable, Logger } from '@nestjs/common';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import { PrismaService } from '../prisma/prisma.service';

/** Limits at or below this (auth, email, AI generation routes) are counted in Postgres. */
export const SHARED_LIMIT_MAX = 20;

/**
 * Rate-limit counters shared by every server instance.
 *
 * The default in-memory storage keeps separate counts in each warm serverless
 * instance, so a strict limit such as "3 password resets per minute per IP"
 * multiplies by the number of instances. Strict limits (SHARED_LIMIT_MAX or
 * less: login, signup, email and AI routes) are therefore counted in the
 * ThrottleCounter table with one atomic statement per request: a fixed window
 * of `ttl`, then a block of `blockDuration` once the limit is passed.
 *
 * The generous default limit (every ordinary dashboard request) stays in
 * memory so normal traffic adds no database work. If the database cannot be
 * reached, the request is counted in memory instead of failing.
 */
@Injectable()
export class SharedThrottlerStorage implements ThrottlerStorage {
  private readonly logger = new Logger(SharedThrottlerStorage.name);
  private readonly memory = new ThrottlerStorageService();
  private calls = 0;

  constructor(private readonly prisma: PrismaService) {}

  async increment(key: string, ttl: number, limit: number, blockDuration: number, throttlerName: string): Promise<ThrottlerStorageRecord> {
    if (limit > SHARED_LIMIT_MAX) return this.memory.increment(key, ttl, limit, blockDuration, throttlerName);
    try {
      const record = await this.incrementShared(`${throttlerName}:${key}`, ttl, limit, blockDuration);
      if (++this.calls % 200 === 0) void this.prune();
      return record;
    } catch (error: any) {
      this.logger.warn(`Shared rate-limit store unavailable; counting in memory: ${error?.message || error}`);
      return this.memory.increment(key, ttl, limit, blockDuration, throttlerName);
    }
  }

  private async incrementShared(key: string, ttl: number, limit: number, blockDuration: number): Promise<ThrottlerStorageRecord> {
    // All SET expressions read the row's previous values. A block that has
    // ended, or a window that has ended, starts a fresh window at one hit.
    const rows = await this.prisma.$queryRaw<{ hits: number; expires_in: number; blocked_in: number | null }[]>`
      INSERT INTO "ThrottleCounter" ("key", "hits", "expiresAt", "blockedUntil")
      VALUES (${key}, 1, now() + ${ttl} * interval '1 millisecond',
              CASE WHEN 1 > ${limit} THEN now() + ${blockDuration} * interval '1 millisecond' END)
      ON CONFLICT ("key") DO UPDATE SET
        "hits" = CASE
          WHEN "ThrottleCounter"."blockedUntil" > now() THEN "ThrottleCounter"."hits"
          WHEN "ThrottleCounter"."expiresAt" <= now() OR "ThrottleCounter"."blockedUntil" IS NOT NULL THEN 1
          ELSE "ThrottleCounter"."hits" + 1 END,
        "expiresAt" = CASE
          WHEN "ThrottleCounter"."blockedUntil" > now() THEN "ThrottleCounter"."expiresAt"
          WHEN "ThrottleCounter"."expiresAt" <= now() OR "ThrottleCounter"."blockedUntil" IS NOT NULL THEN now() + ${ttl} * interval '1 millisecond'
          ELSE "ThrottleCounter"."expiresAt" END,
        "blockedUntil" = CASE
          WHEN "ThrottleCounter"."blockedUntil" > now() THEN "ThrottleCounter"."blockedUntil"
          WHEN "ThrottleCounter"."expiresAt" > now() AND "ThrottleCounter"."blockedUntil" IS NULL AND "ThrottleCounter"."hits" + 1 > ${limit}
            THEN now() + ${blockDuration} * interval '1 millisecond'
          ELSE NULL END
      RETURNING "hits",
        GREATEST(0, CEIL(EXTRACT(EPOCH FROM ("expiresAt" - now()))))::int AS expires_in,
        CASE WHEN "blockedUntil" > now() THEN CEIL(EXTRACT(EPOCH FROM ("blockedUntil" - now())))::int END AS blocked_in`;
    const row = rows[0];
    return {
      totalHits: Number(row.hits),
      timeToExpire: Number(row.expires_in),
      isBlocked: row.blocked_in !== null && row.blocked_in !== undefined,
      timeToBlockExpire: row.blocked_in ? Number(row.blocked_in) : 0,
    };
  }

  private async prune(): Promise<void> {
    await this.prisma.$executeRaw`
      DELETE FROM "ThrottleCounter"
      WHERE "expiresAt" < now() - interval '1 hour' AND ("blockedUntil" IS NULL OR "blockedUntil" < now())`
      .catch(() => undefined);
  }
}
