-- Which storage backend holds each file. Existing rows are all Vercel Blob.
ALTER TABLE "MediaAsset" ADD COLUMN IF NOT EXISTS "storageProvider" TEXT NOT NULL DEFAULT 'BLOB';
ALTER TABLE "MediaAsset" ADD COLUMN IF NOT EXISTS "storageKey" TEXT;
ALTER TABLE "OptimizedMediaAsset" ADD COLUMN IF NOT EXISTS "storageProvider" TEXT NOT NULL DEFAULT 'BLOB';
ALTER TABLE "OptimizedMediaAsset" ADD COLUMN IF NOT EXISTS "storageKey" TEXT;
