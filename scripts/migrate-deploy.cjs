const { spawnSync } = require('node:child_process');
const { PrismaClient } = require('@prisma/client');

// Vercel builds Preview deployments for every pushed branch. Their DATABASE_URL
// currently points at production, so running migrations there would change the
// production schema before anyone promoted the release. Only Production builds
// (and local or CI runs, where VERCEL_ENV is unset) migrate.
if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production') {
  console.log(`Skipping database migrations: VERCEL_ENV=${process.env.VERCEL_ENV} is not production.`);
  process.exit(0);
}

const databaseUrl = process.env.DATABASE_URL || '';
const directUrl = process.env.DIRECT_URL || databaseUrl.replace(':6543/', ':5432/');

if (!directUrl) {
  console.error('DIRECT_URL and DATABASE_URL are not configured.');
  process.exit(1);
}

const prismaCommand = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const schemaArgs = ['--schema', 'apps/api/prisma/schema.prisma'];
const BASELINE = '20260801000000_baseline';

function runPrisma(args) {
  const result = spawnSync(prismaCommand, ['prisma', ...args], {
    cwd: process.cwd(),
    env: { ...process.env, DIRECT_URL: directUrl },
    stdio: 'inherit',
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

async function main() {
  const client = new PrismaClient({ datasources: { db: { url: directUrl } } });
  try {
    const rows = await client.$queryRaw`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN ('_prisma_migrations', 'MarketIntelligenceSnapshot', 'BrainDecision', 'Organization')
    `;
    const tables = new Set(rows.map((row) => row.table_name));

    // Legacy path for the production schema built before migration history
    // existed. An empty database has nothing to repair and builds from the
    // baseline instead.
    if (!tables.has('_prisma_migrations') && tables.has('Organization')) {
      const baseline = [
        ['MarketIntelligenceSnapshot', '20260906153000_market_intelligence_snapshot'],
        ['BrainDecision', '20260906203000_brain_decision'],
      ];
      for (const [table, migration] of baseline) {
        if (!tables.has(table)) {
          console.log(`Applying missing additive migration ${migration}.`);
          runPrisma(['db', 'execute', '--file', `apps/api/prisma/migrations/${migration}/migration.sql`, ...schemaArgs]);
        }
        runPrisma(['migrate', 'resolve', '--applied', migration, ...schemaArgs]);
      }
    }

    // The baseline migration recreates the schema that existed before the
    // migration history began, so an empty database can be built from
    // migrations alone. Databases created before it was added (production)
    // already have those tables: record the baseline as applied, never run it.
    if (tables.has('Organization')) {
      const recorded = tables.has('_prisma_migrations')
        ? await client.$queryRaw`SELECT 1 FROM "_prisma_migrations" WHERE migration_name = ${BASELINE} LIMIT 1`
        : [];
      if (recorded.length === 0) {
        console.log(`Recording existing schema as baseline ${BASELINE}.`);
        runPrisma(['migrate', 'resolve', '--applied', BASELINE, ...schemaArgs]);
      }
    }
  } finally {
    await client.$disconnect();
  }

  runPrisma(['migrate', 'deploy', ...schemaArgs]);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
