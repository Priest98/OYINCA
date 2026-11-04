# Admin dashboard audit · 4 November 2026

Scope: everything under `/dashboard/admin` (web) and every route behind `PlatformAdminGuard` (API), checked against production data. No code or data was changed for this audit.

## 1. Executive summary

The admin dashboard is secure and mostly accurate. A signed-in non-admin was refused on every one of the 25 admin endpoints tried, and the money and publishing actions have the right safeguards. There are **no critical (P0) issues**.

The most important problem is in **Pricing**. A blank regular price is read as 0 and saved as a real, live $0 Stripe price. Two quick saves can also create two live prices for the same plan. Both were reproduced against the real service code.

Next come four accuracy problems:
- The Overview warns about 47 failed posts that the Operations page doesn't list.
- MRR would count the "was" price ($29) instead of what customers are actually charged ($19).
- Two workspaces without a subscription record are missing from the plan counts.
- Customer search can show results for an older query, and can't search by email.

Everything else is small: wasted requests, some silent failures and a few rough edges.

**Health: good.** Security is solid. Two pricing bugs should be fixed before anyone edits a price. Accuracy needs a few corrections.

**What I couldn't test.** The Chrome profile I can use is signed in to a non-admin account, and I don't enter passwords. So the visual, mobile and in-browser speed checks as an admin are not done yet. Findings on screens and states come from the code. Section 9 says what's needed to finish them.

## 2. What was inspected

| Area | Web | API | Data checked |
|---|---|---|---|
| Access gate | `AdminShell.tsx`, `layout.tsx` | `PlatformAdminGuard`, `JwtStrategy`, `GET /admin/access` | `User.platformRole` (1 admin) |
| Overview | `admin/page.tsx` | `GET /admin/overview` (`admin.service.ts`, `revenue.ts`, `ai-pricing.ts`) | users, orgs, subscriptions, posts, uploads, AI calls |
| Customers + detail + actions | `customers/page.tsx`, `customers/[id]/page.tsx` | `/admin/customers`, `/:id`, `/:id/posts`, `/:id/plan`, `/:id/suspend`, `/:id/reactivate` | orgs, subscriptions, suspension |
| Subscriptions & plans | `subscriptions/page.tsx` | `/admin/subscriptions`, `/admin/plans` | 22 subscriptions, 0 billing events |
| Operations (AI, failed posts, uploads, connections, keys, support) | `operations/page.tsx` | `/admin/operations`, `/operations/uploads/:id/retry` | failed posts, AI log (13 rows since 3 Nov) |
| Controls (switches) | `controls/page.tsx` | `/admin/controls`, `/admin/controls/:key` | feature flags |
| System health | `system-health/page.tsx` | `/admin/health`, `/run-now`, `/send-daily-report` | 8,345 health rows, crons OK every 5 min |
| Pricing | `pricing/page.tsx` | `/admin/pricing` (`pricing-admin.service.ts`) | 0 active price overrides |
| Marketing / early access | `marketing/page.tsx`, `EarlyAccessAdmin.tsx`, `MarketingAdminDashboard.tsx` | `/marketing/admin/*` | 1 of 100 places taken |
| Content stats | `content/page.tsx` | `/admin/content-insights` | 881 videos |
| Incidents | `errors/page.tsx`, `errors/[id]/page.tsx` | `/admin/errors`, resolve/unresolve/ignore/acknowledge | 4 groups, 0 open |
| Logs | `logs/page.tsx` | `/admin/logs` | 57 error events |
| Audit log | `audit-log/page.tsx` | `/admin/audit-log` | 15 entries |
| Media cleanup (API only, no screen) | — | `POST /admin/media/cleanup-published` (dry run unless `?confirm=delete`) | — |

Some sections in your list don't exist as separate pages:
- **Payments:** provider payment events show on Subscriptions; there have been none yet.
- **Notifications:** none for admins beyond the Telegram daily report.
- **Support:** Kayo conversation counts show on Operations.
- **Roles and admin access management:** in the schema but not built (risk R8).

## 3. Functional findings

| # | Issue | Section | Severity | Status |
|---|---|---|---|---|
| F1 | A blank regular price creates a live $0 price | Pricing | **High** | Confirmed |
| F2 | Two quick saves create two live prices and two "active" rows | Pricing | Medium | Confirmed |
| F3 | Customer search can show results for an earlier query; one request per keystroke | Customers | Medium | Confirmed (code) |
| F4 | Customers can't be found by email; plan/status filters exist in the API but not on screen | Customers | Medium | Confirmed (code) |
| F5 | A non-number `httpStatus` filter is passed through as NaN | Logs | Low | Likely 500, not run live |
| F6 | Filter changes on Incidents, Logs and Audit log have no guard against out-of-order responses | Lists | Low | Confirmed (code) |

