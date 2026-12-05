# Kayo: the character

Kayo is Oyinca's character and in-app guide: a small fluffy creature with a honey drop on its head (Oyin is honey in Yoruba). It replaced the earlier human render in December 2026. The name stayed.

## Source

`apps/web/src/components/kayo/KayoArt.tsx` is the only drawing. It is inline SVG, so there are no image files to export or keep in step. Colours are the `--kayo-*` properties in `apps/web/src/styles/kayo.css`.

## Poses

| Pose | Used for |
| --- | --- |
| `idle` | Default, still. |
| `welcome` | Landing, setup, first visit: waving. |
| `working` | An upload is being prepared: pencil. |
| `success` | Approved or published: smiling, arms up. |
| `concern` | Publish failed, page not found: brows up. |
| `approval` | Something waits for the user: holding a card. |
| `resting` | Nothing waiting: eyes closed. |

`crop="face"` frames the head for round avatars.

## Rules

- Motion is optional and off under reduced motion.
- The drawing is decorative unless it is given a `label`.
- Never state success with the picture alone; the words carry the meaning.

The share image `apps/web/public/og-kayo.jpg` is the one raster that contains Kayo. Re-render it if the drawing changes.
