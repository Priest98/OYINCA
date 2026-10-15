# Oyinca video production

Separate from the app: not an npm workspace member, not imported by apps/*, never deployed.

```
brand/            logo SVG, fonts, tokens.json (from the app's design tokens)
captures/site/    full-page captures of https://oyinca.com (desktop 1440@2x, mobile 390@3x)
captures/app/     real dashboard captures/recordings (demo brand or real demo account)
films/01-flythrough/    WebGL seek(t) page + layer extraction (3D landing fly-through)
films/02-product-demo/  Remotion project: real UI recordings, captions, score
films/03-founder-story/ Remotion project: founder footage, narration, captions
audio/score/      original music (synthesised) · audio/voice/ founder narration (not committed)
footage/          founder video and photos (not committed)
scripts/          capture, render, loudness and safe-zone checks
renders/          MP4 outputs (not committed)
```
