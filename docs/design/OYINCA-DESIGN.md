# Oyinca Design Intelligence System

Status: canonical. Updated 2026-10-15 (sage atelier redesign).

Oyinca should feel like a calm creative studio with an exceptional operator already at work. The public site earns attention through cinematic media and editorial composition. The product earns trust through clarity, speed, and precise state. Both modes share the same sage atelier palette (sculpted sage wall, matte ivory-sage panels, slate-green ink, terracotta and cream accents), typography, spacing, and interaction rules.

## Design DNA

The synthesis weights the references as requested: Runway 35%, Apple 20%, Superhuman 20%, Stripe 15%, Ferrari 10%. The percentages guide judgment; they are not a recipe for copying layouts or trade dress.

- **Cinematic focus:** one dominant story or product moment per viewport; supporting UI retreats.
- **Quiet hierarchy:** whitespace, scale, and contrast lead before decoration.
- **Operational speed:** frequent actions are easy to find, keyboard reachable, and stable during loading.
- **Legible complexity:** scheduling, performance, and automation remain understandable at a glance.
- **Scarce drama:** display type, glow, glass, and large imagery appear only where they increase meaning.

## Two modes, one system

Acquisition uses full-bleed art, strong crops, the display serif, broad section rhythm, and restrained staged motion. Product surfaces use the sans face, opaque panels, compact rhythm, tabular numerals, and immediate feedback. Auth and onboarding bridge the modes: one branded visual field beside a simple, focused form.

## Brand mark

