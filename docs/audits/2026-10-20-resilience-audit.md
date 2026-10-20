# Oyinca system resilience audit — 20 October 2026

**Scope:**
- The whole repository.
- Read-only inspection of production:
  - Supabase `SELECT`s and advisors;
  - Vercel env variable *names and targets*;
  - deployments and runtime logs.
- Failure injection against a local Postgres 16 and a locally built API.

**Starting point:**
- Builds on `2026-10-16-production-reliability-audit.md` (F1–F14). Its findings were re-checked, not repeated.
- Production was at commit `b4e204d` when the audit ran.

**What changed and what didn't:**
- Nothing in production was changed: no data, schema, environment variable, permission, credential, billing or deployment.
- The fixes below are committed locally and **not deployed**.

## 1. Executive risk summary

**Go/no-go:**
- **GO** for a free, invite-only cohort (≤ 20 creators) once this release is deployed.
- **NO-GO for paying customers** until F2 (environment side), F4 and F5 are resolved. Those need the owner, not code.

**What is solid, with evidence:**
- **The scheduler is healthy in production:**
  - `scheduler_publish_due` ran 289 times in 24 h and `scheduler_process_media` 97 times;
  - 0 overdue posts, 0 stale claims, 0 unresolved outcomes;
  - 15 posts published 15–20 Oct, and no publish failures since 15 Oct.
- **Duplicate publishing doesn't happen under attack.** 35 failure scenarios × 10 runs on a real Postgres gave **0 duplicate publications in 350 runs**. The scenarios include crashes mid-write, concurrent delivery, edits during a publish and heal races.
- **A cancelled post never publishes.** 200 concurrent cancel/publish races: 0 cancelled posts sent.
- **Tenants are isolated.** 32 cross-tenant operations against the running API, as tenant A on tenant B's posts, media, Kayo conversations and billing, gave **0 unauthorized successes**, and B's data was unchanged. The post state machine accepted 0 invalid transitions out of 36.
- **Quotas hold under concurrency:**
  - 50 concurrent reservations against a limit of 10 allowed exactly 10;
  - shared rate limits and the email budget hold under concurrent requests.

**What this release fixes:**

| ID | Fix |
|---|---|
| F2 (code side) | Preview builds no longer migrate the production database. |
| F3 | The migration history can now build a database from nothing. This was the precondition for staging, preview databases and disaster recovery. |
| F6 | TikTok photos are always sent as JPEG/WebP. |
| F7 | Posts waiting in the creator's TikTok inbox are no longer invisible. |
| F8 | AI comment replies and caption optimization now count against the plan. |
| F10 | Every failed publish raises a real-time Telegram alert. |
| F9 (part) | Five dependency vulnerabilities closed. |
| F15 | Missing indexes on Kayo foreign keys added. |

**What still blocks paying customers:**
1. **F2 (env side):** Preview deployments still receive the production `DATABASE_URL` and secrets. This release stops them *migrating*, but preview code can still read and write production data.
2. **F4:** no payment provider is configured, so paid plans are assigned by hand.
3. **F5:** Supabase Free has no point-in-time recovery, and Vercel Hobby is for non-commercial use.

## 2. Architecture and data-flow map

Unchanged since 16 Oct (§2 of that audit), with three additions:

```
PUBLISH_FAILED EngineEvent ─emit 'engine.activity'─▶ PublishFailureAlertsListener ─▶ Telegram (one per post, best effort)
TikTok photo target ─resolvedMediaUrls─▶ optimized JPEG/WebP copy (made now if missing) ─▶ TikTok PULL_FROM_URL
Comment webhook / caption optimize ─▶ GrowthService.metered ─reserveAiGeneration─▶ AI ─(empty/error)─▶ releaseAiGeneration
Vercel build ─▶ scripts/migrate-deploy.cjs: VERCEL_ENV≠production → skip; Organization exists & no baseline row → resolve baseline; migrate deploy
```

## 3. Prioritised defect register

