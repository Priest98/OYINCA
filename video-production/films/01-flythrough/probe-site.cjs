const { chromium } = require('@playwright/test');
(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  await p.goto('https://oyinca.com', { waitUntil: 'networkidle', timeout: 90000 });
  await p.waitForFunction(() => !document.body.innerText.includes('Loading plans'), null, { timeout: 30000 }).catch(() => {});
  const out = await p.evaluate(() => {
    const r = [];
    const walk = (el, depth) => {
      const b = el.getBoundingClientRect();
      if (b.width < 60 || b.height < 24) return;
      const cs = getComputedStyle(el);
      const card = cs.boxShadow !== 'none' || (cs.borderTopWidth !== '0px' && cs.borderRadius !== '0px') || ['IMG','VIDEO','H1','H2','A','BUTTON','SECTION','FOOTER','HEADER','NAV'].includes(el.tagName);
      if (card && depth < 12) r.push([depth, el.tagName, (el.className && el.className.baseVal === undefined ? el.className : '').slice(0, 50), Math.round(b.x), Math.round(b.y + scrollY), Math.round(b.width), Math.round(b.height), (el.innerText || el.getAttribute('src') || '').slice(0, 40).replace(/\n/g, ' / ')]);
      for (const c of el.children) walk(c, depth + 1);
    };
    walk(document.body, 0);
    return { H: document.documentElement.scrollHeight, r };
  });
  console.log('H', out.H);
  for (const x of out.r) console.log(x.join(' | '));
  await b.close();
})();
