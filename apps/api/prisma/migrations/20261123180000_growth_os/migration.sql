-- Growth OS: Oyinca's internal customer-acquisition workspace (admins only).
-- Additive only: new tables, nothing existing is changed. Agents draft; a human
-- approves and sends, so nothing in these tables sends anything.
CREATE TABLE IF NOT EXISTS "GrowthOsSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "dailyTokenBudget" INTEGER,
    "monthlyTokenBudget" INTEGER,
    "dailyUsdBudget" DOUBLE PRECISION,
    "monthlyUsdBudget" DOUBLE PRECISION,
    "maxTokensPerTask" INTEGER NOT NULL DEFAULT 4000,
    "maxSubtasks" INTEGER NOT NULL DEFAULT 6,
    "maxDepth" INTEGER NOT NULL DEFAULT 2,
    "taskTimeoutSeconds" INTEGER NOT NULL DEFAULT 300,
    "contactCooldownDays" INTEGER NOT NULL DEFAULT 30,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrowthOsSettings_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS "GrowthOsAgent" (
    "key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "dailyTokenBudget" INTEGER,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrowthOsAgent_pkey" PRIMARY KEY ("key")
);
CREATE TABLE IF NOT EXISTS "GrowthOsCampaign" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "name" TEXT NOT NULL,
    "objective" TEXT NOT NULL,
    "markets" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "niches" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrowthOsCampaign_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS "GrowthOsTask" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "campaignId" TEXT,
    "parentId" TEXT,
    "dependsOnId" TEXT,
    "depth" INTEGER NOT NULL DEFAULT 0,
    "agentKey" TEXT NOT NULL,
    "assignedBy" TEXT NOT NULL,
    "objective" TEXT NOT NULL,
    "input" JSONB,
    "expectedOutput" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "priority" INTEGER NOT NULL DEFAULT 50,
    "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
    "approvedBy" TEXT,
    "output" JSONB,
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 2,
    "idempotencyKey" TEXT,
    "lockedAt" TIMESTAMPTZ(6),
    "startedAt" TIMESTAMPTZ(6),
    "completedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrowthOsTask_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "GrowthOsTask_idempotencyKey_key" ON "GrowthOsTask"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "idx_growthos_task_status_priority" ON "GrowthOsTask"("status", "priority");
CREATE INDEX IF NOT EXISTS "idx_growthos_task_agent_status" ON "GrowthOsTask"("agentKey", "status");
CREATE INDEX IF NOT EXISTS "idx_growthos_task_parent" ON "GrowthOsTask"("parentId");
CREATE TABLE IF NOT EXISTS "GrowthOsTaskEvent" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "taskId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "data" JSONB,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrowthOsTaskEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "idx_growthos_event_task_at" ON "GrowthOsTaskEvent"("taskId", "at");
CREATE TABLE IF NOT EXISTS "GrowthOsLead" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "campaignId" TEXT,
    "name" TEXT NOT NULL,
    "handle" TEXT,
    "platform" TEXT NOT NULL DEFAULT 'TIKTOK',
    "profileUrl" TEXT NOT NULL,
    "country" TEXT,
    "niche" TEXT,
    "publicContact" TEXT,
    "audienceSize" INTEGER,
    "postingActivity" TEXT,
    "notes" TEXT,
    "score" INTEGER NOT NULL DEFAULT 0,
    "scoreReason" TEXT,
    "source" TEXT NOT NULL,
    "sourceNote" TEXT,
    "outreachStatus" TEXT NOT NULL DEFAULT 'NEW',
    "responseStatus" TEXT,
    "followUpAt" TIMESTAMPTZ(6),
    "suppressed" BOOLEAN NOT NULL DEFAULT false,
    "dedupeKey" TEXT NOT NULL,
    "discoveredAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrowthOsLead_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "GrowthOsLead_dedupeKey_key" ON "GrowthOsLead"("dedupeKey");
CREATE INDEX IF NOT EXISTS "idx_growthos_lead_status_score" ON "GrowthOsLead"("outreachStatus", "score");
CREATE INDEX IF NOT EXISTS "idx_growthos_lead_campaign" ON "GrowthOsLead"("campaignId");
CREATE TABLE IF NOT EXISTS "GrowthOsDraft" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "leadId" TEXT NOT NULL,
    "taskId" TEXT,
    "channel" TEXT NOT NULL,
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "reason" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMPTZ(6),
    "sentAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrowthOsDraft_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "idx_growthos_draft_status" ON "GrowthOsDraft"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "idx_growthos_draft_lead" ON "GrowthOsDraft"("leadId");
CREATE TABLE IF NOT EXISTS "GrowthOsSuppression" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "value" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrowthOsSuppression_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "GrowthOsSuppression_value_key" ON "GrowthOsSuppression"("value");
CREATE TABLE IF NOT EXISTS "GrowthOsUsage" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "taskId" TEXT,
    "agentKey" TEXT NOT NULL,
    "provider" TEXT,
    "model" TEXT,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "totalTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DOUBLE PRECISION,
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "success" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrowthOsUsage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "idx_growthos_usage_created" ON "GrowthOsUsage"("createdAt");
CREATE INDEX IF NOT EXISTS "idx_growthos_usage_agent" ON "GrowthOsUsage"("agentKey", "createdAt");
DO $$ BEGIN
  ALTER TABLE "GrowthOsTask" ADD CONSTRAINT "GrowthOsTask_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "GrowthOsCampaign"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "GrowthOsTaskEvent" ADD CONSTRAINT "GrowthOsTaskEvent_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "GrowthOsTask"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "GrowthOsLead" ADD CONSTRAINT "GrowthOsLead_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "GrowthOsCampaign"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "GrowthOsDraft" ADD CONSTRAINT "GrowthOsDraft_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "GrowthOsLead"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- The app reaches the database through its own server, never from a browser.
ALTER TABLE "GrowthOsSettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GrowthOsAgent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GrowthOsCampaign" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GrowthOsTask" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GrowthOsTaskEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GrowthOsLead" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GrowthOsDraft" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GrowthOsSuppression" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GrowthOsUsage" ENABLE ROW LEVEL SECURITY;
