# Social integrations and TikTok context

## Purpose

This subsystem owns OAuth transactions, encrypted social credentials, refresh, connection health, account capability reporting, disconnect, and TikTok-native sign-in. `PublishingService` consumes mounted accounts; OAuth does not publish content.

## Platform mounting model

A `SocialAccount` with `CONNECTED` status and valid granted scopes is a mounted platform capability. `tiktok-capabilities.ts` derives authentication, upload, direct-post, and public-post capabilities; it does not assume all TikTok accounts or app review states support every operation. Disconnecting unmounts execution capability while preserving brand memory.

## Security invariants

- OAuth state is random, hashed, expiring, and single-use.
- Every OAuth round trip (Google, Instagram, TikTok login and connect) is bound to the browser that started it: the start route sets the httpOnly `oy_oauth_nonce` cookie and the callback compares its hash (TikTok: `OAuthTransaction.nonceHash`) before consuming the state or exchanging the code. A missing or different cookie fails closed. Never add an OAuth callback without this check. One exception, for TikTok *connect* (LINK) only: TikTok's own app often returns the callback in another browser, so a LINK callback without the right nonce is not consumed but sent to `/auth/tiktok/finish`, which posts code + state to `POST oauth/tiktok/finish` (JwtAuthGuard, SameOriginJsonGuard, throttled). There the signed-in account must be the one that started the request (`OAuthTransaction.userId`); a different account is refused. Sign-in (LOGIN) always needs the nonce.
- The native app (Android/iOS shell in `mobile/`) never runs a provider page inside its WebView. Sign-in and connect run in the phone's browser and return through `oyinca://auth/callback` (`app-handoff.service.ts`): the app sends a PKCE challenge (`?app=` on `tiktok/login`, or in the body of `POST app/connect-ticket`), the callback answers with a single-use 2-minute code bound to it, and the WebView redeems code + verifier at `POST app/exchange` for the normal httpOnly session cookie. Handoff rows reuse `OAuthTransaction` (providers `APP_HANDOFF`, `APP_TICKET`). The system-browser leg keeps the `oy_oauth_nonce` binding; never put a session token or verifier in a deep link.
- Tokens are encrypted with `EncryptionService`, never returned to browser code or model context.
- Login intent requests identity scope only; connection intent requests product scopes.
- Validate callback state and webhook signatures. Refresh before expiry and fail closed when required scope is absent.
- `TIKTOK_DIRECT_POST_ENABLED` is an external approval gate and defaults closed. When false, `video.upload` sends content to TikTok for creator completion; `SEND_TO_USER_INBOX` is not publication success.
- `TIKTOK_CONTENT_AUDITED` controls public visibility only after Direct Post is enabled; it is also an external approval fact. While false, only `SELF_ONLY` is accepted.

## Connection health

`connection-health.ts` derives health on read. With a refresh token, the short-lived access token (TikTok: 24 hours) is renewed automatically, so its expiry is never shown as a warning. Warnings come only from the refresh-token expiry that TikTok reports (`refresh_expires_in`, stored as `metadata.refreshExpiresAt` on connect and every refresh) or from a rejected refresh (row marked `EXPIRED`). Without a refresh token, the access-token expiry is what the user must act on.

## TikTok Direct Post settings

`tiktok-post-settings.ts` is the single owner of TikTok's Direct Post UX rules (pure functions). Flow:

1. The Approval Queue (and calendar review dialog) renders `components/tiktok/TikTokPostSettings.tsx`, which calls `GET /oauth/tiktok/:accountId/creator-info` (account access re-verified) on every render, cached 60s per account in the browser. Choices are one-tap chips and always start empty (no privacy, every toggle off). "Same as last time" re-applies the creator's last approved privacy and interaction choices (never disclosure or the AI label) only when tapped; it lives in the browser's localStorage per account. "Approve all" (`TikTokBatchSettings`) collects one set of choices for several selected posts in a dialog that previews each post, then calls `/posts/:id/approve` once per post with that post's own settings (adjusted to photo/video), so the server validates every post exactly as for a single approval.
2. The creator chooses visibility (no default, only from `privacy_level_options`), interactions (off by default, unavailable when disabled in TikTok; photos: comments only), commercial disclosure (Your brand / Branded content; branded content cannot be private), optional AI-generated label (video) or recommended music (photo), and sees the music / branded-content declaration.
3. `EngineService.approvePost` re-fetches creator info server-side, validates with `validateTikTokPostSettings`, and stores the result in `PostTarget.platformSpecificMetadata.tiktok`. A refusal leaves the post in `NEEDS_APPROVAL`.
4. `PublishingService` uses Direct Post only when the gate is open **and** a target has stored settings. It re-checks creator info before posting and builds `post_info` with `buildTikTokPostInfo`; it never invents privacy, interaction, or disclosure values. A withdrawn privacy option fails terminally with a reason.
5. AutoPilot never sends a TikTok post unapproved; it routes it to the Approval Queue (see `../engine/CONTEXT.md`). Targets without stored settings — API callers that omit them, or posts whose caption changed after confirmation (`editPost` clears them) — use the inbox (`MEDIA_UPLOAD`) flow, where the creator finishes in TikTok.

The publish id is persisted as soon as TikTok accepts init; a reclaimed stale claim with a publish id is reconciled by status rather than re-initiated. Direct Post jobs are polled at the end of each publish pass (`reconcileTikTokDirectPosts`, 20 per pass); inbox jobs stay on the daily metrics sync. Both use `PublishingService.applyTikTokPublishStatus`.

Scopes: all six connect scopes are in use — `user.info.basic`/`user.info.profile` (identity, creator display), `user.info.stats` (account stats), `video.list` (recent videos and metrics matching), `video.upload` (inbox flow), `video.publish` (Direct Post).

## Entry points and tests

Start with `oauth.controller.ts`, `oauth.service.ts`, `app-handoff.service.ts` (native app handoff, `tests/native-app-handoff.test.cjs`), `connection-health.ts`, `tiktok-capabilities.ts`, `tiktok-post-settings.ts`, `../queue/publishing.service.ts`, `tests/tiktok-native-auth.test.cjs`, `tests/tiktok-direct-post.test.cjs`, and `tests/e2e/tiktok-direct-post-check.cjs`. Legacy `oauth-system` is not part of the active workspace/runtime and must not be revived without an explicit migration decision.
