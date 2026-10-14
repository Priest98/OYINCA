# Oyinca stabilization audit — 14 October 2026

Branch `claude/full-audit-stabilization`, based on `codex/product-experience-audit` @ `f52deb8` (the commit currently deployed to production).

## Executive summary

The codebase was in better shape than its production behaviour suggested. The architecture (Next.js gateway → in-process NestJS modular monolith → Prisma/Supabase Postgres, QStash + Vercel Cron instead of workers) is coherent and most hard problems (atomic claims, idempotent publishing, verified webhooks, hashed one-time tokens, AI provider fallback) are already solved well.

The serious problems were in configuration and failure paths, and production data showed them clearly:

| | Finding | Status |
|---|---|---|
| **Critical** | Every production table was readable, writable and deletable through Supabase's public REST API with the anon key, which was hardcoded in this public GitHub repository. Exposed: password hashes, encrypted OAuth tokens, subscriptions. | **Fixed in production** (applied with your approval) and in a migration |
| **High** | Uploads silently stuck: every QStash dispatch failed for 3+ days while health reported "OK". | Fixed (code). Needs env check |
| **High** | Image optimization had never worked: sharp was webpack-bundled, so 0 image derivatives ever existed and Instagram crops fell back to originals. | Fixed |
| **High** | OAuth callback could attach a user's Instagram/Google credentials to *another tenant's* organization. | Fixed |
| **High** | Publishes failed with an OpenSSL error after `ENCRYPTION_SECRET` was rotated, with 3 pointless retries and no reconnect prompt. | Fixed (code). One account needs reconnecting |
| **High** | All TikTok connections were shown as needing reconnection because the 24h access token lapsed, despite valid refresh tokens. | Fixed |
| **High** | Scheduled posts only publish once a day (12:00 UTC): no frequent schedule is firing. | **Action required** (QStash schedules) |
| **High** | Global API rate limit of 10 requests/min per IP: normal dashboard use returns 429s. | Fixed |

The app is **not yet production-ready for paying users**: there are no payment-provider keys or active `PlanPrice` rows, so paid plans cannot be purchased, and publishing cadence depends on the QStash schedules above. Both are configuration, not code.

## Architecture map

```
Browser ──► Next.js 15 (apps/web, Vercel iad1)
              ├─ pages: landing, auth, /dashboard/*
              └─ /api/[...path] ─► in-process NestJS (apps/api) on 127.0.0.1
                    ├─ auth (JWT httpOnly cookie) · brands/org guards
                    ├─ media ─► Vercel Blob · media-optimization (sharp)
                    ├─ engine ─► Oyinca Brain ─► AI gateway (Groq → Gemini)
                    ├─ posts/approval · queue/publishing ─► TikTok / Instagram
                    ├─ billing (Stripe/Paystack webhooks) · entitlements/usage
                    ├─ oauth (TikTok, Instagram, Google Drive) · webhooks
                    ├─ cron/* ◄── Vercel Cron (daily) + QStash (per-asset, schedules)
                    └─ Prisma ─► Supabase Postgres (eu-west-1) · Realtime (EngineEvent)
```

## Database audit

- **46 public tables. Before:** 37 with RLS off, 9 with RLS on but no policies; `anon` and `authenticated` held full SELECT/INSERT/UPDATE/DELETE on all of them. **After:** RLS on everywhere, no API-role grants (verified: `rls_off = 0`, `api_grants = 0`). Prisma uses the owning `postgres` role (BYPASSRLS), so the app is unaffected.
- No REST API traffic appears in the last 24h of Supabase edge logs (the retention limit). Earlier access cannot be ruled out.
- **Schema drift:** the only difference was `User.welcomeEmailSentAt`, from applied migration `20260921153000_add_welcome_email_sent_at` that had been removed from the branch. Restored byte-for-byte (checksum `f7cc9d7b…` matches `_prisma_migrations`) and modeled in `schema.prisma`, so `migrate status` and the GitHub migration workflow see a clean history.
- **Integrity issues found in data:** one post stuck in `PUBLISHING` with all targets `FAILED`; 4 single uploads `PENDING` with 0 attempts; 11 assets marked `FAILED` by publish-side decryption errors. The first two self-heal after deployment. The third needs a TikTok reconnect, then retry.
- **Review needed:** 3 organizations hold paid plans (AGENCY, PRO, CREATOR) with no billing provider, last changed 28 Aug. Confirm these are intentional comps.
- Advisors also report 10 unindexed foreign keys and 36 unused indexes (INFO). At current volume none matter. Revisit when tables grow.

