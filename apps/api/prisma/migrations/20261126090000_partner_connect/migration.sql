-- Partner connect: one-time authorization codes (PKCE) for the "Connect Oyinca" consent flow.
CREATE TABLE "PartnerAuthCode" (
  "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
  "codeHash" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "partner" TEXT NOT NULL,
  "redirectUri" TEXT NOT NULL,
  "scopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "codeChallenge" TEXT NOT NULL,
  "expiresAt" TIMESTAMPTZ(6) NOT NULL,
  "usedAt" TIMESTAMPTZ(6),
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PartnerAuthCode_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PartnerAuthCode_codeHash_key" ON "PartnerAuthCode"("codeHash");
CREATE INDEX "PartnerAuthCode_userId_idx" ON "PartnerAuthCode"("userId");
-- Server-only tables: no client access through Supabase's public API.
ALTER TABLE "PartnerAuthCode" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PartnerConnection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PartnerSubmission" ENABLE ROW LEVEL SECURITY;
