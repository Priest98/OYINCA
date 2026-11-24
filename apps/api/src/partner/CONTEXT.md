# Partner API (apps/api/src/partner)

Lets a registered partner app (today: Video Studio) send finished clips into a user's **approval queue**. It is not a publishing path.

## Invariants
- Partner tokens (`ptk_…`) carry only `accounts:read` and `submissions:create`. There is no publish, schedule or approve route here, and none may be added.
- Submissions create a `NEEDS_APPROVAL` post with no schedule. Oyinca's own approval and scheduling decide everything after that. Autopilot settings do not apply.
- The tenant always comes from the token owner, never from request input. Unknown and not-yours brand/account ids get the same 403.
- Tokens and one-time codes are stored only as SHA-256 hashes. A token is shown once, at exchange.
- Videos are fetched only over https from `PARTNER_ALLOWED_VIDEO_HOSTS`, no redirects, capped at `PARTNER_MAX_VIDEO_BYTES`, then go through `MediaService.uploadAsset` (MIME, magic bytes, plan storage limits).
- Idempotency: one `(connection, Idempotency-Key)` yields one submission.

## Connect flow (authorization code + PKCE)
1. Partner sends the browser to `/connect/<partner>?redirect_uri=…&state=…&code_challenge=…` (S256).
2. Web page: not signed in → remembers the page (only `/connect/<app>` paths are resumable) and goes to `/login`, then returns. Signed in → `GET /integrations/partner-connect/preview` validates the app and exact redirect address, then shows what the app can and cannot do.
3. Allow → `POST /integrations/partner-connect/approve` (JWT, same-origin JSON) stores a 5-minute one-time code and returns the redirect address with `code` and `state`.
4. Partner server calls `POST /partner/v1/token` with `code`, `codeVerifier`, `redirectUri`. The code is claimed atomically (single use), the verifier and redirect must match, and a `ptk_` token is issued.
5. Users list and revoke connections with `GET/DELETE /integrations/partner-tokens`.

## Configuration
- `PARTNER_CLIENTS`: JSON list of `{ id, name, redirectUris[] }`. Redirect addresses match exactly. With none registered, the flow refuses everything.
- `PARTNER_ALLOWED_VIDEO_HOSTS`, `PARTNER_MAX_VIDEO_BYTES`.
