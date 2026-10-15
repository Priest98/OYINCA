# Landing design context

Use `docs/design/OYINCA-DESIGN.md` as the canonical system. This folder owns Oyinca's cinematic acquisition mode: one dominant visual, minimal copy, editorial display type, dynamic-island navigation, and one primary CTA per viewport band. Keep headline meaning and primary actions in HTML and available without animation. Scope GSAP and Lenis here, clean them up on unmount, and provide a complete reduced-motion state.

Do not import landing treatments into dashboard components. Glass, glow, oversized display text, parallax, and full-bleed media are deliberate story tools rather than default decoration.

## Home page (2026-10-15)

`app/page.tsx` composes `Nav`, `HomeHero`, the sections in `HomeSections.tsx`, `Pricing`, `FAQ` and `Footer`, styled by `styles/home.css` (`ls-` prefix). The page renders in the light acquisition mode through a `light` class on its wrapper, whatever the dashboard theme is, so `home.css` reads the base tokens (`--bg-base`, `--text-primary`, ...) rather than the `:root` aliases, which resolve against `<html>`.

- Hero (sage atelier, 15 Oct): copy on the sculpted sage wall (`/sculpture/landing-*.webp`); on the right a board of matte panels, one wide and one small then three: the draft (clip + Oyinca's notes), who can view it, the four steps, the suggested time, and allow comment/duet/stitch. A pale felt form (`/sculpture/form-foreground.webp`) rests against the board's lower edge. Hero type, sizes, weights, copy and line wraps are unchanged; the copy column keeps the original grid so every line wraps as before. Below 900px the board drops the steps and time panels.
- Phones (<900px): navigation is a Dynamic Island, a black pill (mark + two-line menu glyph) inside the safe area that springs open (iOS sheet curve, 460ms; instant under reduced motion) into the full menu; Escape and links close it and focus returns to the toggle. The hero is one full-bleed frame: the clip edge to edge, headline and actions at the foot over a dark fall-off, the secondary action as a rule-led text link. The panel board returns at 900px.
- Sections (sage atelier): every band is a wall of the same room (`/sculpture/band-right.webp`, `band-left.webp` alternating so the copy side stays calm; `band-close.webp` for the dusk-toned closing band). Ledger columns, the four steps (number in a raised disc whose ring fills a quarter per step), the review panel, the edit card, plans (Pro raised highest) and the FAQ list are matte panels; bullets use the warm orb. The footer is the room's light floor.
- One motion moment: the hero working log arrives line by line, once. A hairline thread beside the notes fills in step with it. Reduced motion shows the final state and the hero clip does not autoplay; the clip always has a pause control.
- Numbered markers appear only on the four-step sequence. No eyebrow labels, arrow icons on buttons or invented metrics.
- `faq-items.ts` feeds both the FAQ and its FAQPage structured data; `public/llms.txt` summarises the product for AI search.

- Auth (login, register, forgot/reset password, verify email) share `styles/auth.css`: a matte panel with the warm orb on its heading, recessed 16px inputs and a pill submit, on the same sculpted wall as the landing page.
