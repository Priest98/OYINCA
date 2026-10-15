# 01 · Oyinca 3D fly-over

14.5 s · 60 fps · masters: **1080×1920 (9:16, primary)** and **1920×1080 (16:9, website)**; 1440×1152 reference also available (`?fmt=ref`).
Source: the live oyinca.com landing page, extracted into layers by `extract-layers.cjs` (real DOM, real copy, captured 15 Oct 2026).

## Rights
- The hero video (`/hero/oyinca-loop.mp4`, its poster and the portrait in it) is **not used**: no licence on file. Its phone frame shows `assets/portrait-slot.jpg`, an abstract brand still. To add a licensed portrait later, replace that file (9:16, ≥780×1386) and re-run `extract-layers.cjs`; nothing else changes.
- Everything else on screen is Oyinca's own page, fonts (Inter, Playfair Display, OFL) and logo.
- Music: original, synthesised from scratch (`audio/score/`), added only after the silent preview is approved.

## Beats
| Time | Shot | What moves |
|---|---|---|
| 0.0–1.4 | Low, tilted camera over the hero | Headline, sub, both buttons lift off the page; four Oyinca monogram tiles burst out of "Start free" |
| 1.1–2.7 | Same, gliding down | Phone frame rises high; "Oyinca's notes" card flies right, its Approve button lifts off the card |
| 1.6–3.0 | Ledger | "Two jobs are yours." lifts; the You / Oyinca columns rise |
| 2.4–3.2 | Four steps | Steps 1→4 rise in sequence |
| 3.0–4.0 | **Approval panel** | "Posting to TikTok as Ada's Kitchen" rises as a thick card, Share button lifts; camera weaves right to it (9:16) |
| 4.0–5.0 | Learning card | The edit card lifts; a monogram tile passes close and blurred at the frame edge |
| 5.0–6.5 | Pricing | Four plans rise left to right, Pro highest with a visible edge |
| 6.5–7.6 | FAQ | Questions ripple up one by one |
| 7.6–8.3 | Close band | Camera slows on the navy "Start with one video." |
| 7.8–9.3 | Rise | Everything settles back; camera climbs and flattens to the whole page |
| 9.3–10.0 | Push in | Page crops to the hero and becomes a card |
| 10.0–14.5 | End card | OYINCA badge · "Start with one video." · *oyinca.com* · monogram tiles drift |

## Formats
- 9:16: narrower view, the camera weaves to the featured element of each section (`FOCUS` table), softer foreground blur.
- 16:9: near-centred camera, full width of the page in view; end card scaled for a landscape hero.

## Commands
```
node video-production/films/01-flythrough/extract-layers.cjs          # refresh layers from oyinca.com
cd video-production/films/01-flythrough && python3 -m http.server 8767
node stills.cjs 916 stills 1 0 2 3.5 5 8 10.5                         # preview stills
node render.cjs 916 60 8 oyinca-flyover-916.mp4                         # final (≈1.5–2 h on this machine)
node render.cjs 169 60 8 oyinca-flyover-169.mp4
```
