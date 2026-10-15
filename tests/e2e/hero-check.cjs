// Hero redesign check: screenshots at several widths, copy/typography snapshot,
// overflow and console errors. Usage: BASE=http://localhost:3100 OUT=dir node tests/e2e/hero-check.cjs
const { chromium } = require('@playwright/test');
const fs = require('fs');
const BASE = process.env.BASE || 'http://localhost:3100';
const OUT = process.env.OUT || 'tests/e2e/hero';
const RM = process.env.REDUCED === '1';
fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  const res = [];
  for (const [w, h] of [[1440, 900], [1280, 800], [1024, 768], [768, 1024], [390, 844], [360, 740]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, reducedMotion: RM ? 'reduce' : 'no-preference' });
    const p = await ctx.newPage(); const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await p.goto(BASE + '/', { waitUntil: 'networkidle', timeout: 90000 });
    await p.waitForTimeout(4800);
    await p.evaluate(() => { const v = document.querySelector('.ls-hero video'); if (v) { v.pause(); v.currentTime = 0; } });
    const info = await p.evaluate(() => {
      const q = (s) => document.querySelector(s);
      const t = (el) => { const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return { text: el.innerText.replace(/\s+/g, ' ').trim(), font: cs.fontFamily.split(',')[0], size: cs.fontSize, weight: cs.fontWeight, w: Math.round(r.width), h: Math.round(r.height), color: cs.color }; };
      const box = (s) => { const el = q(s); if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; };
      return {
        h1: t(q('.ls-hero h1')), sub: q('.ls-hero-sub') ? t(q('.ls-hero-sub')) : { w: 0, h: 0 }, note: q('.ls-hero-note') ? t(q('.ls-hero-note')) : null,
        ctas: [...document.querySelectorAll('.ls-hero-actions a')].map((a) => ({ ...t(a), href: a.getAttribute('href') })),
        hero: box('.ls-hero'), media: box('.ls-hero-media, .ls-phone'), log: box('.ls-log'), copy: box('.ls-hero-copy'),
        overflow: document.documentElement.scrollWidth - innerWidth,
      };
    });
    await p.screenshot({ path: `${OUT}/hero-${w}.png`, fullPage: true, clip: { x: 0, y: 0, width: w, height: Math.min(1500, info.hero[1] + info.hero[3] + 20) } });
    res.push({ w, ...info, errors });
    await ctx.close();
  }
  await b.close();
  fs.writeFileSync(`${OUT}/report.json`, JSON.stringify(res, null, 1));
  for (const r of res) console.log(r.w, 'overflow', r.overflow, 'h1', r.h1.size, r.h1.weight, r.h1.w + 'x' + r.h1.h, 'sub', r.sub.w + 'x' + r.sub.h, 'log', JSON.stringify(r.log), 'copy', JSON.stringify(r.copy), 'errors', r.errors.length);
})().catch((e) => { console.error(e); process.exit(1); });
