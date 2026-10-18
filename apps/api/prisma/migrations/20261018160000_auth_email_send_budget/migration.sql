-- Per-recipient budget for unauthenticated auth emails (verification, resend,
-- password reset). Additive: one new table, no change to existing data.
CREATE TABLE IF NOT EXISTS "AuthEmailSend" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "recipientHash" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AuthEmailSend_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "AuthEmailSend_recipientHash_createdAt_idx" ON "AuthEmailSend"("recipientHash", "createdAt");
CREATE INDEX IF NOT EXISTS "AuthEmailSend_createdAt_idx" ON "AuthEmailSend"("createdAt");

-- Same Data API lockdown as 20261014100000: RLS on with no policy, and no
-- privileges for the public API roles (guarded so it is a no-op off Supabase).
ALTER TABLE "AuthEmailSend" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."AuthEmailSend" FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."AuthEmailSend" FROM authenticated';
  END IF;
END $$;
