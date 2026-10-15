// Preview stills from film.html. Serve this folder first: python3 -m http.server 8767
// Usage: node stills.cjs <fmt 916|169|ref> <outDir> <sub> t1 t2 ...
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const [fmt = '916', out = 'stills', sub = '1', ...ts] = process.argv.slice(2);
const SIZE = { 916: [1080, 1920], 169: [1920, 1080], ref: [1440, 1152] }[fmt];
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: SIZE[0], height: SIZE[1] } });
  p.on('pageerror', (e) => console.log('pageerror', e.message));
  await p.goto(`http://127.0.0.1:8767/film.html?fmt=${fmt}&sub=${sub}`);
  await p.waitForFunction(() => window.ready || window.initError, null, { timeout: 180000 });
  const err = await p.evaluate(() => window.initError);
  if (err) throw new Error(err);
  console.log(JSON.stringify(await p.evaluate(() => window.INFO)));
  for (const t of (ts.length ? ts : ['0', '1', '2', '3.5', '5', '6.5', '8', '9', '10.5', '14']).map(Number)) {
    const a = Date.now();
    await p.evaluate(([t, s]) => window.seek(t, s), [t, +sub]);
    await p.screenshot({ path: `${out}/${fmt}_${t.toFixed(2)}.jpg`, type: 'jpeg', quality: 92 });
    console.log(t, Date.now() - a, 'ms');
  }
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
