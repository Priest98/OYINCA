// Real-Postgres check that the migration history can build and upgrade databases
// (resilience audit F3). Not part of `npm test`: it creates and drops databases.
// Usage: TEST_ADMIN_DATABASE_URL=postgresql://postgres@localhost:55432/postgres?host=/tmp \
//        node tests/integration/migrations-baseline.pg.cjs
//   1. An empty database builds from migrations alone (baseline + every migration),
//      including the hand-made partial unique index on active post slots.
//   2. A database that already has the schema but no baseline row (production)
//      records the baseline as applied without running it, then applies only new migrations.
//   3. A second deploy is a no-op in both cases.
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');

const admin = process.env.TEST_ADMIN_DATABASE_URL;
if (!admin) { console.log('TEST_ADMIN_DATABASE_URL not set; skipping.'); process.exit(0); }
const root = path.join(__dirname, '../..');
const stamp = Date.now();
const dbUrl = (name) => { const u = new URL(admin); u.pathname = `/${name}`; return u.toString(); };

function deploy(name) {
  const r = spawnSync(process.execPath, ['scripts/migrate-deploy.cjs'], {
    cwd: root, encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: dbUrl(name), DIRECT_URL: dbUrl(name) },
  });
  assert.equal(r.status, 0, `deploy failed for ${name}:\n${r.stdout}\n${r.stderr}`);
  return r.stdout + r.stderr;
}

async function withDb(name, fn) {
  const c = new PrismaClient({ datasources: { db: { url: dbUrl(name) } } });
  try { return await fn(c); } finally { await c.$disconnect(); }
}

const slotIndex = (c) => c.$queryRaw`SELECT indexdef FROM pg_indexes WHERE indexname = 'uq_post_brand_scheduled_at_active'`;
const applied = async (c) => (await c.$queryRaw`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`).map((r) => r.migration_name);

(async () => {
  const sys = new PrismaClient({ datasources: { db: { url: admin } } });
  const empty = `mig_empty_${stamp}`; const prod = `mig_prod_${stamp}`;
  try {
    await sys.$executeRawUnsafe(`CREATE DATABASE "${empty}"`);

    // 1. empty database
    const out = deploy(empty);
    assert.match(out, /Applying migration `20260801000000_baseline`/);
    const all = await withDb(empty, applied);
    const onDisk = require('node:fs').readdirSync(path.join(root, 'apps/api/prisma/migrations')).filter((d) => /^\d{14}_/.test(d));
    assert.deepEqual(all.sort(), onDisk.sort(), 'every migration on disk is applied');
    const [idx] = await withDb(empty, slotIndex);
    assert.match(idx.indexdef, /UNIQUE INDEX .* \("brandId", "scheduledAt"\) WHERE/);
    assert.match(deploy(empty), /No pending migrations/);
    console.log(`✓ empty database builds ${all.length} migrations, slot index present, rerun is a no-op`);

    // 2. production-like: same schema, no baseline row, newest migration not yet applied
    await sys.$executeRawUnsafe(`CREATE DATABASE "${prod}" TEMPLATE "${empty}"`);
    const newest = onDisk.sort().at(-1);
    await withDb(prod, async (c) => {
      await c.$executeRawUnsafe(`DELETE FROM "_prisma_migrations" WHERE migration_name IN ('20260801000000_baseline', '${newest}')`);
      // undo the newest migration (the Kayo indexes) so deploy has something to apply
      await c.$executeRawUnsafe('DROP INDEX IF EXISTS "KayoAttachment_conversationId_idx", "KayoAttachment_messageId_idx", "KayoConversation_brandId_idx"');
    });
    const prodOut = deploy(prod);
    assert.match(prodOut, /Recording existing schema as baseline/);
    assert.doesNotMatch(prodOut, /Applying migration `20260801000000_baseline`/, 'baseline is never executed on an existing schema');
    assert.match(prodOut, new RegExp(`Applying migration \`${newest}\``));
    assert.deepEqual((await withDb(prod, applied)).sort(), onDisk.sort());
    assert.match(deploy(prod), /No pending migrations/);
    console.log('✓ existing database records the baseline without running it and applies only new migrations');
  } finally {
    for (const d of [prod, empty]) await sys.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${d}"`).catch(() => {});
    await sys.$disconnect();
  }
})().catch((e) => { console.error(e); process.exit(1); });
