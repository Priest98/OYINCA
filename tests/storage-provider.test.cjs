// Phase 1 of the R2 migration: storage goes through a provider interface and
// the Blob store host lives in one place.
const path = require('node:path');
const fs = require('node:fs');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');

const api = (p) => path.join(__dirname, '../apps/api/src', p);
const read = (p) => fs.readFileSync(api(p), 'utf8');
const hosts = require(api('storage/blob-hosts'));
const { BlobStorageProvider } = require(api('storage/blob-provider'));
const { StorageService } = require(api('storage/storage.service'));

const OWN = 'https://nngbo9dlq90oakni.public.blob.vercel-storage.com';

test('blob host helpers accept only https Blob hosts', () => {
  assert.equal(hosts.isBlobUrl(`${OWN}/b/a.png`), true);
  assert.equal(hosts.isBlobUrl('https://other.public.blob.vercel-storage.com/x'), true);
  assert.equal(hosts.isBlobUrl('http://x.public.blob.vercel-storage.com/x'), false);
  assert.equal(hosts.isBlobUrl('https://evil.example.com/x.public.blob.vercel-storage.com'), false);
  assert.equal(hosts.isBlobUrl('https://x.public.blob.vercel-storage.com.evil.com/x'), false);
  assert.equal(hosts.isBlobUrl('https://u@x.public.blob.vercel-storage.com/x'), false);
  assert.equal(hosts.isBlobUrl('https://x.public.blob.vercel-storage.com:8443/x'), false);
  assert.equal(hosts.isBlobUrl('not a url'), false);
});

test('own-store pathname only resolves for Oyinca\'s store', () => {
  delete process.env.BLOB_PUBLIC_ORIGIN;
  assert.equal(hosts.ownBlobPathname(`${OWN}/brand/a.png`), 'brand/a.png');
  assert.equal(hosts.ownBlobPathname('https://other.public.blob.vercel-storage.com/brand/a.png'), null);
  assert.equal(hosts.ownBlobPathname('https://example.com/brand/a.png'), null);
});

test('BLOB_PUBLIC_ORIGIN overrides the store, but only with a valid Blob host', () => {
  process.env.BLOB_PUBLIC_ORIGIN = 'https://newstore.public.blob.vercel-storage.com/';
  assert.equal(hosts.blobPublicOrigin(), 'https://newstore.public.blob.vercel-storage.com');
  process.env.BLOB_PUBLIC_ORIGIN = 'https://evil.example.com';
  assert.equal(hosts.blobPublicOrigin(), OWN);
  delete process.env.BLOB_PUBLIC_ORIGIN;
});

test('the six hard-coded Blob hosts are gone from the API', () => {
  for (const f of ['media/media-proxy.controller.ts', 'queue/publishing.service.ts', 'ai-layer/providers/gemini.provider.ts', 'media/media.service.ts', 'storage/storage.service.ts']) {
    const code = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(code, /nngbo9dlq90oakni|public\\?\.blob\\?\.vercel-storage/, `${f} should not hard-code the Blob host`);
  }
  assert.match(read('media/media-proxy.controller.ts'), /blobPublicOrigin\(\)/);
  assert.match(read('queue/publishing.service.ts'), /ownBlobPathname\(url\)/);
});

test('StorageService delegates to the provider and keeps its error messages', async () => {
  const svc = new StorageService();
  const calls = [];
  svc.provider = {
    id: 'BLOB', isConfigured: () => true, owns: () => true,
    put: async (key, body, type, opts) => { calls.push({ key, type, opts }); return { url: `${OWN}/${key}-x`, key }; },
    head: async (url) => ({ url, pathname: 'b/a.png', size: 5, contentType: 'image/png' }),
    delete: async (url) => { calls.push({ del: url }); },
  };
  const up = await svc.uploadBuffer(Buffer.from('abc'), 'a b.png', 'image/png', 'brand1');
  assert.match(up.url, /brand1\/\d+-a_b\.png-x$/);
  assert.equal(up.size, 3);
  const exact = await svc.uploadExact('verify.txt', 'tiktok-developers-site-verification=x', 'text/plain');
  assert.equal(calls.at(-1).opts.exact, true);
  assert.equal(exact.url, `${OWN}/verify.txt-x`);
  assert.equal((await svc.inspectUpload(`${OWN}/b/a.png`)).size, 5);
  await svc.deleteFile(`${OWN}/b/a.png`);
  assert.deepEqual(calls.at(-1), { del: `${OWN}/b/a.png` });
});

test('StorageService reports missing configuration and never throws on delete', async () => {
  const svc = new StorageService();
  svc.provider = { id: 'BLOB', isConfigured: () => false, owns: () => false, put: async () => { throw new Error('x'); }, head: async () => { throw new Error('x'); }, delete: async () => { throw new Error('x'); } };
  await assert.rejects(() => svc.uploadBuffer(Buffer.from('a'), 'a.png', 'image/png', 'b'), /Media storage is not configured/);
  await assert.rejects(() => svc.inspectUpload('u'), /not configured/);
  await svc.deleteFile('anything');
  svc.provider = { id: 'BLOB', isConfigured: () => true, owns: () => true, put: async () => { throw new Error('boom'); }, head: async () => { throw new Error('x'); }, delete: async () => { throw new Error('boom'); } };
  await svc.deleteFile('https://x'); // logs, does not throw
  await assert.rejects(() => svc.uploadBuffer(Buffer.from('a'), 'a.png', 'image/png', 'b'), /could not save that file/);
});

test('Blob provider is configured only when the token is set', () => {
  const p = new BlobStorageProvider();
  const old = process.env.BLOB_READ_WRITE_TOKEN;
  delete process.env.BLOB_READ_WRITE_TOKEN;
  assert.equal(p.isConfigured(), false);
  process.env.BLOB_READ_WRITE_TOKEN = 'x';
  assert.equal(p.isConfigured(), true);
  if (old === undefined) delete process.env.BLOB_READ_WRITE_TOKEN; else process.env.BLOB_READ_WRITE_TOKEN = old;
});

test('migration is additive and defaults existing rows to Blob', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../apps/api/prisma/migrations/20261108190000_storage_provider/migration.sql'), 'utf8');
  assert.doesNotMatch(sql, /DROP|DELETE|UPDATE|TRUNCATE/i);
  assert.match(sql, /"storageProvider" TEXT NOT NULL DEFAULT 'BLOB'/);
  const schema = fs.readFileSync(path.join(__dirname, '../apps/api/prisma/schema.prisma'), 'utf8');
  assert.equal((schema.match(/storageProvider\s+String\s+@default\("BLOB"\)/g) || []).length, 2);
});
