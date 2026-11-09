import { Controller, Post, Get, Delete, Body, Param, Req, UploadedFile, UseInterceptors, BadRequestException, Query, UseGuards } from '@nestjs/common';
import { MAX_VIDEO_ANALYSIS_BYTES } from './analysis-limits';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { BrandPermissionGuard, RequireBrandPermission } from '../auth/permissions';
import { BrandAccessGuard } from '../auth/brand-access.guard';
import { FileInterceptor } from '@nestjs/platform-express';
import { MediaService } from './media.service';
import { EntitlementGuard, RequireEntitlement } from '../billing/entitlement.guard';
import { RegisterAssetDto, CreateFolderDto, StartR2UploadDto, SignR2PartsDto, CompleteR2UploadDto, R2UploadRefDto } from './dto';
import { MediaR2UploadService } from './media-r2-upload.service';

@UseGuards(JwtAuthGuard, BrandAccessGuard, BrandPermissionGuard)
@Controller('brands/:brandId/media')
export class MediaController {
  constructor(private readonly mediaService: MediaService, private readonly r2Uploads: MediaR2UploadService) {}

  @Get('upload-policy')
  getUploadPolicy(@Param('brandId') brandId: string) {
    return this.mediaService.getUploadPolicy(brandId);
  }

  // Browser-direct multipart uploads to R2 (only for brands it is enabled for).
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @RequireBrandPermission('edit')
  @Post('uploads/r2/start')
  startR2Upload(@Param('brandId') brandId: string, @Body() dto: StartR2UploadDto) {
    return this.r2Uploads.start(brandId, dto);
  }

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @RequireBrandPermission('edit')
  @Post('uploads/r2/sign')
  signR2Parts(@Param('brandId') brandId: string, @Body() dto: SignR2PartsDto) {
    return this.r2Uploads.sign(brandId, dto);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @RequireBrandPermission('edit')
  @Post('uploads/r2/complete')
  completeR2Upload(@Param('brandId') brandId: string, @Body() dto: CompleteR2UploadDto) {
    return this.r2Uploads.complete(brandId, dto);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @RequireBrandPermission('edit')
  @Post('uploads/r2/abort')
  abortR2Upload(@Param('brandId') brandId: string, @Body() dto: R2UploadRefDto) {
    return this.r2Uploads.abort(brandId, dto);
  }

  /**
   * Legacy small-file upload path (multipart form data through the
   * serverless function itself). Still used as a fallback, but Vercel's
   * ~4.5MB request-body cap means anything bigger than that — most videos —
   * never reaches this handler at all (rejected with a platform-level 413
   * before this code runs). Large files should go through the
   * client-direct-upload flow (`/api/media-upload-token` in the web app)
   * and land here via `register` below instead.
   */
  @RequireBrandPermission('edit')
  @Post('upload')
  @UseInterceptors(FileInterceptor('file', {
    limits: {
      fileSize: MAX_VIDEO_ANALYSIS_BYTES, // same cap as direct uploads
    },
    fileFilter: (req, file, cb) => {
      // Basic MIME type validation
      if (!file.mimetype.match(/image\/(jpeg|png|gif|webp)|video\/(mp4|quicktime|webm)/)) {
        return cb(new BadRequestException('Only images and specific video formats are allowed'), false);
      }
      cb(null, true);
    }
  }))
  async uploadAsset(
    @Param('brandId') brandId: string,
    @Req() req: any,
    @UploadedFile() file: Express.Multer.File,
    @Body('folderId') folderId?: string
  ) {
    return this.mediaService.uploadAsset(brandId, file, folderId, req.user?.id);
  }

  /**
   * Registers a file the browser already uploaded directly to Vercel Blob
   * storage (client-direct-upload flow). This is the path large videos take
   * since they can't fit through the serverless function's body-size cap.
   *
   * Deliberately fast: only validates and writes the DB record, then
   * returns immediately (status PENDING) instead of blocking the response
   * on the AI pipeline. The caller (UploadDropzone) fires POST
   * .../assets/:assetId/process right after this resolves, without
   * awaiting it, so uploads aren't serialized behind Oyinca
   * processing and can run with real concurrency.
   */
  @RequireBrandPermission('edit')
  @Post('register')
  async registerAsset(
    @Param('brandId') brandId: string,
    @Req() req: any,
    @Body() dto: RegisterAssetDto,
  ) {
    return this.mediaService.registerUploadedAsset(brandId, dto, req.user?.id);
  }

  /**
   * Kicks off Oyinca pipeline (vision analysis, caption/hashtag
   * generation, scheduling) for an already-registered asset. Split out from
   * register/upload so the upload response stays fast — this is its own
   * request/response cycle with its own execution budget, bounded by
   * EngineService's internal pipeline timeout so it always resolves
   * (success or a clean, retryable MediaStatus.FAILED) well inside
   * Vercel's platform timeout.
   */
  // Security audit fix (6.2): entitlements.recordAiGeneration() already caps
  // total AI calls per billing period, but that check itself costs a DB
  // round-trip on every hit, so a burst of requests within a single minute
  // could still be used to hammer the DB / third-party AI APIs before the
  // monthly-limit rejection kicks in. This is a looser per-minute ceiling
  // than the auth endpoints since legitimate usage (batch carousel
  // uploads) can burst.
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @UseGuards(EntitlementGuard)
  @RequireEntitlement('generate_ai_content')
  @RequireBrandPermission('edit')
  @Post('assets/:assetId/process')
  async processAsset(
    @Param('brandId') brandId: string,
    @Param('assetId') assetId: string,
    @Query('mode') mode?: string,
  ) {
    // mode=auto only starts an already-due automatic retry (server-checked);
    // without it this is a person's explicit retry.
    return this.mediaService.triggerProcessing(brandId, assetId, { automatic: mode === 'auto' });
  }

  @Get('assets')
  async getAssets(
    @Param('brandId') brandId: string,
    @Query('folderId') folderId?: string,
    // Comma-separated ids: lets upload progress poll only the items it is
    // tracking (in any folder) instead of re-reading the whole library.
    @Query('ids') ids?: string,
  ) {
    return this.mediaService.getAssets(brandId, folderId, ids);
  }

  @RequireBrandPermission('edit')
  @Delete('assets/:assetId')
  async deleteAsset(
    @Param('brandId') brandId: string,
    @Param('assetId') assetId: string,
  ) {
    return this.mediaService.deleteAsset(brandId, assetId);
  }

  @RequireBrandPermission('edit')
  @Post('folders')
  async createFolder(
    @Param('brandId') brandId: string,
    @Body() dto: CreateFolderDto,
  ) {
    return this.mediaService.createFolder(brandId, dto.name, dto.parentId);
  }

  @Get('folders')
  async getFolders(
    @Param('brandId') brandId: string,
    @Query('parentId') parentId?: string
  ) {
    return this.mediaService.getFolders(brandId, parentId);
  }
}
