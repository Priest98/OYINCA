# Google Drive import: audit and temporary pause — 17 October 2026

## 1. Root cause (verified)

Starting the connection from the live app (oyinca.com → Media → Google Drive → Connect) sends the browser to Google, which refuses before sign-in:

> **Access blocked: Authorization Error — The OAuth client was not found. Error 401: invalid_client**

The `GOOGLE_CLIENT_ID` configured in Vercel names an OAuth client that Google doesn't recognise. Either the client was deleted or recreated in Google Cloud, or the stored value is wrong. No connection can ever complete. Production confirms it, read-only:

| Check | Value |
|---|---|
| Brands with a Drive connection | **0** |
| Drive sync log rows | 0 |
| Media imported from Drive (ever) | 0 |
| Drive connect events | 0 |
| Daily `sync_drive` runs | OK, `checked: 0, ingested: 0` |
| Media uploaded directly (30 days) | 26 |

**Second, independent defect (would surface once the client is fixed).** The "Change Folder" picker needs `NEXT_PUBLIC_GOOGLE_CLIENT_ID` and `NEXT_PUBLIC_GOOGLE_PICKER_API_KEY`, and neither is set in Vercel. Without a picked folder, the callback stores `driveFolderId: 'root'`. With the `drive.file` scope, listing `root` returns only files the app itself created. So sync would most likely import nothing even after a fix. That's inferred from the code; it can't be tested until a valid client exists.

**Also noted:**
- The Media page treated a `localStorage` marker as "connected" even when the server had no connection, which could show a false Connected state.
- `updateGoogleFolder` can store the placeholder token `pending_reconnect`.

**Not verified:** Google Cloud project settings (client existence, redirect URIs, consent-screen status). Owner access is needed; nothing in Google Cloud was touched.

## 2. Affected files and routes

| Layer | Item |
|---|---|
| Web UI | `app/dashboard/media/page.tsx` (`MediaSourceSection`: Connect, Sync Now, Change Folder, Disconnect); `app/dashboard/page.tsx` ("Google Drive: Connected" line); `lib/googleDrivePicker.ts` (Picker) |
| Web copy | `components/landing/Pricing.tsx` (Free plan bullet), `components/landing/faq-items.ts` (FAQ and structured data), `components/onboarding/tourSteps.ts`, `app/layout.tsx` (meta description) |
| Web, unused (already orphaned, untouched) | `components/landing/Features.tsx`, `Integrations.tsx`, `ContentPipelineSection.tsx`, `components/integrations-3.tsx` |
| API routes | `GET /api/oauth/google/connect`, `GET /api/oauth/google/callback`, `GET /api/oauth/google/folders`, `POST /api/oauth/google/select-folder`, `DELETE /api/oauth/google/disconnect`, `POST /api/brands/:id/engine/sync-drive`, `GET|POST /api/cron/sync-drive` (Vercel daily cron) |
| API services | `oauth/oauth.service.ts` (Google OAuth, folders, disconnect, `getConnectedAccounts.googleDrive`), `engine/engine-jobs.service.ts` (sync), `engine/google-drive.service.ts` (googleapis), `storage/storage.service.ts#uploadBuffer` (Drive-only caller), `health/health-engine.service.ts` (autopilot/Drive health row) |
| Database | `AmaiEngineConfig.googleRefreshToken`, `.driveFolderId`; `DriveSyncLog`; `MediaAsset.source = GOOGLE_DRIVE` |
| Env | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (set; the ID is rejected by Google); `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_GOOGLE_PICKER_API_KEY` (not set); `GOOGLE_REDIRECT_URI` (unused by the live flow) |

## 3. Can it be disabled independently? Yes

- **The core pipeline doesn't depend on Drive.** Drive ingestion creates an ordinary `MediaAsset` and calls the same `dispatchMediaProcessing` as a direct upload. Nothing in upload, AI processing, approval, scheduling, TikTok publishing or AutoPilot calls Drive.
- **Contained to one place.** `GoogleDriveService` is used only by `EngineJobsService`'s two Drive sync methods.
- **No users affected.** No brand is connected, so nothing changes for anyone.

