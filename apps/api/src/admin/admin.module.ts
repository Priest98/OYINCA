import { Module } from '@nestjs/common';
import { ContentInsightsController } from './content-insights.controller';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { ErrorsController } from './errors.controller';
import { ErrorsService } from './errors.service';
import { LogsController } from './logs.controller';
import { AuditLogController } from './audit-log.controller';
import { AuditLogService } from './audit-log.service';
import { ErrorCaptureService } from '../common/error-capture.service';
import { TelegramModule } from '../common/telegram.module';
import { HealthModule } from '../health/health.module';
import { CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';
import { HealthController } from './health.controller';
import { MediaCleanupService } from './media-cleanup.service';
import { MediaAgeOutService } from './media-ageout.service';
import { StorageUsageService } from './storage-usage.service';
import { CustomerActionsService } from './customer-actions.service';

@Module({
  imports: [TelegramModule, HealthModule],
  controllers: [AdminController, ContentInsightsController, ErrorsController, LogsController, AuditLogController, CustomersController, HealthController],
  providers: [AdminService, ErrorsService, AuditLogService, ErrorCaptureService, CustomersService, MediaCleanupService, MediaAgeOutService, StorageUsageService, CustomerActionsService],
  // ErrorCaptureService is retrieved via app.get() in main.ts to build the
  // global exception filter, which runs outside Nest's normal DI-resolved
  // controller/provider graph (see SentryExceptionFilter's constructor).
  // AuditLogService is also consumed by BillingModule's PricingAdminService
  // (admin pricing dashboard changes are exactly the kind of privileged,
  // consequential action this audit trail exists for).
  exports: [ErrorCaptureService, AuditLogService, MediaAgeOutService, MediaCleanupService, StorageUsageService],
})
export class AdminModule {}