## Issue register

Status codes: **F** fixed and covered by tests · **F\*** fixed, needs deployment/config to take effect · **D** documented, not changed.

| # | Sev | Area / files | Root cause (evidence) | Fix | Status |
|---|---|---|---|---|---|
| 1 | Critical | Supabase; `engine/supabase-realtime.service.ts` | RLS off and full anon grants (advisors + `has_table_privilege`); anon key committed to a public repo | Migration `20261014100000_lock_down_supabase_data_api`, applied to prod. Realtime uses server-only `SUPABASE_SERVICE_ROLE_KEY`, otherwise brand-scoped Prisma polling | F |
| 2 | High | `engine/media-dispatch.ts`, `engine-jobs.service.ts`, `media.service.ts` | `process_media` health metadata: `found 4, failed 4, processed 0` daily. **Confirmed cause: QStash Free plan `daily ratelimit 1000 exceeded` (429)**, burned by schedules retrying 401s with a mismatched cron secret. HTTP reason was discarded and recovery used the same path. Schedules were rebuilt 14 Oct (publish every 5 min, recovery every 15 min, 1 retry, about 384 messages a day) | `QSTASH_URL`; rejection body in errors; inline bounded fallback for manual retry and the sweep | F\* |
| 3 | High | `health-engine.service.ts` | Runs with failed items recorded as `OK` | Recorded as `DEGRADED` with failure count | F |
| 4 | High | `next.config.ts`, `apps/api/package.json`, lockfile | Nested `sharp@0.33.5` was bundled (build warning; loader in chunk); prod has 0 image derivatives and 9/9 image optimizations `FAILED` | Single `sharp@0.34.5`, forced external, Linux binaries traced (verified in `route.js.nft.json`); build now warning-free | F\* |
| 5 | High | `oauth.service.ts` `ensureBrand` | A missing brand created "Default Brand" in `organization.findFirst()`, i.e. another tenant | Refuse with a clear error | F |
| 6 | Medium | `oauth.service.ts` `parseState` | Signed Instagram/Google state never expired | 15-minute TTL | F |
| 7 | Medium | `oauth.controller.ts` | Account list/disconnect/rename trusted the JWT's login-time brand without re-checking membership | Always re-verified | F |
| 8 | High | `encryption.service.ts`, `publishing.service.ts` | `PUBLISH_FAILED: Unsupported state or unable to authenticate data` ×19 after the secret changed (Vercel env edited 30 Sep) | `ENCRYPTION_SECRET_PREVIOUS` rotation support; typed error; target fails once, account marked `EXPIRED`, user told to reconnect | F |
| 9 | High | `connection-health.ts`, `cron.controller.ts` | Health "tiktok: down, 3 need reauth": a lapsed 24h access token was treated as dead even with a refresh token | Refreshable tokens count as connected; daily proactive TikTok refresh marks only rejected/unreadable tokens `EXPIRED` | F |
| 10 | High | `publishing.service.ts` | Post with all-terminal targets re-selected every run ("checked 1") and never finalized | Sweep finalizes it | F |
| 11 | High | `app.module.ts`, cron/webhook controllers | Default throttle 10 req/min/IP for every route without an override | 120/min default; strict auth/AI limits kept; secret- and signature-verified routes exempt; constant-time cron secret check | F |
| 12 | Medium | `auth.service.ts`, `jwt.strategy.ts`, migration `20261014110000` | 30-day sessions survived a password reset | `sessionVersion` in the JWT; reset bumps it | F |
| 13 | Medium | `jwt.strategy.ts` | JWT accepted from `?token=` (leaks into logs and Referer); `req.user` carried password and token hashes | Extractor removed; hashes stripped | F |
| 14 | High | `cron.controller.ts`, `oyinca-brain.service.ts`, `learning.service.ts` | `sync_post_metrics` completed 1/7 days, matching Vercel "Task timed out after 60 seconds". 100 snapshots × brands re-upserted daily over a transatlantic link | Record only new snapshots; least-recently-learned first; shared deadline defers the rest | F |
| 15 | Medium | `web/src/lib/backendPort.ts` | A Nest boot failure called `process.exit()`, killing the whole Next instance (reproduced locally) | `abortOnError: false`, so the API returns 500 and pages stay up (verified) | F |
| 16 | Low | `next.config.ts` | No frame, nosniff, referrer or permissions headers; `X-Powered-By` exposed | Added. CSP not shipped: Next 15 dropped a Report-Only CSP declared in `headers()` (verified locally); do it from middleware | F / D |
| 17 | High | QStash / `vercel.json` | `publish_due` ran only at ~12:16 UTC each day; Hobby cron is daily | Configure QStash schedules (see checklist) | D |
| 18 | Medium | `vercel.json` | Functions run in `iad1`, DB in `eu-west-1`; health `SELECT 1` = 353 ms | `"regions": ["dub1"]` (Dublin, next to the DB and closer to Lagos; Hobby allows one region) | F\* |
| 19 | Low | `auth.service.ts` | Register returns 409 for existing emails (account enumeration) | Product trade-off. Left as is | D |
| 20 | Low | `media-proxy.controller.ts` | Buffered whole blobs in memory (up to 500 MB) | Streams with `Readable.fromWeb` | F |
| 21 | Low | `ai.service.ts` | `AiUsageLog` stored raw prompts and completions | New rows keep only call kind, sizes and tokens (all the reports use). The 185 existing rows still hold text; redacting them is a data change left for your decision | F |
| 22 | Medium | `oauth.controller.ts`, `oauth.service.ts` | Instagram/Google state wasn't bound to the browser, so a link could be replayed to connect a victim's account to another workspace | One-time httpOnly nonce cookie, hashed into the signed state and required at callback | F |
| 23 | Low | `schema.prisma`, migration `20261014120000_index_foreign_keys` | 10 foreign keys without covering indexes (advisor) | Additive `CREATE INDEX IF NOT EXISTS`, modeled in the schema | F\* |

