// Search landing pages and AI-search facts (27 Oct 2026).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const SLUGS = ['tiktok-scheduler', 'tiktok-caption-generator', 'ai-social-media-manager', 'tiktok-marketing-nigeria', 'how-to-schedule-tiktok-posts', 'tiktok-hashtag-generator', 'tiktok-content-calendar', 'tiktok-scheduler-nigeria', 'tiktok-approval-workflow', 'tiktok-captions-for-business', 'how-often-to-post-on-tiktok', 'oyinca-vs-buffer', 'oyinca-vs-hootsuite', 'oyinca-vs-tiktok-scheduler'];

test('every guide page exists, is in the sitemap, the footer and llms.txt', () => {
  const sitemap = read('apps/web/src/app/sitemap.ts');
  const footer = read('apps/web/src/components/landing/Footer.tsx');
  const llms = read('apps/web/public/llms.txt');
  for (const slug of SLUGS) {
    assert.match(read(`apps/web/src/app/${slug}/page.tsx`), new RegExp(`seoPage\\('${slug}'\\)`));
    assert.ok(sitemap.includes(`"/${slug}"`), `${slug} in sitemap`);
    assert.ok(footer.includes(`href="/${slug}"`), `${slug} linked from footer`);
    assert.ok(llms.includes(`https://oyinca.com/${slug}`), `${slug} in llms.txt`);
  }
});

test('guide pages carry their own canonical, FAQPage and breadcrumb data, and make no unverifiable claims', () => {
  const c = read('apps/web/src/components/landing/SeoLanding.tsx');
  assert.match(c, /alternates: \{ canonical: `\/\$\{page\.slug\}` \}/);
  for (const t of ["'FAQPage'", "'BreadcrumbList'", "'WebPage'"]) assert.ok(c.includes(t));
  const content = read('apps/web/src/components/landing/seo-pages.ts');
  assert.doesNotMatch(content, /\b\d{2,}(,\d{3})*\+? (users|creators|businesses|customers)\b/i, 'no invented user counts');
  assert.doesNotMatch(content.replace(/^\/\*\*[\s\S]*?\*\//, ''), /rating|stars|testimonial|Android app/i);
  assert.doesNotMatch(content, /30 fps/, 'no claim until conversion is proven in production');
});

test('IndexNow key file matches the ping script', () => {
  const key = read('scripts/indexnow.cjs').match(/const KEY = '([0-9a-f]{32})'/)[1];
  assert.equal(read(`apps/web/public/${key}.txt`).trim(), key);
});
