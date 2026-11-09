# API application context

## Purpose and boundaries

`apps/api` is a NestJS modular monolith. Controllers expose HTTP contracts, guards establish identity/access, services own domain behavior, Prisma owns persistence, and provider adapters isolate external systems. Keep cross-domain orchestration in the Engine or Brain instead of controllers.

## Runtime

`src/app.module.ts` composes modules. `src/main.ts` is local/container bootstrap. In production, the Next.js catch-all API route boots the Nest application in a Vercel function. QStash and daily Vercel Cron backstops call authenticated `/api/cron/*` endpoints; there is no persistent worker.

## Major domains

- `auth`, `brands`: session identity and organization/brand access.
- `business-brain`, `ai-layer`, `capabilities`: proprietary intelligence and replaceable providers.
- `engine`, `queue`, `posts`: content workflow, scheduling, approval, and publishing.
- `oauth`, `webhooks`: external account lifecycle and callbacks.
- `billing`: plans, subscriptions, usage, and entitlements.
- `media`, `storage`, `media-optimization`: upload ownership and derived assets. Files go through `StorageService`, which delegates to a `StorageProvider` (`storage/storage-provider.ts`; Vercel Blob for server-written files, Cloudflare R2 for browser uploads of brands listed in `R2_ENABLED_BRANDS`). Blob URL rules live only in `storage/blob-hosts.ts`; R2 file URLs (`/api/media/r2/<brandId>/<file>`, served by `MediaR2FileController` with Range support) only in `storage/r2-urls.ts`. R2 browser uploads are signed multipart (`MediaR2UploadService`: start/sign/complete/abort, the server never sees the bytes) and still end at `/media/register`, which re-checks the stored object.
- `metrics`, `growth`: outcome collection, learning, and replies.
- `dashboard`: read-only startup orchestration. It resolves organization and
  entitlement context once, then loads the small engine, post-stat, and
  connection summaries in parallel. Secondary analytics and detailed billing
  remain independent so they cannot block the initial workspace.
- `admin`, `health`, `common`: operator visibility and incident capture.

## Invariants

- Guard every user route at the correct user, organization, and brand boundary.
- OAuth secrets remain encrypted at rest and are decrypted only inside server-side integration paths.
- External side effects require deterministic status, approval, entitlement, capability, and idempotency checks.
- Models never decide authorization or execute side effects directly.
- Avoid module cycles; use exported services and event boundaries already present.

## Early access and video insights

- The only public application is `POST /api/marketing/early-access/apply` (form at `/early-access`, one question per screen). The old waitlist (`POST /marketing/early-access`, referral status) and founding forms (`creators/apply`, `operators/apply`) are retired from the controller; their rows stay readable in the admin "Older forms" section. Each submission notifies the admin audience, which reaches Telegram. Questions run in five sections (about you, brand, content, goals, commitment); the brand answers (description, audience, tone, niches, content types, goal) seed the member's Business Brain when they're accepted and have an account (`seedBrainFromApplication`, empty fields only). Score (out of 100) weighs content readiness most. It takes 100 people (`EARLY_ACCESS_PLACES`, raised from 15 on 4 Nov 2026): applications are numbered, and when 100 non-declined ones exist the API returns 409 `EARLY_ACCESS_FULL` and `GET /marketing/early-access/availability` reports closed (an advisory lock serialises the last place).
- Admins accept in `/dashboard/admin/marketing` (`GET /marketing/admin/early-access-summary`, `PATCH /marketing/admin/creators/:id`). Accepting calls `grantEarlyAccessPro` (`src/billing/early-access-grant.ts`); email signup verification calls it too, so order doesn't matter. TikTok-only signups use a placeholder email and are not matched. `GET /marketing/admin/early-access-outcomes` reports each accepted member's first 30 days from their own posts and videos (`marketing/early-access-outcomes.ts`): published via Oyinca, posts per week before vs since joining, weeks active, typical views before vs since; nothing is estimated.
- `PlatformVideo` holds every video on a connected TikTok account (with `durationSec`). `POST /brands/:id/insights/refresh` syncs one brand now and re-runs its learning pass; `GET /brands/:id/insights/history` (Pro) returns `analyzeVideoHistory` (`src/metrics/video-insights.ts`): median views by posting time, day, length, caption opening, caption length and hashtags, with findings only at 3+ videos and a 20% lift. The dashboard home shows a summary card (Pro) and the first visit imports past videos automatically. Admins see every user's videos at `/dashboard/admin/content` (`GET /admin/content-insights`, `src/admin/content-insights.ts`); cross-account patterns use an index (100 = the account's typical video).

