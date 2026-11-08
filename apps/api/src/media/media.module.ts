import { Module } from '@nestjs/common';
import { MediaService } from './media.service';
import { MediaController } from './media.controller';
import { MediaProxyController } from './media-proxy.controller';
import { MediaR2FileController } from './media-r2-file.controller';
import { MediaR2UploadService } from './media-r2-upload.service';
import { EngineModule } from '../engine/engine.module';
import { MediaOptimizationModule } from '../media-optimization/media-optimization.module';
import { BillingModule } from '../billing/billing.module';

@Module({
  imports: [EngineModule, MediaOptimizationModule, BillingModule],
  controllers: [MediaController, MediaProxyController, MediaR2FileController],
  providers: [MediaService, MediaR2UploadService],
  exports: [MediaService],
})
export class MediaModule {}
