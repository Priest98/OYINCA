import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { BrandPermissionGuard, RequireBrandPermission } from '../auth/permissions';
import { BrandAccessGuard } from '../auth/brand-access.guard';
import { EntitlementsService } from '../billing/entitlements.service';
import { KnowledgeService, type KnowledgeInput } from './knowledge.service';

// Same guards as the rest of the Business Brain: sign-in, access to this
// brand, and a per-action permission. Every query is scoped by brandId.
@UseGuards(JwtAuthGuard, BrandAccessGuard, BrandPermissionGuard)
@Controller('brands/:brandId/knowledge')
export class KnowledgeController {
  constructor(private readonly knowledge: KnowledgeService, private readonly entitlements: EntitlementsService) {}

  @RequireBrandPermission('view')
  @Get()
  list(@Param('brandId') brandId: string) {
    return this.knowledge.list(brandId);
  }

  @RequireBrandPermission('edit')
  @Post()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  create(@Param('brandId') brandId: string, @Body() body: KnowledgeInput) {
    return this.knowledge.create(brandId, body);
  }

  // Summarising uses one AI generation, so it is reserved first and given back
  // if no answer came, like the other AI routes.
  @RequireBrandPermission('edit')
  @Post('ingest')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  async ingest(@Param('brandId') brandId: string, @Body() body: { text?: string; title?: string; source?: string }) {
    const organizationId = await this.entitlements.reserveAiGeneration(brandId);
    try {
      const result = await this.knowledge.ingest(brandId, body);
      if (!result.summarized) await this.entitlements.releaseAiGeneration(organizationId).catch(() => {});
      return result;
    } catch (err) {
      await this.entitlements.releaseAiGeneration(organizationId).catch(() => {});
      throw err;
    }
  }

  @RequireBrandPermission('edit')
  @Patch(':id')
  update(@Param('brandId') brandId: string, @Param('id') id: string, @Body() body: KnowledgeInput & { status?: string }) {
    return this.knowledge.update(brandId, id, body);
  }

  @RequireBrandPermission('edit')
  @Delete(':id')
  remove(@Param('brandId') brandId: string, @Param('id') id: string) {
    return this.knowledge.remove(brandId, id);
  }
}
