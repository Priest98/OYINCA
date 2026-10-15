// Extracts oyinca.com into layers for the 3D fly-over.
// World units are CSS px of the 1440-wide desktop layout; textures are rendered at DPR 2.
// The hero video (oyinca-loop.mp4, no licence) is never captured: its slot shows
// assets/portrait-slot.jpg. Drop a licensed portrait in that file and re-run to swap it.
// Usage (from the repo root): node video-production/films/01-flythrough/extract-layers.cjs
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, 'assets');
const URL = process.env.SITE || 'https://oyinca.com';
const DPR = 2, PAD = 6, TILE = 3200;

// name, selector (nth match), kind, parent
const PIECES = [
  ['nav', '.ls-nav-inner', 'heroChip'],
  ['h1', '.ls-hero h1', 'heroTitle'],
  ['sub', '.ls-hero-sub', 'heroChip'],
  ['cta1', '.ls-hero-actions .ls-btn-primary', 'heroButton'],
  ['cta2', '.ls-hero-actions .ls-btn-quiet', 'heroButton'],
  ['phone', '.ls-hero-media', 'photoBig'],
  ['log', '.ls-log', 'flyRight'],
  ['approve', '.ls-log-actions span[data-primary]', 'chip', 'log'],
  ['h2a', '.ls-heading', 'chip', null, 0],
  ['ledYou', '.ls-ledger > div', 'card', null, 0],
  ['ledOy', '.ls-ledger-oyinca', 'card'],
  ['h2b', '.ls-heading', 'chip', null, 1],
  ['st1', '.ls-steps li', 'step', null, 0],
  ['st2', '.ls-steps li', 'step', null, 1],
  ['st3', '.ls-steps li', 'step', null, 2],
  ['st4', '.ls-steps li', 'step', null, 3],
  ['h2c', '.ls-heading', 'chip', null, 2],
  ['panel', '.ls-panel', 'hero3d'],
  ['share', '.ls-panel-foot span[data-primary]', 'chip', 'panel'],
  ['h2d', '.ls-heading', 'chip', null, 3],
  ['edit', '.ls-edit', 'photo'],
  ['h2e', '.ls-heading', 'chip', null, 4],
  ['plan1', '.ls-plan', 'plan', null, 0],
  ['plan2', '.ls-plan', 'plan', null, 1],
  ['plan3', '.ls-plan', 'plan', null, 2],
  ['plan4', '.ls-plan', 'plan', null, 3],
  ['h2f', '.ls-heading', 'chip', null, 5],
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => [`faq${i + 1}`, '#faq button, .ls-faq button', 'faq', null, i]),
  ['h2g', '.ls-close .ls-heading', 'chip'],
  ['closeBtn', '.ls-close .ls-btn', 'heroButton'],
];

(async () => {
  fs.mkdirSync(DIR, { recursive: true });
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: DPR, reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  await p.goto(URL, { waitUntil: 'networkidle', timeout: 90000 });
  await p.waitForFunction(() => !document.body.innerText.includes('Loading plans'), null, { timeout: 30000 }).catch(() => console.log('pricing still loading'));
  await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 80)); } scrollTo(0, 0); });

  // swap the unlicensed hero video for the portrait slot; hide the play toggle
  const slot = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(DIR, 'portrait-slot.jpg')).toString('base64');
  await p.evaluate((src) => {
    const v = document.querySelector('.ls-hero-media video');
    if (v) { const img = document.createElement('img'); img.src = src; img.alt = ''; v.replaceWith(img); }
    document.querySelectorAll('.ls-video-toggle, .ls-skip, nextjs-portal').forEach((n) => n.remove());
    const nav = document.querySelector('.ls-nav'); if (nav) { nav.style.position = 'absolute'; }
  }, slot);
  await p.waitForTimeout(800);

  // tag every piece
  const meta = await p.evaluate((pieces) => {
    const out = [];
    for (const [name, sel, kind, parent, nth] of pieces) {
      const el = document.querySelectorAll(sel)[nth || 0];
      if (!el) { out.push({ name, missing: true }); continue; }
      el.setAttribute('data-fly', name);
      const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
      const boxed = cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.borderTopWidth !== '0px';
      out.push({ name, kind, parent: parent || null, x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height, rad: boxed ? parseFloat(cs.borderTopLeftRadius) || 0 : -1 });
    }
    return { out, H: document.documentElement.scrollHeight, heroB: document.querySelector('.ls-hero').getBoundingClientRect().bottom + scrollY };
  }, PIECES);
  const missing = meta.out.filter((m) => m.missing).map((m) => m.name);
  if (missing.length) console.log('missing', missing.join(','));
  const layers = meta.out.filter((m) => !m.missing);

  // page plate: everything except top-level pieces (children ride on their parent's texture)
  const top = layers.filter((l) => !l.parent).map((l) => `[data-fly="${l.name}"]`).join(',');
  const hideTop = await p.addStyleTag({ content: `${top}{visibility:hidden!important}` });
  const PH = Math.ceil(meta.H);
  let tiles = 0;
  for (let y = 0; y < PH; y += TILE, tiles++) {
    await p.screenshot({ path: path.join(DIR, `page${tiles}.png`), fullPage: true, clip: { x: 0, y, width: 1440, height: Math.min(TILE, PH - y) } });
  }
  await hideTop.evaluate((n) => n.remove());

  // each piece alone on transparency, without its own CSS shadow (the engine draws shadows)
  for (const l of layers) {
    const kids = layers.filter((k) => k.parent === l.name).map((k) => `[data-fly="${k.name}"]`);
    const css = `html,body{background:transparent!important}
      *{visibility:hidden!important}
      [data-fly="${l.name}"],[data-fly="${l.name}"] *{visibility:visible!important}
      ${kids.length ? `${kids.join(',')},${kids.map((k) => k + ' *').join(',')}{visibility:hidden!important}` : ''}
      [data-fly="${l.name}"]{box-shadow:none!important}`;
    const tag = await p.addStyleTag({ content: css });
    await p.screenshot({ path: path.join(DIR, `${l.name}.png`), fullPage: true, omitBackground: true,
      clip: { x: l.x - PAD, y: l.y - PAD, width: l.w + 2 * PAD, height: l.h + 2 * PAD } });
    await tag.evaluate((n) => n.remove());
    l.pad = PAD;
  }
  fs.writeFileSync(path.join(DIR, 'layers.json'), JSON.stringify({ source: URL, captured: new Date().toISOString(), dpr: DPR, pageW: 1440, pageH: PH, heroB: meta.heroB, tileH: TILE, tiles, layers }, null, 1));
  console.log('page', PH, 'tiles', tiles, 'layers', layers.length);
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
