import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertSafeVideoUrl, generateToken, handleFromMetadata, hashToken, normaliseScopes, readCapped, submissionState, isPublicAddress } from './partner.util.ts';

const hosts = ['files.example.com'];

test('tokens are prefixed, unique, and only the hash is derivable', () => {
  const a = generateToken(), b = generateToken();
  assert.ok(a.token.startsWith('ptk_') && a.token !== b.token);
  assert.equal(hashToken(a.token), a.tokenHash);
  assert.notEqual(a.tokenHash, a.token);
});

test('scopes are filtered to the known set and de-duplicated', () => {
  assert.deepEqual(normaliseScopes(['submissions:create', 'admin', 'submissions:create', 7]), ['submissions:create']);
  assert.deepEqual(normaliseScopes(undefined), []);
});

test('video URL guard accepts allowlisted https hosts and subdomains', () => {
  assert.equal(assertSafeVideoUrl('https://files.example.com/a.mp4?sig=1', hosts).hostname, 'files.example.com');
  assert.equal(assertSafeVideoUrl('https://acct.files.example.com/a.mp4', hosts).hostname, 'acct.files.example.com');
});

test('video URL guard blocks SSRF shapes', () => {
  for (const bad of [
    'http://files.example.com/a.mp4', 'https://evil.com/a.mp4', 'https://files.example.com.evil.com/a.mp4',
    'https://127.0.0.1/a.mp4', 'https://169.254.169.254/latest/meta-data', 'https://localhost/a.mp4', 'https://[::1]/a.mp4',
    'https://user:pw@files.example.com/a.mp4', 'https://files.example.com:8443/a.mp4', 'not a url',
  ]) assert.throws(() => assertSafeVideoUrl(bad, hosts), undefined, bad);
  assert.throws(() => assertSafeVideoUrl('https://files.example.com/a.mp4', []));
});

test('handle parsing tolerates bad metadata', () => {
  assert.equal(handleFromMetadata('{"username":"adam"}'), 'adam');
  assert.equal(handleFromMetadata('not json'), undefined);
  assert.equal(handleFromMetadata(null), undefined);
});

test('capped reader stops oversized bodies', async () => {
  const stream = (n: number) => new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(n)); c.close(); } });
  assert.equal((await readCapped(stream(100), 200)).length, 100);
  await assert.rejects(readCapped(stream(300), 200), /size limit/);
});

import { createHash } from 'node:crypto';
import { generateAuthCode, isValidChallenge, matchRedirect, parsePartnerClients, verifyPkce } from './partner.util.ts';

test('PKCE accepts only the matching verifier', () => {
  const verifier = 'a'.repeat(43);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  assert.ok(isValidChallenge(challenge));
  assert.ok(verifyPkce(verifier, challenge));
  assert.ok(!verifyPkce('b'.repeat(43), challenge));
  assert.ok(!verifyPkce('short', challenge));
});

test('redirect must match a registered address exactly', () => {
  const [c] = parsePartnerClients('[{"id":"video-studio","name":"Video Studio","redirectUris":["https://studio.example.com/cb"]}]');
  assert.ok(matchRedirect(c, 'https://studio.example.com/cb'));
  assert.ok(!matchRedirect(c, 'https://studio.example.com/cb/evil'));
  assert.ok(!matchRedirect(c, 'https://studio.example.com/cb?x=1'));
  assert.ok(!matchRedirect(undefined, 'https://studio.example.com/cb'));
  assert.deepEqual(parsePartnerClients('not json'), []);
});

test('auth codes are prefixed and unique', () => {
  const a = generateAuthCode(), b = generateAuthCode();
  assert.ok(a.code.startsWith('pac_') && a.code !== b.code && a.codeHash !== a.code);
});

test('submission state is coarse and covers every post status', () => {
  assert.equal(submissionState('NEEDS_APPROVAL'), 'awaiting_approval');
  assert.equal(submissionState('DRAFT'), 'awaiting_approval');
  assert.equal(submissionState('SCHEDULED'), 'scheduled');
  assert.equal(submissionState('PUBLISHING'), 'publishing');
  assert.equal(submissionState('PUBLISHED'), 'published');
  assert.equal(submissionState('FAILED'), 'failed');
  assert.equal(submissionState('REJECTED'), 'rejected');
  assert.equal(submissionState('SOMETHING_NEW'), null);
  assert.equal(submissionState(undefined), null);
});

test('public-host mode accepts any named https host but still refuses unsafe shapes', () => {
  assert.equal(assertSafeVideoUrl('https://drive.usercontent.google.com/download?id=1', [], true).hostname, 'drive.usercontent.google.com');
  assert.throws(() => assertSafeVideoUrl('https://drive.usercontent.google.com/x.mp4', []), undefined, 'allowlist mode still needs the allowlist');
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
