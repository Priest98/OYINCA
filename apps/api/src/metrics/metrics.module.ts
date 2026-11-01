import { Module } from '@nestjs/common';
import { MetricsService } from './metrics.service';
import { LearningService } from './learning.service';
import { QueueModule } from '../queue/queue.module';
import { BillingModule } from '../billing/billing.module';
import { InsightsController } from './insights.controller';

@Module({
  imports: [QueueModule, BillingModule],
  controllers: [InsightsController],
  providers: [MetricsService, LearningService],
  exports: [MetricsService, LearningService],
})
export class MetricsModule {}