**F1 · A blank regular price creates a live $0 price**
- **Reproduce:** Pricing → edit any USD or GBP cell → clear "Regular price", leave "New-user price" blank → tick the confirmation → Save price.
- **Expected:** the save is refused.
- **Actual:**
  - The form reads `Number('')` as 0 and accepts it (`pricing/page.tsx:161`).
  - The server allows any amount ≥ 0 (`pricing-admin.service.ts`).
  - The amount charged is `newUserAmount ?? regularAmount` = 0, so a live $0 Stripe Price is created.
  - New checkouts use it immediately, and Stripe prices can't be edited afterwards.
- **Evidence:** a probe against the real `PricingAdminService` recorded `createPrice` being called with `chargeAmount: 0`.
- **Fix:**
  - Form: require a value greater than 0.
  - Server: refuse a charge of 0 or less, and refuse amounts outside sensible bounds for each currency.
  - Show "New customers will be charged X" before the confirmation box.

**F2 · Two quick saves create two live prices**
- **Reproduce:** submit the same price twice at the same moment (two tabs, or two admins).
- **Actual:**
  - `setPrice` reads the active row, creates the Stripe or Paystack object, then deactivates the old row and creates the new one. Two calls both read the same "previous" row.
  - The result is two provider prices and two active rows. Checkout then uses whichever comes back first.
  - `PlanPrice` has no unique index on active rows.
- **Evidence:** a probe with two concurrent calls ended with 2 provider prices and 2 active rows.
- **Fix:**
  - Add a partial unique index on (tier, currency, interval) where active.
  - Make the deactivation conditional on the previous row still being active.
  - Send an idempotency key with the Stripe call.

**F3 and F4 · Customer search**
- Each keystroke starts a new request (`customers/page.tsx:46`), and nothing discards a slower, older response.
- Typing "ad" can end up showing the results for "a".
- Search only matches workspace name and slug, but admins usually have an email.
- **Fix:** wait 300 ms after typing stops, ignore stale responses, search owner and member emails, and add plan/status filters to the screen.

**What worked as intended (from code and tests):**
- Plan change: needs a reason, refuses provider-billed plans, and only applies if the plan hasn't changed meanwhile.
- Suspend and reactivate: can't suspend yourself or an admin; every request rechecks suspension.
- Switches: need a note and are audited.
- Upload retry: only for uploads that have no post yet. Posts are never re-sent from the admin side.
- Incident actions and health run-now: rate limited and audited.
- Every action shows its loading, error and success states.
- **Tests:** the 22 existing admin tests pass.

## 4. Performance

Nothing slow was found at today's data size. The database (Supabase eu-west-1) and the API (Vercel Dublin) are in the same region. I couldn't time admin pages live (see section 9).

| # | Finding | Severity |
|---|---|---|
| P1 | Overview runs about 26 queries one after another (on purpose, to avoid a type-check crash). Likely under a second today, but grows with data. | Low |
| P2 | System health loads the whole Overview again just for its stat tiles. | Low |
| P3 | The retired marketing section makes 5 requests on every visit, even when collapsed. Two are duplicates, because the search and filter effects also run on load. Its search has no delay between keystrokes. | Low |
| P4 | Content stats reads up to 10,000 videos with nested data on every visit. It groups them by copying arrays (`[...arr, r]`), which gets quadratically slower per account. Above 10,000 it silently stops counting. Nothing is cached. Fine at 881 videos. | Low |
| P5 | The overview's count queries have no matching indexes: Post by status/publishedAt, PublishingLog by status/createdAt, MediaAsset by status/updatedAt, AiCallLog by createdAt. Tables are small today (268 posts, 195 publish logs). | Risk |
| P6 | Reads are cached for 15 seconds in the browser, and most pages have no refresh button. Reloading within 15 seconds shows the cached figures. | Low |

## 5. Data accuracy

Each figure was compared with production queries run on 4 November. All matched except the items below.

