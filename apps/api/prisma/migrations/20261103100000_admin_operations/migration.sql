-- Admin operations: user suspension, an AI call log for cost/failure
-- visibility, runtime feature switches, and an append-only audit log.
-- Additive: two nullable columns, two new tables, one trigger.

ALTER TABLE "User" ADD COLUMN "suspendedAt" TIMESTAMPTZ(6);
ALTER TABLE "User" ADD COLUMN "suspendedReason" TEXT;

CREATE TABLE "AiCallLog" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "provider" TEXT NOT NULL,
    "model" TEXT,
    "keyLabel" TEXT,
    "operation" TEXT NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "errorCategory" TEXT,
    "httpStatus" INTEGER,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "totalTokens" INTEGER,
    "durationMs" INTEGER NOT NULL,
    "brandId" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AiCallLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "idx_ai_call_log_created" ON "AiCallLog"("createdAt");
CREATE INDEX "idx_ai_call_log_brand_created" ON "AiCallLog"("brandId", "createdAt");

CREATE TABLE "FeatureFlag" (
    "key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "note" TEXT,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FeatureFlag_pkey" PRIMARY KEY ("key")
);

-- Same Data API lockdown as the other tables: RLS on with no policy, and no
-- privileges for the public API roles (guarded so it is a no-op off Supabase).
ALTER TABLE "AiCallLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FeatureFlag" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."AiCallLog" FROM anon';
    EXECUTE 'REVOKE ALL ON TABLE public."FeatureFlag" FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."AiCallLog" FROM authenticated';
    EXECUTE 'REVOKE ALL ON TABLE public."FeatureFlag" FROM authenticated';
  END IF;
END $$;

-- The audit trail is append-only: rows can be added, never edited or removed
-- (this also stops a cascade from deleting an admin's history).
CREATE OR REPLACE FUNCTION audit_log_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'AuditLog is append-only';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS audit_log_no_update_delete ON "AuditLog";
CREATE TRIGGER audit_log_no_update_delete
  BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();
