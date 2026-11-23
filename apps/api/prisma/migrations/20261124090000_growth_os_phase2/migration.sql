-- Growth OS phase 2: web-research limit, partner leads, shared artifact table, daily metric snapshots.
-- Additive only.
ALTER TABLE "GrowthOsSettings" ADD COLUMN IF NOT EXISTS "dailySearchLimit" INTEGER NOT NULL DEFAULT 40;
ALTER TABLE "GrowthOsSettings" ADD COLUMN IF NOT EXISTS "policyOverrides" JSONB;
ALTER TABLE "GrowthOsSettings" ADD COLUMN IF NOT EXISTS "recurringEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "GrowthOsCampaign" ADD COLUMN IF NOT EXISTS "audiences" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "GrowthOsCampaign" ADD COLUMN IF NOT EXISTS "targets" JSONB;
ALTER TABLE "GrowthOsCampaign" ADD COLUMN IF NOT EXISTS "startsAt" TIMESTAMPTZ(6);
ALTER TABLE "GrowthOsCampaign" ADD COLUMN IF NOT EXISTS "endsAt" TIMESTAMPTZ(6);
ALTER TABLE "GrowthOsCampaign" ADD COLUMN IF NOT EXISTS "launchedBy" TEXT;
ALTER TABLE "GrowthOsLead" ADD COLUMN IF NOT EXISTS "leadType" TEXT NOT NULL DEFAULT 'CUSTOMER';
ALTER TABLE "GrowthOsUsage" ADD COLUMN IF NOT EXISTS "grounded" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS "GrowthOsArtifact" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "kind" TEXT NOT NULL,
    "agentKey" TEXT NOT NULL,
    "taskId" TEXT,
    "campaignId" TEXT,
    "title" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "scheduledFor" TIMESTAMPTZ(6),
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrowthOsArtifact_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "idx_growthos_artifact_kind" ON "GrowthOsArtifact"("kind", "status", "createdAt");
CREATE TABLE IF NOT EXISTS "GrowthOsMetricSnapshot" (
    "day" DATE NOT NULL,
    "data" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrowthOsMetricSnapshot_pkey" PRIMARY KEY ("day")
);
ALTER TABLE "GrowthOsArtifact" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GrowthOsMetricSnapshot" ENABLE ROW LEVEL SECURITY;
