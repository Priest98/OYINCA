-- Shared rate-limit counters for strict per-route limits. Additive: one new
-- table, no change to existing data.
CREATE TABLE IF NOT EXISTS "ThrottleCounter" (
    "key" TEXT NOT NULL,
    "hits" INTEGER NOT NULL,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "blockedUntil" TIMESTAMPTZ(6),
    CONSTRAINT "ThrottleCounter_pkey" PRIMARY KEY ("key")
);
CREATE INDEX IF NOT EXISTS "ThrottleCounter_expiresAt_idx" ON "ThrottleCounter"("expiresAt");

-- Same Data API lockdown as 20261014100000: RLS on with no policy, and no
-- privileges for the public API roles (guarded so it is a no-op off Supabase).
ALTER TABLE "ThrottleCounter" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."ThrottleCounter" FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."ThrottleCounter" FROM authenticated';
  END IF;
END $$;
