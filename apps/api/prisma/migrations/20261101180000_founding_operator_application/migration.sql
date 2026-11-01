-- Founding operator applications (freelance social media managers and small
-- agencies) share the founding application table. Additive: three columns
-- with defaults or nulls; existing rows become applicantType = CREATOR.
ALTER TABLE "FoundingCreatorApplication" ADD COLUMN "applicantType" TEXT NOT NULL DEFAULT 'CREATOR';
ALTER TABLE "FoundingCreatorApplication" ADD COLUMN "whatsappNumber" TEXT;
ALTER TABLE "FoundingCreatorApplication" ADD COLUMN "operatorProfile" JSONB;
