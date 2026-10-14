# Media processing migration

## Implemented locally

Registration persists the asset before publishing a QStash message addressed to
`POST /api/cron/process-media/:assetId`. The worker validates the cron secret,
derives brand ownership from the asset, and uses the Engine's atomic claim.
QStash flow control limits generation to three concurrent deliveries and thirty
starts per minute (optimization: two concurrent), keyed `oyinca-<kind>-v2`. The recovery endpoint dispatches up to twenty eligible records;
it does not run twenty AI pipelines inside one function.

`processingIntent` separates single uploads from staged carousel files.
`processingStage`, `processingAttempts`, and `processingNextAttemptAt` persist
progress and retry eligibility. Automatic recovery stops after three attempts.
Existing pending records migrate to STAGED because their original intent is
unknown. A user can explicitly retry an existing single upload.

The Brain generates caption and hashtags in one structured response, validates
the output, and evaluates policy deterministically. Analysis fingerprints no
longer depend on mutable processing timestamps. Post creation checks ownership
and writes the media link in the same transaction as the post and its targets.
The browser polls durable status when SSE delivery is missed.

Optimization has a separate authenticated QStash endpoint and status field.
Direct uploads and Drive imports dispatch it independently from approval
generation, and the recovery sweep republishes missed or stale optimization
jobs. The original media remains the publishing fallback.

AI quota reservations are stored on the claimed asset with their billing
period. Reservation and usage increment commit together; failed or interrupted
attempts release the reservation idempotently, while successful post creation
clears the reservation marker and retains the consumed usage.

## Deployment requirements and remaining work

- Apply `20261001120000_media_processing_state`, then
  `20261004120000_media_ai_reservation`, before deploying this code.
- Configure QSTASH_TOKEN, CRON_SECRET, and the public APP_URL. QStash tokens are
  region-specific: set QSTASH_URL (for example `https://qstash-us-east-1.upstash.io`)
  when the token is not from the EU default region. When dispatch fails, manual
  retries and the recovery sweep run the bounded pipeline inline, and the
  scheduler health row reports DEGRADED with the QStash rejection reason.
- Configure a QStash schedule calling `/api/cron/process-media` every minute
  with the forwarded cron secret. The daily Vercel cron remains a backstop;
  this change does not prove or create a live schedule.
- Native Gemini video understanding currently supports at most 14 MiB. The
  upload token, server registration, multipart upload, and Drive import paths
  all enforce that same limit before a processing job is created.
- The generation worker still has the existing 50-second pipeline deadline.
  Separate persisted analysis/generation stages into individual deliveries
  before describing the entire stage-resumable architecture as complete.
- Validate real QStash redelivery, provider cancellation, and reservation
  reconciliation against a staging database before production rollout.

No production migration, schedule change, or deployment was performed during
this implementation.

## Pipeline speed (October 2026)

Measured on production uploads before the change, most of the 17–32 s from
claim to Approval Queue was sequential database round trips across regions
(functions in iad1, database in eu-west-1), not AI time (one Groq call, about
4–5 s). Changes: functions moved to dub1; the slot search reads the calendar in
three queries instead of up to hundreds and its diversity rule now skips at
most one candidate (it previously rejected every slot when the newest post
shared the category, scanning 120 days and falling back to now+1h); independent
reads run in parallel; Brain tenant lookups are memoized; audit-only Brain
events no longer block the pipeline; upload progress polls only tracked asset
ids and re-requests a never-started job once after 30 s. Every run logs a
`media_pipeline_timing` line with per-stage milliseconds.

## Reliability fixes (14 October 2026)

Production evidence: every video upload failed with "Video understanding is temporarily unavailable" while images succeeded. The provider log for a live retry showed `gemini-flash-latest` returning **503 UNAVAILABLE ("This model is currently experiencing high demand")**. Images are analyzed by Groq vision, so only videos, which go to Gemini alone, were affected. The same request showed QStash returning **429 "daily ratelimit 1000 exceeded"**, so queue dispatch and every QStash schedule were down for the rest of the UTC day. Two uploads from 12:38 UTC never started and were re-uploaded by the user.

Changes:

- Gemini adapter: up to three calls per request within the caller's deadline, exponential backoff with jitter, alternating to `GEMINI_FALLBACK_MODEL` (default `gemini-flash-lite-latest`, skipped automatically if the key gets 404) on 5xx/429-rate/404. Quota, credential and invalid-input errors are not retried. Errors keep HTTP status and API status code; empty output reports `finishReason`. `GEMINI_MODEL` overrides the primary model. Output cap floor of 2048 tokens (`GEMINI_MIN_OUTPUT_TOKENS`) because thinking tokens count against it.
- Gateway: optional `failures` sink with classified, sanitized provider failures; logs include the category.
- Media pipeline: classified failure policy and stored reference (see `apps/api/src/engine/CONTEXT.md`).
- Browser-driven resume of due automatic retries and never-started uploads (`?mode=auto`), bounded by server checks.
- Upload validation now matches the pipeline: videos MP4/MOV/WebM up to 14 MB (the server already enforced 14 MB); MKV is no longer accepted because neither the video AI nor TikTok can use it.

Not changed: plan limits, AI reservation accounting (one reservation per attempt, released on failure), approval policy, schema.
