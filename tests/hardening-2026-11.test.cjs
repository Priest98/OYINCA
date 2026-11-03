// Hardening pass, Nov 2026: regressions for issues found with production evidence.
const path = require('node:path');
const fs = require('node:fs');
require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const { HealthEngineService, HEALTH_RETENTION_DAYS, SNAPSHOT_WINDOW_DAYS } = require('../apps/api/src/health/health-engine.service');

test('CI builds the workspace packages before the regression tests (two suites could not load without it)', () => {
  const ci = read('.github/workflows/ci.yml');
  const build = ci.indexOf('npm run build --workspace=@marketing-os/oyinca-skills');
  const tests = ci.indexOf('run: npm test');
  assert.ok(build > 0 && tests > build, 'workspace build must run before npm test');
  assert.match(ci, /Web lint/);
});

test('the health snapshot reads a bounded window, not the whole history', async () => {
  let args;
  const svc = new HealthEngineService({ healthCheckResult: { findMany: async (a) => { args = a; return []; } } }, {});
  const before = Date.now();
  await svc.getLatestSnapshot();
  const from = args.where.checkedAt.gte.getTime();
  assert.equal(args.distinct[0], 'subsystem');
  assert.ok(Math.abs(before - SNAPSHOT_WINDOW_DAYS * 86_400_000 - from) < 5000);
});

test('each health run prunes history older than the retention window, and a failed prune never fails the run', async () => {
  const deletes = [];
  const prisma = {
    healthCheckResult: {
      create: async () => ({}),
      deleteMany: async (a) => { deletes.push(a); throw new Error('db hiccup'); },
    },
  };
  const svc = new HealthEngineService(prisma, {});
  // Only the tail of runAll matters here; skip the individual checks.
  for (const k of ['checkDatabase', 'checkAiProviders', 'checkSocialConnections', 'checkScheduler', 'checkAutoPilot']) svc[k] = async () => ({ subsystem: k, status: 'OK' });
  svc.checkConfiguration = () => ({ subsystem: 'configuration', status: 'OK' });
  svc.persistAndRaise = async () => {};
  const results = await svc.runAll();
  assert.ok(results.length > 0);
  assert.equal(deletes.length, 1);
  const cutoff = deletes[0].where.checkedAt.lt.getTime();
  assert.ok(Math.abs(Date.now() - HEALTH_RETENTION_DAYS * 86_400_000 - cutoff) < 5000);
});

test('admin failure counts exclude assets of rejected posts (they are FAILED but nothing needs fixing)', () => {
  assert.match(read('apps/api/src/admin/admin.service.ts'), /status: 'FAILED', linkedPostId: null, updatedAt/);
  assert.match(read('apps/api/src/admin-ops/operations.service.ts'), /status: 'FAILED', linkedPostId: null, updatedAt: \{ gte: listSince \}/);
});

test('a preview deployment without production secrets answers 503 and does not log a boot error per request', () => {
  const src = read('apps/web/src/app/api/[...path]/route.ts');
  const previewBranch = src.indexOf("process.env.VERCEL_ENV === 'preview'");
  const errorLog = src.indexOf("console.error('[api-proxy] backend failed to boot'");
  assert.ok(previewBranch > 0 && errorLog > previewBranch, 'preview handling must come before the error log');
  assert.match(src, /PREVIEW_NO_BACKEND/);
  assert.match(src, /status: 503/);
});

test('the append-only audit trigger function has a pinned search_path', () => {
  const sql = read('apps/api/prisma/migrations/20261103130000_audit_fn_search_path/migration.sql');
  assert.match(sql, /ALTER FUNCTION public\.audit_log_append_only\(\) SET search_path = ''/);
});

test('one page view starts at most one background publish pass per brand (calendar lists four statuses)', async () => {
  const { PostsService, OPPORTUNISTIC_PUBLISH_DEBOUNCE_MS } = require('../apps/api/src/posts/posts.service');
  PostsService.lastOpportunisticPass.clear();
  const passes = [];
  const prisma = { post: { findMany: async () => [] } };
  const svc = new PostsService(prisma, { publishDuePosts: async (b) => { passes.push(b); return {}; } });
  for (const s of ['NEEDS_APPROVAL', 'SCHEDULED', 'PUBLISHED', 'FAILED']) await svc.getPosts('brand-1', s);
  await svc.getPosts('brand-2');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(passes, ['brand-1', 'brand-2']);
  // After the window a new pass may start again.
  PostsService.lastOpportunisticPass.set('brand-1', Date.now() - OPPORTUNISTIC_PUBLISH_DEBOUNCE_MS - 1);
  await svc.getPosts('brand-1');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(passes, ['brand-1', 'brand-2', 'brand-1']);
});
