// Renders storyboard frames (1080×1920) and a contact sheet per board.
// Serve video-production/ first: python3 -m http.server 8768 (from video-production/)
// Usage: node scripts/boards.cjs demo|founder <outDir> [--safe]
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const [board, out, safe] = process.argv.slice(2);
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
  const p = await b.newPage({ viewport: { width: 1080, height: 1920 } });
  const meta = [];
  for (let i = 0; ; i++) {
    await p.goto(`http://127.0.0.1:8768/scripts/boards.html?board=${board}&i=${i}${safe ? '&safe' : ''}`);
    await p.waitForFunction(() => window.ready, null, { timeout: 30000 });
    const { count, time } = await p.evaluate(() => ({ count: window.COUNT, time: window.TIME }));
    const f = path.join(out, `${board}-${String(i + 1).padStart(2, '0')}.png`);
    await p.screenshot({ path: f });
    meta.push({ f, time });
    if (i + 1 >= count) break;
  }
  await b.close();
  fs.writeFileSync(path.join(out, `${board}.json`), JSON.stringify(meta));
  execFileSync('python3', ['-c', `
import json,sys
from PIL import Image,ImageDraw,ImageFont
m=json.load(open(sys.argv[1])); w,h=300,533; cols=4; rows=-(-len(m)//cols)
sh=Image.new('RGB',(cols*(w+20)+20,rows*(h+60)+20),'#E9E4DC'); d=ImageDraw.Draw(sh)
try: fnt=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',18)
except Exception: fnt=None
for i,e in enumerate(m):
    x=20+(i%cols)*(w+20); y=20+(i//cols)*(h+60)
    d.text((x,y),f"{i+1}  ·  {e['time']} s",fill='#0A1931',font=fnt)
    sh.paste(Image.open(e['f']).convert('RGB').resize((w,h)),(x,y+30))
sh.save(sys.argv[2])`, path.join(out, `${board}.json`), path.join(out, `${board}-board.png`)]);
  console.log(board, meta.length, 'frames');
})().catch((e) => { console.error(e); process.exit(1); });
