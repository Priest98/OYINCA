// Video downloads for the partner API: SSRF rules at every hop, public-only DNS at connect time, size cap.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:https');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { fetchSubmittedVideo, publicOnlyLookup } = require('../apps/api/src/partner/partner-fetch');
const { assertSafeVideoUrl, isPublicAddress } = require('../apps/api/src/partner/partner.util');

const HOST = 'video.test.example';
let server;
let port = 0;
let ca = '';
let haveOpenssl = true;

// Every name resolves to the local test server (the real lookup would refuse 127.0.0.1, which is tested separately).
const toLocal = (_h, opts, cb) => {
  if (opts && opts.all) return cb(null, [{ address: '127.0.0.1', family: 4 }]);
  cb(null, '127.0.0.1', 4);
};

before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pf-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', `/CN=${HOST}`,
      '-addext', `subjectAltName=DNS:${HOST},DNS:other.test.example`, '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'ignore' });
  } catch { haveOpenssl = false; return; }
  ca = readFileSync(join(dir, 'c.pem'), 'utf8');
  server = createServer({ key: readFileSync(join(dir, 'k.pem')), cert: ca }, (req, res) => {
    const u = new URL(req.url ?? '/', 'https://x');
    if (u.pathname === '/ok.mp4') { res.writeHead(200, { 'content-type': 'video/mp4' }); return res.end(Buffer.from('fakevideo')); }
    if (u.pathname === '/hop') { res.writeHead(302, { location: 'https://other.test.example/ok.mp4' }); return res.end(); }
    if (u.pathname === '/to-http') { res.writeHead(302, { location: `http://${HOST}/ok.mp4` }); return res.end(); }
    if (u.pathname === '/to-local') { res.writeHead(302, { location: 'https://127.0.0.1/ok.mp4' }); return res.end(); }
    if (u.pathname === '/loop') { res.writeHead(302, { location: '/loop' }); return res.end(); }
    if (u.pathname === '/big') { res.writeHead(200); return res.end(Buffer.alloc(2048)); }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', () => r()));
  port = (server.address()).port;
});
after(() => server?.close());

const opts = (extra = {}) => ({ allowedHosts: [], anyPublicHost: true, maxBytes: 1024, testHooks: { lookup: toLocal, ca, port }, ...extra });
const url = (path) => `https://${HOST}${path}`;

test('the real lookup refuses names that resolve to loopback', async () => {
  const err = await new Promise((r) => publicOnlyLookup('localhost', {}, (e) => r(e)));
  assert.equal(err?.code, 'EBLOCKED');
});

test('downloads a video and follows a redirect to another public host', async (t) => {
  if (!haveOpenssl) return t.skip('openssl not available');
  assert.equal((await fetchSubmittedVideo(url('/ok.mp4'), opts())).toString(), 'fakevideo');
  assert.equal((await fetchSubmittedVideo(url('/hop'), opts())).toString(), 'fakevideo');
});

test('every redirect hop is re-checked', async (t) => {
  if (!haveOpenssl) return t.skip('openssl not available');
  await assert.rejects(fetchSubmittedVideo(url('/to-http'), opts()), /https/);
  await assert.rejects(fetchSubmittedVideo(url('/to-local'), opts()), /not allowed/);
  await assert.rejects(fetchSubmittedVideo(url('/loop'), opts()), /too many redirects/);
});

test('size cap and error statuses', async (t) => {
  if (!haveOpenssl) return t.skip('openssl not available');
  await assert.rejects(fetchSubmittedVideo(url('/big'), opts()), /size limit/);
  await assert.rejects(fetchSubmittedVideo(url('/missing'), opts()), /\(404\)/);
});

test('allowlist mode still refuses hosts that are not listed', async () => {
  await assert.rejects(fetchSubmittedVideo(url('/ok.mp4'), { allowedHosts: ['files.example.com'], anyPublicHost: false, maxBytes: 1024 }), /allowlist/);
});

test('public-host mode accepts any named https host but still refuses unsafe shapes', () => {
  assert.equal(assertSafeVideoUrl('https://drive.usercontent.google.com/download?id=1', [], true).hostname, 'drive.usercontent.google.com');
  assert.throws(() => assertSafeVideoUrl('https://drive.usercontent.google.com/x.mp4', []));
  for (const bad of [
    'http://example.com/a.mp4', 'https://127.0.0.1/a.mp4', 'https://0x7f000001/a.mp4', 'https://2130706433/a.mp4', 'https://[::1]/a.mp4',
    'https://[::ffff:169.254.169.254]/a.mp4', 'https://localhost/a.mp4', 'https://db.localhost/a.mp4', 'https://printer.local/a.mp4',
    'https://metadata.google.internal/x', 'https://intranet/a.mp4', 'https://u:p@example.com/a.mp4', 'https://example.com:8443/a.mp4',
  ]) assert.throws(() => assertSafeVideoUrl(bad, [], true), undefined, bad);
});

test('only public addresses pass the address check', () => {
  for (const ok of ['8.8.8.8', '104.16.1.1', '2606:4700::6810:84e5', '::ffff:8.8.8.8', '64:ff9b::808:808']) assert.equal(isPublicAddress(ok), true, ok);
  for (const bad of [
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0',
    '224.0.0.1', '255.255.255.255', '198.18.0.1', '::1', '::', 'fd00::1', 'fe80::1', 'ff02::1', '2001:db8::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '64:ff9b::a00:1', 'not-an-ip',
  ]) assert.equal(isPublicAddress(bad), false, bad);
});

test('public video URLs stay behind an explicit switch', () => {
  const s = require('node:fs').readFileSync(path.join(__dirname, '../apps/api/src/partner/partner.service.ts'), 'utf8');
  assert.match(s, /anyPublicHost: process\.env\.PARTNER_PUBLIC_VIDEO_URLS === 'true'/);
  assert.doesNotMatch(s, /await fetch\(/);
});
