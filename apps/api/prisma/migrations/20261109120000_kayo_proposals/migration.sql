-- Changes Kayo suggested that wait for the user's own confirmation.
CREATE TABLE IF NOT EXISTS "KayoProposal" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetId" TEXT,
    "params" JSONB NOT NULL DEFAULT '{}',
    "summary" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "consumedAt" TIMESTAMPTZ(6),
    "result" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "KayoProposal_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "KayoProposal_messageId_idx" ON "KayoProposal"("messageId");
CREATE INDEX IF NOT EXISTS "KayoProposal_userId_brandId_createdAt_idx" ON "KayoProposal"("userId", "brandId", "createdAt");
DO $$ BEGIN
  ALTER TABLE "KayoProposal" ADD CONSTRAINT "KayoProposal_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "KayoMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
