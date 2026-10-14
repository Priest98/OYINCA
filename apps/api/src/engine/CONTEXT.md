# Engine, scheduling, approval, and publishing context

## Purpose and architecture

The Engine turns uploads/events into analyzed drafts, captions, targets, schedules, approvals, and publication attempts. `EngineService` orchestrates; `SchedulingService` selects configured slots; `EngineJobsService` recovers pending media and Drive work; `../queue/PublishingService` performs real platform calls. The `queue` name is legacy: production uses synchronous bounded sweeps triggered through QStash/Vercel cron, not BullMQ or a resident worker.

## Data flow

Media upload/Drive sync → persisted `MediaAsset` → Brain analysis and bounded caption context → `Post` + `PostTarget` → manual approval or entitlement-gated Autopilot → due-post sweep → atomic target claim → platform API → publishing log/event → metrics → Brain learning.

## Invariants

- Default approval mode is manual. Brain confidence may reduce autonomy but never grant it.
- Publishing requires connected capability, entitlement/quota, approval policy, and due status.
- Atomic `PENDING`→`PUBLISHING` claims, unique targets, stale-claim recovery, and provider IDs prevent/reconcile duplicate work.
- TikTok uses creator-completed `video.upload` while `TIKTOK_DIRECT_POST_ENABLED` is false. Only `PUBLISH_COMPLETE` is a publication success; inbox delivery remains `PUBLISHING`/awaiting completion.
- TikTok Direct Post requires creator-confirmed per-post settings stored on the target at approval (see `../oauth/CONTEXT.md`). AutoPilot never supplies them, so auto-approved TikTok targets use the inbox flow even when Direct Post is enabled; other platforms are unaffected.
- Direct Post remains `SELF_ONLY` until the external content-posting audit flag is explicitly enabled.
- Cron routes require `CRON_SECRET`; both GET and POST handlers are intentional for Vercel Cron and QStash.
- Preserve originals while any sibling target is pending/failed or TikTok processing is asynchronous.

## Dangerous changes and tests

The media processing migration dispatches individual registered assets through
QStash with bounded flow control. `processingIntent` excludes staged carousel
files; persisted stages and attempts support recovery. Caption and hashtags now
share one Brain decision request. See `docs/architecture/media-processing-migration.md`
for deployment requirements and the remaining stage-splitting work.

Scheduling, retry, claim, approval, and quota changes can cause duplicate public posts or unauthorized actions. Inspect `tests/production-regressions.test.cjs`, content workflow E2E tests, `vercel.json`, and `../oauth/CONTEXT.md` before changing them.