| ID | Sev | Confidence | Finding | Evidence | Status |
|---|---|---|---|---|---|
| F1 | P0 | High | A cancelled post could still publish | 200/200 real-Postgres races pass | Fixed and deployed (16 Oct) |
| F2 | P1 | High | **Preview deployments use production.** `vercel-build` ran `migrate deploy` on every pushed branch against the production DB. The DB and secret variables still target Preview. | Vercel env names/targets; `scripts/migrate-deploy.cjs` | **Code fixed:** migrations skip unless `VERCEL_ENV=production`. **Env side open:** owner must remove the DB and secret vars from Preview. |
| F3 | P1 | High (reproduced) | **No baseline migration.** `migrate deploy` on an empty DB failed with `relation "Organization" does not exist`. The hand-made partial unique index `uq_post_brand_scheduled_at_active`, which guards against double-booked slots, existed only in production, so any rebuilt DB would silently lose it. | Local reproduction; schema fingerprint vs production | **Fixed** (§8) |
| F4 | P1 | High | Payments not configured | 0 `PlanPrice`, 0 billing webhooks, no provider keys | Open (business) |
| F5 | P1 | High | Free hosting tiers: Supabase Free (no PITR), Vercel Hobby | `get_organization` plan=free | Open (business) |
| F6 | P2 | High | **TikTok photos fell back to the original file** (PNG, oversized) when no optimized copy existed, and TikTok rejected them: `picture_size_check_failed` ×2, `file_format_check_failed` ×1 | `publishing.service.ts` `resolvedMediaUrls`; EngineEvents | **Fixed** |
| F7 | P2 | High | **Inbox deliveries vanish from the UI.** 2 production posts have been PUBLISHING since 15–16 Oct, waiting for the creator to finish in TikTok. The Scheduled page only listed SCHEDULED posts, so they appeared nowhere. | Production `SELECT` (ids withheld) | **Mitigated:** shown as "Waiting for you in TikTok". No terminal state yet (product decision). |
| F8 | P2 | High | **Comment-reply and caption-optimization AI calls had no plan quota.** Each signed comment webhook could trigger an AI call. | `growth.service.ts`. 0 brands have it enabled today. | **Fixed** |
| F9 | P2 | High | **Dependency vulnerabilities:** 48 (2 critical, 10 high) | `npm audit --omit=dev` | **Partly fixed:** 43 (1 critical, 8 high). The rest need major upgrades (§10). |
| F10 | P2 | High | **No real-time alert on publish failure,** only the daily report | `health-engine.service.ts` | **Fixed** |
| F11 | P2 | Medium | **Throughput ceiling:** 5 concurrent publishes per 5-minute pass | Constants | Open (fine at current volume) |
| F12 | P3 | High | QStash signatures not verified (Bearer secret only, also in Preview) | `cron.controller.ts` | Open |
| F13 | P3 | High | No correlation id across a publish attempt | grep | Open |
| F14 | P3 | High | Pre-existing lint debt; lint not in CI | lint | Open (no new debt in changed web files) |
| F15 | P3 | High | **Kayo foreign keys unindexed:** `KayoConversation.brandId`, `KayoAttachment.conversationId`, `KayoAttachment.messageId`. Brand deletion and conversation cascades scan whole tables as Kayo grows. | Supabase performance advisor | **Fixed** (additive migration) |

## 4. Security and tenant-isolation findings

The tenancy suite (`tests/integration/phase1/tenancy.http.cjs`) was extended and re-run against the rebuilt API:
- **New attacks:** 10 Kayo and billing attacks, covering reading, messaging, deleting attachments and switching conversations in another brand, plus billing reads and changes.
- **Result:** 32 operations, 0 unauthorized successes, tenant B unchanged, Kayo data of B unchanged.

**Other checks:**
- **F7 doesn't widen exposure.** `getPosts` reads `providerPostId` only for the PUBLISHING list and strips it before responding. Only the boolean `awaitingCreator` leaves the API, and the unit test asserts that.
- **The F10 alert is scoped.** It carries the brand id, post id and Oyinca's own failure reason, HTML-escaped and capped at 400 characters. It never includes captions or media.
- **Supabase security advisors:** INFO only. RLS is enabled with no policies on every table, which is deny-all to the Data API by design.
- **Open:** F2 (env side) and F12.

