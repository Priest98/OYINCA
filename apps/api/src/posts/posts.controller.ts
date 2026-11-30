import { Controller, Post, Patch, Get, Delete, Body, Param, Query, UseGuards, Req, ForbiddenException } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { BrandAccessGuard } from '../auth/brand-access.guard';
import { BrandPermissionGuard, RequireBrandPermission, roleCan } from '../auth/permissions';
import { PostsService } from './posts.service';
import { EngineService } from '../engine/engine.service';
import { EntitlementsService } from '../billing/entitlements.service';
import { PostStatus } from '@prisma/client';
import { CreatePostDto, ComposeManualPostDto, ApprovePostDto, EditPostDto } from './dto';

@UseGuards(JwtAuthGuard, BrandAccessGuard, BrandPermissionGuard)
@Controller('brands/:brandId/posts')
export class PostsController {
  constructor(
    private readonly postsService: PostsService,
    private readonly engineService: EngineService,
    private readonly entitlementsService: EntitlementsService,
  ) {}

  @RequireBrandPermission('edit')
  @Post()
  async createPost(
    @Param('brandId') brandId: string,
    @Body() dto: CreatePostDto,
  ) {
    return this.postsService.createPost(brandId, dto);
  }

  @Get()
  async getPosts(
    @Param('brandId') brandId: string,
    @Query('status') status?: PostStatus
  ) {
    return this.postsService.getPosts(brandId, status);
  }

  // Dashboard summary — counts only, not full post payloads. Declared before
  // no path params collide since this is a static 'stats' segment, not a
  // dynamic :postId, so it can never be shadowed by the routes below.
  @Get('stats')
  async getStats(@Param('brandId') brandId: string) {
    return this.postsService.getStats(brandId);
  }

  /**
   * Per-post view history for the trend lines on Results. Ungated, like the
   * per-post numbers it sits beside (Free plans see their posts' current
   * stats too). Static segment, declared before any :postId route.
   */
  @Get('performance-trend')
  async getPerformanceTrend(@Param('brandId') brandId: string) {
    return this.postsService.getPerformanceTrend(brandId);
  }

  /**
   * Real week-over-week performance deltas for the dashboard home page --
   * same static-segment reasoning as 'stats' above.
   *
   * This is the actual functional difference behind
   * PlanEntitlements.analyticsLevel: Free ('basic') gets per-post current
   * stats (Published Posts page, ungated -- just "what are my posts doing
   * right now", not a premium feature) but not this trend/growth view,
   * which is real week-over-week analysis. Gated here, before the
   * (heavier) query runs, rather than computed and then discarded -- a
   * locked response is a normal 200, not an error, since viewing your own
   * dashboard isn't a failure state.
   */
  @Get('performance-summary')
  async getPerformanceSummary(@Param('brandId') brandId: string) {
    const entitlements = await this.entitlementsService.getEntitlementsForBrand(brandId);
    if (entitlements.analyticsLevel !== 'advanced') {
      return { locked: true as const, requiredPlan: 'PRO' as const };
    }
    return this.postsService.getPerformanceSummary(brandId);
  }

  /**
   * "Oyinca Intelligence" (Pro/Agency): real content-pattern analysis, see
   * PostsService.getContentIntelligence for what's computed and why. Same
   * analyticsLevel gate and locked-response shape as performance-summary
   * above -- one entitlement, two surfaces.
   */
  @Get('content-intelligence')
  async getContentIntelligence(@Param('brandId') brandId: string) {
    const entitlements = await this.entitlementsService.getEntitlementsForBrand(brandId);
    if (entitlements.analyticsLevel !== 'advanced') {
      return { locked: true as const, requiredPlan: 'PRO' as const };
    }
    return this.postsService.getContentIntelligence(brandId);
  }

  // ─────────────────────────────────────────────────────────────
  // Manual composer — Single Image / Carousel. A static 'compose' segment,
  // same reasoning as 'stats' above: declared before the dynamic :postId
  // routes so it's never shadowed by them.
  // ─────────────────────────────────────────────────────────────

  @RequireBrandPermission('edit')
  @Post('compose')
  async composeManualPost(
    @Param('brandId') brandId: string,
    @Body() dto: ComposeManualPostDto,
  ) {
    return this.engineService.composeManualPost(brandId, dto);
  }

  // ─────────────────────────────────────────────────────────────
  // Approval Queue actions — every post Oyinca prepares lands
  // here first (Manual Approval), or is auto-scheduled (Auto Approval).
  // ─────────────────────────────────────────────────────────────

  @RequireBrandPermission('publish')
  @Post(':postId/approve')
  async approvePost(
    @Param('brandId') brandId: string,
    @Param('postId') postId: string,
    @Body() dto: ApprovePostDto,
  ) {
    return this.engineService.approvePost(brandId, postId, dto);
  }

  @RequireBrandPermission('publish')
  @Post(':postId/reject')
  async rejectPost(@Param('brandId') brandId: string, @Param('postId') postId: string) {
    return this.engineService.rejectPost(brandId, postId);
  }

  @RequireBrandPermission('publish')
  @Post(':postId/retry')
  async retryPost(@Param('brandId') brandId: string, @Param('postId') postId: string, @Body() body?: { confirmNotPublished?: boolean }) {
    return this.engineService.retryPost(brandId, postId, { confirmNotPublished: body?.confirmNotPublished === true });
  }

  /** Deletes a post that failed to publish (FAILED only; see EngineService.deleteFailedPost). */
  @RequireBrandPermission('publish')
  @Delete(':postId')
  async deleteFailedPost(@Param('brandId') brandId: string, @Param('postId') postId: string) {
    return this.engineService.deleteFailedPost(brandId, postId);
  }

  @RequireBrandPermission('edit')
  @Patch(':postId')
  async editPost(
    @Param('brandId') brandId: string,
    @Param('postId') postId: string,
    @Body() dto: EditPostDto,
    @Req() req: { memberRole?: string | null },
  ) {
    // Changing when a post goes out (or where) is a publishing decision.
    if ((dto.scheduledAt !== undefined || dto.targets !== undefined) && !roleCan(req.memberRole, 'publish')) {
      throw new ForbiddenException('Your role does not allow this action.');
    }
    return this.engineService.editPost(brandId, postId, dto);
  }
}
