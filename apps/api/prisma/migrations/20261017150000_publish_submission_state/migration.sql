-- Additive: two nullable columns on PostTarget for publish fencing and the
-- explicit "outcome unresolved" state. No existing row changes meaning:
-- NULL submittedAt / unresolvedAt is exactly today's behaviour.
ALTER TABLE "PostTarget" ADD COLUMN IF NOT EXISTS "submittedAt" TIMESTAMPTZ(6);
ALTER TABLE "PostTarget" ADD COLUMN IF NOT EXISTS "unresolvedAt" TIMESTAMPTZ(6);

-- Backfill: code before this migration never wrote "submittedAt", so a
-- target it left claimed (PUBLISHING with a claim) may already have reached
-- the platform. Mark it submitted so stale-claim recovery treats it as an
-- unknown outcome instead of sending it again. Errs towards "check first",
-- never towards a duplicate. Do not re-run it unscoped once the new code is
-- live: it would mark new-code claims that have not sent yet, making them need
-- a manual check. To cover claims old instances took during the rollout, re-run
-- it with an added `AND "claimedAt" < '<promotion time>'`.
UPDATE "PostTarget"
SET "submittedAt" = COALESCE("claimedAt", now())
WHERE "status" = 'PUBLISHING' AND "claimedAt" IS NOT NULL AND "submittedAt" IS NULL;