The mark is the Latch (`apps/web/src/components/logo.tsx`): an open cream ring on a slate tile (#2E3D37) with a terracotta dot (#C98552) sitting in the ring's gap. It means the loop only closes when the creator approves. Use the tile as the app icon and favicon; on light ground the ring is slate, on dark it is cream; the one-colour version drops the terracotta. Wordmark: OYINCA in the sans face, extra bold, tracked 0.18em. Rasters: `public/icon.svg`, `public/apple-icon.png`, `public/app-icon.jpg`, `src/app/favicon.ico`.

## Surfaces and depth (2026-10-16)

- Depth comes from layering, not from repeating one shadow everywhere. The landing page puts its sections on one sheet that rises over the hero. The product sits on the fixed sculpted wall.
- Don't nest a card inside a card. For related values inside a panel (counts, health), use `.oy-strip`: one inset surface split by hairlines.
- The overview has a single header holding the greeting, the status and the one next action. See "Simplicity pass" below for what Home shows.
- Product pages share one content width (`max-w-6xl`); only the calendar is wider. Settings keeps its narrower reading measure.
- No product text is set below 11px. Animated counts show the real value until they are seen, and screen readers always get the real value.

## Tokens

The implementation source is `apps/web/src/styles/tokens.css` and the shared motion/spacing block in `apps/web/src/app/globals.css`.

| Family | Contract |
|---|---|
| Canvas | `--surface-canvas` plus `--wall-image` (`.oy-wall`): the sculpted sage wall in light, deep grey-green in dark. Backdrops are pre-lit images from `apps/web/scripts/sculpture/render.py`, never live filters |
| Panels | `--surface-panel`, `--surface-raised`, `--surface-recessed`; material = `--panel-fill` + `--panel-sheen` + green-tinted `--elevation-*` (matte, lit top edge, soft ambient occlusion). `.oy-orb` marks a panel or page title |
| Warm accents | `--accent-warm` (terracotta), `--accent-warm-deep` (rust, text-safe fill), `--accent-cream`, `--accent-sage`; Tailwind's stock blue/violet/amber/green utilities are remapped to these in `globals.css` |
| Actions | `--action-primary`, `--action-secondary`, one primary per region |
| Text | `--text-primary`, `--text-secondary`, `--text-muted`, `--text-on-accent` |
| Borders | `--border-subtle`, `--border-interactive`, normally 1px |
| Focus | `--focus-ring`, visible at 2px with offset |
| Controls | 40px compact, 44px standard, 48px prominent |
| Radius | 8, 12, 18, 24px; full pill only for islands, chips, and selected CTAs |
| Width | 440px forms, 65ch prose, 1200px standard, 1440px work views |
| Spacing | 4px base through 48px product rhythm; 64–128px acquisition rhythm |

## Typography

Inter is the product and body face. Playfair Display is reserved for brand display moments. UI labels use sentence case. Essential copy never uses tiny tracked capitals. Data columns use tabular figures. Hero copy should communicate the product in one glance: Oyinca plans, creates, schedules, publishes, and learns for the user.

## Surface rules

Opaque panels are the dashboard default. Use elevation 1 for grouped work, 2 for interactive hover, 3 for popovers, and 4 for blocking dialogs. Do not lift static cards. `cinematic-glass` is limited to floating marketing or overlay moments. Avoid nested cards where a divider and spacing communicate the group.

## Responsive behavior

Design mobile by task sequence. At 360–430px, preview precedes controls, tables become labeled rows or gain local overflow, calendar becomes agenda-oriented, and primary actions remain visible above the keyboard. The document itself never scrolls horizontally. At 1440px, line length stays bounded and dense work can use the wide content token.

## Accessibility and performance

Normal text targets 4.5:1 contrast; large text and essential boundaries target 3:1. Status always pairs color with text or icon. Inputs remain 16px on mobile. Controls target at least 44px except explicitly dense desktop controls. Content and controls exist without animation. Blur and continuous effects are scarce because they cost compositing time and visual attention.

## Motion

Tokens live in `app/globals.css` and are mirrored for Framer Motion in `lib/motion.ts`: `--duration-fast` 120ms (feedback), `--duration-base` 200ms (component state), `--duration-page` 280ms (page sections), `--duration-slow` 360ms, `--duration-promo` 700ms (acquisition sequences only), `--duration-exit` 160ms; easings `--ease-premium` (entrances), `--ease-standard` (state), `--ease-exit`; `--stagger` 60ms. Product pages animate opacity and small transforms only. The dashboard is wrapped in `MotionConfig reducedMotion="user"`, and CSS motion is disabled under `prefers-reduced-motion`. GSAP, Lottie and Remotion stay out of the product bundle; video work (launch films, fly-overs) is rendered separately.

## Copy and state rules (2026-10-15)

- Labels are sentence case. `text-overline` is a readable sentence-case group label, never tiny tracked capitals.
- Platform enums are never shown raw: use `platformLabel()` (web) or `platformName()` (API messages) — "TikTok", not "TIKTOK".
- Status must match the underlying state. A missing file is "No preview", not "Published"; a failed post is listed with its reason and a Retry action (`components/dashboard/FailedPosts.tsx`) on Home and Published.
- One home per setting. Who presses post, the kind of business and how often to post live on Autopilot, which is a tab of Settings.
- A selected option in a choice group uses `.choice-active` (token-based), not per-control colour tints.
- Hide controls that cannot complete their job (e.g. comment replies stay hidden while replies cannot be sent).

## Sage atelier (15 Oct 2026)

Reference: a set of matte panels arranged one wide and one small, then three, set into a sculpted sage room with felt-like forms in front of and behind them. Translation rules:

- Text sits on panels, or on the calm part of the wall. Muted ink on the bare wall must be checked against the rendered image (the renderer keeps the app wall bright enough for `--text-muted` at 4.5:1 on average).
- Forms frame content and may overlap a panel's empty lower edge, never its text.
- Chart and diagram slices use the muted hues stepped to pass colour-blind separation (`--pie-*` in `home.css`) and always carry labels.
- Landing hero: copy unchanged on the wall; panels show real Oyinca surfaces (draft with Oyinca's notes, TikTok privacy choice, the four steps, the suggested time, comment/duet/stitch). Product dashboard: the same wall behind the shell, every card in the panel material.

## Motion system (16 Oct 2026)

- Tokens: `--duration-*`, `--ease-premium|standard|exit|sheet` in `globals.css`, mirrored in `lib/motion.ts` (Motion) with `gsapEase` equivalents for GSAP.
- Runtime by job: CSS for press feedback, dialogs (Radix `data-state`), checklist ticks; Motion (framer-motion) for React presence/layout (route settle, sliding nav pill, approval and failed-post exits, notices, the notification island); GSAP for the landing's authored timeline and scroll reveals. One engine per element and property.
- Product rules: animations follow real state only (an approved card leaves after the API returns; a failed retry keeps the post; pipeline ticks follow `processingStage`/engine events). No fake progress. Route content settles in 280 ms with no exit wait.
- Reduced motion: `MotionConfig reducedMotion="user"` in the dashboard, the global CSS kill-switch, and GSAP never loaded on the landing page.
- Checks: `tests/e2e/landing-motion-check.cjs`, `tests/e2e/dashboard-motion-check.cjs`, `tests/e2e/notification-island-check.cjs`.

## Mobile app interface (26 Oct 2026)

The Android/iOS app opens `/app`, a mobile-first interface in the same palette (forest, ivory and sage surfaces, terracotta and cream accents) with its own type pairing: Bricolage Grotesque for greetings, screen titles and big numbers (emphasis by terracotta colour, never italics), Plus Jakarta Sans for everything read and tapped. The website keeps Playfair Display and Inter. Its layout language: a large display greeting, one dark forest "hero" card per screen holding the next thing that matters, cream pill actions with a round arrow, soft rounded tiles for numbers, Moya-style list rows (thumbnail, two lines, round action), a product-page review screen with a sticky Approve bar, and a floating forest pill navigation with a raised terracotta Create button. Kayo appears as an assistant card with suggestion chips. Auth screens are full-bleed imagery with pill buttons and a bottom sheet for the form. Tokens live in `app/app/mobile.css` (`--m-*`), mapped onto the canonical palette; touch targets stay at least 44px.

Apple-guideline pass (26 Oct 2026): the bottom bar shows tab names (11px minimum); muted text is #57645E (5.3:1 on the canvas); count badges use deep terracotta (white 5.5:1); appearance follows the phone's Light/Dark setting with no in-app switch, and the native status bar is painted to match; removing a post asks first in a bottom sheet; videos in thumbnails carry a play mark. Motion is brief and optional: screens fade in (opacity only, so fixed bars stay anchored), list rows cascade, the selected tab's highlight slides, pressed items give slightly, Insights bars rise once, pull down to refresh on Home, Review and Calendar; all off under Reduce Motion.

**Cards (26 Oct 2026).** The signature is the post card (`PostCard` in `components/mobile/parts.tsx`): the creator's own photo or video fills the card (radius 30), a frosted panel floats inside its bottom edge with the caption, the time and one round cream action, and a glass chip names the platform and media type. The Review list uses it; Published history is a two-column grid of smaller media cards (`MiniCard`) with a glass "Live" chip; scheduled posts stay as agenda rows with the time in its own pill. Home tiles carry an icon in a circle and one plain status line. Radii follow importance: post cards 30, hero 32, tiles 24, rows 24, chips round. Glass follows Apple's two-layer rule: only floating controls (the navigation bar, chips on media) are frosted; card surfaces stay solid. Everything frosted turns solid under Reduce Transparency, and a scroll-edge fade sits beneath the navigation bar.

**App copy (26 Oct 2026): minimal.** Every line in /app does one job in as few words as it takes. Rules: a verb on every action ("Review", "Remove", "Keep"), and the result reuses it ("Approved", "Removed"); errors say what failed and what to do in one short line ("Couldn't load." with Retry, "Wrong email or password."); empty states are two to four words plus one action ("All clear", "New post"); no "your", "please" or "right now" unless the sentence needs it; numbers instead of sentences ("3 to review."); island titles fit the compact pill ("Writing caption", "Posting to TikTok", "Didn't publish").

**Status island** (`components/mobile/StatusIsland.tsx`, `lib/island.ts`): a near-black pill at the top of every signed-in screen that shows what Oyinca is doing right now (uploading with a percentage ring, writing a caption, posting to TikTok) and how it ended (ready for review, posted, didn't publish, offline). Tap to expand it for one more line and an action. It reads live engine events itself; pages report local moments with `showIsland()`. One activity at a time: failures beat work in progress beat finished notes. It is hidden when nothing is happening, and on the Create screen for upload steps that screen already shows. On iOS it must not sit around the real Dynamic Island (Apple: "Don't add elements to your app that draw attention to the Dynamic Island").

## Simplicity pass (11 Nov 2026)

The test for every screen: could a first-time user tell what to do without being told?

- **Menu: five jobs and Settings.** Home, Upload, Review, Calendar, Results, then Settings. Pages that overlap share one item and are linked by tabs the shell renders above the page (`SECTION_TABS` in `DashboardShell.tsx`, `components/ui/SectionTabs.tsx`): Calendar = Week + List; Results = Posts + Activity + What works; Settings = General + TikTok + Autopilot. Routes are unchanged, so old links still work. Creator and Agency sections still appear for those plans. The phone tab bar shows the same five jobs; Settings is in the menu.
- **Review carries its count** in the menu (`.oy-nav-count`), so "what needs me" is visible from every page.
- **Home is one column** (`max-w-3xl`) and shows only what needs the user: problems (connection, failed posts), the first-run checklist, the drafts to review, the next post, and three counts. Cards with nothing to say are not rendered: no empty "performance" or "recommends" placeholders, no TikTok card when the connection is healthy, no plan card for paid plans. The workflow diagram lives on Autopilot.
- **Autopilot** opens with the on/off switch, then the live steps, "Who presses post?", the kind of business and how often to post. Counts, system checks and the activity list sit behind "Show details".
- **Words.** Page names say the job (Upload, Review, Results, What works). Prefer "post", "approve", "OK" over "publish", "approval queue", "workflow", "persona", "mode". Never describe Oyinca as creating content: it works on videos the user already made. Errors are one line: what failed and what to do ("Couldn’t load. Your posts are safe.").

## Calendar moves (11 Nov 2026)

- **Two views.** Week (seven day columns) and Day (one day by the hour). A day's heading opens it by the hour. The same card is used in both, with a shared layout id, so it glides to its new place instead of jumping.
- **Dragging uses pointer events**, so it works with a mouse and with touch. With a mouse the whole card can be picked up after a few pixels of travel; on touch only the grip starts a drag, so the rest of the card still scrolls the page. A plain click or tap opens the post. Near the top or bottom edge the page scrolls.
- **Drop targets** carry `data-drop`: `day:YYYY-MM-DD` keeps the post's time of day, `slot:YYYY-MM-DD:HH` sets the hour on the brand's clock. Hours that have passed are not targets.
- **The server decides.** After a drop the card sits in its new slot marked "Saving…". "Moved to …" is shown only when the scheduling API has answered; a refusal shows the reason and the card returns to where the server still has it.
- Check: `tests/e2e/calendar-drag-check.cjs` (mouse and touch, day and hour, slow and refused responses, no overflow at 360 to 1440).

## Results, Oyinca Brain and Kayo (11 Nov 2026)

- **Results opens with three answers** (`components/intelligence/ResultsStory.tsx`): are my posts doing better (typical views per video in the last two finished months, rule in `lib/results-story.ts`), the best posts, and the strongest finding. Too little data reads "Oyinca is still learning". Free plans, unconnected accounts and failed loads show nothing there. Chart columns rise once (`.oy-col-rise`).
- **Oyinca Brain** (`/dashboard/brain`, a Settings tab): four groups that open, Brand, Audience, Content and Performance. Every line is something the owner typed or a stored memory entry (`lib/brain-groups.ts`), with where it came from and how sure Oyinca is in three plain words. Repeated per-draft entries are counted, not listed; wording written for the model is never shown. A learned line leaves only after the server confirms. No decorative network.
- **Kayo is the fluffy creature** drawn in `components/kayo/KayoArt.tsx`: slate body, cream belly, terracotta honey drop (colours are the `--kayo-*` properties in `styles/kayo.css`). Use that component everywhere; never a raster copy or a second character.
- **Kayo has five moods** (`lib/kayo-mood.ts`): idle, welcome, working, success, concern, set by real engine events through `useKayoMood`. The mood picks the expression and one small transform-only move. Idle is still. Reactions play once. Empty screens may also use the `resting` and `approval` poses. The landing figure breathes with the separate `scale` property so it never fights GSAP.

## Results motion (30 Nov 2026)

Results is where creators check how their posts did, so it is allowed a little more life than other product pages. The rule stays the same: motion shows real numbers and never decorates.

- **Trend line** (`components/charts/Sparkline.tsx`): a small line per post, drawn from the post's real saved TikTok snapshots (`GET /brands/:brandId/posts/performance-trend`, newest 14 per post, newest 100 posts). It draws itself once (stroke length, 0.9s) and ends in a dot with three short pulses on the top post only. Fewer than two real points draws nothing. It has a text description for screen readers and the numbers sit next to it.
- **Count-up** (`CountUp`, new `group` and `fromPrevious` options): views roll up when a row scrolls into view and, after Refresh numbers, continue from the old value to the new one (189 to 203), not from 0.
- **Milestone badge** (`components/results/MilestoneBadge.tsx`, `lib/results-motion.ts`): "200+ views" for the highest milestone reached. It pops with a small burst only when views really passed a milestone since this browser last looked (last-seen views in localStorage; a first visit or blocked storage means no pop). Milestones: 50, 100, 200, 300, 500, 750, 1K, 2K, 5K, 10K, 25K, 50K, 100K, 250K, 500K, 1M.
- **Top post spotlight** (`components/results/TopPostSpotlight.tsx`): the best post by latest views in a card with a soft warm glow (`--accent-warm`), and the next four as bars that fill toward it (transform only). Bar length is each post's share of the top post's views.
- **Always**: honour `prefers-reduced-motion` (lines appear drawn, no pop, no pulse, bars full), no invented values (no random or placeholder data), content readable without animation, tokens only. If the trend request fails the page still shows posts and numbers.

### What works (30 Nov 2026)

The same rules carry to `/dashboard/intelligence` (What works): stat tiles count up (`CountUp`; numbers of 10,000 or more stay abbreviated and static), the best video tile gets the Results warm glow with a trophy, bars in `BarList` fill from the left and findings and top/bottom rows settle in a few ms apart (`.oy-bar-fill`, `.oy-rise-in` in `globals.css`, transform and opacity only, skipped under reduced motion). Column charts with six or fewer columns cap column width so a two-month trend is not two slabs. All values are the real numbers from `/insights/history`.

The admin Content stats page (`/dashboard/admin/content`) uses the same pieces: stat tiles count up (`CountUp` now takes `formatValue` so 1.2K counts too), bars and columns animate through the shared charts, and findings and table rows settle in a few ms apart.
