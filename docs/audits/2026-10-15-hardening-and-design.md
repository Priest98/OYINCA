# Oyinca hardening and product design pass — 15 October 2026

Builds on `docs/audits/2026-10-14` (`2026-10-stabilization.md`). That audit's architecture map, auth report and database lockdown still stand and are not repeated here.

## What was verified in production first (read-only)

| Check | Result |
|---|---|
| Publishing cadence (`scheduler_publish_due`) | Every 5 min with no gap since 00:00 UTC 15 Oct. The once-a-day issue (#17 of the 14 Oct audit) is resolved. |
| Media dispatch cadence (`scheduler_process_media`) | Every 15 min, no failures in 24 h. |
| Stuck work | 0 posts PUBLISHING > 2 h, 0 overdue SCHEDULED, 0 active posts without targets, 0 stale PROCESSING/PENDING media. |
| Data consistency | **9 MediaAssets SCHEDULED behind FAILED posts** (bug 1 below). |
| Database load | App queries average < 1 ms (Post list 0.5 ms mean). Top consumers are Supabase Realtime WAL polling and dashboard introspection, not Oyinca code. |
| Configuration | All required variables present in Production (names only checked). |

## Risk register and changes

| # | Sev | Verified root cause | Fix | Test |
|---|---|---|---|---|
| 1 | High | Failure paths for "no connected account" and "disconnected after send" set the post FAILED but never touched media; finalisation updated one asset only, so carousels kept SCHEDULED images. 9 rows in prod. | `markPostMediaFailed` for every asset of a failed post; retry puts media back to SCHEDULED | `media-status-sync`, `disconnect-resend` |
| 2 | High | `approvePost` reserved the monthly post credit, then moved the post unconditionally: a double-click or retried request took two credits and could run Publish Now twice. | Conditional `NEEDS_APPROVAL→SCHEDULED`; loser refunded via `releasePostSlot` and stops before publishing | `approve-race` |
| 3 | High | A target reclaimed from a dead run with no provider id was re-sent (possible duplicate public post); platform calls had no timeout, so hung requests outlived the function. | Outcome-unknown is terminal ("check before retrying"); publishing calls (`media_publish`, TikTok upload/photo init) time out into outcome-unknown; TikTok targets with a publish id go to status reconciliation; read-only calls get bounded timeouts | `publish-outcome-unknown` |
| 4 | High | CI only ran on `main`/`master` and only Playwright; production deploys from a feature branch. | `.github/workflows/ci.yml`: Prisma validate, regression suite, API and web type checks on every push/PR | runs in CI |
| 5 | Medium | OAuth, metrics and Paystack calls had no timeout. | `timedFetch` (15 s) | type check |
| 6 | Medium | Missing configuration surfaced only when a feature failed. | `checkConfiguration` (names only) at boot and as a `configuration` health row | `env-check` |
| 7 | High (UX) | No screen listed failed posts and nothing called `POST /posts/:id/retry`; the new outcome-unknown message pointed at a missing control. | `FailedPosts` panel (reason + Retry, last 14 days) on Home and Published; posts list returns the latest failure reason | browser tour |
| 8 | Medium (UX) | Media card labelled any file-less asset "PUBLISHED", including failed uploads. | "Live on your account" only for PUBLISHED, otherwise "No preview" | browser tour |
| 9 | Medium (UX) | Approval mode and brand persona were editable in two places with different names and option lists (both write the same fields). | Autopilot is the single home; Settings shows a summary and link | browser tour |
| 10 | Low (UX) | "AI Comment Replies" tab: replies only arrive from Instagram webhooks (off in V1) and approving does not send them. | Hidden behind `INSTAGRAM_ENABLED` | browser tour |
| 11 | Low (a11y) | Framer Motion animations ignored `prefers-reduced-motion`. | `MotionConfig reducedMotion="user"` around the dashboard | — |

### Design system changes

Sentence-case labels everywhere (`text-overline` redefined, sidebar groups, auth divider); `platformLabel`/`platformName` instead of raw enums; token-based `.choice-active`; motion tokens extended and mirrored in `lib/motion.ts`; emoji removed from persona choices; Home shows thumbnails, platform and planned time for previews and an "Up next" card; Create puts upload first and Drive import second; empty "Content balance" panel no longer renders. See `docs/design/OYINCA-DESIGN.md`.

## Test results

| Check | Before | After |
|---|---|---|
| `npm test` | 163/163 | **175/175** (+12 regression tests) |
| API / web type check | pass / pass | pass / pass |
| `next build` | pass | pass, 0 warnings |
| First-load JS (shared / Home / Media) | 102 / — / 201 kB | 102 / 164 / 201 kB |
| Browser regression checks (7 existing) | — | **7/7 pass** (incl. TikTok Direct Post compliance) |
| Design tour (15 routes × 1440/390 × light/dark) | — | 60/60: no horizontal overflow, no console errors |

## Remaining risks and decisions for the owner

1. **Preview deployments use the production database** (`DATABASE_URL`/`DIRECT_URL` target Preview and Production). Preview builds run `migrate deploy` and read/write live data. Recommend a separate preview database or Supabase branch.
2. **9 media rows still SCHEDULED** behind failed posts. The fix prevents new ones; correcting the existing rows is a production data change awaiting approval.
3. Not measured: authenticated production API latency (needs a test account), real signup → verification round trip.
4. Payments are still not configured (no provider keys / active `PlanPrice` rows), as in the 14 Oct audit.
5. Lint is not in CI (210 pre-existing web lint errors; adopting it needs a separate cleanup).

## Production-readiness checklist

- [x] Publishing cadence every 5 min; media every 15 min
- [x] Duplicate-publish protection: atomic claims, conditional approval, outcome-unknown never auto-resent
- [x] Failed posts visible with reason and safe retry
- [x] CI on every push (tests + type checks)
- [x] Configuration check in health
- [ ] Separate preview database
- [ ] Payments configured
- [ ] One live signup/verify round trip and an authenticated dashboard pass

## Recovery and rollback

- **Bad deploy:** in Vercel, promote the previous Production deployment (instant; no rebuild). Code changes in this pass include no database migration, so rolling back needs no data step.
- **Publishing incident:** check `HealthCheckResult` (`scheduler_publish_due`, `configuration`) and `EngineEvent` `PUBLISH_FAILED` rows. Outcome-unknown failures are deliberate: confirm on the platform before pressing Retry.
- **Stuck media:** the 15-minute recovery sweep and the browser `?mode=auto` resume handle transient AI failures; permanent ones show "Retry" in the Media library.
- **Secrets:** rotating `ENCRYPTION_SECRET` requires `ENCRYPTION_SECRET_PREVIOUS` (see 14 Oct audit) or every connection must reconnect.
