# Oyinca production reliability, security and scalability audit — 16 October 2026

Scope: whole repository plus read-only inspection of production (Supabase SQL `SELECT`s, advisors, Vercel env names/targets, deployments, runtime errors). Builds on `2026-10-stabilization.md` (14 Oct) and `2026-10-15-hardening-and-design.md`; their fixes were re-checked, not repeated.

No production data, schema, environment variable, permission or deployment was changed. One defect was fixed locally and committed on this branch; it is **not deployed**.

## 1. Executive risk summary

**Go/no-go: NO-GO for onboarding paying customers today; GO for a small, free, invite-only cohort once fix F1 is deployed.**

What is solid, with evidence:
- **Scheduler cadence:** `scheduler_publish_due` ran 289 times in the last 24 hours (every 5 minutes) and `scheduler_process_media` ran 97 times (every 15 minutes), all OK.
- **No stuck work:**
  - 0 stale claims;
  - 0 overdue SCHEDULED posts;
  - 0 stale PROCESSING or PENDING media;
  - 0 runtime errors in 7 days.
- **Duplicate-publish protection holds against a real Postgres:**
  - 20 rounds × 10 concurrent deliveries gave exactly one claim each;
  - a stale TikTok claim with a publish id is never resent.
- **Quota enforcement is atomic:** 50 concurrent reservations against a limit of 10 allowed exactly 10.
- **Tenant isolation:** every ID-taking route re-verifies brand membership server-side (§4).

What blocks paying customers:
1. **F1 (P0, fixed here):** a post the user cancelled could still be published. Reproduced on a real database, where the old code failed on the first run; the fix passed 200/200 concurrent runs.
2. **F2 (P1):** every git push builds a Preview deployment that runs `prisma migrate deploy` against the **production** database, with production secrets. 5 such preview builds happened in the last day.
3. **F3 (P1):** the migration history cannot create a database from scratch. That blocks a staging or preview database, and disaster recovery into a new project.
4. **F4 (P1):** payments are not configured: 0 `PlanPrice` rows, no Paystack or Stripe key, 0 billing webhooks. Paid plans are assigned by hand.
5. **F5 (P1):** the hosting tiers are free. Supabase is on the **Free** plan (confirmed); Vercel showed Hobby limits in the earlier audits. Hobby is for non-commercial use, and Supabase Free has no point-in-time recovery.

## 2. Architecture and data-flow map

One Vercel project, `marketing-os`, in region `dub1`. Next.js 15 serves the web app, and NestJS 10 boots inside the same function behind `apps/web/src/app/api/[...path]/route.ts`. The database is Supabase Postgres 17 in eu-west-1, reached through Prisma 5.22. Media lives in Vercel Blob, public store, uploaded directly from the browser.

```
Browser ──upload (client token via /api/media-upload-token, auth + brand policy)──▶ Vercel Blob
   │                                                                                 │
   └─POST brands/:id/media/register (URL pinned to brand prefix, metadata + magic bytes)─▶ MediaAsset PENDING
        └─POST …/assets/:id/process ─▶ EngineService.processMediaAsset
              reserveMediaAiGeneration (atomic, refundable once)
              Gemini vision → Groq caption/hashtags → Post NEEDS_APPROVAL (or SCHEDULED on AutoPilot)
Approval queue ─approve (conditional NEEDS_APPROVAL→SCHEDULED, reservePostSlot atomic)─▶ Post SCHEDULED
QStash (EU, every 5 min, Bearer CRON_SECRET) ─▶ /api/cron/publish-due ─▶ PublishingService.publishDuePosts
   per target: lock Post row → claim PostTarget (CAS PENDING→PUBLISHING) → platform call with timeouts
   TikTok Direct Post: publish id stored → reconcileTikTokDirectPosts polls status (≤24 h) → PUBLISHED/FAILED
   TikTok Inbox: creator finishes in the TikTok app → daily metrics sync
   unknown outcome → FAILED "check before retrying" (never auto-resent)
QStash every 15 min ─▶ /api/cron/process-media (recovery sweep).  Vercel daily crons: health, report, metrics, drive.
Webhooks: TikTok (HMAC + 5-minute timestamp window), Instagram (signature), billing (provider signature).
```

## 3. Prioritised defect register

