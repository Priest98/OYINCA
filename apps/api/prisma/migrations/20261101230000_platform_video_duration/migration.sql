-- Video length in seconds (TikTok video.list "duration"), used by the history insights.
-- Additive: one nullable column.
ALTER TABLE "PlatformVideo" ADD COLUMN "durationSec" INTEGER;
