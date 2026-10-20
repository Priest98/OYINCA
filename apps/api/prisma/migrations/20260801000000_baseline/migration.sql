-- Baseline: the schema as it stood before the first tracked migration.
-- Production was created with `prisma db push`, so the earliest migrations
-- assumed tables (Organization, Brand, Post, ...) that no migration created,
-- and `migrate deploy` could not build a database from scratch (audit F3).
-- Generated from schema.prisma minus every object later migrations create;
-- verified: empty database + this + all migrations == schema.prisma.
-- Production already has these objects: scripts/migrate-deploy.cjs marks this
-- migration as applied there without running it.

CREATE TYPE "PlatformRole" AS ENUM ('NONE', 'OWNER', 'ADMIN', 'SUPPORT', 'DEVELOPER', 'READONLY');

CREATE TYPE "PlanTier" AS ENUM ('FREE', 'PRO', 'CREATOR', 'AGENCY');

CREATE TYPE "SubscriptionStatus" AS ENUM ('ACTIVE', 'TRIALING', 'PAST_DUE', 'CANCELLED', 'EXPIRED');

CREATE TYPE "BillingInterval" AS ENUM ('MONTHLY', 'ANNUAL');

CREATE TYPE "UsageMetric" AS ENUM ('AI_GENERATION', 'POST_PUBLISHED');

CREATE TYPE "MemoryEntryType" AS ENUM ('PREFERENCE', 'CORRECTION', 'PERFORMANCE_INSIGHT');

CREATE TYPE "MediaStatus" AS ENUM ('PENDING', 'PROCESSING', 'READY', 'SCHEDULED', 'PUBLISHED', 'FAILED');

CREATE TYPE "AuditResult" AS ENUM ('SUCCESS', 'FAILURE');

CREATE TYPE "AuditSource" AS ENUM ('DASHBOARD', 'TELEGRAM', 'API');

CREATE TYPE "ErrorSeverity" AS ENUM ('DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL');

CREATE TYPE "IncidentStatus" AS ENUM ('OPEN', 'INVESTIGATING', 'IDENTIFIED', 'FIX_IN_PROGRESS', 'RESOLVED', 'IGNORED');

CREATE TYPE "IncidentSource" AS ENUM ('EXCEPTION', 'HEALTH_CHECK');

CREATE TYPE "HealthStatus" AS ENUM ('OK', 'DEGRADED', 'DOWN');

CREATE TYPE "Role" AS ENUM ('OWNER', 'ADMIN', 'MANAGER', 'CREATOR', 'EDITOR', 'CLIENT', 'VIEWER');

CREATE TYPE "Platform" AS ENUM ('INSTAGRAM', 'FACEBOOK', 'X', 'LINKEDIN', 'TIKTOK');

CREATE TYPE "ConnectionStatus" AS ENUM ('CONNECTED', 'EXPIRED');

CREATE TYPE "PostStatus" AS ENUM ('DRAFT', 'NEEDS_APPROVAL', 'SCHEDULED', 'PUBLISHING', 'PUBLISHED', 'FAILED', 'REJECTED');

CREATE TYPE "PostType" AS ENUM ('SINGLE', 'CAROUSEL');

CREATE TYPE "TargetStatus" AS ENUM ('PENDING', 'PUBLISHING', 'PUBLISHED', 'FAILED');

CREATE TYPE "ReplyStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'PUBLISHED');

CREATE TYPE "EngineState" AS ENUM ('ACTIVE', 'PAUSED');

CREATE TYPE "ApprovalMode" AS ENUM ('MANUAL', 'AUTO');

CREATE TYPE "ContentSource" AS ENUM ('DIRECT_UPLOAD', 'GOOGLE_DRIVE', 'MANUAL');

CREATE TYPE "ScheduleStartOption" AS ENUM ('TODAY', 'TOMORROW', 'CUSTOM');