| ID | Sev | Confidence | Finding | Evidence | Status |
|---|---|---|---|---|---|
| F1 | **P0** | High (reproduced) | **A cancelled post could still publish.** `rejectPost` read SCHEDULED, then updated the post without a guard. `publishOne` claimed targets without checking the parent post. A cancel landing after the cron listed a post, or while Publish Now was starting, let the post go live while Oyinca showed it as cancelled. | `engine.service.ts` `rejectPost`; `publishing.service.ts` `publishOne`. Real-Postgres test: old code `FAIL cancelled post was claimed/sent (run 0)` | **Fixed** (§8) |
| F2 | P1 | High | **Preview deployments run against production.** `DATABASE_URL`, `DIRECT_URL`, `ENCRYPTION_SECRET`, `JWT_SECRET`, `CRON_SECRET`, `TIKTOK_CLIENT_SECRET` and `BLOB_READ_WRITE_TOKEN` all target Preview and Production. `vercel-build` runs `migrate:deploy`, so a migration on any pushed branch is applied to production before review. | Vercel env targets (names only); 5 preview deployments from `codex/product-experience-audit` | Open; needs owner authorization |
| F3 | P1 | High (reproduced) | **No baseline migration.** The core tables were created with `db push`; the first migration assumes `Organization` exists. `migrate deploy` on an empty database fails with `relation "Organization" does not exist`. No staging DB, no isolated preview DB, no clean restore into a new project. | Local Postgres 16; `scripts/migrate-deploy.cjs` baselines only two tables | Open (procedure in §6) |
| F4 | P1 | High | **Payments not configured.** Paid tiers can't be bought; subscriptions are set manually. | `PlanPrice`=0, `BillingWebhookEvent`=0, no `PAYSTACK_SECRET_KEY` or `STRIPE_*` in env | Open (business) |
| F5 | P1 | High / Medium | **Free tiers.** Supabase Free: no PITR; the dashboard should be checked for backup availability. Vercel Hobby (limits seen 14–15 Oct): non-commercial terms, 60 s functions, one region, daily crons. | `get_organization` plan=`free`; earlier audits | Open (business) |
| F6 | P2 | High | **TikTok photos fall back to the original file** when no optimized JPEG exists, so TikTok rejects them. 30-day failures: `picture_size_check_failed` ×2, `file_format_check_failed` ×1. | `publishing.service.ts` ~L758 fallback; `EngineEvent` aggregates | Open |
| F7 | P2 | High | **TikTok Inbox deliveries never resolve.** 2 posts have been PUBLISHING since 15 and 16 Oct (`inbox:` ids). There is no terminal "sent to inbox" state or timeout; they stay "publishing" in the UI and are re-swept every 5 minutes. | Production `SELECT`; `reconcileTikTokDirectPosts` excludes `inbox:` | Open |
| F8 | P2 | Medium | **Comment-reply AI has no plan quota or rate cap.** It's opt-in (`autoReplyComments`), but each signed comment webhook triggers an AI call, including redeliveries, before dedupe. | `webhooks.service.ts`, `growth.service.ts` | Open |
| F9 | P2 | High | **Dependency vulnerabilities.** 48 in total, 2 critical and 10 high. `next` (RCE on Windows hosts, not applicable to Vercel), `proxy-addr` (low exploitability behind `trust proxy: loopback`), `multer` (upload DoS), `nodemailer`, `sharp`/libvips. Non-breaking fixes exist for `next`, `proxy-addr`, `undici`, `@fastify/busboy`, `postcss`, `nanoid` and `source-map-js`. | `npm audit --omit=dev` | Open |
| F10 | P2 | High | **No real-time alerting** on publish failures, token expiry or queue growth. Only a daily Telegram report plus a watchdog for a missed heartbeat. | `health-engine.service.ts` | Open |
| F11 | P2 | Medium | **Throughput ceiling.** Each 5-minute pass runs 5 publishes at once under a 45 s deadline, so a burst of hundreds of posts at one time drains over several passes (minutes of delay). That's fine at today's 19 orgs and 143 posts. | `PUBLISH_CONCURRENCY`, `PUBLISH_PASS_DEADLINE_MS` | Fixed (Oct 25): a pass that leaves a backlog starts the next one immediately via QStash (one at a time); 120-post burst test |
| F12 | P3 | High | **QStash signatures aren't verified.** Requests are authenticated by the shared Bearer secret only, and that secret is also in Preview (F2). | `cron.controller.ts` | Open |
| F13 | P3 | High | **No correlation id across a publish attempt.** Request → job → platform call. (The AI/brain paths do have one.) | grep | Fixed (Oct 25): `pass=` / `attempt=` ids on every publish log line, stored with the result and shown in failure alerts |
| F14 | P3 | High | 208 pre-existing web lint errors (93 `no-explicit-any`, 59 unescaped entities, 51 render-purity rules). Lint is not in CI. | `next lint` | Fixed (Oct 25): 0 errors, lint runs in CI; set-state-in-effect kept as a warning (data loading on open) |

