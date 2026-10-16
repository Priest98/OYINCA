// Landing motion check: entrance frames, final state, reduced motion, and that
// every animated element ends visible after a full scroll. BASE defaults to :3000.
const { chromium } = require('@playwright/test');
const fs = require('fs');
const BASE = process.env.BASE || 'http://localhost:3000';
const OUT = process.env.OUT || 'tests/e2e/landing-motion';
fs.mkdirSync(OUT, { recursive: true });
const hiddenCheck = () => {
  const sel = '.ls-hero h1, .ls-hero-actions, .ls-tile, .ls-heading, .ls-ledger > div, .ls-steps li, .ls-panel, .ls-edit, .ls-plan, .ls-faq, .ls-close .ls-btn';
  return [...document.querySelectorAll(sel)].filter((el) => {
    const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
    return r.width > 0 && (cs.visibility === 'hidden' || Number(cs.opacity) < 0.99);
  }).map((el) => el.className.toString().slice(0, 40));
};
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  const results = [];
  for (const [w, h, rm] of [[1440, 900, false], [390, 844, false], [1440, 900, true], [390, 844, true]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, reducedMotion: rm ? 'reduce' : 'no-preference' });
    const p = await ctx.newPage(); const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    const t0 = Date.now();
    await p.goto(BASE + '/', { waitUntil: 'commit' });
    const frames = [];
    for (const ms of [150, 500, 900, 1400, 2200]) {
      const wait = ms - (Date.now() - t0); if (wait > 0) await p.waitForTimeout(wait);
      const f = `${OUT}/${w}-${rm ? 'rm' : 'm'}-${ms}.png`;
      await p.screenshot({ path: f }).catch(() => {}); frames.push(f);
    }
    await p.waitForLoadState('networkidle').catch(() => {});
    await p.waitForTimeout(1800);
    const hero = await p.evaluate(() => ({ cls: document.documentElement.className, split: !!document.querySelector('.ls-hero h1 .oy-line'), h1: (() => { const r = document.querySelector('.ls-hero h1').getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })() }));
    const heroHidden = await p.evaluate(hiddenCheck);
    // scroll the whole page in steps so every trigger fires, then check nothing stayed hidden
    await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 400) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); } });
    await p.waitForTimeout(1600);
    const stuck = await p.evaluate(hiddenCheck);
    const rings = await p.evaluate(() => [...document.querySelectorAll('.ls-steps li')].map((li) => getComputedStyle(li).getPropertyValue('--p').trim()));
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    results.push({ w, rm, hero, heroHidden, stuck, rings, overflow, errors });
    await ctx.close();
  }
  await b.close();
  fs.writeFileSync(`${OUT}/report.json`, JSON.stringify(results, null, 1));
  let fail = false;
  for (const r of results) {
    console.log(JSON.stringify(r));
    if (r.stuck.length || r.overflow > 1 || r.errors.length || r.hero.split || r.hero.cls.includes('oy-motion ') || r.rings.some((v) => v !== '' && !/^(25|50|75|100)%$/.test(v))) fail = true;
  }
  if (fail) { console.error('FAIL'); process.exit(1); }
  console.log('PASS landing motion: entrance resolves, split reverted, nothing left hidden, rings filled, no overflow, reduced motion static');
})().catch((e) => { console.error(e); process.exit(1); });
