#!/usr/bin/env node
/**
 * Tells Bing, Yandex and other IndexNow engines that oyinca.com's public
 * pages changed (Bing also feeds ChatGPT and Copilot search). Run after a
 * deploy that adds or changes public pages: `node scripts/indexnow.cjs`.
 * The key file is apps/web/public/<KEY>.txt.
 */
const KEY = '431a0804a1555892f1bf3ca70d42d4ec';
const HOST = 'oyinca.com';

(async () => {
  const xml = await (await fetch(`https://${HOST}/sitemap.xml`)).text();
  const urlList = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const res = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList }),
  });
  console.log(`IndexNow: HTTP ${res.status} for ${urlList.length} URLs`);
  if (res.status >= 400) process.exitCode = 1;
})();