## 4. Security and tenant isolation

- **Every controller is checked.**
  - All brand routes use `JwtAuthGuard` + `BrandAccessGuard`. Membership is re-queried on each request, and the ID in the URL is never trusted.
  - Routes that take a record ID scope the write by `(id, brandId)`: posts, media, products, comment replies, memory entries and social accounts.
  - Social-account routes re-check membership (`assertAccountAccess` / `assertBrandAccess`).
  - Admin routes use `PlatformAdminGuard`. `dev-set-plan` refuses outside `NODE_ENV=development`.
- **Unauthenticated surfaces:**
  - `cron/*`: constant-time Bearer check.
  - TikTok webhook: HMAC + 5-minute window.
  - Billing webhook: provider signature.
  - Media proxy: fixed Blob origin, path-traversal guard, raster images only, `nosniff`.
- **Uploads:** client tokens need a valid session and a brand upload policy. `register` pins the URL to the brand's Blob prefix, re-reads Blob metadata, checks magic bytes and enforces storage limits, deleting the orphan on rejection.
- **Database:** RLS is on for all 46 public tables with no policies (deny-all to the Data API). The app connects through Prisma. Supabase security advisors report only these INFO notices.
- **Not tested:** live cross-tenant requests against production. That needs two test accounts; the code review and the existing route tests cover the logic.

## 5. Publishing and queue failure analysis

| Scenario | Result | Level |
|---|---|---|
| Duplicate queue delivery (10 concurrent) | One claim; at most one send | Real Postgres, local |
| Cancel racing a publish | Never sent after a successful cancel (200 runs); old code failed | Real Postgres, local |
| Concurrent approve (double click) | One credit, one publish (existing test) | Unit |
| Worker killed mid-publish | Stale claim reclaimed after 10 min; no provider id → outcome-unknown, not resent; TikTok publish id → reconciliation | Unit + real Postgres |
| TikTok timeout after acceptance | Outcome-unknown (`publish-outcome-unknown` tests) | Unit |
| Token expiry / revocation | Refresh before use; rejected → account `EXPIRED`, target fails once (14 Oct audit) | Unit |
| Cron auth failure | 401; QStash retries once (14 Oct root cause) | Code |
| Provider (AI) outage | Media FAILED with an actionable message and auto-retry (seen live 16 Oct: "video AI provider is busy", retried and succeeded) | Production |

30-day publishing outcomes (production): 30 posts created, 10 published, 15 failed. The failures break down as:

| Cause | Count | Dates | Status |
|---|---|---|---|
| Encryption-secret change | 26 | 1–6 Oct | Fixed 14 Oct |
| "No connected account" | 6 | 15 Oct | |
| Unaudited client posting non-private | 2 | 14 Oct | Settings now enforced |
| TikTok photo format/size | 3 | 14 Oct | See F6 |

No failures since 15 Oct.

## 6. Database migration and deployment assessment

- **Production history matches the repo:** 11 migrations in production, all finished, none rolled back, identical to `apps/api/prisma/migrations`. The Prisma schema validates.
- **The core schema isn't in migrations (F3).** Recommended fix, which needs a maintenance window and owner approval:
  1. `prisma migrate diff --from-migrations <dir> --to-schema-datamodel` against a shadow database to produce a `00000000000000_baseline` containing only the objects the later migrations don't create.
  2. Verify on an empty database that `migrate deploy` produces a schema identical to production (`prisma migrate diff --from-url <prod-readonly> --to-url <fresh>`).
  3. Mark the baseline applied in production with `prisma migrate resolve --applied 00000000000000_baseline`. This only adds a history row and changes no schema.
- **Preview isolation (F2):** remove the database and secret variables from the Preview target, or point Preview at a Supabase branch or separate database once F3 is fixed. Also skip `migrate:deploy` when `VERCEL_ENV !== 'production'`.
- **Rollback:** promote the previous Vercel deployment. F1 adds no migration, so rolling it back needs no data step.

## 7. AI cost and performance assessment

- **Last 30 days:** 65 AI calls, 43.8k tokens, for 25 uploads and 30 posts. That's about 1,750 tokens per prepared post, a fraction of a cent on Groq or Gemini list prices. Cost is dominated by Gemini video analysis calls, not tokens.
- **Quotas:** per-plan generation quotas are reserved atomically and refunded once on failure. The one unquota'd path is comment replies (F8).
- **Latency:** scheduler passes average 64 ms (max 4.2 s), the database health check takes 15 ms, and the metrics sync took 5.4 s. Authenticated API p50/p95 was not measured (no test account); see §10.