| # | Finding | Severity | Status |
|---|---|---|---|
| D1 | Overview says **"Posts failed now: 47"**, but Operations lists only the last 14 days, which is empty. All 47 are older (the oldest failed on 30 July). Admins see a warning with nothing to act on. | Medium | Confirmed |
| D2 | MRR uses the regular "was" price from the static config, not the amount actually charged. The real charge is the new-user price ($19, not $29), and admin price changes are ignored. **Today MRR is correctly $0, because there are no provider-billed subscriptions.** | Medium (latent) | Confirmed (probe) |
| D3 | The Plans panel on Subscriptions shows static prices, not admin price changes. Same cause as D2. | Medium (latent) | Confirmed (code) |
| D4 | 2 of 24 workspaces have no subscription record. They're missing from the plan counts: the Overview says 17 Free, but 19 workspaces are on Free. The Customers "FREE" filter misses them too. | Low | Confirmed |

Correct today:
- 24 users, 24 workspaces, 0 suspended.
- Subscriptions: 1 Agency, 1 Creator, 2 Pro (all complimentary), 1 Pro on a time-limited grant (shown as a trial), 17 Free.
- 0 billing events.
- AI tracking runs since 3 November, which the page states.
- 0 stuck uploads, 0 expired connections.

## 6. Security

**Confirmed working, tested live on 4 November.** As a signed-in non-admin:
- All 20 admin GET endpoints returned 403: the `/admin/*` routes, `/admin/pricing` and `/marketing/admin/*`.
- 5 admin POST endpoints returned 403: switches, suspend, run-now, media cleanup and pricing.
- The admin screen showed "This area is restricted to Oyinca administrators."

**Confirmed in code:**
- Every admin controller is guarded by `JwtAuthGuard` and `PlatformAdminGuard`.
- The admin role is read from the database on every request, not from the token, so removing an admin takes effect immediately.
- Every change requires same-origin JSON, is rate limited and is written to the append-only audit log.
- Tokens are never selected, and error text is redacted.
- RLS is on for all 54 tables with no policies. That denies all direct Supabase access; the API connects as the server. Supabase's advisor lists this as INFO only.

**Risks to decide on (not bugs):**
- **R1 · Admin sign-in has no second factor.** That one password can suspend users and create live prices. Suggest MFA, or re-entering the password for pricing changes. Medium.
- **R2 · Suspension only covers the workspace owner.** Other members can still sign in. Publishing is held because it's keyed on the owner. Confirm this is what you want.
- **R4 · The error log stores request URLs without redaction.** OAuth callback URLs can carry codes. Today 0 of 57 events have query strings.
- **R8 · Roles aren't enforced.** Support, Developer and Read-only exist in the schema, but every admin has full power. Admins viewing customer data isn't audited. New admins can only be added by editing the database.

## 7. UI and UX (from code)

- **Silent failures:**
  - System health hides a failed health check (`setHealth(null)`).
  - The Plans panel turns a failed request into an empty list.
  - The retired marketing section swallows every error (`catch {}`).
- **The Overview's 47-failed tile** links to Operations, which shows nothing (D1).
- **Missing tools:** most pages have no refresh button, and Customers has no plan or status filter.
- **Looks fine:** the 12-tab admin nav scrolls sideways on phones, and tables are wrapped so they can scroll.
- **Still to do:** a visual review of spacing, mobile layout and colour contrast needs an admin session (section 9).

## 8. Reliability

- **Double submits:** blocked on every form (the button is disabled while saving), except concurrent pricing saves across tabs or admins (F2).
- **Two admins at once:**
  - Plan changes are safe (conditional update).
  - Incident status changes read and then write. The last write wins, which is harmless.
  - Pricing is unsafe (F2).
- **Reactivating a suspended account (R3):** posts held during the suspension go out at the next check, possibly days late. Consider asking the admin first, or rescheduling them.
- **Refreshing mid-action:** server actions finish on their own and every action is audited, so nothing is left half done.
- **Logs (R7):** production is on Vercel's Hobby plan, which keeps runtime logs for only 1 hour. That limits what can be investigated after an incident. Hobby is also meant for non-commercial use, so worth checking the plan.

## 9. What's still needed to finish

To complete the browser checks (visual review, phone and tablet, page timings, empty and error states as an admin), sign in to your admin account in Chrome and tell me. Then I can do a read-only pass on every page.

The probes for F1, F2 and D2 are a local test file. They weren't added to the repo.

## 10. Summary table

| Section | Status | Issues found | Priority |
|---|---|---|---|
| Access & security | Good | R1, R4, R8 | P2 |
| Overview | Needs attention | D1, D4, P1 | P1 |
| Customers | Needs attention | F3, F4, D4, R2, R3 | P1 |
| Subscriptions & plans | OK today, latent errors | D2, D3, D4 | P2 |
| Pricing | **Fix before use** | F1, F2 | P1 |
| Operations | Good | D1 (cross-page) | P2 |
| Controls | Good | — | — |
| System health | OK | P2, silent failure | P3 |
| Marketing / early access | OK; legacy section noisy | P3 | P3 |
| Content stats | OK | P4 | P3 |
| Incidents | Good | F6 | P3 |
| Logs | OK | F5, F6 | P3 |
| Audit log | Good | F6 | P3 |

