# Hardening pass — 3 Nov 2026

Builds on `2026-10-16-production-reliability-audit.md` (F1–F14) and `2026-10-20-resilience-audit.md`. Their findings were re-checked against production, not repeated. Everything below is from evidence gathered on 3 Nov 2026: the CI history, Supabase advisors and `pg_stat_statements`, production data queries, Vercel runtime errors and `[PERF]` logs, and local browser measurements.

## 1. Baseline

| Check | Result |
|---|---|
| Regression suite (local) | 437/437 passing before, 444/444 after |
| API + web type check | pass |
| Web lint | **1 error** (introduced by the admin release the same day), 72 warnings |
| CI on GitHub | **failing on every commit for weeks** (see H1) |
| Production build (`next build --webpack`) | pass |
| Production runtime errors, 7 days | 2 groups: preview boot failures (52, see H3) and one TLS reset |
| Database size | 29 MB; app queries average < 1 ms (`pg_stat_statements`) |

## 2. Risk register

Severity: P1 hides or causes production failures; P2 degrades reliability or cost; P3 hygiene.

| ID | Sev | Finding (verified) | Evidence | Status |
|---|---|---|---|---|
| H1 | P1 | CI never built `@marketing-os/oyinca-skills` / `shared-types`, so two suites failed to load and **every CI run failed**. Real regressions were invisible. | CI logs: `Cannot find module …/oyinca-skills/dist/index.js` in `oyinca-skills.test.cjs`, `security-run1.test.cjs` | **Fixed** — build step before tests |
| H2 | P1 | Lint error in the admin customer page (`Date.now()` in render) would fail CI once H1 was fixed | `eslint --quiet` | **Fixed** |
| H3 | P2 | Preview deployments have no production secrets (correct, F2), but every API request on a preview logged a FATAL boot error: 52 errors from 14 visitors in 2 days, burying real incidents | Vercel runtime errors | **Fixed** — 503 `PREVIEW_NO_BACKEND`, one warning per instance |
| H4 | P2 | Health snapshot read the whole `HealthCheckResult` history on every System Health load and daily report (Prisma `distinct` runs in memory). 15,101 rows since Aug, 118 ms mean and growing; no retention | `pg_stat_statements`, row count | **Fixed** — 7-day window; rows older than 30 days pruned each run |
| H5 | P2 | One Calendar view started **four** background publish passes for the same brand (one per status list) | browser measurement: 4 `/posts` requests; `getPosts` fires a pass each | **Fixed** — one pass per brand per 30 s per instance |
| H6 | P2 | Admin Overview/Operations counted assets of *rejected* posts as failed uploads (14 false failures) | production query: 14 `FAILED` assets with `Rejected/cancelled.` and a linked post | **Fixed** — upload failures require no linked post |
| H7 | P3 | `audit_log_append_only()` had a mutable `search_path` | Supabase security advisor 0011 | **Fixed** — migration pins `search_path = ''` |
| H8 | P3 | TikTok inbox uploads stay "Publishing" for up to 7 days while the creator finishes in TikTok (1 post since 29 Oct) | production query | Open — product decision (F7) |
| H9 | P3 | 39 expired `OAuthTransaction` rows, 67 expired `ThrottleCounter` rows | production query | Open — negligible size; throttle rows are reused per key |
| H10 | P3 | Preview still receives some third-party keys (Groq, Gemini, SMTP, Telegram, Meta, Google, OpenAI) though its backend can't boot | Vercel env targets | Open — owner action: remove from Preview |
| H11 | P3 | 34 unused indexes (advisor) | Supabase performance advisor | Open — low traffic; most are covering indexes for FKs and admin filters. Revisit with real load before dropping |
| H12 | P3 | QStash signatures not verified; Bearer secret only (was F12) | `cron.controller.ts` | Open — acceptable over TLS with a rotated secret |

Checked and **not** a problem (production data, 3 Nov):
- 0 pending posts without media; 0 assets attached to more than one live post (no duplicate posts).
- 0 stale publish claims; 0 overdue scheduled posts; 0 published targets without a TikTok id.
- 0 uploads stuck in processing; 0 uploads pending over an hour; 0 AI quota reservations left unreleased.
- The two failed uploads from week 3 (d17, d18) failed on a provider daily quota, which correctly does not auto-retry (`nextAutomaticAttempt` returns null for non-retryable causes). Multi-key failover shipped since; a manual retry is expected to succeed.
- Production secrets (database, JWT, encryption, cron, TikTok secret, blob token) are production-only (F2 resolved by the owner).

