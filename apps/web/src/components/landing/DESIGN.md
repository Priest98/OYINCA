# Landing design context

Use `docs/design/OYINCA-DESIGN.md` as the canonical system. This folder owns Oyinca's cinematic acquisition mode: one dominant visual, minimal copy, editorial display type, dynamic-island navigation, and one primary CTA per viewport band. Keep headline meaning and primary actions in HTML and available without animation. Scope GSAP and Lenis here, clean them up on unmount, and provide a complete reduced-motion state.

Do not import landing treatments into dashboard components. Glass, glow, oversized display text, parallax, and full-bleed media are deliberate story tools rather than default decoration.

## Home page (2026-10-15)

`app/page.tsx` composes `Nav`, `HomeHero`, the sections in `HomeSections.tsx`, `Pricing`, `FAQ` and `Footer`, styled by `styles/home.css` (`ls-` prefix). The page renders in the light acquisition mode through a `light` class on its wrapper, whatever the dashboard theme is, so `home.css` reads the base tokens (`--bg-base`, `--text-primary`, ...) rather than the `:root` aliases, which resolve against `<html>`.

- Hero (sage atelier, 15 Oct): copy on the sculpted sage wall (`/sculpture/landing-*.webp`); on the right a board of matte panels, one wide and one small then three: the draft (clip + Oyinca's notes), who can view it, the four steps, the suggested time, and allow comment/duet/stitch. A pale felt form (`/sculpture/form-foreground.webp`) rests against the board's lower edge. Hero type, sizes, weights, copy and line wraps are unchanged; the copy column keeps the original grid so every line wraps as before. Below 900px the board drops the steps and time panels.
- Phones (<900px): navigation is a Dynamic Island, a black pill (mark + two-line menu glyph) inside the safe area that springs open (iOS sheet curve, 460ms; instant under reduced motion) into the full menu; Escape and links close it and focus returns to the toggle. The hero is one full-bleed frame: the clip edge to edge, headline and actions at the foot over a dark fall-off, the secondary action as a rule-led text link. The panel board returns at 900px.
- Sections (sage atelier): every band is a wall of the same room (`/sculpture/band-right.webp`, `band-left.webp` alternating so the copy side stays calm; `band-close.webp` for the dusk-toned closing band). Ledger columns, the four steps (number in a raised disc whose ring fills a quarter per step), the review panel, the edit card, plans (Pro raised highest) and the FAQ list are matte panels; bullets use the warm orb. The footer is the room's light floor.
- Motion (16 Oct): `LandingMotion.tsx` owns all landing choreography with GSAP + ScrollTrigger + SplitText, fetched only when motion is allowed. Hero: headline lines rise from a mask, actions follow, panels lift one by one, the felt form rises last; pointer depth on wide screens; board and form drift at different rates as the hero scrolls away. Phones: clip settles, island drops, headline rises. Sections: headings and panels rise once on entry; the step rings fill a quarter at a time. One context/matchMedia reverted on unmount; the split is reverted after landing; an inline script pre-hides only the hero's animated parts (with a 1.4 s CSS failsafe). Reduced motion: no GSAP download, static page. The notes log still arrives line by line in CSS. A hairline thread beside the notes fills in step with it. Reduced motion shows the final state and the hero clip does not autoplay; the clip always has a pause control.
- Numbered markers appear only on the four-step sequence. No eyebrow labels, arrow icons on buttons or invented metrics.
- `faq-items.ts` feeds both the FAQ and its FAQPage structured data; `public/llms.txt` summarises the product for AI search.

- Auth (login, register, forgot/reset password, verify email) share `styles/auth.css`: a matte panel with the warm orb on its heading, recessed 16px inputs and a pill submit, on the same sculpted wall as the landing page.

## Continuous sheet and phone flow (2026-10-16)

- Every section between the hero and the close sits on one matte sheet (`.ls-sheet` in `app/page.tsx`). It rises over the hero with 28px (24px on phones) rounded shoulders and settles onto the dark close band, so the page reads as one surface rather than stacked blocks.
- Superseded 5 Dec 2026: sections on the home sheet are flat `--ls-canvas`; the sculpted art is kept for the hero and the close band (search pages are unchanged).
- Wide screens: Learning and FAQ use the two-column reading layout (heading left, content right; the FAQ heading is sticky).
- Phones: sections are 56px apart. The steps are one panel with four rows, the plans stack with Pro first, and the footer link groups sit side by side.
- The hero copy, fonts, sizes and weights are unchanged.

## Visible by default (2026-10-26)

- Section headings are never animated or hidden: they are present for readers, screen readers and crawlers without scrolling. Panels may settle a few pixels on entry but never start invisible (no opacity). Only the hero keeps its on-load entrance (with the 1.4 s failsafe).
- The approval section shows a real screenshot of the app (`public/landing-approval.webp`, captured from the Approval queue with sample data, labelled as such), not a typed mockup. Re-capture it when that screen changes.
- No all-caps eyebrow over the hero and no decorative dots. The ledger is two ruled columns and the wide-screen steps an open numbered row, so not every block is a card.
- The pricing stream fallback carries the real heading, so the first HTML a crawler receives never reads "Loading plans…".

## Search landing pages (2026-10-27)

`SeoLanding.tsx` renders the search pages from `seo-pages.ts` (`/tiktok-scheduler`, `/tiktok-caption-generator`, `/ai-social-media-manager`, `/tiktok-marketing-nigeria`): campaign hero with a breadcrumb, the four real steps (the only numbered sequence), plain sections on the alternating sculpted walls, a visible FAQ (also FAQPage data), links to the other guides, one Start free action. Each page carries WebPage, BreadcrumbList and FAQPage JSON-LD, its own canonical and social preview, and is listed in `sitemap.ts`, the footer and `public/llms.txt`. Claims must stay true of the product: no invented numbers, ratings or quotes, and no feature claim before it works in production. After deploying page changes, run `node scripts/indexnow.cjs` to notify Bing.

## Journey card (2026-11-11)

The hero's card now tells the product's whole story in one place. Server-rendered it shows the "Ready for your review" moment with a four-part rail (upload, write, approve, post). When motion is allowed, `LandingMotion.tsx` (`buildJourney`) plays the trip on a loop of about eleven seconds: the video uploads, the caption arrives word by word, Approve is pressed, a tick draws and the post goes live. Rules:

- It only shows what the product really does, in order. It never shows Oyinca making a video.
- Transforms, opacity and the `--f` fill only; the card's size never changes (checked across a full loop).
- It has a pause control (anything that moves for more than five seconds needs one), rests while the hero is off screen, and is cleaned up with the rest of the landing motion. Reduced motion: no loop, no control, the static review moment.
- The moving text is hidden from assistive tech; the group label describes the journey.
- Wide screens only for now: below 900px the card is hidden, as before.

## Landing fixes (2026-12-05)

- Each of the four steps shows a real phone-app screen (`public/landing-step-1.webp` to `-4.webp`, 390x600 captured at 2x, resized to 585x900), and the approval section shows the phone review screen with its Approve button. All use sample data (the frame from `public/sample/oyinca-sample.mp4`) and say so. Re-capture them when those screens change.
- Phone pricing order is set in `Pricing.tsx`, not CSS, so reading and keyboard order match the screen.
- Footer columns: Product, Guides (search pages), Compare, Account, Legal and support.
- Sign-up buttons read "Start free".