## 4. Changes made

A flag, default **off**, on each side:
- **API:** `GOOGLE_DRIVE_ENABLED`, read by `apps/api/src/engine/google-drive-flag.ts`.
- **Web:** `NEXT_PUBLIC_GOOGLE_DRIVE_ENABLED`, read by `apps/web/src/lib/featureFlags.ts`.

With the flags off:
- **Media page:** the Drive card is not rendered. A small dismissible notice shows only when the API sends someone back with a message, for example from an old Connect link. A stale `amai_connected_google` browser marker is cleared. Direct upload is unchanged.
- **Home:** the "Google Drive: Connected" line is hidden.
- **Copy:** pricing drops "Google Drive folder sync", and the FAQ and tour describe phone/computer upload only. The meta description no longer claims Drive sourcing.
- **Connect / callback:** redirect to `/dashboard/media` with "Google Drive import is paused for now. Upload photos and videos from your phone or computer instead." They never reach Google and can't store a connection.
- **Folders / select-folder:** respond 503 with the same message.
- **Disconnect:** still works, so any stored connection can be removed.
- **Scheduled and manual sync:** return `{ checked: 0, ingested: 0, paused: true }` immediately, with no database scan and no Google call. The daily Vercel cron keeps running and records a clean OK.
- **Kept as-is:**
  - all integration code;
  - all routes;
  - the database schema and data;
  - the OAuth grants;
  - the environment variables;
  - the `vercel.json` cron.

**No production deploy or configuration change was made.**

## 5. Tests actually run (local, 17 Oct)

| Check | Result |
|---|---|
| `npm test` (unit/regression, includes 8 new `google-drive-paused` tests) | **194/194 pass** (was 186) |
| API / web type check | pass / pass |
| Prisma schema | valid, no schema change |
| `nest build` / `next build` | pass / pass |
| Web lint | 208, unchanged (one new warning was fixed) |
| New browser check `drive-paused-check` (1440 light, 390 dark) | pass: no Drive UI; upload present; paused notice; marker cleared; no Drive API calls; no console errors; no overflow; landing has no Drive claims |
| `onboarding-check` (direct upload start) | pass |
| `media-recovery-check` (upload, processing, retry states) | pass |
| `content-workflow-check` (approval, calendar, scheduling) | pass |
| `tiktok-direct-post-check` (Direct Post settings, approve, batch) | pass |
| `autopilot-analytics-check` | pass |
| `failed-posts-check`, `notification-island-check`, `dashboard-refinement-check`, `settings-notifications-check`, `final-surfaces-check`, `quick-check` | pass |
| `design-tour` (60 screens, mobile and desktop, light and dark) | completed, 60/60 |

Server-side upload validation, storage, AI processing, quotas and publishing are covered by the unit suite. No live production upload or publish was performed for this change.

## 6. Remaining risks and configuration

- No env change is required to keep Drive paused (the flags default off).
- To re-enable: fix the Google OAuth client, set the Picker variables, and set both flags to `true`.
- The four orphaned landing components still mention Drive but aren't rendered anywhere.

## 7. Recommendation: defer the repair until after launch

- **No one is using it.** Zero brands have ever connected Drive; all 26 recent uploads came straight from devices.
- **The fix is more than a credential.**
  - Recreate or repair the OAuth client and its redirect URI (`https://oyinca.com/api/oauth/google/callback`).
  - Add the Picker API key.
  - Make folder choice mandatory instead of defaulting to `root`.
  - Remove the localStorage "connected" fallback.
  - Get Google's OAuth consent screen verified for public users.
  - Then do a real end-to-end import test.
- **It competes with launch blockers:** payments, preview isolation, the migration baseline, and TikTok's audit.

The paused state is fully reversible with two flags, so nothing has to be rebuilt later.
