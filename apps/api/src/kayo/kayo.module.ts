import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { AiModule } from '../ai/ai.module';
import { BillingModule } from '../billing/billing.module';
import { EmailModule } from '../email/email.module';
import { StorageModule } from '../storage/storage.module';
import { KayoController } from './kayo.controller';
import { KayoService } from './kayo.service';
import { KayoContextService } from './kayo-context.service';

@Module({
  imports: [AdminModule, AiModule, BillingModule, EmailModule, StorageModule],
  controllers: [KayoController],
  providers: [KayoService, KayoContextService],
  exports: [KayoService],
})
export class KayoModule {}
