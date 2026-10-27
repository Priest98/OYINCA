#!/usr/bin/env node
/**
 * npm 11 skips dependency install scripts that aren't approved, so
 * ffmpeg-static's binary is never downloaded on Vercel. Fetch it here, during
 * the build, for the TikTok video conversion job. Never fails the build: if
 * the download doesn't work, conversion reports itself unavailable and
 * creators keep the "export it again at 30 fps" advice.
 */
const { existsSync, statSync } = require('node:fs');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');

const dir = join(__dirname, '..', 'node_modules', 'ffmpeg-static');
const bin = join(dir, 'ffmpeg');
const ready = () => existsSync(bin) && statSync(bin).size > 10 * 1024 * 1024;

if (!existsSync(join(dir, 'install.js'))) {
  console.log('ensure-ffmpeg: ffmpeg-static is not installed; skipping.');
} else if (ready()) {
  console.log('ensure-ffmpeg: binary present.');
} else {
  const r = spawnSync(process.execPath, ['install.js'], { cwd: dir, stdio: 'inherit', timeout: 120_000 });
  console.log(ready() ? 'ensure-ffmpeg: binary downloaded.' : `ensure-ffmpeg: download did not complete (exit ${r.status}); TikTok conversion will be unavailable.`);
}
