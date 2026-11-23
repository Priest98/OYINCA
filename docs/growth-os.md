# Oyinca Growth OS

Internal, admin-only growth department for Oyinca: ten AI agents that research, plan, draft and measure, with a person approving anything that would reach the outside world. It lives at `/dashboard/admin/growth` and is not visible to customers.

**Status:** built and tested, not deployed. Not production-ready until the deployment checklist below has been done and the live checks pass. Live Gemini web search has not been exercised (no key or network in the build environment).

---

## 1. What it does and does not do

| Does | Does not |
|---|---|
| Plans a goal into steps across ten agents | Send any message, email, DM or proposal |
| Searches the web (Gemini Google Search grounding) for market facts and prospects | Invent contacts, follower counts or sources |
| Drafts outreach, partnership proposals, content ideas, help messages | Post to TikTok or anywhere else |
| Measures signups, activation, paying accounts and an MRR estimate from the app's own tables | Report revenue received (it shows a list-price estimate, labelled as such) |
| Records every model call, token and search in a ledger | Spend past the budgets you set |

Every outward step ends in a draft a person copies and sends from their own tools, then records as sent.

## 2. The ten agents

| Agent | Job | Uses the web | Needs approval to start |
|---|---|---|---|
| Growth Manager (CGO) | Turns your goal into a plan of steps | No | No |
| Market Intelligence | Sourced market findings | Yes | No |
| Content Strategy | Video ideas: hook, script, caption, CTA, hypothesis | No | No |
| Content Operations | Slots approved ideas into a posting calendar | No | No |
| Lead Generation | Finds and scores prospects (search, or your pasted list) | Yes | No |
| Outreach | Personal first-message drafts | No | **Yes** |
| Partnerships | Creator / partner proposals (no money terms) | No | **Yes** |
| Customer Success | Finds stuck accounts, drafts help messages, triages support | No | No |
| Growth Analytics | Funnel report and bottleneck from measured data | No | No |
| Product Intelligence | Product issues, each quoting real feedback | No | No |

## 3. Architecture

```
Admin UI (Next.js, /dashboard/admin/growth/*)
   │  JWT + PlatformAdminGuard
   ▼
API  /api/admin/growth-os/*        ← GrowthOsController
API  /api/cron/growth-os-tick      ← GrowthOsCronController (CRON_SECRET)
   │
   ▼
GrowthOsService ── tick(): reap → routine → claim ONE task → execute (≤50 s)
   ├─ growth-os.pure.ts      rules: tiers, validators, scoring, injection/secret checks
   ├─ growth-os.runners.ts   content, ops, partnership, success, analytics, product
   ├─ growth-os.metrics.ts   read-only funnel queries
   └─ AiGatewayService       Gemini (grounded calls) with key rotation
   ▼
Postgres (Prisma): GrowthOs* tables, RLS enabled, no customer-facing access
```

### Task engine guarantees (all checked by tests and simulations)

- **Exactly once:** a task is claimed with a conditional `updateMany` (`PENDING → RUNNING`); a second scheduler gets zero rows and moves on.
- **Idempotent creation:** recurring work uses `idempotencyKey` (`routine:<kind>:<day>`); a unique-index race returns the existing task.
- **Crash recovery:** a run is cut off at 50 s; anything still `RUNNING` 80 s after it was locked is re-queued (or failed if out of attempts).
- **Bounded retries:** `maxAttempts` (2); budget blocks do not consume an attempt.
- **Dependencies:** a step waits for its prerequisite; if that fails or is cancelled, the dependent step is cancelled with a reason.
- **Budgets:** daily/monthly tokens and USD, per-agent daily tokens, daily web-search count, per-task token cap. Checked before every model call.

### Action tiers

Defined in `ACTION_POLICY` (`growth-os.pure.ts`):

- **Automatic:** research, analysis, drafting into the Studio.
- **Approval:** anything that prepares contact with a person (outreach, partnerships).
- **Human only:** sending, posting, spending, contracts. There is no code path for these.

Unknown actions are treated as human-only. Overrides in Settings can only make an action stricter, never looser.

### Safety rules

- Text from the web, prospects, replies and feedback is wrapped in `<data>` and labelled untrusted. Prompt-injection patterns put a lead into review instead of drafting.
- A draft or artifact containing something that looks like a secret is discarded.
- Leads from search must match a link the search actually returned; contact details and audience size never come from the model.
- Findings count as sourced only if their domain matches a returned source.
- Drafts are rejected if they claim Oyinca creates videos, guarantees results, or (proposals) offers money or percentages.
- Analytics summaries that use a number not in the measured data are flagged.
- Opt-outs go to a suppression list checked on every import and draft.
- Support messages about billing, account access, security or complaints are escalated to a person by rule, not by the model.

## 4. Data model

Phase 1: `GrowthOsSettings`, `GrowthOsAgent`, `GrowthOsCampaign`, `GrowthOsTask`, `GrowthOsTaskEvent`, `GrowthOsLead`, `GrowthOsDraft`, `GrowthOsSuppression`, `GrowthOsUsage`.
Phase 2 (`20261124090000_growth_os_phase2`, additive only): `GrowthOsArtifact`, `GrowthOsMetricSnapshot`, plus columns for search limit, tier overrides, recurring runs, campaign targets/dates, lead type and grounded-call flag. RLS is enabled on every table.

