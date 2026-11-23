-- Research and reference points a brand owner has reviewed for Oyinca to use.
-- Additive only: a new table, nothing existing is changed.
CREATE TABLE IF NOT EXISTS "KnowledgeEntry" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "brandId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "topics" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "source" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "KnowledgeEntry_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "idx_knowledge_entry_brand_status" ON "KnowledgeEntry"("brandId", "status");
DO $$ BEGIN
  ALTER TABLE "KnowledgeEntry" ADD CONSTRAINT "KnowledgeEntry_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- Same protection as the other tables: the app reaches the database through
-- its own server, never directly from a browser.
ALTER TABLE "KnowledgeEntry" ENABLE ROW LEVEL SECURITY;
