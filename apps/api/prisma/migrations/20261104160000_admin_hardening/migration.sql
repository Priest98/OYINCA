-- Admin dashboard audit (4 Nov 2026).
-- 1. At most one live price per plan/currency/interval, so two simultaneous
--    admin edits can't leave checkout choosing between two prices. Fails
--    loudly if duplicates already exist (production has none).
CREATE UNIQUE INDEX IF NOT EXISTS "uq_plan_price_one_active"
  ON "PlanPrice" ("tier", "currency", "billingInterval") WHERE "active" = true;

-- 2. Indexes for the admin overview's platform-wide counts.
CREATE INDEX IF NOT EXISTS "idx_post_status_published" ON "Post" ("status", "publishedAt");
CREATE INDEX IF NOT EXISTS "idx_post_status_updated" ON "Post" ("status", "updatedAt");
CREATE INDEX IF NOT EXISTS "idx_post_created" ON "Post" ("createdAt");
CREATE INDEX IF NOT EXISTS "idx_publishing_log_status_created" ON "PublishingLog" ("status", "createdAt");
CREATE INDEX IF NOT EXISTS "idx_media_status_updated" ON "MediaAsset" ("status", "updatedAt");