## 5. Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `GEMINI_API_KEY` or `GEMINI_API_KEYS` | Yes | Model calls; web search uses Gemini's Google Search tool on the same key. Several comma-separated keys are rotated. |
| `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL` | No | Override the model. |
| `CRON_SECRET` | Yes, for scheduled runs | Bearer token the scheduler sends to `/api/cron/growth-os-tick`. |
| `DATABASE_URL` / `DIRECT_URL` | Yes (existing) | Postgres. |
| `JWT_SECRET` | Yes (existing) | Admin sign-in. |

No new third-party service is needed. Google Search grounding is billed by Google per grounded request on top of tokens; the daily search limit (default 40) caps it.

## 6. Deployment checklist

1. Back up the database.
2. Apply migrations in order and confirm each is recorded: `20261123150000`, `20261123180000`, `20261124090000_growth_os_phase2` (`npx prisma migrate deploy` from `apps/api`).
3. Confirm RLS is on for every `GrowthOs*` table (Supabase → Table editor, or `select relname, relrowsecurity from pg_class where relname like 'GrowthOs%'`).
4. Deploy the web and API build.
5. Feature flag: `GROWTH_OS` is on when no row exists. To ship dark, set it off in Admin → Feature flags before deploying, then switch it on.
6. Open `/dashboard/admin/growth/settings`: set daily token and USD budgets and the daily search limit before running anything.
7. Run one agent by hand (Agents page → Market Intelligence). Check that findings show real source links and the Usage ledger shows a grounded call. **This is the first live test of web search.**
8. Scheduler: in Upstash QStash, create a schedule that POSTs `https://<your-domain>/api/cron/growth-os-tick` every 5 minutes with header `Authorization: Bearer <CRON_SECRET>`. Each call runs at most one task. (A Vercel cron also works but Hobby plans allow only daily.)
9. Leave **Scheduled runs** off in Settings until steps 7–8 look right; only the read-only daily metric snapshot runs before then.
10. Separately from Growth OS, the knowledge-bank cleanup: `UPDATE "KnowledgeEntry" SET "brandId" = NULL` for the five paper points noted earlier.

Rollback: switch the `GROWTH_OS` flag off (stops all runs immediately) or pause in Settings. The migration is additive, so the old code runs against the new schema.

## 7. Founder operating guide

**Daily (5 minutes)**
1. Open **Overview**: read the alerts row first (budget, failures, stalled scheduler).
2. Open **Approvals**: approve or cancel waiting steps; edit, approve and copy drafts; send them yourself; press *Mark sent*.
3. Open **Studio** for content ideas, partner proposals and help messages waiting for review.

**Weekly**
1. **Analytics**: the weekly report names the bottleneck. Measured numbers are in the tables; the written summary is the agent's reading of them.
2. **Campaigns**: check the first-100 campaign's progress against targets.
3. **Prospects**: record replies. A "stop" or hostile reply opts the person out permanently.

**Starting the first-100 campaign**
Campaigns → *Create first-100 campaign* (it starts as a draft) → review targets → *Launch*. Launch records today's numbers as the baseline and runs for 30 days. Activated and paying counts after launch are across all accounts, not only ones the campaign reached; the page says so.

**Giving it a goal**
Overview → *Give an instruction*, in a sentence ("Get 20 Nigerian study creators to try Oyinca this month"). The Growth Manager plans the steps; you approve the outreach ones.

**If something looks wrong**
Pause in Settings. Nothing outward happens while paused, and nothing ever sends without you.

## 8. Testing

- `npm test` includes `tests/growth-os.test.cjs` (63 tests: rules, engine, every agent, approval bypass attempts, injection, secrets, races, migrations, routes, pages).
- Five simulations run the real service against the real schema on an embedded Postgres engine (PGlite):
  1. Migrations apply cleanly from scratch; RLS on.
  2. Metrics and snapshots match hand-computed SQL.
  3. Full lifecycle: goal → plan → search leads → approval → drafts → opt-out → re-import dedupe → ledger reconciles.
  4. Exactly-once under contention: 12 parallel schedulers, repeated approvals, parallel imports and snapshots.
  5. Chaos: 35 % provider failures, a crashed host, budget exhausted mid-campaign, then recovery when raised.

## 9. Known limits

- Live Gemini grounding is untested until deployment step 7.
- When a run hits the 50 s cut-off, the provider call can still finish in the background; leads are de-duplicated, but a content artifact could be saved twice in that rare case.
- Revenue is an estimate from list prices, not payments. Cost per signup and CAC are not available (no spend data).
- "Still publishing" is a proxy, not a retention curve.

## 10. Decisions

- **One task per tick** to fit the 60 s serverless limit, instead of a long-running worker.
- **Drafts only, by design:** no send integration exists, so no prompt or bug can send.
- **Search through Gemini grounding** instead of a scraper: it uses the existing key, returns citations, and never fetches arbitrary pages from our servers (only Google's own redirect header is read).
- **Rules over model judgement** for safety decisions (tiers, escalation, opt-out, claim checks).
- **Additive migrations only**, so rollback is a flag switch.

## 11. Not built yet

The Agent Doctrine Library (books, retrieval, constitutions, learning loop, Knowledge Library pages, evaluations) is specified but not built. See the open questions in the hand-off notes.
