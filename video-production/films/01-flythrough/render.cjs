// Renders film.html to MP4 (silent). Serve this folder first: python3 -m http.server 8767
// Usage: node render.cjs <fmt 916|169|ref> <fps> <sub> <out.mp4> [frameDir]
// Frames are cached in frameDir so an interrupted render resumes where it stopped.
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const [fmt = '916', fps = '60', sub = '8', out = `oyinca-flyover-${fmt}.mp4`, dir = `frames-${fmt}-${fps}-${sub}`] = process.argv.slice(2);
const SIZE = { 916: [1080, 1920], 169: [1920, 1080], ref: [1440, 1152] }[fmt];
const FPS = +fps, N = Math.round(14.5 * FPS);
(async () => {
  fs.mkdirSync(dir, { recursive: true });
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: SIZE[0], height: SIZE[1] } });
  await p.goto(`http://127.0.0.1:8767/film.html?fmt=${fmt}`);
  await p.waitForFunction(() => window.ready || window.initError, null, { timeout: 180000 });
  const err = await p.evaluate(() => window.initError); if (err) throw new Error(err);
  const t0 = Date.now();
  for (let i = 0; i < N; i++) {
    const f = path.join(dir, `f${String(i).padStart(4, '0')}.jpg`);
    if (fs.existsSync(f)) continue;
    const t = i / FPS;
    const s = t > 10.7 ? Math.min(2, +sub) : +sub; // the held end card barely moves
    await p.evaluate(([t, s]) => window.seek(t, s), [t, s]);
    await p.screenshot({ path: f, type: 'jpeg', quality: 95 });
    if (i % 10 === 0) fs.writeFileSync(path.join(dir, 'progress.txt'), `${i}/${N} ${((Date.now() - t0) / 1000).toFixed(0)}s\n`);
  }
  await b.close();
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(dir, 'f%04d.jpg'), '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out]);
  fs.writeFileSync(path.join(dir, 'progress.txt'), `done ${N}/${N} ${((Date.now() - t0) / 1000).toFixed(0)}s → ${out}\n`);
})().catch((e) => { console.error(e); process.exit(1); });
