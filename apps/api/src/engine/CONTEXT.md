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
- TikTok Direct Post requires creator-confirmed per-post settings stored on the target at approval (see `../oauth/CONTEXT.md`). AutoPilot never auto-schedules a post that targets TikTok (`autopilot-policy.ts`): it lands in `NEEDS_APPROVAL` with the AI-chosen slot, and the creator's one-tap Approve keeps that slot and stores the settings. Other platforms keep fully automatic scheduling. Targets that still reach publishing without settings (API callers) use the inbox flow.
- Direct Post remains `SELF_ONLY` until the external content-posting audit flag is explicitly enabled.
- Cron routes require `CRON_SECRET`; both GET and POST handlers are intentional for Vercel Cron and QStash.
- Preserve originals while any sibling target is pending/failed or TikTok processing is asynchronous.
- When every target has published, all stored files for the post's media are freed: the original and every optimized copy and thumbnail (`media/stored-files.ts`), and the optimized rows are removed. A TikTok target only reaches PUBLISHED after PUBLISH_COMPLETE, so TikTok posts are freed too. Deleting an asset frees the same set. Storage usage counts only assets whose file is still stored (`blobUrl` not null).
- Media failures are classified (`media/media-failure.ts`, `ai-layer/util/classify-ai-error.ts`). Transient causes (provider overload, rate limit, timeout, unusable output) back off 2 then 10 minutes, up to three attempts; credential, quota, model, unsupported-media and configuration causes do not retry automatically. `MediaAsset.lastErrorMessage` stores the user message plus a credential-free provider reference, so failures stay diagnosable beyond the one-hour log retention.
- Automatic retries also resume from the browser (`POST …/process?mode=auto`, from the upload list and Media Library) so recovery does not depend on the queue or schedules being available. The server checks due time, attempt limit, tenant and link state and never resets attempts; an explicit person's retry (no mode) does reset them.
- A failed post can be retried (`POST …/posts/:id/retry`) or deleted (`DELETE …/posts/:id`, `EngineService.deleteFailedPost`). Delete accepts only FAILED posts with no target that published or is publishing. It checks and deletes in one transaction, guarded on status so a concurrent retry wins. Targets and logs cascade; the media stays in the library, unlinked, marked failed with no automatic resume, so the creator can prepare it again.

## Dangerous changes and tests

The media processing migration dispatches individual registered assets through
QStash with bounded flow control. `processingIntent` excludes staged carousel
files; persisted stages and attempts support recovery. Caption and hashtags now
share one Brain decision request. See `docs/architecture/media-processing-migration.md`
for deployment requirements and the remaining stage-splitting work.

Scheduling, retry, claim, approval, and quota changes can cause duplicate public posts or unauthorized actions. Inspect `tests/production-regressions.test.cjs`, content workflow E2E tests, `vercel.json`, and `../oauth/CONTEXT.md` before changing them.