## 3. Measurements

**API (Vercel `[PERF]` logs, production, warm):**
- `/api/marketing/early-access/availability`: 14–21 ms.
- `/api/billing/plans`: 19–81 ms.
- `/api/health`: 4–6 ms.
- Publish pass (`/api/cron/publish-due`): 354–695 ms.

**Cold start:** backend boot 1.5–2.5 s (`backend-boot coldStart:true`). This is the dominant latency for the first request after idle on the Hobby plan, not database or code.

**Database:** app queries average 0.2–5 ms. The heaviest database load is Supabase Realtime's WAL polling (461k calls) for the `EngineEvent` publication that drives the live activity feed. That is expected.

**Browser (local production build, 390 px, mocked API):**

| Page | First paint | JS | API calls |
|---|---|---|---|
| `/` (warm) | 180–270 ms | 294 KB | 1 |
| `/dashboard` | 512 ms | 151 KB | 10 |
| `/dashboard/approval-queue` | 512 ms | 495 KB | 9 |
| `/dashboard/calendar` | 472 ms | 617 KB | 12 |
| `/dashboard/media` | 464 ms | 345 KB | 7 |

Remote authenticated latency under load is **not measured**: it needs a test account and load generation against production.

## 4. Changes

- `.github/workflows/ci.yml`: build workspace packages before tests.
- `apps/web/src/app/dashboard/admin/customers/[id]/page.tsx`: lint fix.
- `apps/web/src/app/api/[...path]/route.ts`: preview 503.
- `apps/api/src/health/health-engine.service.ts`: snapshot window, retention.
- `apps/api/src/posts/posts.service.ts`: per-brand publish-pass debounce.
- `apps/api/src/admin/admin.service.ts`, `apps/api/src/admin-ops/operations.service.ts`: failure counts.
- `apps/api/prisma/migrations/20261103130000_audit_fn_search_path`.
- Tests: `tests/hardening-2026-11.test.cjs` (7).

## 5. Deploying and rolling back

**How production deploys work today.** A push to `codex/product-experience-audit` builds a **preview**. Previews skip migrations (`scripts/migrate-deploy.cjs`: `VERCEL_ENV=preview`). Production is a redeploy of that preview with target `production`. The redeploy runs `prisma migrate deploy` against the production database before the build.

**Release steps.**
1. Push; wait for CI green and the preview build `READY`.
2. Redeploy that preview to production (Vercel → Redeploy → Production, or the API with `deploymentId` and `target: production`). Do **not** "Promote" a preview: promoting skips the build, so migrations would not run.
3. Verify:
   - `_prisma_migrations` has the new migration finished;
   - `get_runtime_errors` for the last 15 minutes is clean;
   - `/api/marketing/early-access/availability` returns 200.

**Rollback.**
- **Code:** Vercel → Deployments → previous production → "Instant Rollback". Every migration here is additive (new columns, tables, triggers), so older code keeps working against the newer schema.
- **A bad migration:** never edit an applied migration. Add a new forward migration that reverses it, after a backup check.
- **Feature-level:** Admin → Controls switches turn off sign-ups, purchases, publishing, AutoPilot or AI processing without a deploy.

**Data recovery.** The Free Supabase plan has no point-in-time restore (F5). Before any destructive data change, export the affected rows first.

## 6. Production-readiness checklist

- [x] CI runs tests, both type checks and lint on every push, and passes.
- [x] Production secrets are absent from Preview (database, JWT, encryption, cron, TikTok, blob).
- [x] Publishing: atomic claims, outcome-unknown state, no blind re-send (tests in `publish-outcome-unknown`, `resilience-audit`).
- [x] AI pipeline: atomic claim, bounded retries, non-retryable causes stop, quota released on failure (`media-pipeline-reliability`).
- [x] Admin: audited actions, append-only audit log, server-enforced kill switches.
- [x] Migrations run only on production builds.
- [ ] Remove third-party keys from Preview (H10).
- [ ] Point-in-time recovery (Supabase Pro) before onboarding paying customers (F5).
- [ ] A real checkout → webhook → subscription verification once payments are configured (F4).
- [ ] Authenticated load test against production with a test account.

## 7. Not verified

- Behaviour under concurrent load in production.
- A forced production boot failure (H3 now distinguishes preview from production, but production's error path wasn't triggered).
- Backup restore (not available on Free).
