import { Controller, Get, Post, Patch, Body, Param, Query, Sse, MessageEvent, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { BrandAccessGuard } from '../auth/brand-access.guard';
import { BrandPermissionGuard, RequireBrandPermission } from '../auth/permissions';
import { Observable, map, merge, of, timer, takeUntil } from 'rxjs';
import { EngineService } from './engine.service';
import { EngineJobsService } from './engine-jobs.service';
import { SupabaseRealtimeService } from './supabase-realtime.service';
import { EngineState, ApprovalMode } from '@prisma/client';
import { UpdateEngineConfigDto, UpdatePostingScheduleDto } from './dto';

@UseGuards(JwtAuthGuard, BrandAccessGuard, BrandPermissionGuard)
@Controller('brands/:brandId/engine')
export class EngineController {
  constructor(
    private readonly engineService: EngineService,
    private readonly engineJobsService: EngineJobsService,
    private readonly supabaseRealtime: SupabaseRealtimeService,
  ) {}

  @Get('state')
  async getState(@Param('brandId') brandId: string) {
    return this.engineService.getOrCreateConfig(brandId);
  }

  /**
   * AutoPilot control centre payload: live pipeline counts plus subsystem
   * health. Every value is read from real data -- there are no synthesised
   * metrics here, and a subsystem Oyinca cannot actually probe reports
   * 'unknown' rather than a reassuring green tick.
   */
  @Get('control-center')
  async getControlCenter(@Param('brandId') brandId: string) {
    return this.engineService.getControlCenter(brandId);
  }

  /**
   * Content calendar intelligence: real category/pillar balance and
   * back-to-back repetition over the brand's actual scheduled posts. See
   * EngineService.getCalendarInsights for what's computed and why.
   */
  @Get('calendar-insights')
  async getCalendarInsights(@Param('brandId') brandId: string, @Query('days') days?: string) {
    return this.engineService.getCalendarInsights(brandId, days ? Number(days) : undefined);
  }

  /** Posting streak, milestones and next-week fill: honest progress signals computed from real posts. */
  @Get('momentum')
  async getMomentum(@Param('brandId') brandId: string) {
    return this.engineService.getMomentum(brandId);
  }

  @RequireBrandPermission('publish')
  @Patch('state')
  async setState(@Param('brandId') brandId: string, @Body('state') state: EngineState) {
    return this.engineService.setState(brandId, state);
  }

  @RequireBrandPermission('publish')
  @Patch('approval-mode')
  async setApprovalMode(@Param('brandId') brandId: string, @Body('approvalMode') approvalMode: ApprovalMode) {
    return this.engineService.setApprovalMode(brandId, approvalMode);
  }

  @RequireBrandPermission('publish')
  @Patch('config')
  async updateConfig(@Param('brandId') brandId: string, @Body() dto: UpdateEngineConfigDto) {
    return this.engineService.updateConfig(brandId, dto);
  }

  /** The AI publishing calendar's "Posting Schedule" settings. */
  @RequireBrandPermission('publish')
  @Patch('posting-schedule')
  async updatePostingSchedule(
    @Param('brandId') brandId: string,
    @Body() dto: UpdatePostingScheduleDto,
  ) {
    return this.engineService.updatePostingSchedule(brandId, dto);
  }

  @Get('activity')
  async getActivity(@Param('brandId') brandId: string) {
    return this.engineService.getRecentEvents(brandId);
  }

  /**
   * Manual "Sync Now" trigger for the Media Library page's Google Drive
   * source — runs the same ingestion logic the daily cron uses, scoped to
   * just this brand, instead of waiting for the next scheduled pass.
   */
  @RequireBrandPermission('edit')
  @Post('sync-drive')
  async syncDriveNow(@Param('brandId') brandId: string) {
    return this.engineJobsService.syncBrandDrive(brandId);
  }

  /**
   * Server-Sent Events stream of everything Oyinca does for this
   * brand, so the dashboard, Media Library, Approval Queue, Scheduled Posts
   * and Published Posts pages can all update live without a page refresh.
   *
   * Backed by Supabase Realtime (Postgres logical replication) via
   * SupabaseRealtimeService, not an in-process EventEmitter -- see that
   * file for why: the old EventEmitter2-based version silently dropped
   * events whenever the SSE-holding Lambda instance differed from the one
   * that handled the write, which is routine on Vercel. This version's
   * subscription talks directly to Postgres, so it works identically
   * regardless of which instance serves this request.
   *
   * Vercel serverless functions have a hard execution cap (maxDuration =
   * 60s on this plan), but SSE is meant to stay open indefinitely -- left
   * alone, Vercel force-kills the function every ~60s, which shows up as a
   * "Runtime Timeout Error" in production logs for every open dashboard
   * tab. The browser's EventSource already auto-reconnects on any dropped
   * connection, so instead of waiting to be killed, the stream completes
   * itself just under the cap: NestJS ends the HTTP response cleanly, the
   * browser sees a normal close (not an error) and immediately opens a
   * fresh connection. Same effective behaviour, no more logged errors, and
   * the handoff is faster since the client doesn't have to wait out a
   * connection timeout to notice something's wrong. Each reconnect tears
   * down and re-opens its own Realtime channel (see
   * SupabaseRealtimeService.watchEngineEvents teardown).
   */
  @Sse('events')
  streamEvents(@Param('brandId') brandId: string): Observable<MessageEvent> {
    // Sent immediately on connect so the browser adopts a fast retry
    // interval for the *next* reconnect too, instead of its default
    // (~3s) -- keeps the gap between planned reconnects to ~1s of no
    // live updates rather than several.
    const connected$ = of({ data: { type: 'CONNECTED' }, retry: 1000 } as MessageEvent);

    const activity$ = this.supabaseRealtime.watchEngineEvents(brandId).pipe(
      map((event) => ({ data: event }) as MessageEvent),
    );

    return merge(connected$, activity$).pipe(takeUntil(timer(50_000)));
  }
}