## 5. Publishing and queue failure analysis

Failure injection (Phase 3 of the brief). Levels: **A** = automated test (unit), **L** = local real Postgres or locally built API, **P** = observed in production, **N** = not verified.

| # | Scenario | Result | Level |
|---|---|---|---|
| 1 | AI provider outage / quota exhausted | Media fails with an actionable message and retries. Growth AI skips the call over quota and refunds on error or empty output. | A, P (16 Oct live retry) |
| 2 | Upload interrupted / invalid file | Magic-byte and Blob-metadata checks; orphan deleted; PNG for TikTok converted or refused before sending | A |
| 3 | DB failure during a state transition | FP-20 failure-path write crashes: 10/10 injected, 0 duplicates, 0 false "unknown" | L |
| 4 | Worker killed mid-publish | Stale claim reclaimed; no provider id → outcome-unknown (not resent); TikTok publish id → reconciled | L |
| 5 | Duplicate queue delivery | 20 rounds × 10 concurrent: one claim, at most one send | L |
| 6 | Concurrent publish of one post | FP-25b 10/10 runs, 1 send each | L |
| 7 | TikTok token expiry / revocation | Refresh before use; revoked → account EXPIRED, target fails once | A |
| 8 | TikTok timeout after acceptance | Outcome-unknown, never auto-resent | A, L |
| 9 | Cron auth failure / missed run | 401 on bad secret; heartbeat watchdog alerts on a missed run | A; heartbeat P |
| 10 | Expired signed media URLs | Not applicable: Blob store is public and TikTok pulls through Oyinca's verified-domain proxy | N |
| 11 | Cross-tenant access | 32 ops, 0 unauthorized | L |
| 12 | Quota exhaustion under concurrency | 50 requests / limit 10 → 10 | L |
| 13 | Migration missing or misordered | Empty DB builds all 18; production-like DB records the baseline without running it and applies only new migrations; reruns are no-ops; the previous release still deploys against the new history | L |
| 14 | Recovery after a dependency returns | AI retry observed live; Telegram outage contained (unit) | A, P (partial) |

**Production snapshot (read-only):**
- No publish failures since 15 Oct.
- 2 inbox posts are waiting on the creator (F7).
- Over 30 days, failures were dominated by the 1–6 Oct encryption-secret incident (fixed 14 Oct).

## 6. Database migration and deployment assessment

- **Production history:** 16 migrations recorded, all finished, none rolled back, matching the repository before this release.
- **Baseline (F3):** `20260801000000_baseline` contains only the objects later migrations don't create, plus `uq_post_brand_scheduled_at_active`. It was generated with `prisma migrate diff --from-empty`, then trimmed.
- **Verification of the baseline:**
  - An empty Postgres built from migrations alone was fingerprinted: columns, types, nullability, defaults, indexes, constraints and enums.
  - It matches production exactly, apart from two equivalences and one expected difference:
    - `now()` vs `CURRENT_TIMESTAMP` defaults (equivalent);
    - UNIQUE constraint vs unique index (equivalent);
    - the three new Kayo indexes (expected).
  - Production has no triggers, functions, views or policies in `public` that migrations would miss.
- **On deploy:**
  - `migrate-deploy.cjs` sees `Organization` without a baseline row and runs `prisma migrate resolve --applied 20260801000000_baseline`. That only adds a history row; the baseline SQL never runs against production.
  - `migrate deploy` then applies `20261020170000_kayo_foreign_key_indexes`: three `CREATE INDEX IF NOT EXISTS` on small tables.
- **Preview (F2):** the build script exits before migrating when `VERCEL_ENV` is `preview` or `development`.
- **Now possible:**
  - a Supabase branch or separate staging database built from migrations;
  - restoring into a fresh project.

## 7. AI cost and performance assessment

