-- Oyinca Brain step 2: the experiment engine.
-- BusinessBrain.primaryGoal: what "better" means for this creator
--   (reach | engagement | followers | sales); null = reach.
-- Post.contentFormat: the upload's format, so the scheduler can spread
--   formats across the queue instead of stacking one kind back to back.
-- Post.experimentNote: one line for the approval queue on where this post
--   sits in the creator's running experiments.
-- Additive and nullable.
ALTER TABLE "BusinessBrain" ADD COLUMN "primaryGoal" TEXT;
ALTER TABLE "Post" ADD COLUMN "contentFormat" TEXT;
ALTER TABLE "Post" ADD COLUMN "experimentNote" TEXT;
