# Partner API (apps/api/src/partner)

Lets a registered partner app (today: Video Studio), or a person's own tools (n8n, scripts, AI agents, through a personal API key), send finished clips into a user's **approval queue** and read where those submissions stand. It is not a publishing path.

## Invariants
- Partner tokens (`ptk_…`) carry only `accounts:read` and `submissions:create`. There is no publish, schedule or approve route here, and none may be added.
- Submissions create a `NEEDS_APPROVAL` post with no schedule. Oyinca's own approval and scheduling decide everything after that. Autopilot settings do not apply.
- The tenant always comes from the token owner, never from request input. Unknown and not-yours brand/account ids get the same 403.
- Tokens and one-time codes are stored only as SHA-256 hashes. A token is shown once, at exchange.
- Videos are downloaded only by `partner-fetch.ts` (`fetchSubmittedVideo`): https on port 443, no credentials or IP literals in the URL, at most 3 redirects with every hop re-checked, capped at `PARTNER_MAX_VIDEO_BYTES`, 60 s overall. The socket's own DNS lookup (`publicOnlyLookup`) refuses the connection unless every address for the host is public (`isPublicAddress`: no private, loopback, link-local, CGNAT, documentation, multicast or reserved ranges, including IPv4-mapped and NAT64 forms), so DNS rebinding cannot reach internal addresses. Never download a submitted URL with plain `fetch`. The file then goes through `MediaService.uploadAsset` (MIME, magic bytes, plan storage limits).
- Hosts: those on `PARTNER_ALLOWED_VIDEO_HOSTS` always; any public host only when `PARTNER_PUBLIC_VIDEO_URLS=true` (off by default).
- Idempotency: one `(connection, Idempotency-Key)` yields one submission.
- `GET /partner/v1/submissions/:postId` (scope `submissions:create`) returns only a coarse state (`awaiting_approval`, `scheduled`, `publishing`, `published`, `failed`, `rejected`, from `submissionState`) plus submitted/scheduled/published times. Only for posts the same connection submitted, with organization membership re-checked; unknown and not-yours are the same 404. Never captions, analytics, provider ids or error text.

## Personal API keys
- Settings > General > API keys (`apps/web/src/components/settings/ApiKeys.tsx`) calls `POST /integrations/partner-tokens` (JWT + `SameOriginJsonGuard`). The controller always stores `partner: 'personal'`, so a self-made key can't pose as a registered app; the key is shown once.
- Personal keys carry the same two scopes and the same limits as partner tokens. Connected apps lists everything except personal keys; API keys lists only personal keys. Both revoke through `DELETE /integrations/partner-tokens/:id`.
- Check: `tests/e2e/api-keys-check.cjs` (create, copy, revoke, 360-1440, light and dark).

## Connect flow (authorization code + PKCE)
1. Partner sends the browser to `/connect/<partner>?redirect_uri=…&state=…&code_challenge=…` (S256).
2. Web page: not signed in → remembers the page (only `/connect/<app>` paths are resumable) and goes to `/login`, then returns. Signed in → `GET /integrations/partner-connect/preview` validates the app and exact redirect address, then shows what the app can and cannot do.
3. Allow → `POST /integrations/partner-connect/approve` (JWT, same-origin JSON) stores a 5-minute one-time code and returns the redirect address with `code` and `state`.
4. Partner server calls `POST /partner/v1/token` with `code`, `codeVerifier`, `redirectUri`. The code is claimed atomically (single use), the verifier and redirect must match, and a `ptk_` token is issued.
5. Users list and revoke connections with `GET/DELETE /integrations/partner-tokens`.

## Configuration
- `PARTNER_CLIENTS`: JSON list of `{ id, name, redirectUris[] }`. Redirect addresses match exactly. With none registered, the flow refuses everything.
- `PARTNER_ALLOWED_VIDEO_HOSTS`, `PARTNER_PUBLIC_VIDEO_URLS` (`true` = any public https host), `PARTNER_MAX_VIDEO_BYTES`.
- Check: `tests/partner-video-fetch.test.cjs` (local HTTPS server: redirects, re-checks, size cap, address ranges).
