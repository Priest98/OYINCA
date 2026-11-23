// Fast Origin Transfer measurement: the /api proxy counts bytes without
// changing responses, and the shared live-events stream pauses in hidden tabs.
const path = require('node:path');
const fs = require('node:fs');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { meterStream, normalizeApiPath, shouldLogTransfer, TRANSFER_LOG_THRESHOLD_BYTES } = require(path.join(__dirname, '../apps/web/src/lib/transferMeter'));
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

function streamOf(chunks) {
  let i = 0;
  return new ReadableStream({ pull(c) { if (i < chunks.length) c.enqueue(chunks[i++]); else c.close(); } });
}
async function drain(stream) {
  const out = [];
  const reader = stream.getReader();
  for (;;) { const { done, value } = await reader.read(); if (done) break; out.push(Buffer.from(value)); }
  return Buffer.concat(out);
}

test('meterStream passes every byte through unchanged and reports the total once', async () => {
  const chunks = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5]), new Uint8Array(1000).fill(7)];
  const reports = [];
  const out = await drain(meterStream(streamOf(chunks), (n) => reports.push(n)));
  assert.equal(out.length, 1005);
  assert.deepEqual([...out.subarray(0, 5)], [1, 2, 3, 4, 5]);
  assert.deepEqual(reports, [1005]);
});

test('meterStream reports a cancelled response once, with the bytes sent so far', async () => {
  const reports = [];
  const metered = meterStream(streamOf([new Uint8Array(10), new Uint8Array(10)]), (n) => reports.push(n));
  const reader = metered.getReader();
  await reader.read();
  await reader.cancel();
  await reader.cancel().catch(() => {});
  assert.deepEqual(reports, [10]);
});

test('meterStream handles an empty body', () => {
  const reports = [];
  assert.equal(meterStream(null, (n) => reports.push(n)), null);
  assert.deepEqual(reports, [0]);
});

test('only large transfers are logged', () => {
  assert.equal(shouldLogTransfer(500, 800), false);
  assert.equal(shouldLogTransfer(0, TRANSFER_LOG_THRESHOLD_BYTES), true);
  assert.equal(shouldLogTransfer(TRANSFER_LOG_THRESHOLD_BYTES, 0), true);
});

test('logged paths collapse ids and never contain media keys', () => {
  assert.equal(normalizeApiPath('/api/brands/155c7db5-b0a4-4272-a6e7-edd063460945/media/assets'), '/api/brands/:id/media/assets');
  assert.equal(normalizeApiPath('/api/media/r2/brand1/1794-aa-clip.mp4'), '/api/media/r2/:key');
  assert.equal(normalizeApiPath('/api/media/proxy/brand1/x.png'), '/api/media/proxy/:key');
  assert.equal(normalizeApiPath('/api/billing/plans'), '/api/billing/plans');
});

test('the proxy only meters: it adds no cache headers and keeps the status and body', () => {
  const src = read('apps/web/src/app/api/[...path]/route.ts');
  assert.match(src, /new Response\(meteredBody, \{\s*status: backendResponse\.status/);
  assert.doesNotMatch(src, /s-maxage|stale-while-revalidate|CDN-Cache-Control/i);
  assert.doesNotMatch(src, /responseHeaders\.set\('cache-control'/i);
});

test('the shared live-events stream pauses while the tab is hidden and reconnects on return', () => {
  const src = read('apps/web/src/lib/EngineEventsContext.tsx');
  assert.match(src, /addEventListener\('visibilitychange'/);
  assert.match(src, /removeEventListener\('visibilitychange'/);
  assert.match(src, /document\.visibilityState === 'hidden'\) close\(\)/);
});
