-- Browser binding for TikTok OAuth: sha256 of the httpOnly nonce cookie set
-- when the flow starts. Additive and nullable; rows created before this
-- column existed have no binding and are rejected at the callback (they
-- expire after 10 minutes anyway).
ALTER TABLE "OAuthTransaction" ADD COLUMN IF NOT EXISTS "nonceHash" TEXT;
