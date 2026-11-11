# Kayo: asset brief for an interactive character

Status: brief for commissioning. Nothing here is built yet.

## Where Kayo is today

Kayo is three flat images (`apps/web/public/kayo/`): a 192px avatar, a 496 by 1112 crop and a 496 by 1504 full figure. With one flat picture the product can scale, tilt and lift him, and it does:

- the landing figure breathes (a 0.8% rise over 6.5 seconds);
- the help button avatar nods once per session, lifts when a post is approved or published, tilts when a publish fails, and breathes while an upload is being prepared.

It cannot blink, turn his head or change his expression. Those need a character built in layers.

## What to commission

A Rive character (`.riv`), which is the best fit for a product companion: one small file, real-time, and driven by inputs the app already has.

**Deliverable**

- One `.riv` file with one artboard for the avatar (square, head and shoulders) and one for the full figure. Target under 150 KB per artboard.
- Vector, or raster layers at 3x the largest display size (the landing figure shows at up to 620 CSS px wide).
- The same look as the approved render: black Oyinca hoodie, phone in hand, friendly and contemporary, not childish.

**One state machine named `Kayo` with these inputs**

| Input | Type | Meaning |
| --- | --- | --- |
| `mood` | Number 0 to 4 | 0 idle, 1 welcome, 2 working, 3 success, 4 concern. The app already produces exactly these five (`apps/web/src/lib/kayo-mood.ts`). |
| `lookX`, `lookY` | Number -1 to 1 | Optional. Eyes and head follow the pointer a little on wide screens. |

**States**

- **Idle:** slow breathing, a blink every 4 to 7 seconds at random, an occasional small weight shift. Calm enough to sit beside text someone is reading.
- **Welcome:** a nod and a brief smile, about 1.5 seconds, then idle.
- **Working:** attentive, eyes down to the phone, about a 2.5 second loop.
- **Success:** a smile and a small lift or fist close, about 1.5 seconds, then idle. No confetti.
- **Concern:** brows together, a small head tilt, about 2 seconds, then idle. Not alarmed.

**Rules**

- Every reaction returns to idle by itself.
- A still pose must exist for people who turn motion off (the app will show frame 0 of idle).
- No sound.

## Also useful now

A larger export of the existing render (at least 1500px wide for the crop). The current 496px file is soft on large and high-density screens, and a larger one improves the landing page immediately, whatever is decided about Rive.

## How it plugs in

`KayoAvatar` in `apps/web/src/components/kayo/Kayo.tsx` is the only place Kayo's motion lives. It takes a `mood`. Swapping its `<img>` for a Rive canvas, loaded only where Kayo appears, changes no other screen. The Rive runtime is not installed until a file exists.