- Outcome-unknown is terminal, never a blind retry. Any fetch error, 5xx or unparseable reply from a call that makes a post live (`publishingFetch`: Instagram `media_publish`, TikTok upload and photo init) fails the target with `unresolvedAt` set. A TikTok target that already has a publish id goes to status reconciliation instead. Read-only/preparation calls use `boundedFetch` timeouts and retry normally.
- `PostTarget.submittedAt` is written (fenced) immediately before the live-making call. A target reclaimed from a stale claim is outcome-unknown only if the previous holder had set `submittedAt`; otherwise it is simply retried.
- Fencing: `claimedAt` is the claim token. Every write a publish attempt makes after claiming (`providerPostId`, `submittedAt`, success, failure/release) is a conditional `updateMany` on `{id, status: PUBLISHING, claimedAt: <own claim>}`. A zero-row result raises `ClaimLostError` and the attempt stops without calling the platform again or writing anything. Never add an unfenced target write inside `publishOne`.
- `POST …/posts/:id/retry` refuses with 409 `PUBLISH_OUTCOME_UNRESOLVED` while a FAILED target has `unresolvedAt`, unless the body has `confirmNotPublished: true` (the creator checked TikTok). The dashboard shows the "Is this post already on TikTok?" check. Do not add a path that resets such targets without that confirmation.
- Only a `TikTokApiError` with HTTP 401 or a known auth code counts as an expired TikTok token; text matching on messages is not used (a `log_id` containing "401" once misrouted a live post).
- The due sweep queries due `SCHEDULED` posts (oldest first) separately from stale `PUBLISHING` posts so stuck rows cannot starve new ones, and one bad post is logged and skipped, not allowed to abort the pass. TikTok inbox (`MEDIA_UPLOAD`) targets are checked in the 5-minute status pass after Direct Posts (same per-pass budget): PUBLISH_COMPLETE marks them published; still in the inbox 7 days after sending, they close as FAILED with `unresolvedAt`, so Retry asks "Is this already on TikTok?" first (the creator may still post it). The Scheduled page lists in-flight posts under "Sent to TikTok, not live yet"; `getPosts(status=PUBLISHING)` exposes `awaitingCreator` (inbox delivery) per target and never the provider id.
- Backlog continuation (audit F11): a pass picks up at most 50 due posts and stops starting attempts at 45 s. When work is left and the pass published at least one post it returns `moreWork` (failures are not progress), and the scheduled `/cron/publish-due` run queues one immediate follow-up pass through QStash (`dispatchPublishContinuation`, parallelism 1, no retries). Dashboard-triggered passes never continue. The 5-minute schedule remains the backstop. A target released after a failed attempt is skipped by passes for `RETRY_GAP_MS` (4 min), so continuations can't burn its 3 attempts during an outage; a user's Retry is not delayed.
- Publish correlation (`common/publish-trace.ts`): each publish pass has a `pass=` id and each claimed attempt an `attempt=` id (target id + claim token). Every PublishingService log line carries them, the attempt id is stored in the success `PublishingLog`, and the failure alert includes them, so one log search shows the whole attempt. Log through `this.logger` (a `TracedLogger`) to keep them.
- Every `PUBLISH_FAILED` engine event raises one real-time Telegram alert (`health/publish-failure-alerts.listener.ts`, best effort, ids and reason only).
- TikTok photos are always sent as Oyinca's optimized JPEG/WebP copy; if none exists one is made at publish time, and a photo that can't be converted fails before TikTok is called.
- A failed post's media leaves `SCHEDULED` (`markPostMediaFailed`); a retry puts it back. Approval moves `NEEDS_APPROVAL`→`SCHEDULED` conditionally and refunds the post credit when another request won.
- Autopilot authority is re-checked where it is consumed: the `publishOne` claim, under the Post row lock, re-runs `decideAutopilot` for a SCHEDULED post with `approvedAt` null (live engine state, approval mode, plan and the post's target platforms). If it no longer holds, the post goes to NEEDS_APPROVAL and is not sent. `setState(PAUSED)` and `setApprovalMode(MANUAL)` also return such posts to the queue. `decideAutopilot` refuses when there is no connected account, so autopilot never decides for accounts connected later. Posts a person approved keep their slot.
- Target healing (`healTargetlessPost`) attaches today's connected accounts only to posts a person approved; a never-approved post with no targets goes to NEEDS_APPROVAL.
- Unauthenticated auth emails (verify, resend, reset) are budgeted per recipient in `AuthEmailSend` (5 per address per hour, checked before any token rotation). Email DTO fields accept only plain `local@domain` addresses, and `EmailService` refuses any recipient its mail library would parse differently.
- A post with no targets is only given the brand's connected accounts if it was never delivered. A post that was in flight (PUBLISHING) or that TikTok already accepted, and whose targets were deleted by disconnecting its account, is failed with a clear reason and never re-sent (`PublishingService.healTargetlessPost`).
