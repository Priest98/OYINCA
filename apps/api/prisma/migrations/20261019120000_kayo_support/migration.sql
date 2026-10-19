-- Help with Kayo: support conversations, messages and screenshot attachments.
-- Additive: three new tables and two enums; no change to existing data.
-- CreateEnum
CREATE TYPE "KayoConversationStatus" AS ENUM ('OPEN', 'ESCALATED');

-- CreateEnum
CREATE TYPE "KayoMessageRole" AS ENUM ('USER', 'ASSISTANT');

-- CreateTable
CREATE TABLE "KayoConversation" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "userId" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "title" TEXT,
    "status" "KayoConversationStatus" NOT NULL DEFAULT 'OPEN',
    "escalatedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KayoConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KayoMessage" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "conversationId" TEXT NOT NULL,
    "role" "KayoMessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "actions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "pagePath" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KayoMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KayoAttachment" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "conversationId" TEXT NOT NULL,
    "messageId" TEXT,
    "userId" TEXT NOT NULL,
    "blobUrl" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "observation" TEXT,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KayoAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "KayoConversation_userId_brandId_updatedAt_idx" ON "KayoConversation"("userId", "brandId", "updatedAt");

-- CreateIndex
CREATE INDEX "KayoMessage_conversationId_createdAt_idx" ON "KayoMessage"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "KayoAttachment_expiresAt_idx" ON "KayoAttachment"("expiresAt");

-- CreateIndex
CREATE INDEX "KayoAttachment_userId_idx" ON "KayoAttachment"("userId");

-- AddForeignKey
ALTER TABLE "KayoConversation" ADD CONSTRAINT "KayoConversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KayoConversation" ADD CONSTRAINT "KayoConversation_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KayoMessage" ADD CONSTRAINT "KayoMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "KayoConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KayoAttachment" ADD CONSTRAINT "KayoAttachment_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "KayoConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KayoAttachment" ADD CONSTRAINT "KayoAttachment_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "KayoMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Same Data API lockdown as 20261014100000: RLS on with no policy, and no
-- privileges for the public API roles (guarded so it is a no-op off Supabase).
ALTER TABLE "KayoConversation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "KayoMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "KayoAttachment" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."KayoConversation", public."KayoMessage", public."KayoAttachment" FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."KayoConversation", public."KayoMessage", public."KayoAttachment" FROM authenticated';
  END IF;
END $$;
