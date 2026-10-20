-- Covering indexes for Kayo foreign keys (Supabase performance advisor:
-- unindexed_foreign_keys). Additive only; small tables, so plain CREATE INDEX.
CREATE INDEX IF NOT EXISTS "KayoConversation_brandId_idx" ON "KayoConversation"("brandId");
CREATE INDEX IF NOT EXISTS "KayoAttachment_conversationId_idx" ON "KayoAttachment"("conversationId");
CREATE INDEX IF NOT EXISTS "KayoAttachment_messageId_idx" ON "KayoAttachment"("messageId");
