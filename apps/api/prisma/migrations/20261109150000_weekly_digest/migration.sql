-- Weekly summary email: opt-out flag and last-sent claim.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "weeklyDigestOptOut" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "weeklyDigestSentAt" TIMESTAMPTZ(6);
