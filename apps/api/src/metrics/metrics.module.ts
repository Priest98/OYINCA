import { Module } from '@nestjs/common';
import { MetricsService } from './metrics.service';
import { LearningService } from './learning.service';
import { QueueModule } from '../queue/queue.module';
import { BillingModule } from '../billing/billing.module';
import { InsightsController } from './insights.controller';
import { AdminMetricsController } from './admin-metrics.controller';

@Module({
  imports: [QueueModule, BillingModule],
  controllers: [InsightsController, AdminMetricsController],
  providers: [MetricsService, LearningService],
  exports: [MetricsService, LearningService],
})
export class MetricsModule {}
