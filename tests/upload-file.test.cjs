// Phone uploads: the browser and the upload token route must agree on image vs video,
// and Blob's raw errors are never shown to creators.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// Load a web lib file (and its local ./ imports, e.g. ./errors) without a bundler.
function loadLib(name) {
  const src = fs.readFileSync(path.join(__dirname, '../apps/web/src/lib', `${name}.ts`), 'utf8');
  const mod = { exports: {} };
  const localRequire = (spec) => (spec.startsWith('./') ? loadLib(spec.slice(2)) : require(spec));
  new Function('module', 'exports', 'require', ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText)(mod, mod.exports, localRequire);
  return mod.exports;
}
const u = loadLib('upload-file');
const route = fs.readFileSync(path.join(__dirname, '../apps/web/src/app/api/media-upload-token/route.ts'), 'utf8');
// The token route's own rule, copied from the source so a change there fails this test.
const routeIsImage = new RegExp(/const isImage = \/(.+)\/i\.test\(pathname\)/.exec(route)[1], 'i');
const MB = 1024 * 1024;

test('a photo whose name has no image extension gets the image limit, not the video cap', () => {
  for (const name of ['1000012345', 'IMG-20261018-WA0003', 'photo.jfif', 'clip.mp4', 'pic.jpg.download']) {
    const file = { name, type: 'image/jpeg', size: 20 * MB };
    const p = u.uploadPathname('brand1', file, 1);
    assert.ok(routeIsImage.test(p), `${name} -> ${p} must be treated as an image by the token route`);
    assert.deepEqual(u.checkFile(file, { maximumSizeInBytes: 400 * MB, maximumVideoSizeInBytes: 14 * MB }), { ok: true });
  }
});

test('a video always reaches the token route as a video, and big videos stop before upload', () => {
  for (const [name, type] of [['VID_1', 'video/mp4'], ['movie.jpg', 'video/quicktime'], ['a.webm', '']]) {
    const p = u.uploadPathname('b', { name, type, size: MB }, 1);
    assert.ok(!routeIsImage.test(p) && /\.(mp4|mov|webm)$/.test(p), `${name} -> ${p}`);
  }
  assert.deepEqual(u.checkFile({ name: 'phone.mp4', type: 'video/mp4', size: 30 * MB }), { ok: true }, 'a 30 MB phone video is accepted');
  const r = u.checkFile({ name: 'long.mp4', type: 'video/mp4', size: 80_000_000 });
  assert.equal(r.ok, false);
  assert.match(r.reason, /80 MB.*up to 64 MB/);
});

test('names are sanitised and type detection is strict', () => {
  assert.equal(u.uploadPathname('b', { name: 'my photo (1).JPG', type: 'image/jpeg', size: 1 }, 5), 'b/5-my_photo__1_.JPG');
  assert.match(u.uploadPathname('b', { name: '..', type: 'image/png', size: 1 }, 5), /^b\/5-[A-Za-z0-9._-]+\.png$/);
  assert.equal(u.mediaKind({ name: 'x.jpg', type: 'image/heic', size: 1 }), null, 'a reported HEIC stays unsupported');
  assert.equal(u.mediaKind({ name: 'x.mp4', type: 'application/octet-stream', size: 1 }), 'video');
  assert.equal(u.checkFile({ name: 'x.pdf', type: 'application/pdf', size: 1 }).ok, false);
});

test('storage left is checked before upload', () => {
  const r = u.checkFile({ name: 'a.jpg', type: 'image/jpeg', size: 9 * MB }, { maximumSizeInBytes: 5 * MB, maximumVideoSizeInBytes: 5 * MB });
  assert.equal(r.ok, false);
  assert.match(r.reason, /storage/i);
});

test('Blob errors from the screenshots become plain, actionable messages', () => {
  const tooBig = u.friendlyUploadError(new Error('Vercel Blob: File is too large, the file length cannot be greater than 14680064 bytes.'));
  assert.doesNotMatch(tooBig, /Vercel Blob|14680064/);
  assert.match(tooBig, /64 MB/);
  const aborted = u.friendlyUploadError(new Error('Vercel Blob: The request was aborted.'));
  assert.doesNotMatch(aborted, /Vercel Blob/);
  assert.match(aborted, /Retry upload/);
  assert.equal(u.friendlyUploadError(new Error('Vercel Blob: The request was aborted.'), true), 'Upload cancelled.');
  assert.doesNotMatch(u.friendlyUploadError(new Error('Vercel Blob: something new')), /Vercel Blob/);
});

test('the dropzone uses these rules and uploads large files in retryable parts', () => {
  const dz = fs.readFileSync(path.join(__dirname, '../apps/web/src/components/media/UploadDropzone.tsx'), 'utf8');
  assert.match(dz, /uploadPathname\(brandId, file\)/);
  assert.match(dz, /multipart: file\.size > MULTIPART_THRESHOLD_BYTES/);
  assert.match(dz, /contentType: contentTypeOf\(file\)/);
  assert.match(dz, /media\/upload-policy/);
  assert.match(dz, /friendlyUploadError\(err, controller\.signal\.aborted\)/);
});
