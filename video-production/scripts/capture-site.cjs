const { chromium } = require('@playwright/test');
(async () => {
  const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
  for (const [name, w, h, dpr] of [['desktop', 1440, 900, 2], ['mobile', 390, 844, 3]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, reducedMotion: 'reduce' });
    const p = await ctx.newPage();
    await p.goto('https://oyinca.com', { waitUntil: 'networkidle', timeout: 90000 });
    await p.waitForFunction(() => !document.body.innerText.includes('Loading plans'), null, { timeout: 30000 }).catch(() => console.log(name, 'pricing still loading'));
    await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 100)); } window.scrollTo(0, 0); });
    await p.waitForTimeout(1200);
    await p.screenshot({ path: `video-production/captures/site/oyinca-${name}-full.png`, fullPage: true });
    console.log(name, await p.evaluate(() => document.documentElement.scrollHeight), 'pricing:', (await p.locator('#pricing').innerText()).slice(0, 160).replace(/\n/g, ' | '));
    await ctx.close();
  }
  await b.close();
})();