- **Usage over the last 30 days:** 87 AI calls and about 80k tokens for 66 posts, around 1.2k tokens per post. That is a fraction of a cent at Groq/Gemini list prices.
- **Unmetered paths closed (F8):** comment replies and caption optimization now reserve from the plan's AI allowance before calling the model, and refund on error or empty output. When the allowance is used up, the reply is skipped and the caption is kept as written; the webhook isn't failed.
- **Performance:**
  - Scheduler passes are milliseconds to a few seconds.
  - The Kayo FK indexes (F15) remove sequential scans on cascades.
  - Authenticated API p50/p95 under load is still unmeasured (§10).

## 8. Fixes implemented and files changed

| Fix | Files |
|---|---|
| F2 Preview migration guard | `scripts/migrate-deploy.cjs` |
| F3 Baseline | `apps/api/prisma/migrations/20260801000000_baseline/migration.sql` (new); `scripts/migrate-deploy.cjs` (auto-resolve on existing schemas; the legacy two-table path only runs on a pre-history schema, so empty DBs build cleanly) |
| F6 TikTok photo copy | `apps/api/src/queue/publishing.service.ts` (`ensureTikTokPhotoCopy`) |
| F7 Inbox visibility | `apps/api/src/posts/posts.service.ts`; `apps/web/src/app/dashboard/scheduled/page.tsx` |
| F8 Growth AI metering | `apps/api/src/growth/growth.service.ts`, `growth.module.ts` (imports `BillingModule`) |
| F10 Real-time alert | `apps/api/src/health/publish-failure-alerts.listener.ts` (new), `health.module.ts` |
| F15 Kayo indexes | `apps/api/prisma/schema.prisma`; `migrations/20261020170000_kayo_foreign_key_indexes` (new) |
| F9 Dependencies | `package-lock.json` (`npm audit fix --omit=dev`, non-breaking only) |
| Tests | `tests/resilience-audit.test.cjs` (new, in `npm test`); `tests/integration/migrations-baseline.pg.cjs` (new); `tests/integration/phase1/harness.cjs` (stateful optimizer stub); `tests/integration/phase1/tenancy.http.cjs` (Kayo/billing attacks) |
| Docs | `apps/api/prisma/CONTEXT.md`, `apps/api/src/engine/CONTEXT.md`, `apps/api/src/billing/CONTEXT.md`, this report |

## 9. Test results before and after

| Check | Before | After |
|---|---|---|
| `npm test` | 303/303 | **311/311** |
| API typecheck (`tsconfig.build.json`) / web typecheck | pass / pass | pass / pass |
| `nest build` / `next build` | pass / pass | pass / pass |
| API full `tsconfig.json` | 12 errors, all in two Jest spec files without Jest types | 12 (unchanged) |
| Lint, changed web page | 4 problems | 3 |
| Lint, changed API files | Repo-wide Prettier debt | No new non-formatting rule violations in new code |
| Empty-DB `migrate deploy` | **fails** (`Organization` missing) | **18/18 applied**; schema matches production |
| Real-Postgres attack suite | 350 runs, 0 duplicates | 350 runs, 0 duplicates |
| Cancel race / duplicate delivery / quota / stale TikTok | pass | pass |
| Autopilot authority / shared limits | pass | pass |
| Tenancy over HTTP | 0 unauthorized (no Kayo or billing attacks) | **32 ops** (with Kayo + billing), 0 unauthorized; 0/36 invalid transitions |

Integration suites need a disposable database:
- `TEST_DATABASE_URL=… node tests/integration/<file>.pg.cjs`
- `TEST_ADMIN_DATABASE_URL=… node tests/integration/migrations-baseline.pg.cjs`

They now run against a database built from migrations, not `db push`.

## 10. Remaining risks and blocked verification

**Owner actions, not code:**
- **F2:** remove `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET`, `ENCRYPTION_SECRET`, `CRON_SECRET`, `TIKTOK_CLIENT_SECRET` and `BLOB_READ_WRITE_TOKEN` from the Vercel **Preview** target. Point Preview at a Supabase branch built from migrations.
- **F4:** configure Paystack or Stripe, then verify one real checkout → webhook → subscription change.
- **F5:** upgrade to Supabase Pro (PITR) and Vercel Pro (commercial terms).

