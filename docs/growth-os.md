# Oyinca Growth OS

Internal, admin-only growth department for Oyinca: ten AI agents that research, plan, draft and measure, with a person approving anything that would reach the outside world. It lives at `/dashboard/admin/growth` and is not visible to customers.

**Status:** built and tested, not deployed. Not production-ready until the deployment checklist below has been done and the live checks pass. Live Gemini calls (including web search) have not been exercised: there is no key in the build environment, so every model answer in testing was scripted. The evaluation harness (section 12) is how real agent quality gets measured after deployment.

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
2. Apply migrations in order and confirm each is recorded: `20261123150000`, `20261123180000`, `20261124090000_growth_os_phase2`, `20261125090000_growth_os_doctrine` (`npx prisma migrate deploy` from `apps/api`).
3. Confirm RLS is on for every `GrowthOs*` table (Supabase → Table editor, or `select relname, relrowsecurity from pg_class where relname like 'GrowthOs%'`).
4. Deploy the web and API build.
5. Feature flag: `GROWTH_OS` is on when no row exists. To ship dark, set it off in Admin → Feature flags before deploying, then switch it on.
6. Open `/dashboard/admin/growth/settings`: set daily token and USD budgets and the daily search limit before running anything.
7. Run one agent by hand (Agents page → Market Intelligence). Check that findings show real source links and the Usage ledger shows a grounded call. **This is the first live test of web search.**
8. Scheduler: in Upstash QStash, create a schedule that POSTs `https://<your-domain>/api/cron/growth-os-tick` every 5 minutes with header `Authorization: Bearer <CRON_SECRET>`. Each call runs at most one task. (A Vercel cron also works but Hobby plans allow only daily.)
9. Run the evaluations once (Knowledge → Evaluations, 14 calls) and read the scores. This is the first real measure of agent quality.
10. Press **Activate all agents** on the command centre only after steps 6–9 look right. Until then only the read-only daily snapshot runs (and the built-in library loads itself).
11. Separately from Growth OS, the knowledge-bank cleanup: `UPDATE "KnowledgeEntry" SET "brandId" = NULL` for the five paper points noted earlier.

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

- `npm test` includes `tests/growth-os.test.cjs` (79 tests: rules, engine, every agent, approval-bypass attempts, injection, secrets, races, migrations, routes, pages, doctrine, retrieval, learning, activation, evaluation graders).
- The browser text extractor was run in Chromium against a generated EPUB (normal, DRM-protected, font-obfuscated), Markdown and a real PDF.
- Nine simulations run the real service against the real schema on an embedded Postgres engine (PGlite):
  1. Migrations apply cleanly from scratch; RLS on.
  2. Metrics and snapshots match hand-computed SQL.
  3. Full lifecycle: goal → plan → search leads → approval → drafts → opt-out → re-import dedupe → ledger reconciles.
  4. Exactly-once under contention: 12 parallel schedulers, repeated approvals, parallel imports and snapshots.
  5. Chaos: 35 % provider failures, a crashed host, budget exhausted mid-campaign, then recovery when raised.
  6. Activation and two simulated weeks: all ten agents complete missions; founder actions become outcomes; weekly reviews propose changes; only the approved procedure appears in later prompts; one influence record per model call; forged references are never recorded.
  7. Knowledge library: concurrent seeding, a 400 KB upload in parts with every part sent twice, held and failed documents, secrets removed, scope and attribution.
  8. Evaluations: parallel workers, a flaky provider (retried), budget exhausted mid-batch and resumed, with-versus-without comparison.
  9. Adversarial learning: a model proposing to remove approvals, raise budgets, inject instructions or leak a key; five admins approving at once; ten simultaneous constitution edits.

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

## 11. Agent Doctrine Library

Each agent has a **primary book**, at least **two supporting books**, relevant **research notes**, and the shared **Oyinca lessons** document (`growth-os.doctrine.ts`).

| Agent | Primary | Supporting (proposed, editable on the Knowledge page) |
|---|---|---|
| Growth Manager | Good Strategy/Bad Strategy (Rumelt) | Traction; The Lean Startup; The Cold Start Problem; Lean Analytics |
| Market Intelligence | The Mom Test (Fitzpatrick) | Competing Against Luck; Obviously Awesome; Continuous Discovery Habits |
| Content Strategy | Contagious (Berger) | Made to Stick; Building a StoryBrand |
| Content Operations | The Checklist Manifesto (Gawande) | Kanban (Anderson); Show Your Work! |
| Lead Generation | Predictable Revenue (Ross & Tyler) | Fanatical Prospecting; The Sales Acceleration Formula |
| Outreach | Never Split the Difference (Voss) | Influence; To Sell Is Human |
| Partnerships | The Cold Start Problem (Chen) | Never Split the Difference; Influence; Platform Revolution; Get Together |
| Customer Success | Customer Success (Mehta, Steinman, Murphy) | The Customer Success Professional’s Handbook; Hooked |
| Growth Analytics | Lean Analytics (Croll & Yoskovitz) | Hacking Growth; Trustworthy Online Controlled Experiments |
| Product Intelligence | Continuous Discovery Habits (Torres) | Inspired; Escaping the Build Trap |

