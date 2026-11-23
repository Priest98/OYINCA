import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AiLayerModule } from '../ai-layer/ai-layer.module';
import { AuditLogService } from '../admin/audit-log.service';
import { GrowthOsService } from './growth-os.service';
import { GrowthOsController, GrowthOsCronController } from './growth-os.controller';

/** Oyinca's own customer-acquisition workspace. Internal: admins only, nothing here sends a message. */
@Module({
  imports: [PrismaModule, AiLayerModule],
  controllers: [GrowthOsController, GrowthOsCronController],
  providers: [GrowthOsService, AuditLogService],
})
export class GrowthOsModule {}