## 8. Fixes implemented and files changed

**F1: cancel/publish race (P0)**
- `apps/api/src/queue/publishing.service.ts`:
  - `publishOne` now claims inside a transaction that first takes `SELECT … FROM "Post" … FOR UPDATE`, and only claims while the post is `SCHEDULED` or `PUBLISHING` (`CLAIMABLE_POST_STATUSES`).
  - A cancelled post is logged and skipped.
- `apps/api/src/engine/engine.service.ts`:
  - `rejectPost` takes the same row lock (scoped to the brand) and re-checks the status.
  - It refuses with a clear message if any target is PUBLISHING or PUBLISHED.
  - The post and media updates share the transaction.
- Tests:
  - `tests/cancel-publish-race.test.cjs`: 6 unit tests, added to `npm test`.
  - `tests/integration/cancel-publish-race.pg.cjs`: 200 concurrent real-Postgres runs.
  - `tests/integration/pipeline-concurrency.pg.cjs`: duplicate delivery, concurrent quota, stale TikTok claim.
  - `tests/publish-outcome-unknown.test.cjs`: mock updated for interactive transactions.
- **Customer impact:** none on the normal path. A cancel that arrives after publishing has started now gets "already started publishing" instead of a false "cancelled".
- **Rollback:** revert the commit. No schema change.

## 9. Test results

| Check | Before | After |
|---|---|---|
| `npm test` | 180/180 | **186/186** |
| API / web type check | pass / pass | pass / pass |
| `prisma validate` | valid | valid |
| `nest build` / `next build` | — | pass / pass |
| Web lint | 208 errors (pre-existing) | 208 (unchanged) |
| Real-Postgres cancel race | **fails, run 0** | **200/200 pass** |
| Real-Postgres duplicate delivery / quota / stale TikTok | — | pass / pass / pass |

Integration tests need a disposable database: `TEST_DATABASE_URL=… node tests/integration/<file>.pg.cjs`. They were run against a local Postgres 16 whose schema was created with `prisma db push`, because of F3.

## 10. Remaining risks and blocked verification

- **Verified in production (read-only):**
  - scheduler cadence;
  - stuck-work counts;
  - migration parity;
  - RLS and advisors;
  - env names and targets;
  - runtime errors;
  - failure causes;
  - AI usage totals.
- **Verified locally:** F1 and the concurrency scenarios on real Postgres; builds.
- **Not verified:**
  - F1 in production (not deployed);
  - authenticated API latency;
  - live cross-tenant attempts;
  - backup restore (Free plan);
  - load at realistic burst sizes;
  - a payment flow (none configured);
  - TikTok public posting (requires TikTok's audit).

## 11. Staged rollout and rollback plan

1. **Deploy F1.** Merge this branch's commit and run a production deploy. Afterwards, confirm `scheduler_publish_due` stays OK for 30 minutes, then cancel one scheduled test post and confirm it stays REJECTED with 0 targets claimed. Rollback: promote the previous deployment.
2. **Isolate Preview (F2).** Remove the production DB and secret variables from the Preview target, and gate `migrate:deploy` on `VERCEL_ENV=production`. Needs owner authorization.
3. **Baseline migrations (F3),** then create a staging Supabase branch and run the integration tests there.
4. **Upgrade the platform plans (F5).** Configure payments (F4) and verify one real checkout, then the webhook, then the subscription change.
5. **P2 fixes:**
   - F6: refuse or convert non-JPEG TikTok photos before sending.
   - F7: give inbox deliveries a terminal "sent to TikTok inbox" state.
   - F8: quota the comment-reply AI.
   - F9: non-breaking dependency upgrades.
   - F10: real-time Telegram alerts on `PUBLISH_FAILED` and `EXPIRED` accounts.
6. **Before each wider cohort:** a load test of a 200-post burst on staging; record p50/p95 and drain time.

## 12. Go / no-go

- **Paying customers: no-go** until F1 is deployed and F2–F5 are resolved. There's no way to take payment, preview builds can change the production database, there's no tested restore path, and the hosting terms are non-commercial.
- **A free, invite-only cohort (≤ 20 creators): go** once F1 is deployed. The publishing pipeline is safe against duplicates and races, and failures are visible and recoverable. Keep everyone on "Only me" until TikTok's audit completes.
