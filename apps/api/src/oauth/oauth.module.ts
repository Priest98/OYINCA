import { Module } from '@nestjs/common';
import { OAuthController } from './oauth.controller';
import { OAuthService } from './oauth.service';
import { AppHandoffService } from './app-handoff.service';
import { EngineModule } from '../engine/engine.module';
import { BillingModule } from '../billing/billing.module';
import { AuthModule } from '../auth/auth.module';
import { QueueModule } from '../queue/queue.module';

@Module({
  imports: [EngineModule, BillingModule, AuthModule, QueueModule],
  controllers: [OAuthController],
  providers: [OAuthService, AppHandoffService],
  exports: [OAuthService],
})
export class OAuthModule {}
