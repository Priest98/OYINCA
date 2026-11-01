# Database context

## Purpose

`schema.prisma` is the authoritative PostgreSQL data model. `migrations` contains additive production migrations. Prisma is used through `PrismaService`; Supabase hosts Postgres and provides a separate Realtime publishing channel.

## Core ownership

`User` joins `Organization` through `OrganizationMember`; an organization owns `Brand` records and one `Subscription`. Most product data is brand-scoped. Brain records carry both `organizationId` and `brandId` for explicit tenant isolation and queryability.

## Important model groups

- Identity: `PendingRegistration`, `User`, `AuthIdentity`, `OAuthTransaction`, `Organization`, `OrganizationMember`, `Brand`.
- Brain: `BusinessBrain`, `MemoryEntry`, `ContentAnalysis`, `BrainEvent`, `LearnedInsight`, `InsightEvidence`, `LearningRun`, `BrainDecision`.
- Workflow: `MediaAsset`, `OptimizedMediaAsset`, `Post`, `PostMedia`, `PostTarget`, `EngineEvent`, `AmaiEngineConfig`, `PlatformPostingSlot`.
- Integrations/outcomes: `SocialAccount`, `PublishingLog`, `PostPerformance`, `PlatformVideo`, `PendingCommentReply`.
  `PostPerformance` holds dated snapshots for posts Oyinca published. `PlatformVideo` holds every video on a connected account (including ones posted before or outside Oyinca) with its latest counts; the daily metrics sync imports an account's back catalogue a few pages per run (`SocialAccount.historyCursor`, `historyImportedAt`), and `LearningService` turns it into history insights in `MemoryEntry`. TikTok video ids are 19-digit numbers: parse them with `parseJsonPreservingLongIntegers`, never plain `JSON.parse`/`response.json()`.
- Commercial/admin: `Subscription`, `PlanPrice`, `UsageRecord`, `BillingWebhookEvent`, `AuditLog`, error and health models.

## Invariants

- New tenant data must have an ownership path and all reads must apply it.
- Use additive migrations. Do not edit an applied migration or perform destructive renames without an explicit migration plan.
- History starts at `20260801000000_baseline`, which recreates the schema that predates migrations (it was built with `db push`), including the hand-made partial unique index `uq_post_brand_scheduled_at_active`. An empty database builds from migrations alone. `scripts/migrate-deploy.cjs` records the baseline as applied, without running it, on any database that already has `Organization` (production). Never edit the baseline; objects that `schema.prisma` can't express go in a new migration.
- Migrations run only in Production builds and local/CI runs: `migrate-deploy.cjs` exits early when `VERCEL_ENV` is `preview` or `development`, because Preview env vars still point at the production database.
- Use unique constraints/transactions for idempotency and concurrency; application check-then-write alone is insufficient.
- Never store plaintext credentials. Raw analytics and durable derived learnings are distinct records.
- Email/password signup stays in `PendingRegistration` with a password hash and expiring token hash. Only successful token verification may atomically create the `User`, organization membership, brand, and subscription.

## Current limitations

MediaAsset also holds processing intent, stage, attempts, retry timing, and an
independent optimization stage. Legacy pending assets migrate to STAGED because
their single-versus-carousel intent cannot be inferred safely.

The Supabase Data API is locked down (`20261014100000_lock_down_supabase_data_api`): RLS is enabled on every public table with no permissive policies and the `anon`/`authenticated` roles hold no privileges. Prisma connects as the owning `postgres` role, so tenant isolation is enforced in Nest guards and Prisma queries. New tables inherit the revoked default privileges, but must still enable RLS in their migration. Never add a policy or grant for the API roles without a reviewed design. `Post` has no general optimistic version column. `AiUsageLog` stores raw prompts/completions and should be minimized in a future privacy migration.
