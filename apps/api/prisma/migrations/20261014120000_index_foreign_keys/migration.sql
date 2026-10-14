-- Additive: cover foreign keys flagged by the Supabase performance advisor.
-- Tables are small; plain CREATE INDEX inside the migration transaction is fine.
CREATE INDEX IF NOT EXISTS "BrainDecision_contentAnalysisId_idx" ON "BrainDecision"("contentAnalysisId");
CREATE INDEX IF NOT EXISTS "BrainEvent_decisionId_idx" ON "BrainEvent"("decisionId");
CREATE INDEX IF NOT EXISTS "ContentAnalysis_mediaAssetId_idx" ON "ContentAnalysis"("mediaAssetId");
CREATE INDEX IF NOT EXISTS "EarlyAccessSignup_referredById_idx" ON "EarlyAccessSignup"("referredById");
CREATE INDEX IF NOT EXISTS "HealthCheckResult_errorGroupId_idx" ON "HealthCheckResult"("errorGroupId");
CREATE INDEX IF NOT EXISTS "LearningRun_brandId_idx" ON "LearningRun"("brandId");
CREATE INDEX IF NOT EXISTS "MediaAsset_folderId_idx" ON "MediaAsset"("folderId");
CREATE INDEX IF NOT EXISTS "MemoryEntry_brainId_idx" ON "MemoryEntry"("brainId");
CREATE INDEX IF NOT EXISTS "OAuthTransaction_userId_idx" ON "OAuthTransaction"("userId");
CREATE INDEX IF NOT EXISTS "UsageRecord_subscriptionId_idx" ON "UsageRecord"("subscriptionId");
