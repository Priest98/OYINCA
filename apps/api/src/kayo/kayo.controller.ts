import { BadRequestException, Body, Controller, Delete, Get, Param, Post, Req, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { BrandAccessGuard } from '../auth/brand-access.guard';
import { SameOriginJsonGuard } from '../auth/same-origin-json.guard';
import { KayoService, KAYO_MAX_IMAGE_BYTES } from './kayo.service';

/**
 * Help with Kayo. Signed-in members of the brand only (BrandAccessGuard);
 * the service additionally scopes every row to the requesting user.
 */
@UseGuards(JwtAuthGuard, BrandAccessGuard)
@Controller('brands/:brandId/kayo')
export class KayoController {
  constructor(private readonly kayo: KayoService) {}

  @Get('conversations')
  list(@Param('brandId') brandId: string, @Req() req: any) {
    return this.kayo.listConversations(req.user.id, brandId);
  }

  @Post('conversations')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  create(@Param('brandId') brandId: string, @Req() req: any) {
    return this.kayo.createConversation(req.user.id, brandId);
  }

  @Get('conversations/:id')
  get(@Param('brandId') brandId: string, @Param('id') id: string, @Req() req: any) {
    return this.kayo.getConversation(req.user.id, brandId, id);
  }

  @Delete('conversations/:id')
  remove(@Param('brandId') brandId: string, @Param('id') id: string, @Req() req: any) {
    return this.kayo.deleteConversation(req.user.id, brandId, id);
  }

  @Post('conversations/:id/messages')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  send(
    @Param('brandId') brandId: string,
    @Param('id') id: string,
    @Req() req: any,
    @Body() body: { text?: string; page?: string; postId?: string; attachmentIds?: string[] },
  ) {
    return this.kayo.sendMessage(req.user.id, brandId, id, body || {}, req.memberRole ?? null);
  }

  @Post('conversations/:id/attachments')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file', {
    limits: { fileSize: KAYO_MAX_IMAGE_BYTES, files: 1 },
    fileFilter: (_req, file, cb) => {
      if (!/^image\/(png|jpeg|webp)$/.test(file.mimetype)) return cb(new BadRequestException('Attach a PNG, JPEG or WebP screenshot.'), false);
      cb(null, true);
    },
  }))
  attach(@Param('brandId') brandId: string, @Param('id') id: string, @Req() req: any, @UploadedFile() file: Express.Multer.File) {
    return this.kayo.addAttachment(req.user.id, brandId, id, file);
  }

  /** Removes a screenshot the user attached but took back before sending. */
  @Delete('conversations/:id/attachments/:attachmentId')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  removeAttachment(@Param('brandId') brandId: string, @Param('id') id: string, @Param('attachmentId') attachmentId: string, @Req() req: any) {
    return this.kayo.removePendingAttachment(req.user.id, brandId, id, attachmentId);
  }

  @Post('conversations/:id/escalate')
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @UseGuards(SameOriginJsonGuard)
  escalate(@Param('brandId') brandId: string, @Param('id') id: string, @Req() req: any, @Body() body: { consent?: boolean; note?: string }) {
    return this.kayo.escalate(req.user, brandId, id, body?.consent === true, typeof body?.note === 'string' ? body.note : undefined);
  }

  @Get('usage')
  async usage(@Req() req: any) {
    return { messagesToday: await this.kayo.messagesToday(req.user.id) };
  }
}