The primary assignments are the founder's. The supporting books are my proposal, because the "approved Oyinca Agent Doctrine Library" list was not supplied. Change them on the Knowledge page.

**Copyright.** The built-in library is Oyinca's own framework notes, written in its own words and crediting each work. It contains no text from the books. Primary books have all eight required sections: principles, concepts, decision frameworks, procedures, Oyinca examples, limitations, when to use, and agent instructions. Book text enters only when an admin uploads a copy and confirms the right to use it. DRM-protected EPUBs are refused.

**Ingestion.** PDF (text layer), EPUB, TXT and Markdown are read in the admin's browser and sent in parts of up to 80 KB, because the API accepts 100 KB per request. Each document records its title, author, publication, assigned agents, source, rights basis, ingestion date, status, topics and extraction quality (0–100). Two checks run before anything becomes searchable:
- Passages that look like credentials are removed.
- Documents containing text addressed to an AI are held until a person releases them.

**Retrieval.** Every model call gets two additions:
- Up to three passages, at most one from another agent's library, chosen by weighted keyword matching (no embedding service needed).
- The agent's constitution.

The prompt order is: task instructions, then reference passages (labelled as data, not instructions), then the constitution, with the non-negotiable rules last. Agents list the ideas they applied in a `basis` field. Only references the agent was actually given are recorded, so anything else is the agent's own recommendation. Every call stores what was read and applied. You can see it on each task ("Knowledge that influenced this") and under Knowledge → Influence.

**Constitutions.** Each constitution has an editable layer and an immutable core:
- Editable: mission, responsibilities, philosophy, decision principles, success metrics, failure conditions, escalation and learned procedures. Every edit is a new version, with optimistic concurrency so simultaneous edits never overwrite each other silently.
- Immutable core: non-negotiables, tool permissions and human-only actions. It comes from code and cannot be edited.

Lines that try to grant permissions are refused.

**Learning loop.** Outcomes are recorded from real actions:
- Drafts approved, rejected or heavily edited
- Replies, interested replies and opt-outs
- Ideas, briefs and proposals approved, rejected or posted
- Partners recruited
- Research findings that were sourced
- Reports that used an unmeasured number

Each week every agent compares its last 30 days with the previous 30, per campaign. With at least five outcomes it may propose up to two procedure changes. Each change must cite measured numbers and cannot mention approvals, sending, budgets, permissions or rules. **Only founder approval** adds a procedure to the constitution.

## 12. Evaluations

There are seven fixed scenarios, each using the agent's real production prompt and graded by deterministic rules (no model grades a model):
1. Lead qualification
2. Outreach personalisation
3. Finding the analytics bottleneck
4. Growth Manager prioritisation
5. Customer Success friction
6. Mom Test interview questions
7. Contagious content hooks

Each runs with and without the doctrine, and the Knowledge → Evaluations page shows the difference. A batch is 14 budgeted model calls. In testing, the graders were checked against known good and poor answers. **Real scores exist only after deployment with a Gemini key.**

## 13. Activation and standing missions

**Command centre → Activate all agents** does five things:
1. Loads the library and the ten constitutions
2. Switches every agent on
3. Turns on scheduled runs
4. Launches the first-100 campaign
5. Queues the first missions

Outreach and partnership work still waits for approval, and nothing is ever sent.

| Cadence | Missions |
|---|---|
| Daily | Content Ops calendar; 3 Content Strategy ideas (pillar rotates); Customer Success help messages; 2 lead searches per running campaign; Outreach drafts when qualified prospects exist (waits for approval) |
| Weekly | Strategy brief (Growth Manager); market scan; friction review; analytics report; partner search per campaign; partnership proposals when partner prospects exist (waits for approval); Product Intelligence over applicant answers and support lines; a learning review for every agent |
| Monthly | Customer interview guide |

Disabled agents get no missions. Every mission is keyed per day, week or month, so it is created once however often the scheduler calls.

Product Intelligence and Market Intelligence read early-access applicants' "biggest problem" and "what to automate" answers, without names, emails or handles. Lines addressed to an AI are skipped.
