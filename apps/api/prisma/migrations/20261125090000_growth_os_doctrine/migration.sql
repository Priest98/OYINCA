-- Growth OS: Agent Doctrine Library, learning loop and evaluations. Additive only.
CREATE TABLE IF NOT EXISTS "GrowthOsDoc" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "builtinKey" TEXT,
    "title" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "publication" TEXT,
    "kind" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceNote" TEXT,
    "format" TEXT NOT NULL,
    "agents" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "primaryFor" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "topics" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'PROCESSING',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "quality" INTEGER NOT NULL DEFAULT 0,
    "qualityNote" TEXT,
    "rightsBasis" TEXT,
    "rightsConfirmedBy" TEXT,
    "uploadedBy" TEXT,
    "chunkCount" INTEGER NOT NULL DEFAULT 0,
    "editedBy" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrowthOsDoc_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "GrowthOsDoc_builtinKey_key" ON "GrowthOsDoc"("builtinKey");

CREATE TABLE IF NOT EXISTS "GrowthOsChunk" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "docId" TEXT NOT NULL,
    "idx" INTEGER NOT NULL,
    "heading" TEXT,
    "text" TEXT NOT NULL,
    "terms" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrowthOsChunk_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "GrowthOsChunk_docId_idx_key" ON "GrowthOsChunk"("docId", "idx");
CREATE INDEX IF NOT EXISTS "idx_growthos_chunk_doc" ON "GrowthOsChunk"("docId");
CREATE INDEX IF NOT EXISTS "idx_growthos_chunk_terms" ON "GrowthOsChunk" USING GIN ("terms");

CREATE TABLE IF NOT EXISTS "GrowthOsRetrieval" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "taskId" TEXT,
    "agentKey" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "refs" JSONB NOT NULL,
    "applied" JSONB,
    "withDoctrine" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrowthOsRetrieval_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "idx_growthos_retrieval_task" ON "GrowthOsRetrieval"("taskId");
CREATE INDEX IF NOT EXISTS "idx_growthos_retrieval_agent" ON "GrowthOsRetrieval"("agentKey", "createdAt");

CREATE TABLE IF NOT EXISTS "GrowthOsConstitution" (
    "agentKey" TEXT NOT NULL,
    "editable" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrowthOsConstitution_pkey" PRIMARY KEY ("agentKey")
);

CREATE TABLE IF NOT EXISTS "GrowthOsConstitutionVersion" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "agentKey" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "editable" JSONB NOT NULL,
    "changedBy" TEXT,
    "reason" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrowthOsConstitutionVersion_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "GrowthOsConstitutionVersion_agentKey_version_key" ON "GrowthOsConstitutionVersion"("agentKey", "version");

CREATE TABLE IF NOT EXISTS "GrowthOsOutcome" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "agentKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "value" DOUBLE PRECISION,
    "refId" TEXT NOT NULL,
    "campaignId" TEXT,
    "taskId" TEXT,
    "data" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrowthOsOutcome_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "GrowthOsOutcome_kind_refId_key" ON "GrowthOsOutcome"("kind", "refId");
CREATE INDEX IF NOT EXISTS "idx_growthos_outcome_agent" ON "GrowthOsOutcome"("agentKey", "createdAt");

CREATE TABLE IF NOT EXISTS "GrowthOsProposal" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "agentKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "change" TEXT NOT NULL,
    "rationale" TEXT NOT NULL,
    "evidence" JSONB NOT NULL,
    "stats" JSONB,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "taskId" TEXT,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrowthOsProposal_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "idx_growthos_proposal_status" ON "GrowthOsProposal"("status", "createdAt");

CREATE TABLE IF NOT EXISTS "GrowthOsEvalRun" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "batchId" TEXT NOT NULL,
    "evalKey" TEXT NOT NULL,
    "agentKey" TEXT NOT NULL,
    "withDoctrine" BOOLEAN NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "score" DOUBLE PRECISION,
    "passed" BOOLEAN,
    "details" JSONB,
    "taskId" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GrowthOsEvalRun_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "GrowthOsEvalRun_taskId_key" ON "GrowthOsEvalRun"("taskId");
CREATE INDEX IF NOT EXISTS "idx_growthos_eval_batch" ON "GrowthOsEvalRun"("batchId");

ALTER TABLE "GrowthOsDoc" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GrowthOsChunk" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GrowthOsRetrieval" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GrowthOsConstitution" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GrowthOsConstitutionVersion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GrowthOsOutcome" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GrowthOsProposal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GrowthOsEvalRun" ENABLE ROW LEVEL SECURITY;
