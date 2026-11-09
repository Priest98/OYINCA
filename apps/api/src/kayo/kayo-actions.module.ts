import { Module } from '@nestjs/common';
import { EngineModule } from '../engine/engine.module';
import { AdminOpsModule } from '../admin-ops/admin-ops.module';
import { BusinessBrainModule } from '../business-brain/business-brain.module';
import { KayoActionsController } from './kayo-actions.controller';
import { KayoActionsService } from './kayo-actions.service';

/** Separate from KayoModule because EngineModule already imports KayoModule. */
@Module({
  imports: [EngineModule, BusinessBrainModule, AdminOpsModule],
  controllers: [KayoActionsController],
  providers: [KayoActionsService],
})
export class KayoActionsModule {}