## 11. Remediation roadmap

- **P0:** none.
- **P1:**
  - Pricing: refuse a zero or blank charge and show the charged amount (F1).
  - Pricing: make saves safe against duplicates with a unique index, a conditional switch-over and a Stripe idempotency key (F2).
  - Make the Overview's failed-post count and the Operations list use the same window, with a link to older failures (D1).
  - Customer search: wait for typing to stop, ignore stale responses, search by email, add filters (F3, F4).
- **P2:**
  - Base MRR and the Plans panel on the amount actually charged and on admin price changes (D2, D3).
  - Count workspaces without a subscription record as Free (D4).
  - Choose how admins sign in more securely: MFA, or a password step for pricing (R1).
  - Decide how suspension treats other members, and what reactivation does with late posts (R2, R3).
  - Redact the error log's request URLs (R4).
- **P3:**
  - Show the failures that are currently silent.
  - Add refresh buttons and stale-response guards on the list pages (F6, P6).
  - Validate the Logs filter (F5).
  - Give System health its own lightweight data instead of the full Overview (P2).
  - Only load the retired marketing section when it's opened, or remove it (P3).
  - Make content stats group in linear time and say when it hits its cap (P4).
  - Add indexes when the tables grow (P5).
  - Wire up the existing roles (R8).

## 12. Remediation (same day)

Everything in sections 3–8 has been fixed, apart from what's listed under "Not changed". Each fix has a test in `tests/admin-audit-fixes.test.cjs`, and the full suite passes (486 tests).

**Found while fixing:**
- **High: the System health page crashed.** It read `systemHealth`, `apiHealth` and `posts.failedTotal` from `/admin/overview`, but that response stopped including them when the overview was rebuilt. The page now has its own endpoint, `GET /admin/health/summary`.
- **Pricing saved decimals.** A decimal price (19.5) passed validation, then failed the integer column after the live Stripe price had already been created. Prices are now validated as whole numbers before anything is sent.

| Finding | Fix |
|---|---|
| F1 | A price must be a whole number above 0 (form and server). The form shows what new customers will be charged. Slipped digits are capped per currency. |
| F2 | The switch-over only happens if the old price is still the live one, so a save that loses a race is refused and told to reload. A partial unique index allows one active price per plan, currency and interval, and the Stripe call has an idempotency key. |
| R1 | Changing a price needs the admin's own password (403 when wrong, so it never signs them out). |
| D1 | The Overview and Operations both use a 14-day window, and show how many older failures there are. |
| D2, D3 | MRR and the Plans panel use the amount actually charged (new-user price when set), including price changes made on the Pricing page. |
| D4 | Workspaces without a subscription record count as Free, and the Customers "Free" filter includes them. |
| F3, F4 | Customer search waits 300 ms after typing, ignores stale responses, and matches owner and member email or name. Plan and status filters are on the page. |
| R2 | Suspension now holds Publish Now and Retry for every member of the workspace, not only scheduled posts. The suspend dialog lists the members who can still sign in. Other members are not signed out, because they may belong to other workspaces. |
| R3 | Reactivating sends posts held for more than an hour back to the customer's approval queue. The dialog shows how many beforehand, and the count is recorded in the audit log. |
| R4 | Stored error URLs keep their parameter names but replace every value. |
| R8 | Support, Developer and Read-only roles can view every admin page but change nothing (enforced in the guard). |
| P2 | System health no longer loads the full overview. |
| P3 | The retired marketing section loads only when opened, makes no duplicate requests, waits for typing before searching, and shows its errors. |
| P4 | Content stats group in linear time, and the page says when the 10,000-video cap is reached. |
| P5 | Indexes added for the overview's counts (migration `20261104160000_admin_hardening`). |
| P6, F6 | Every admin page has a Refresh button that bypasses the 15-second cache. Incidents, Logs and Audit log ignore out-of-order responses. |
| F5 | The Logs status filter must be an HTTP status code (400 otherwise). |
| Silent failures | Failures on System health, in the Plans panel and in the legacy marketing section are now shown, with a retry. |

**Not changed:**
- The Overview still runs its queries one after another (P1). This is deliberate: it avoids the deployed type-check crash. It's sub-second at today's size.
- The Vercel plan (R7) is an account decision, not code.
