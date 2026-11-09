import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { MediaModule } from '../media/media.module';
import { AdminControlsController, AdminOpsController } from './admin-ops.controller';
import { OperationsService } from './operations.service';

/**
 * Admin views that need services outside AdminModule (MediaService for the
 * upload retry). Kept separate so AdminModule, which BillingModule imports,
 * never has to import MediaModule (MediaModule imports BillingModule).
 */
@Module({
  imports: [AdminModule, MediaModule],
  controllers: [AdminOpsController, AdminControlsController],
  providers: [OperationsService],
  exports: [OperationsService],
})
export class AdminOpsModule {}