## Authentication report

Verified **live against oyinca.com** (no accounts created): wrong credentials → 401 with a generic message; invalid email/short password → 400 with field messages; unknown extra fields (`role`) → 400; bad verification and reset tokens → 400; forgot-password for an unknown email → neutral 201; `/auth/me`, brand routes, admin → 401 unauthenticated; cron with a wrong secret → 401; unsigned Instagram webhook → 401; unsigned billing webhook → 400.

Code review: signup holds the hash in `PendingRegistration` and creates the user, org, brand and subscription in one transaction only on verification; tokens are SHA-256 hashed; the cookie is httpOnly, `secure` in production, `SameSite=Lax`. Fixed: session revocation on reset, query-string tokens, credential material on `req.user`.

**Not tested live:** a real signup → email → verify → login round trip, because it requires a mailbox and creates a production account. Run it once with a test address after deploying.

## Pipeline report

| Stage | Result |
|---|---|
| Upload → `MediaAsset` | Ownership, magic-byte and size checks present; works |
| Dispatch (QStash) | **Was failing in prod**; now diagnosable with an inline fallback (#2) |
| Claim / retries / reservation | Atomic claim, 3-attempt cap, backoff, reservation release on failure: sound, unchanged |
| Analysis / generation | Groq → Gemini fallback, validation-driven failover, 10s timeouts, 50s pipeline deadline: sound |
| Optimization | **Never worked for images**; fixed (#4) |
| Approval → schedule | Post slot reserved once; approve flow unchanged |
| Publish | Claim/idempotency sound; decryption, finalization and token health fixed (#8–#10) |
| Cadence | Daily only until QStash schedules exist (#17) |

## Dashboard report

All 10 mocked-API browser checks pass against a local production build: landing and auth at 21 viewport combinations, calendar, approval queue, media composer, autopilot and analytics, agency and admin, settings and notifications, onboarding, light and dark visual refinement, and motion. Two were updated to the redesigned markup (FAQ accordion, `#login-password`, native scrolling). They were stale tests, not product defects. Landing links all return 200; advertised prices ($0 / $19 / $25 / $79) match `plans.config.ts`.

**Not tested:** authenticated dashboard against real production data (needs a test account).

## Test results

| Check | Baseline | Final |
|---|---|---|
| `npm test` (node:test) | 86/86 | **113/113** (+21 regression tests in `tests/stabilization.test.cjs`, plus 6 existing landing-plan-intent tests now in the suite) |
| API typecheck (`tsconfig.build.json`) / `nest build` | pass / pass | pass / pass |
| Web typecheck / `next build` | pass / pass, sharp warning | pass / **pass, 0 warnings** |
| Browser checks (`tests/e2e/*.cjs`) | 8/10 once env issues were removed (2 stale) | **10/10** |
| Prisma validate | pass | pass |
| Web lint | 210 errors | 210 (pre-existing; not in CI) |
| API lint | 3,787 problems (mostly Prettier) | 3,877 (+90 formatting in touched files; codebase isn't Prettier-formatted) |

## Migration report

| Migration | State |
|---|---|
| `20260921153000_add_welcome_email_sent_at` | Already applied in prod; file restored (checksum-identical) |
| `20261014100000_lock_down_supabase_data_api` | **Applied to prod manually**; idempotent, so `migrate deploy` re-runs and records it |
| `20261014110000_user_session_version` | Pending. Additive `ADD COLUMN IF NOT EXISTS`; `vercel-build` runs `migrate deploy` before building |
| `20261014120000_index_foreign_keys` | Pending. Additive `CREATE INDEX IF NOT EXISTS` on small tables |

## Environment checklist (no values shown)

1. **QStash:** check which region `QSTASH_TOKEN` belongs to in the Upstash console. If it isn't EU, set `QSTASH_URL` (e.g. `https://qstash-us-east-1.upstash.io`). After deploying, the `scheduler_process_media` health row shows the exact rejection reason if dispatch still fails.
2. **QStash schedules** (Production, `Authorization: Bearer <CRON_SECRET>` forwarded): `/api/cron/publish-due` every 5 min; `/api/cron/process-media` every 1–2 min.
3. **`SUPABASE_SERVICE_ROLE_KEY`** and **`SUPABASE_URL`** (optional, server-only): restore instant live activity. Without them the activity stream polls every 4s.
4. **`ENCRYPTION_SECRET_PREVIOUS`:** set this only if you still have the production secret used before 30 Sep. Neither local `.env` secret matches any stored token. Otherwise, reconnect the TikTok account connected on 28 Aug.
5. **Payments:** `STRIPE_*` and/or `PAYSTACK_*` keys plus active `PlanPrice` rows before selling paid plans.
6. After deploying, check in Vercel that functions now run in `dub1` (#18).

## Prioritized remaining work

1. **Blockers:** deploy this branch; QStash region and schedules (1–2); payments (5); reconnect the affected TikTok account and retry its failed posts.
2. **High:** run one real signup/verification round trip and one authenticated dashboard pass on production; confirm the 3 comp subscriptions.
3. **Lower:** CSP from middleware in report-only mode; decide whether to redact the existing `AiUsageLog` text; adopt Prettier in one isolated commit.
