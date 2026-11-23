import { Module } from '@nestjs/common';
import { BusinessBrainService } from './business-brain.service';
import { BusinessBrainController } from './business-brain.controller';
import { AiModule } from '../ai/ai.module';
import { BillingModule } from '../billing/billing.module';
import { ContextPackService } from './context/context-pack.service';
import { SkillSelectorService } from './skills/skill-selector.service';
import { CapabilitiesModule } from '../capabilities/capabilities.module';
import { AiLayerModule } from '../ai-layer/ai-layer.module';
import { OyincaBrainService } from './oyinca-brain.service';
import { ContextResolverService } from './context/context-resolver.service';
import { KnowledgeController } from './knowledge.controller';
import { AdminKnowledgeController } from './admin-knowledge.controller';
import { KnowledgeService } from './knowledge.service';

@Module({
  imports: [AiModule, AiLayerModule, BillingModule, CapabilitiesModule],
  controllers: [BusinessBrainController, KnowledgeController, AdminKnowledgeController],
  providers: [KnowledgeService, BusinessBrainService, ContextPackService, ContextResolverService, SkillSelectorService, OyincaBrainService],
  exports: [KnowledgeService, BusinessBrainService, ContextPackService, ContextResolverService, SkillSelectorService, OyincaBrainService],
})
export class BusinessBrainModule {}
