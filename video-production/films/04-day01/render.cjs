// node render.cjs <page.html> <out.mp4> [fps=30]   (serve this folder on 8790 first)
// Steps window.seek(t) frame by frame and encodes 1080x1920 H.264.
const { chromium } = require('/home/claude/amai/node_modules/@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const [page, out, fpsArg = '30'] = process.argv.slice(2);
const FPS = +fpsArg;
(async () => {
  const dir = `/tmp/claude-0/d01/frames-${path.basename(page, '.html')}`;
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1080, height: 1920 } });
  await p.goto(`http://127.0.0.1:8790/${page}`);
  await p.waitForFunction(() => window.ready, null, { timeout: 60000 });
  const dur = await p.evaluate(() => window.DURATION);
  const N = Math.round(dur * FPS);
  for (let i = 0; i < N; i++) {
    await p.evaluate((t) => window.seek(t), i / FPS);
    await p.screenshot({ path: path.join(dir, `f${String(i).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 92 });
  }
  await b.close();
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(dir, 'f%04d.jpg'), '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out]);
  console.log(out, dur, 's', N, 'frames');
})().catch((e) => { console.error(e); process.exit(1); });
