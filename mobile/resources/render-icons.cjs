// Renders Android launcher icons and splash images from Oyinca's mark (same artwork as apps/web/public/icon.svg).
// node resources/render-icons.cjs  (uses the repo's Playwright Chromium)
const { chromium } = require('/home/claude/amai/node_modules/playwright');
const path = require('path');
const RES = path.join(__dirname, '../android/app/src/main/res');
const MARK = (s) => `<g transform="translate(20 20) scale(${s}) translate(-20 -20)"><path d="M31.05 16.83A11.5 11.5 0 1 1 24.31 9.34" stroke="#F1E4D0" stroke-width="4.6" fill="none"/><circle cx="28.55" cy="12.3" r="3.7" fill="#C98552"/></g>`;
const svg = (size, inner, bg) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 40 40">${bg ? `<rect width="40" height="40" fill="${bg}"/>` : ''}${inner}</svg>`;
const round = (size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#2E3D37"/>${MARK(0.78)}</svg>`;
const D = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  const shot = async (html, w, h, file, transparent) => {
    await p.setViewportSize({ width: w, height: h });
    await p.setContent(`<html><body style="margin:0;background:${transparent ? 'transparent' : '#2E3D37'}">${html}</body></html>`);
    await p.screenshot({ path: file, omitBackground: !!transparent, clip: { x: 0, y: 0, width: w, height: h } });
  };
  for (const [d, k] of Object.entries(D)) {
    const L = Math.round(48 * k), F = Math.round(108 * k);
    await shot(svg(L, MARK(0.88), '#2E3D37'), L, L, `${RES}/mipmap-${d}/ic_launcher.png`);
    await shot(round(L), L, L, `${RES}/mipmap-${d}/ic_launcher_round.png`, true);
    // Adaptive foreground: mark inside the 66/108 safe zone on transparent.
    await shot(svg(F, MARK(0.66)), F, F, `${RES}/mipmap-${d}/ic_launcher_foreground.png`, true);
  }
  // Splash: forest background, mark centred.
  const splash = async (w, h, file) => { await p.setViewportSize({ width: w, height: h }); await p.setContent(`<html><body style="margin:0;background:#2E3D37;display:grid;place-items:center;width:${w}px;height:${h}px">${svg(Math.round(Math.min(w, h) * 0.28), MARK(0.9))}</body></html>`); await p.screenshot({ path: file }); };
  const sizes = { mdpi: [320, 480], hdpi: [480, 800], xhdpi: [720, 1280], xxhdpi: [960, 1600], xxxhdpi: [1280, 1920] };
  for (const [d, [w, h]] of Object.entries(sizes)) { await splash(w, h, `${RES}/drawable-port-${d}/splash.png`); await splash(h, w, `${RES}/drawable-land-${d}/splash.png`); }
  await splash(480, 800, `${RES}/drawable/splash.png`);
  await b.close(); console.log('icons and splash rendered');
})();