CREATE TYPE "SchedulingPlatform" AS ENUM ('INSTAGRAM', 'TIKTOK', 'BOTH');

CREATE TYPE "EngineEventType" AS ENUM ('MEDIA_UPLOADED', 'ANALYSIS_STARTED', 'CAPTION_GENERATED', 'HASHTAGS_GENERATED', 'BEST_TIME_DETERMINED', 'APPROVAL_QUEUED', 'AUTO_SCHEDULED', 'POST_APPROVED', 'POST_REJECTED', 'POST_EDITED', 'PUBLISH_STARTED', 'PUBLISH_UPLOADING', 'PUBLISH_SUCCEEDED', 'PUBLISH_FAILED', 'ACCOUNT_CONNECTED', 'ACCOUNT_DISCONNECTED', 'ENGINE_STATE_CHANGED', 'APPROVAL_MODE_CHANGED', 'POSTING_SCHEDULE_UPDATED');

CREATE TABLE "User" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "fullName" TEXT,
    "avatar" TEXT,
    "role" "Role" NOT NULL DEFAULT 'OWNER',
    "platformRole" "PlatformRole" NOT NULL DEFAULT 'NONE',
    "emailVerified" BOOLEAN NOT NULL DEFAULT false,
    "emailVerifiedAt" TIMESTAMPTZ(6),
    "verificationToken" TEXT,
    "verificationTokenExpiresAt" TIMESTAMPTZ(6),
    "passwordResetToken" TEXT,
    "passwordResetExpiresAt" TIMESTAMPTZ(6),
    "lastLogin" TIMESTAMPTZ(6),
    "onboardingCompleted" BOOLEAN NOT NULL DEFAULT false,
    "onboardingSkipped" BOOLEAN NOT NULL DEFAULT false,
    "onboardingCompletedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Organization" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PlanPrice" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "tier" "PlanTier" NOT NULL,
    "currency" TEXT NOT NULL,
    "billingInterval" "BillingInterval" NOT NULL,
    "regularAmount" INTEGER NOT NULL,
    "newUserAmount" INTEGER,
    "stripePriceId" TEXT,
    "paystackPlanCode" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdByEmail" TEXT NOT NULL,

    CONSTRAINT "PlanPrice_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Subscription" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "organizationId" TEXT NOT NULL,
    "plan" "PlanTier" NOT NULL DEFAULT 'FREE',
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'ACTIVE',
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "billingInterval" "BillingInterval" NOT NULL DEFAULT 'MONTHLY',
    "provider" TEXT,
    "providerCustomerId" TEXT,
    "providerSubscriptionId" TEXT,
    "currentPeriodStart" TIMESTAMPTZ(6),
    "currentPeriodEnd" TIMESTAMPTZ(6),
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "proActivationSeenAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "UsageRecord" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "organizationId" TEXT NOT NULL,
    "subscriptionId" TEXT,
    "metric" "UsageMetric" NOT NULL,
    "periodStart" TIMESTAMPTZ(6) NOT NULL,
    "periodEnd" TIMESTAMPTZ(6) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UsageRecord_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BillingWebhookEvent" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "provider" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "processedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BillingWebhookEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OrganizationMember" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'VIEWER',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrganizationMember_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Brand" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "name" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "logo" TEXT,
    "colors" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "industry" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Brand_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Product" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "brandId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "price" DOUBLE PRECISION,
    "currency" TEXT,
    "features" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "benefits" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "usp" TEXT,
    "targetCustomer" TEXT,
    "offers" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "availability" TEXT,
    "purchaseUrl" TEXT,
    "faqs" JSONB,
    "objections" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BusinessBrain" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "brandId" TEXT NOT NULL,
    "businessDescription" TEXT,
    "targetAudience" TEXT,
    "audienceAgeRange" TEXT,
    "audienceLocation" TEXT,
    "brandVoice" TEXT,
    "brandPersonality" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "writingSamples" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "voiceSummary" TEXT,
    "voiceSummaryUpdatedAt" TIMESTAMPTZ(6),
    "contentPillars" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "goals" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "competitiveContext" TEXT,
    "competitorHandles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "avoidTopics" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "bannedPhrases" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "websiteUrl" TEXT,
    "hashtagCount" INTEGER NOT NULL DEFAULT 5,
    "useEmojis" BOOLEAN NOT NULL DEFAULT true,
    "ctaStyle" TEXT,
    "learnedInsights" JSONB,
    "lastLearnedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessBrain_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MemoryEntry" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "brandId" TEXT NOT NULL,
    "brainId" TEXT NOT NULL,
    "type" "MemoryEntryType" NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "sourcePostId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MemoryEntry_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "GrowthSettings" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "brandId" TEXT NOT NULL,
    "autoReplyComments" BOOLEAN NOT NULL DEFAULT false,
    "commentTone" TEXT NOT NULL DEFAULT 'friendly',
    "optimizeHashtags" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GrowthSettings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SocialAccount" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "brandId" TEXT NOT NULL,
    "platform" "Platform" NOT NULL,
    "platformAccountId" TEXT NOT NULL,
    "accessToken" TEXT NOT NULL,
    "refreshToken" TEXT,
    "tokenExpiresAt" TIMESTAMPTZ(6),
    "metadata" TEXT,
    "status" "ConnectionStatus" NOT NULL DEFAULT 'CONNECTED',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocialAccount_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MediaFolder" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "brandId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "parentId" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaFolder_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MediaAsset" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "brandId" TEXT,
    "folderId" TEXT,
    "batchId" TEXT,
    "batchName" TEXT,
    "relativePath" TEXT,
    "filename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL DEFAULT 0,
    "blobUrl" TEXT,
    "source" "ContentSource" NOT NULL DEFAULT 'DIRECT_UPLOAD',
    "status" "MediaStatus" NOT NULL DEFAULT 'PENDING',
    "linkedPostId" TEXT,
    "platform" TEXT,
    "providerPostId" TEXT,
    "publishedAt" TIMESTAMP(3),
    "lastErrorMessage" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "visionTopic" TEXT,
    "visionAnalyzedAt" TIMESTAMP(3),

    CONSTRAINT "MediaAsset_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OptimizedMediaAsset" (
    "id" TEXT NOT NULL,
    "mediaAssetId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "blobUrl" TEXT NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "durationSeconds" DOUBLE PRECISION,
    "sizeBytes" INTEGER NOT NULL DEFAULT 0,
    "format" TEXT NOT NULL,
    "canvasApplied" BOOLEAN NOT NULL DEFAULT false,
    "croppedApplied" BOOLEAN NOT NULL DEFAULT false,
    "passthrough" BOOLEAN NOT NULL DEFAULT false,
    "thumbnailUrl" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OptimizedMediaAsset_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AiProviderKeyHealth" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "keyLabel" TEXT NOT NULL,
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "totalRequests" INTEGER NOT NULL DEFAULT 0,
    "totalErrors" INTEGER NOT NULL DEFAULT 0,
    "disabledUntil" TIMESTAMPTZ(6),
    "lastUsedAt" TIMESTAMPTZ(6),
    "lastErrorMessage" TEXT,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiProviderKeyHealth_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Post" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "brandId" TEXT NOT NULL,
    "caption" TEXT NOT NULL,
    "hashtags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "ctaText" TEXT,
    "source" "ContentSource" NOT NULL DEFAULT 'MANUAL',
    "status" "PostStatus" NOT NULL DEFAULT 'DRAFT',
    "postType" "PostType" NOT NULL DEFAULT 'SINGLE',
    "scheduledAt" TIMESTAMPTZ(6),
    "optimalScore" INTEGER,
    "peakTimeDetected" BOOLEAN NOT NULL DEFAULT false,
    "contentCategory" TEXT,
    "contentPillar" TEXT,
    "approvedAt" TIMESTAMPTZ(6),
    "rejectedAt" TIMESTAMPTZ(6),
    "publishedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Post_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PostTarget" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "postId" TEXT NOT NULL,
    "socialAccountId" TEXT NOT NULL,
    "platform" "Platform" NOT NULL,
    "platformSpecificMetadata" TEXT,
    "status" "TargetStatus" NOT NULL DEFAULT 'PENDING',
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "lastAttemptAt" TIMESTAMPTZ(6),
    "claimedAt" TIMESTAMPTZ(6),
    "providerPostId" TEXT,

    CONSTRAINT "PostTarget_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PostMedia" (
    "postId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PostMedia_pkey" PRIMARY KEY ("postId","assetId")
);

CREATE TABLE "AiUsageLog" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "brandId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "completion" TEXT NOT NULL,
    "tokensUsed" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiUsageLog_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PublishingLog" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "postTargetId" TEXT NOT NULL,
    "status" "TargetStatus" NOT NULL,
    "errorMessage" TEXT,
    "apiResponse" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PublishingLog_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PostPerformance" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "postTargetId" TEXT NOT NULL,
    "capturedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "views" INTEGER NOT NULL DEFAULT 0,
    "likes" INTEGER NOT NULL DEFAULT 0,
    "comments" INTEGER NOT NULL DEFAULT 0,
    "shares" INTEGER NOT NULL DEFAULT 0,
    "raw" JSONB,

    CONSTRAINT "PostPerformance_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AmaiEngineConfig" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "brandId" TEXT NOT NULL,
    "state" "EngineState" NOT NULL DEFAULT 'ACTIVE',
    "approvalMode" "ApprovalMode" NOT NULL DEFAULT 'MANUAL',
    "defaultTone" TEXT NOT NULL DEFAULT 'friendly',
    "googleRefreshToken" TEXT,
    "driveFolderId" TEXT,
    "webhookToken" TEXT,
    "postsPerDay" INTEGER NOT NULL DEFAULT 1,
    "scheduleStartFrom" "ScheduleStartOption" NOT NULL DEFAULT 'TODAY',
    "customStartDate" TIMESTAMPTZ(6),
    "timeZone" TEXT NOT NULL DEFAULT 'UTC',
    "schedulingPlatform" "SchedulingPlatform" NOT NULL DEFAULT 'BOTH',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AmaiEngineConfig_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PlatformPostingSlot" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "platform" "Platform" NOT NULL,
    "dayOfWeek" INTEGER NOT NULL,
    "priority" INTEGER NOT NULL,
    "hour" INTEGER NOT NULL,
    "minute" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformPostingSlot_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DriveSyncLog" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "configId" TEXT NOT NULL,
    "googleFileId" TEXT NOT NULL,
    "status" "TargetStatus" NOT NULL,
    "postId" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DriveSyncLog_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PendingCommentReply" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "brandId" TEXT NOT NULL,
    "platform" "Platform" NOT NULL,
    "platformAccountId" TEXT NOT NULL,
    "originalPostId" TEXT NOT NULL,
    "originalCommentId" TEXT NOT NULL,
    "originalCommentText" TEXT NOT NULL,
    "aiGeneratedReply" TEXT NOT NULL,
    "status" "ReplyStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PendingCommentReply_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "EngineEvent" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "brandId" TEXT NOT NULL,
    "type" "EngineEventType" NOT NULL,
    "postId" TEXT,
    "mediaAssetId" TEXT,
    "message" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EngineEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "adminUserId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "resourceType" TEXT,
    "resourceId" TEXT,
    "previousState" JSONB,
    "newState" JSONB,
    "result" "AuditResult" NOT NULL DEFAULT 'SUCCESS',
    "source" "AuditSource" NOT NULL DEFAULT 'DASHBOARD',
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ErrorGroup" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "signature" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "service" TEXT,
    "environment" TEXT,
    "severity" "ErrorSeverity" NOT NULL DEFAULT 'ERROR',
    "occurrenceCount" INTEGER NOT NULL DEFAULT 1,
    "firstSeenAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved" BOOLEAN NOT NULL DEFAULT false,
    "status" "IncidentStatus" NOT NULL DEFAULT 'OPEN',
    "subsystem" TEXT,
    "source" "IncidentSource" NOT NULL DEFAULT 'EXCEPTION',
    "lastNotifiedAt" TIMESTAMPTZ(6),
    "lastNotifiedSeverity" "ErrorSeverity",
    "resolvedAt" TIMESTAMPTZ(6),
    "acknowledgedBy" TEXT,
    "acknowledgedAt" TIMESTAMPTZ(6),

    CONSTRAINT "ErrorGroup_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ErrorEvent" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "groupId" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "stackTrace" TEXT,
    "service" TEXT,
    "endpoint" TEXT,
    "httpStatus" INTEGER,
    "userId" TEXT,
    "requestId" TEXT,
    "environment" TEXT,
    "deploymentSha" TEXT,
    "context" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ErrorEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "HealthCheckResult" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "subsystem" TEXT NOT NULL,
    "status" "HealthStatus" NOT NULL,
    "responseTimeMs" INTEGER,
    "message" TEXT,
    "error" TEXT,
    "metadata" JSONB,
    "checkedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "errorGroupId" TEXT,

    CONSTRAINT "HealthCheckResult_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "EarlyAccessSignup" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "fullName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "tiktokUsername" TEXT NOT NULL,
    "tiktokProfileUrl" TEXT,
    "followerRange" TEXT NOT NULL,
    "niche" TEXT NOT NULL,
    "postingFrequency" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "biggestProblem" TEXT NOT NULL,
    "automationWish" TEXT NOT NULL,
    "heardFrom" TEXT NOT NULL,
    "preferredNextPlatform" TEXT,
    "referralCode" TEXT NOT NULL,
    "referredById" TEXT,
    "referralCount" INTEGER NOT NULL DEFAULT 0,
    "position" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "rewardTier" TEXT NOT NULL DEFAULT 'NONE',
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EarlyAccessSignup_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "FoundingCreatorApplication" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "fullName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "preferredContact" TEXT NOT NULL,
    "tiktokUsername" TEXT NOT NULL,
    "tiktokProfileUrl" TEXT NOT NULL,
    "followerRange" TEXT NOT NULL,
    "averageViews" TEXT,
    "postingFrequency" TEXT NOT NULL,
    "niche" TEXT NOT NULL,
    "accountsManagedCount" INTEGER NOT NULL DEFAULT 1,
    "sampleVideoUrls" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "currentWorkflow" TEXT NOT NULL,
    "timeConsumingPart" TEXT NOT NULL,
    "videosPerWeek" INTEGER NOT NULL DEFAULT 1,
    "usesExistingTools" TEXT,
    "whyJoin" TEXT NOT NULL,
    "biggestProblem" TEXT NOT NULL,
    "workflowToRemove" TEXT NOT NULL,
    "willingToTest7Days" TEXT NOT NULL,
    "willingAutopilotChallenge" TEXT NOT NULL,
    "internalScore" INTEGER NOT NULL DEFAULT 0,
    "scoreBreakdown" JSONB,
    "status" TEXT NOT NULL DEFAULT 'CREATOR_REVIEW',
    "cohortRole" TEXT,
    "adminNotes" TEXT,
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FoundingCreatorApplication_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MarketingAttributionEvent" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "sessionId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "referrerUrl" TEXT,
    "landingPage" TEXT NOT NULL,
    "signupId" TEXT,
    "creatorAppId" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketingAttributionEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

CREATE UNIQUE INDEX "User_verificationToken_key" ON "User"("verificationToken");

CREATE UNIQUE INDEX "User_passwordResetToken_key" ON "User"("passwordResetToken");

CREATE UNIQUE INDEX "Organization_slug_key" ON "Organization"("slug");

CREATE INDEX "idx_plan_price_lookup" ON "PlanPrice"("tier", "currency", "billingInterval", "active");

CREATE UNIQUE INDEX "Subscription_organizationId_key" ON "Subscription"("organizationId");

CREATE INDEX "idx_subscription_provider_customer" ON "Subscription"("providerCustomerId");

CREATE INDEX "idx_subscription_provider_subscription" ON "Subscription"("providerSubscriptionId");

CREATE INDEX "idx_usage_record_org_metric" ON "UsageRecord"("organizationId", "metric");

CREATE UNIQUE INDEX "UsageRecord_organizationId_metric_periodStart_key" ON "UsageRecord"("organizationId", "metric", "periodStart");

CREATE UNIQUE INDEX "BillingWebhookEvent_provider_eventId_key" ON "BillingWebhookEvent"("provider", "eventId");

CREATE INDEX "idx_org_member_user" ON "OrganizationMember"("userId");

CREATE INDEX "idx_org_member_org" ON "OrganizationMember"("organizationId");

CREATE UNIQUE INDEX "OrganizationMember_userId_organizationId_key" ON "OrganizationMember"("userId", "organizationId");

CREATE INDEX "idx_brand_org" ON "Brand"("organizationId");

CREATE INDEX "idx_product_brand" ON "Product"("brandId", "active");

CREATE UNIQUE INDEX "BusinessBrain_brandId_key" ON "BusinessBrain"("brandId");

CREATE INDEX "idx_memory_entry_brand_type" ON "MemoryEntry"("brandId", "type");

CREATE INDEX "idx_memory_entry_brand_active" ON "MemoryEntry"("brandId", "active");

CREATE UNIQUE INDEX "GrowthSettings_brandId_key" ON "GrowthSettings"("brandId");

CREATE INDEX "idx_social_account_brand" ON "SocialAccount"("brandId");

CREATE UNIQUE INDEX "SocialAccount_platform_platformAccountId_key" ON "SocialAccount"("platform", "platformAccountId");

CREATE INDEX "idx_media_folder_brand" ON "MediaFolder"("brandId");

CREATE INDEX "idx_media_folder_parent" ON "MediaFolder"("parentId");

CREATE INDEX "MediaAsset_userId_idx" ON "MediaAsset"("userId");

CREATE INDEX "MediaAsset_userId_batchId_idx" ON "MediaAsset"("userId", "batchId");

CREATE INDEX "MediaAsset_status_idx" ON "MediaAsset"("status");

CREATE INDEX "idx_media_brand_folder_created" ON "MediaAsset"("brandId", "folderId", "createdAt");

CREATE INDEX "idx_media_brand_status" ON "MediaAsset"("brandId", "status");

CREATE INDEX "OptimizedMediaAsset_mediaAssetId_idx" ON "OptimizedMediaAsset"("mediaAssetId");

CREATE UNIQUE INDEX "OptimizedMediaAsset_mediaAssetId_platform_key" ON "OptimizedMediaAsset"("mediaAssetId", "platform");

CREATE UNIQUE INDEX "AiProviderKeyHealth_provider_keyLabel_key" ON "AiProviderKeyHealth"("provider", "keyLabel");

CREATE INDEX "idx_post_brand_scheduled_at" ON "Post"("brandId", "scheduledAt");

CREATE INDEX "idx_post_brand_status" ON "Post"("brandId", "status");

CREATE INDEX "idx_post_scheduled" ON "Post"("scheduledAt");

CREATE INDEX "idx_post_target_social_account" ON "PostTarget"("socialAccountId");

CREATE INDEX "idx_post_target_provider_post" ON "PostTarget"("platform", "providerPostId");

CREATE UNIQUE INDEX "PostTarget_postId_socialAccountId_key" ON "PostTarget"("postId", "socialAccountId");

CREATE INDEX "idx_post_media_asset" ON "PostMedia"("assetId");

CREATE INDEX "idx_ai_usage_log_brand" ON "AiUsageLog"("brandId");

CREATE INDEX "idx_publishing_log_post_target" ON "PublishingLog"("postTargetId");

CREATE INDEX "idx_post_performance_target_time" ON "PostPerformance"("postTargetId", "capturedAt");

CREATE UNIQUE INDEX "AmaiEngineConfig_brandId_key" ON "AmaiEngineConfig"("brandId");

CREATE UNIQUE INDEX "AmaiEngineConfig_webhookToken_key" ON "AmaiEngineConfig"("webhookToken");

CREATE INDEX "PlatformPostingSlot_platform_dayOfWeek_idx" ON "PlatformPostingSlot"("platform", "dayOfWeek");

CREATE UNIQUE INDEX "PlatformPostingSlot_platform_dayOfWeek_priority_key" ON "PlatformPostingSlot"("platform", "dayOfWeek", "priority");

CREATE UNIQUE INDEX "DriveSyncLog_configId_googleFileId_key" ON "DriveSyncLog"("configId", "googleFileId");

CREATE INDEX "idx_pending_reply_brand_status" ON "PendingCommentReply"("brandId", "status");

CREATE UNIQUE INDEX "uq_pending_reply_platform_comment" ON "PendingCommentReply"("platform", "originalCommentId");

CREATE INDEX "idx_engine_event_brand_created" ON "EngineEvent"("brandId", "createdAt");

CREATE INDEX "idx_audit_log_admin_created" ON "AuditLog"("adminUserId", "createdAt");

CREATE INDEX "idx_audit_log_resource" ON "AuditLog"("resourceType", "resourceId");

CREATE INDEX "idx_audit_log_created" ON "AuditLog"("createdAt");

CREATE UNIQUE INDEX "ErrorGroup_signature_key" ON "ErrorGroup"("signature");

CREATE INDEX "idx_error_group_last_seen" ON "ErrorGroup"("lastSeenAt");

CREATE INDEX "idx_error_group_resolved_last_seen" ON "ErrorGroup"("resolved", "lastSeenAt");

CREATE INDEX "idx_error_group_status_last_seen" ON "ErrorGroup"("status", "lastSeenAt");

CREATE INDEX "idx_error_group_subsystem_status" ON "ErrorGroup"("subsystem", "status");

CREATE INDEX "idx_error_event_group_created" ON "ErrorEvent"("groupId", "createdAt");

CREATE INDEX "idx_error_event_user" ON "ErrorEvent"("userId");

CREATE INDEX "idx_health_check_subsystem_checked" ON "HealthCheckResult"("subsystem", "checkedAt");

CREATE INDEX "idx_health_check_checked" ON "HealthCheckResult"("checkedAt");

CREATE UNIQUE INDEX "EarlyAccessSignup_email_key" ON "EarlyAccessSignup"("email");

CREATE UNIQUE INDEX "EarlyAccessSignup_referralCode_key" ON "EarlyAccessSignup"("referralCode");

CREATE INDEX "idx_early_access_ref_code" ON "EarlyAccessSignup"("referralCode");

CREATE INDEX "idx_early_access_position" ON "EarlyAccessSignup"("position");

CREATE INDEX "idx_early_access_email" ON "EarlyAccessSignup"("email");

CREATE INDEX "idx_early_access_created" ON "EarlyAccessSignup"("createdAt");

CREATE UNIQUE INDEX "FoundingCreatorApplication_email_key" ON "FoundingCreatorApplication"("email");

CREATE INDEX "idx_creator_app_email" ON "FoundingCreatorApplication"("email");

CREATE INDEX "idx_creator_app_status" ON "FoundingCreatorApplication"("status");

CREATE INDEX "idx_creator_app_score" ON "FoundingCreatorApplication"("internalScore");

CREATE INDEX "idx_creator_app_created" ON "FoundingCreatorApplication"("createdAt");

CREATE INDEX "idx_attr_session" ON "MarketingAttributionEvent"("sessionId");

CREATE INDEX "idx_attr_event_type" ON "MarketingAttributionEvent"("eventType");

CREATE INDEX "idx_attr_utm_source" ON "MarketingAttributionEvent"("utmSource");

CREATE INDEX "idx_attr_created" ON "MarketingAttributionEvent"("createdAt");

ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "UsageRecord" ADD CONSTRAINT "UsageRecord_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "UsageRecord" ADD CONSTRAINT "UsageRecord_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

ALTER TABLE "OrganizationMember" ADD CONSTRAINT "OrganizationMember_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "OrganizationMember" ADD CONSTRAINT "OrganizationMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "Brand" ADD CONSTRAINT "Brand_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "Product" ADD CONSTRAINT "Product_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "BusinessBrain" ADD CONSTRAINT "BusinessBrain_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "MemoryEntry" ADD CONSTRAINT "MemoryEntry_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "MemoryEntry" ADD CONSTRAINT "MemoryEntry_brainId_fkey" FOREIGN KEY ("brainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "GrowthSettings" ADD CONSTRAINT "GrowthSettings_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "SocialAccount" ADD CONSTRAINT "SocialAccount_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "MediaFolder" ADD CONSTRAINT "MediaFolder_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "MediaFolder" ADD CONSTRAINT "MediaFolder_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "MediaFolder"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "MediaFolder"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

ALTER TABLE "OptimizedMediaAsset" ADD CONSTRAINT "OptimizedMediaAsset_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "Post" ADD CONSTRAINT "Post_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "PostTarget" ADD CONSTRAINT "PostTarget_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "PostTarget" ADD CONSTRAINT "PostTarget_socialAccountId_fkey" FOREIGN KEY ("socialAccountId") REFERENCES "SocialAccount"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "PostMedia" ADD CONSTRAINT "PostMedia_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "MediaAsset"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "PostMedia" ADD CONSTRAINT "PostMedia_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "AiUsageLog" ADD CONSTRAINT "AiUsageLog_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "PublishingLog" ADD CONSTRAINT "PublishingLog_postTargetId_fkey" FOREIGN KEY ("postTargetId") REFERENCES "PostTarget"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "PostPerformance" ADD CONSTRAINT "PostPerformance_postTargetId_fkey" FOREIGN KEY ("postTargetId") REFERENCES "PostTarget"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "AmaiEngineConfig" ADD CONSTRAINT "AmaiEngineConfig_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "DriveSyncLog" ADD CONSTRAINT "DriveSyncLog_configId_fkey" FOREIGN KEY ("configId") REFERENCES "AmaiEngineConfig"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "PendingCommentReply" ADD CONSTRAINT "PendingCommentReply_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "EngineEvent" ADD CONSTRAINT "EngineEvent_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "ErrorEvent" ADD CONSTRAINT "ErrorEvent_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "ErrorGroup"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "HealthCheckResult" ADD CONSTRAINT "HealthCheckResult_errorGroupId_fkey" FOREIGN KEY ("errorGroupId") REFERENCES "ErrorGroup"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

ALTER TABLE "EarlyAccessSignup" ADD CONSTRAINT "EarlyAccessSignup_referredById_fkey" FOREIGN KEY ("referredById") REFERENCES "EarlyAccessSignup"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- Not expressible in schema.prisma (partial unique index); applied to
-- production by hand when it was introduced, documented on the Post model.
-- Without it a rebuilt database would allow two active posts for one brand
-- in the same slot (EngineService retries slot collisions on P2002).
CREATE UNIQUE INDEX "uq_post_brand_scheduled_at_active" ON "Post" ("brandId", "scheduledAt")
  WHERE status NOT IN ('PUBLISHED', 'FAILED', 'REJECTED');
