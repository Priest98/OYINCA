-- What is in each upload, for content-level learning (Oyinca Brain step 1):
-- opening style, format, angle, on-screen text, framing, speaking to camera,
-- inviting a response. Written by the same AI call that describes the video
-- ("vision"), or inferred later from that description ("description").
-- Additive and nullable: existing rows and code are unaffected.
ALTER TABLE "MediaAsset" ADD COLUMN "contentTraits" JSONB;
ALTER TABLE "MediaAsset" ADD COLUMN "contentTraitsSource" TEXT;
