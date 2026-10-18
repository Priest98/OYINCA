// Real-Postgres checks: rate limits shared across server instances, and the
// app-wide auth email ceiling. Not part of `npm test`.
// Run: TEST_DATABASE_URL=... node tests/integration/shared-limits.pg.cjs
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../../apps/api/tsconfig.json'), transpileOnly: true });
require('reflect-metadata');
const { PrismaClient } = require('@prisma/client');
const { SharedThrottlerStorage } = require('../../apps/api/src/common/shared-throttler.storage');
const { AuthService } = require('../../apps/api/src/auth/auth.service');

const url = process.env.TEST_DATABASE_URL;
const one = (u) => new PrismaClient({ datasources: { db: { url: `${u}${u.includes('?') ? '&' : '?'}connection_limit=1` } } });
const serverA = one(url);
const serverB = one(url);
const quiet = { log() {}, warn() {}, error() {}, debug() {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const results = [];
  await serverA.throttleCounter.deleteMany({});
  await serverA.authEmailSend.deleteMany({});
  const a = new SharedThrottlerStorage(serverA); a.logger = quiet;
  const b = new SharedThrottlerStorage(serverB); b.logger = quiet;

  // 1. Two instances share one count: limit 3, the 4th request (on either) is blocked.
  {
    const key = 'reset:1.2.3.4';
    const seq = [];
    for (const s of [a, b, a, b, a]) seq.push(await s.increment(key, 60_000, 3, 60_000, 'default'));
    results.push({ check: 'limit is shared across instances', ok: seq.map((r) => r.isBlocked).join() === 'false,false,false,true,true' && seq[2].totalHits === 3, blocked: seq.map((r) => r.isBlocked), hits: seq.map((r) => r.totalHits) });
  }
  // 2. Concurrency: 20 simultaneous requests with limit 5 -> exactly 5 allowed.
  {
    const key = 'login:5.6.7.8';
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? a : b).increment(key, 60_000, 5, 60_000, 'default')));
    const allowed = all.filter((r) => !r.isBlocked).length;
    results.push({ check: '20 concurrent requests, limit 5', ok: allowed === 5, allowed });
  }
  // 3. Window ends -> fresh count; block ends -> fresh count.
  {
    const key = 'win:9.9.9.9';
    await a.increment(key, 400, 2, 400, 'default');
    await a.increment(key, 400, 2, 400, 'default');
    const third = await b.increment(key, 400, 2, 400, 'default');
    await sleep(600);
    const after = await a.increment(key, 400, 2, 400, 'default');
    results.push({ check: 'block and window expire', ok: third.isBlocked && !after.isBlocked && after.totalHits === 1, third, after });
  }
  // 4. The generous default limit stays in memory (no row written).
  {
    await a.increment('default-route', 60_000, 120, 60_000, 'default');
    const rows = await serverA.throttleCounter.count({ where: { key: { contains: 'default-route' } } });
    results.push({ check: 'default limit stays in memory', ok: rows === 0, rows });
  }
  // 5. App-wide email ceiling: hourly per bucket, daily total, serialised.
  {
    process.env.AUTH_EMAIL_HOURLY_LIMIT = '4';
    process.env.AUTH_EMAIL_DAILY_LIMIT = '6';
    const auth = new AuthService(serverA, { sign: () => 'jwt' }, { sendEmail: async () => true }, {});
    const auth2 = new AuthService(serverB, { sign: () => 'jwt' }, { sendEmail: async () => true }, {});
    auth.logger = quiet; auth2.logger = quiet;
    const verify = await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? auth : auth2).reserveAuthEmail(`user${i}@example.com`, 'verify')));
    const resets = await Promise.all(Array.from({ length: 4 }, (_, i) => auth.reserveAuthEmail(`member${i}@example.com`, 'reset')));
    const okVerify = verify.filter((o) => o === 'ok').length;
    const okReset = resets.filter((o) => o === 'ok').length;
    results.push({ check: 'app-wide email ceiling', ok: okVerify === 4 && verify.filter((o) => o === 'global').length === 6 && okReset === 2, okVerify, okReset, note: 'verify hourly 4; resets limited by daily total 6' });
    delete process.env.AUTH_EMAIL_HOURLY_LIMIT; delete process.env.AUTH_EMAIL_DAILY_LIMIT;
  }

  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}: ${r.check} ${JSON.stringify(r)}`);
  await serverA.$disconnect(); await serverB.$disconnect();
  process.exit(results.every((r) => r.ok) ? 0 : 1);
})().catch(async (e) => { console.error('FAIL', e); await serverA.$disconnect(); await serverB.$disconnect(); process.exit(1); });
