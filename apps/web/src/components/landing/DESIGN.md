# Landing design context

Use `docs/design/OYINCA-DESIGN.md` as the canonical system. This folder owns Oyinca's cinematic acquisition mode: one dominant visual, minimal copy, editorial display type, dynamic-island navigation, and one primary CTA per viewport band. Keep headline meaning and primary actions in HTML and available without animation. Scope GSAP and Lenis here, clean them up on unmount, and provide a complete reduced-motion state.

Do not import landing treatments into dashboard components. Glass, glow, oversized display text, parallax, and full-bleed media are deliberate story tools rather than default decoration.

## Home page (2026-10-15)

`app/page.tsx` composes `Nav`, `HomeHero`, the sections in `HomeSections.tsx`, `Pricing`, `FAQ` and `Footer`, styled by `styles/home.css` (`ls-` prefix). The page renders in the light acquisition mode through a `light` class on its wrapper, whatever the dashboard theme is, so `home.css` reads the base tokens (`--bg-base`, `--text-primary`, ...) rather than the `:root` aliases, which resolve against `<html>`.

- One motion moment: the hero working log arrives line by line, once. Reduced motion shows the final state and the hero clip does not autoplay; the clip always has a pause control.
- Numbered markers appear only on the four-step sequence. No eyebrow labels, arrow icons on buttons or invented metrics.
- `faq-items.ts` feeds both the FAQ and its FAQPage structured data; `public/llms.txt` summarises the product for AI search.
