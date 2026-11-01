-- Import each connected account's existing videos (including ones posted
-- before Oyinca) with their latest public counts, and track import progress.
-- Additive: one new table and two nullable columns; no change to existing data.

-- AlterTable
ALTER TABLE "SocialAccount" ADD COLUMN "historyCursor" TEXT;
ALTER TABLE "SocialAccount" ADD COLUMN "historyImportedAt" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "PlatformVideo" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "organizationId" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "socialAccountId" TEXT NOT NULL,
    "platform" "Platform" NOT NULL,
    "platformVideoId" TEXT NOT NULL,
    "postTargetId" TEXT,
    "caption" TEXT,
    "postedAt" TIMESTAMPTZ(6),
    "views" INTEGER NOT NULL DEFAULT 0,
    "likes" INTEGER NOT NULL DEFAULT 0,
    "comments" INTEGER NOT NULL DEFAULT 0,
    "shares" INTEGER NOT NULL DEFAULT 0,
    "firstSeenAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSyncedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformVideo_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlatformVideo_socialAccountId_platformVideoId_key" ON "PlatformVideo"("socialAccountId", "platformVideoId");
CREATE INDEX "idx_platform_video_brand_posted" ON "PlatformVideo"("brandId", "postedAt");
CREATE INDEX "idx_platform_video_org" ON "PlatformVideo"("organizationId");

-- AddForeignKey
ALTER TABLE "PlatformVideo" ADD CONSTRAINT "PlatformVideo_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "PlatformVideo" ADD CONSTRAINT "PlatformVideo_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "PlatformVideo" ADD CONSTRAINT "PlatformVideo_socialAccountId_fkey" FOREIGN KEY ("socialAccountId") REFERENCES "SocialAccount"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- Same Data API lockdown as 20261014100000: RLS on with no policy, and no
-- privileges for the public API roles (guarded so it is a no-op off Supabase).
ALTER TABLE "PlatformVideo" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."PlatformVideo" FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."PlatformVideo" FROM authenticated';
  END IF;
END $$;