## Validation

Run API TypeScript/build checks and relevant root tests. Database work also requires the Prisma context. Architecture changes require updating this file or a domain context.
- Admin dashboard (`/dashboard/admin`, every route behind `JwtAuthGuard` + `PlatformAdminGuard`; every mutation also `SameOriginJsonGuard` + `@Throttle`). Overview (`admin.service.ts`) states each definition: MRR is the list price of provider-managed subscriptions only (`admin/revenue.ts`: paid / trial / complimentary / free); a subscription with no provider is never revenue. Payment counts come only from provider webhook event types. `AdminOpsModule` (`src/admin-ops`) serves Operations (AI cost from `AiCallLog` tokens × `admin/ai-pricing.ts`, override with env `AI_MODEL_PRICES`; failed posts with their last `PublishingLog` error; failed/stuck uploads; expired connections; key health; Kayo counts), Subscriptions, read-only plan limits, and Controls. The only retry is re-running AI processing for an upload with no post (`retryUpload`); posts are never re-sent from admin.
- Customer actions (`admin/customer-actions.service.ts`): complimentary plan change (optional end date → provider-less TRIALING that lapses on its own), suspend, reactivate. A reason is required and each writes to `AuditLog` with before/after. Provider-billed subscriptions are refused. Suspension (`User.suspendedAt`) is enforced in `JwtStrategy.validate`, password login, TikTok login, and holds the owner's scheduled posts in the publish pass.
- `AuditLog` is append-only in Postgres (trigger `audit_log_no_update_delete`); an account with audit rows can't be self-deleted. Early access decisions (`PATCH /marketing/admin/creators/:id`) are audited with any Pro grant.
- Feature switches (`src/feature-flags`, global, table `FeatureFlag`, missing row = on, 30 s cache, last known state kept on DB error): `NEW_SIGNUPS` (register, TikTok new-user), `NEW_PURCHASES` (checkout), `PUBLISHING` (publish pass skips; Publish Now returns 503; nothing is failed), `AUTOPILOT` (engine treated as inactive for the autopilot decision), `AI_PROCESSING` (uploads stay PENDING and unclaimed; compose returns 503). Changed at `POST /admin/controls/:key` with a required note, audited.
- `AiGatewayService` writes one `AiCallLog` row per provider attempt (fire-and-forget, tokens, error category, brandId).

## Roles and Kayo actions

- `auth/permissions.ts` maps `OrganizationMember.role` to `view` / `edit` / `publish` / `manage`. `BrandAccessGuard` (and `OrganizationAccessGuard`) attach `request.memberRole`; `BrandPermissionGuard` + `@RequireBrandPermission(...)` enforce it. Every changing route on a brand-guarded controller must declare one (`tests/brand-permissions.test.cjs` fails otherwise); `oauth.controller.ts` passes the permission to `assertBrandAccess`/`assertAccountAccess`. Members are created as OWNER at signup; no invite flow exists yet, so assign roles deliberately when one is built.
- Kayo never changes data itself. `kayo-proposals.ts` validates model suggestions (refs `D1/S1/F1` issued per request by `KayoContextService`, never ids) into `KayoProposal` rows bound to one user + brand (10 min, single use). `KayoActionsService.confirm` (separate `KayoActionsModule`, because `EngineModule` imports `KayoModule`) re-checks role, claims the row atomically, re-reads the post for the brand, then calls the existing `EngineService`/`BusinessBrainService` method.
- Staff-only Kayo: `kayo-platform.ts` + `KayoContextService.platformData` give platform-wide counts only to users whose `User.platformRole` (read from the DB) is a staff role; read-only, no customer content.
- Weekly digest (`src/digest`): off until `WEEKLY_DIGEST_ENABLED=1`; cron `/api/cron/weekly-digest` (Mon/Tue), recipients are OWNER/ADMIN/MANAGER only, claim-then-send via `User.weeklyDigestSentAt`, signed unsubscribe sets `User.weeklyDigestOptOut`. Both columns come from migration `20261109150000_weekly_digest`.
