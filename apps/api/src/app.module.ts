import { Module } from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { EncryptionModule } from './encryption/encryption.module';
import { StorageModule } from './storage/storage.module';
import { MediaModule } from './media/media.module';
import { PostsModule } from './posts/posts.module';
import { QueueModule } from './queue/queue.module';
import { AiModule } from './ai/ai.module';
import { EngineModule } from './engine/engine.module';
import { GrowthModule } from './growth/growth.module';
import { GrowthOsModule } from './growth-os/growth-os.module';
import { WebhooksModule } from './webhooks/webhooks.module';
import { OAuthModule } from './oauth/oauth.module';
import { BusinessBrainModule } from './business-brain/business-brain.module';
import { KayoModule } from './kayo/kayo.module';
import { KayoActionsModule } from './kayo/kayo-actions.module';
import { DigestModule } from './digest/digest.module';
import { BillingModule } from './billing/billing.module';
import { BrandsModule } from './brands/brands.module';
import { AdminModule } from './admin/admin.module';
import { ProductsModule } from './products/products.module';
import { MarketingModule } from './marketing/marketing.module';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { PrismaService } from './prisma/prisma.service';
import { SharedThrottlerStorage } from './common/shared-throttler.storage';
import { CapabilitiesModule } from './capabilities/capabilities.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { PartnerModule } from './partner/partner.module';
import { FeatureFlagsModule } from './feature-flags/feature-flags.module';
import { AdminOpsModule } from './admin-ops/admin-ops.module';

@Module({
  imports: [
    // Baseline per-IP ceiling for ordinary authenticated reads/writes. A
    // single dashboard view issues several requests and the activity stream
    // reconnects every ~50s, so the previous 10/min default produced 429s in
    // normal use. Sensitive routes (auth, AI generation) keep their stricter
    // per-route @Throttle limits.
    //
    // Strict limits are counted in Postgres so every server instance shares
    // them (SharedThrottlerStorage); the generous default stays in memory.
    ThrottlerModule.forRootAsync({
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) => ({
        throttlers: [{ ttl: 60000, limit: 120 }],
        storage: new SharedThrottlerStorage(prisma),
      }),
    }),
    EventEmitterModule.forRoot(),
    PrismaModule, FeatureFlagsModule, AuthModule, EncryptionModule, StorageModule, MediaModule, PostsModule, QueueModule, AiModule, EngineModule, GrowthModule, GrowthOsModule, WebhooksModule, OAuthModule, BusinessBrainModule, BillingModule, BrandsModule, AdminModule, ProductsModule, MarketingModule, CapabilitiesModule, DashboardModule, KayoModule, KayoActionsModule, DigestModule, AdminOpsModule, PartnerModule
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    }
  ],
})
export class AppModule {}
