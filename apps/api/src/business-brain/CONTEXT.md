# Oyinca Brain context

## Purpose

This is Oyinca's proprietary intelligence boundary: persistent brand knowledge, bounded context assembly, skill selection, content understanding, structured decisions, deterministic evaluation, evidence-backed memory, and learning. Model providers are replaceable infrastructure in `../ai-layer`.

## Responsibilities

- `BusinessBrainService`: owner-provided profile and legacy prompt context.
- `ContextPackService`: queries selected structured sections from existing data.
- `ContextResolverService`: task-specific, tenant-scoped resource selection, provenance, and budgets.
- `OyincaBrainService`: analysis, decisions, evaluation, feedback/outcome events, insights, and learning.
- `brain-policy.ts`: deterministic confidence and autonomy thresholds.
- `skills`: deterministic selection from versioned `packages/oyinca-skills` definitions.

Publishing, quotas, OAuth, scheduling, and final authorization do not belong here. The Brain may recommend an action; it cannot grant itself permission or call a social API.

## Data and flow

Owner profile → `BusinessBrain`/`Product`; experience → immutable `BrainEvent`; repeated evidence → `LearnedInsight`; task → Context Resolver → compact resource-tagged context → `AiGatewayService` → structured/cleaned output → deterministic evaluation → Engine approval policy.

Logical resource identifiers such as `oyinca://brand/identity` describe knowledge boundaries, not physical files or public URLs. Persistent customer memory remains in Postgres.

## Invariants

- Scope private context by organization and brand.
- Explicit owner policy outranks inferred learning. One event cannot create durable preference; minimum evidence, confidence, expiry, and decay remain enforced.
- Never load raw OAuth/payment data, entire histories, or private reasoning into prompts.
- Validate structured model output and fail closed on malformed/unavailable responses.
- Keep task context budgets deterministic and record selected resource URIs in decision traces.

## Validation

Run `tests/oyinca-brain.test.cjs`, `tests/oyinca-skills.test.cjs`, capability tests, API typecheck, and build. See `docs/architecture/context-engine.md` and `docs/architecture/oyinca-brain.md`.

## Content traits (step 1 of content-level learning, Nov 2026)

- The one vision call per video upload (`OyincaBrainService.analyzeVideo`) now ends with a `TRAITS:` JSON line: format, angle (value / entertainment / emotion / promotion), opening, on-screen text, framing, talking to the viewer, inviting a response (`content-traits.ts`). `splitDescriptionAndTraits` keeps the JSON out of `visionTopic`. Traits are stored on `MediaAsset.contentTraits` with `contentTraitsSource` set to `vision`. Missing traits never fail an upload.
- Uploads analysed before this get traits inferred from their stored description (`backfillTraits`): one small text call, at most 5 per brand per daily pass, source `description`. A description that yields nothing is marked `unavailable` so it isn't retried.
- `metrics/traits-loader.ts` joins published TikTok videos to their upload's traits. `analyzeVideoHistory` adds content factors (`kind: 'content'`) with the same evidence gates as before, plus `bestForShares` / `bestForComments` (1.5× the account's per-view rate). One approach can win views while another gets shared or commented on, so they are never folded into one winner.
- `LearningService` writes `history_content_<trait>` memory entries. The caption writer reads them through the learned summary.
- Not recorded on purpose: follower count, a virality score, hard-coded length or attention rules.

## Experiment engine (step 2, Nov 2026)

- `experiments.ts` judges each approach a creator uses (video format, angle, opening) against their usual result on their goal (`BusinessBrain.primaryGoal`):
  - reach is judged on median views;
  - engagement on likes, comments and shares per view;
  - followers on shares per view (proxy: TikTok doesn't report follows per video);
  - sales on comments per view (proxy).
- Status: `testing` under 3 settled posts, `scale` at ≥1.2× usual, `retire` at ≤0.8× after ≥6 posts, `improve` below usual, otherwise `steady`. The median means one viral video decides nothing.
- `SchedulingService.experimentState` caches the state per brand for 3 h; a goal change clears the cache (`forgetExperimentState`). New posts store `contentFormat`, which the scheduler's back-to-back nudge uses to spread formats, and `experimentNote`, one line shown in the approval queue. All of this is best-effort and can't block a post.
- `LearningService` writes an `experiments` memory entry for the caption writer. `GET /insights/history` returns `experiments`; the Intelligence page shows them with a goal picker.
- `BusinessBrainService.update` now writes only whitelisted fields (`pickEditableBrainFields`). The DTO is an interface, so the ValidationPipe never filtered it.