**Code still open:**
- **F9 majors:**
  - Next 16 (remaining `next` advisories);
  - `nodemailer`;
  - `sharp`/libvips;
  - `@nestjs/platform-express` → `multer`.
  - Each is a breaking upgrade and needs its own test pass.
- **F7:** a terminal "sent to TikTok inbox" state, or a timeout, is a product decision.
- **F11, F12, F13, F14** as listed.

**Not yet verified:**
- **Production deploy of this release:** not authorized yet.
- **The F10 alert in production:** needs a real or forced failure.
- **Authenticated API latency under load:** needs a test account.
- **Backup restore:** Free plan.
- **TikTok public posting:** depends on TikTok's audit.
- **A live cross-tenant attempt against production:** needs two test accounts.

## 11. Staged rollout and rollback plan

**1. Deploy this release** (needs "deploy"). The build will:
- record the baseline as applied: one history row, no schema change;
- create the three Kayo indexes.

**Then check:**
- `_prisma_migrations` has 18 finished rows;
- `scheduler_publish_due` stays OK for 30 minutes;
- the Scheduled page shows the two waiting inbox posts.

**Rollback:**
- Promote the previous deployment.
- Verified: the previous release's `migrate deploy` runs cleanly against the new history ("No pending migrations").
- The indexes and history row are harmless and can stay.

**2. Isolate Preview (F2 env side):** owner removes the production vars from Preview. Then confirm a preview build logs "Skipping database migrations".

**3. Create staging:** a Supabase branch from migrations. Run the integration suites there; they need nothing else.

**4. F5 then F4:** plan upgrades, then payments with one verified real checkout.

**5. Before each wider cohort:** run a 200-post burst on staging and record drain time and API p50/p95. Then work through the F9 majors one at a time.

## 12. Go / no-go

- **Free, invite-only cohort (≤ 20 creators): GO** once this release is deployed.
  - Publishing is safe against duplicates, races and cancelled posts.
  - Failures alert in real time.
  - Inbox deliveries are visible.
  - AI spend is metered on every path.
  - Keep everyone on "Only me" until TikTok's audit completes.
- **Paying customers: NO-GO** until all of the following:
  - Preview stops receiving production credentials (F2);
  - payments work end to end (F4);
  - the database has point-in-time recovery and the hosting terms allow commercial use (F5).

## 13. Independent review

A separate reviewer re-ran the suites, re-checked the diff and found **no blockers**. It raised three should-fix items, all fixed in a follow-up commit.

**1. F6: on-demand photo conversion was unbounded.** It ran in parallel for every photo in a carousel, so it could run the function into its 60 s timeout after TikTok had been called.
- Photos are now converted one at a time within a 15 s budget per attempt.
- When the budget runs out, the attempt stops *before* TikTok is called. The target is released, and the next pass finds the finished copy.
- Tests: a timeout test in `resilience-audit.test.cjs`. The attack suite re-ran with 350 runs and 0 duplicates.

**2. F8: redelivered comment webhooks spent AI allowance.** Each delivery reserved a credit before hitting the duplicate-row check.
- `WebhooksService` now checks for an existing reply before generating one.
- The unique constraint still covers concurrent redeliveries.

**3. F10: alert dedupe never expired.** A post that failed again after a retry raised no second alert.
- Repeats are now suppressed only within 30 minutes.

**Nits:**
- **Fixed:** the in-flight section now reads "Sent, not live yet", labels each post by its platform, and says "planned for" rather than "sent".
- **Left as documented:**
  - a rolled-back baseline row (manual tampering only);
  - the Scheduled page calling `getPosts` twice, which starts two safe publish passes;
  - TikTok crop rules applying to on-demand copies (the same as copies made at upload);
  - pre-existing `ON UPDATE` drift on `AuthIdentity` and `OAuthTransaction`.
