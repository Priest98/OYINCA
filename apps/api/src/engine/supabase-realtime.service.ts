import { Injectable, Logger } from '@nestjs/common';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { Observable } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';

// Server-only Realtime credentials. The Supabase `anon` key is NOT used:
// with the Data API locked down (RLS on, API roles revoked -- see migration
// 20261014100000_lock_down_supabase_data_api) the anon role can no longer see
// EngineEvent rows, and the anon key was previously hardcoded in this public
// repository. The service-role key bypasses RLS, so it must only ever be read
// from server environment variables and never shipped to a browser.
//
// When the key is not configured, the stream falls back to polling
// EngineEvent through Prisma (same tenant filter, bounded interval), so live
// dashboard updates keep working with slightly higher latency.
const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const POLL_INTERVAL_MS = 4_000;

export interface EngineEventRow {
  id: string;
  brandId: string;
  type: string;
  postId: string | null;
  mediaAssetId: string | null;
  message: string | null;
  createdAt: string;
}

/**
 * Replaces the old in-process EventEmitter2 broadcast for Oyinca
 * activity stream. The previous design fired 'engine.activity' into
 * NestJS's local EventEmitter2, which only reaches listeners inside the
 * SAME running process -- fatal on Vercel, where the serverless function
 * instance holding a browser's long-lived SSE connection is routinely a
 * DIFFERENT instance than the one that later handles an approve/publish/
 * schedule request. That mismatch is the actual root cause of dashboard
 * updates taking anywhere from instant to ~10s (or never, until the user
 * navigated away and back): the emit was frequently firing into a process
 * nobody was listening to.
 *
 * Postgres itself (via Supabase's logical-replication-backed Realtime) is
 * the fix: every instance opens its OWN subscription directly against the
 * database -- the actual source of truth -- instead of relying on another
 * instance's in-memory state reaching it. Since every write that used to
 * emit('engine.activity', X) already does `prisma.engineEvent.create(X)`
 * first (confirmed: zero DB-less/ephemeral emits exist in this codebase),
 * subscribing to INSERTs on EngineEvent captures 100% of what the old
 * transport carried, with no loss of the Approval Queue's live "Oyinca
 * Engine running…" progress panel or any other consumer.
 */
@Injectable()
export class SupabaseRealtimeService {
  private readonly logger = new Logger(SupabaseRealtimeService.name);
  private client: SupabaseClient | null = null;

  constructor(private readonly prisma: PrismaService) {}

  private get realtimeConfigured(): boolean {
    return Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);
  }

  private getClient(): SupabaseClient {
    if (!this.client) {
      // Explicit `<any>` generic: without it, TS tries to structurally infer
      // supabase-js's full (Database-schema-aware) client type from this
      // call site, which -- with the @supabase/supabase-js version this
      // project resolves to -- blows past TypeScript's type-instantiation
      // depth limit (TS2589) and fails the build entirely. This project
      // never passes a typed `Database` schema generic to begin with, so
      // there's no type-safety being given up here that existed before.
      this.client = createClient<any>(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
        realtime: { params: { eventsPerSecond: 10 } },
      });
    }
    return this.client;
  }

  /**
   * One Postgres Realtime subscription per SSE connection, filtered at the
   * replication level to this brand's rows only (`filter: brandId=eq.…`)
   * so a busy brand elsewhere never triggers wakeups here. Teardown
   * (unsubscribe + removeChannel) runs whenever the returned Observable is
   * unsubscribed -- i.e. on every SSE reconnect cycle (~50s, see
   * EngineController) and on real client disconnects -- so this can never
   * leak channels across the repeated reconnects a long dashboard session
   * produces.
   */
  watchEngineEvents(brandId: string): Observable<EngineEventRow> {
    if (!this.realtimeConfigured) return this.pollEngineEvents(brandId);
    return new Observable<EngineEventRow>((subscriber) => {
      const client = this.getClient();
      const channel = client
        .channel(`engine-events-${brandId}-${Date.now()}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'EngineEvent', filter: `brandId=eq.${brandId}` },
          (payload: { new: EngineEventRow }) => {
            subscriber.next(payload.new);
          },
        )
        .subscribe((status, err) => {
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            this.logger.warn(`Realtime channel for brand ${brandId} hit status=${status}: ${err?.message || 'no error detail'}`);
          }
        });

      return () => {
        client.removeChannel(channel).catch((error: any) => {
          this.logger.warn(`Failed to cleanly remove Realtime channel for brand ${brandId}: ${error?.message || error}`);
        });
      };
    });
  }

  /**
   * Fallback used when Realtime credentials are absent: a bounded,
   * brand-scoped poll on the (brandId, createdAt) index. Starts from "now" so
   * reconnects never replay history, and never overlaps queries.
   */
  private pollEngineEvents(brandId: string): Observable<EngineEventRow> {
    return new Observable<EngineEventRow>((subscriber) => {
      let cursor = new Date();
      let lastIds = new Set<string>();
      let stopped = false;
      let timer: NodeJS.Timeout | null = null;

      const tick = async () => {
        if (stopped) return;
        try {
          const rows = await this.prisma.engineEvent.findMany({
            where: { brandId, createdAt: { gte: cursor } },
            orderBy: { createdAt: 'asc' },
            take: 50,
            select: { id: true, brandId: true, type: true, postId: true, mediaAssetId: true, message: true, createdAt: true },
          });
          const fresh = rows.filter((row) => !lastIds.has(row.id));
          for (const row of fresh) {
            subscriber.next({ ...row, type: String(row.type), createdAt: row.createdAt.toISOString() });
          }
          if (rows.length) {
            const newest = rows[rows.length - 1].createdAt;
            lastIds = new Set(rows.filter((row) => row.createdAt.getTime() === newest.getTime()).map((row) => row.id));
            cursor = newest;
          }
        } catch (error: any) {
          this.logger.warn(`EngineEvent poll failed for brand ${brandId}: ${error?.message || error}`);
        }
        if (!stopped) timer = setTimeout(tick, POLL_INTERVAL_MS);
      };

      timer = setTimeout(tick, POLL_INTERVAL_MS);
      return () => {
        stopped = true;
        if (timer) clearTimeout(timer);
      };
    });
  }
}
