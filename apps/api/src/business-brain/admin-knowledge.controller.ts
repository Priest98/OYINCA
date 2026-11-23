import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PlatformAdminGuard } from '../auth/platform-admin.guard';
import { KnowledgeService, type KnowledgeInput } from './knowledge.service';

/**
 * Platform-wide knowledge: research an Oyinca owner or admin approves for every
 * brand's captions. PlatformAdminGuard lets read-only admin roles view but only
 * OWNER and ADMIN change anything. Points here have no brand (brandId null),
 * so a brand owner's own knowledge routes can never edit or remove them.
 */
@UseGuards(JwtAuthGuard, PlatformAdminGuard)
@Controller('admin/knowledge')
export class AdminKnowledgeController {
  constructor(private readonly knowledge: KnowledgeService) {}

  @Get()
  list() {
    return this.knowledge.list(null);
  }

  @Post()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  create(@Body() body: KnowledgeInput) {
    return this.knowledge.create(null, body);
  }

  // Points start PENDING. Summarising is not charged to any customer's plan.
  @Post('ingest')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  ingest(@Body() body: { text?: string; title?: string; source?: string }) {
    return this.knowledge.ingest(null, body);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: KnowledgeInput & { status?: string }) {
    return this.knowledge.update(null, id, body);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.knowledge.remove(null, id);
  }
}
