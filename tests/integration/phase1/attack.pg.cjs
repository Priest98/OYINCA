// Phase 1 controlled failure experiments. Each scenario injects one failure at
// one enumerated failure point (FP-xx), lets the normal retry/recovery path
// run, then reads the TikTok mock's record of what actually went live and the
// database state. Run: TEST_DATABASE_URL=... node tests/integration/phase1/attack.pg.cjs [filter] [runs]
const h = require('./harness.cjs');
const { prisma, mock, makePublisher, makeEngine, crashOnce, seedTenant, seedPost, state, ageClaim, reset, sleep } = h;

const RUNS = Number(process.argv[3] || 10);
const FILTER = process.argv[2] && process.argv[2] !== 'all' ? new RegExp(process.argv[2]) : null;

/** Cron-like passes: keep calling publishOne while the target is retryable, up to 4 passes. */
async function passes(pub, targetId, max = 4) {
  for (let i = 0; i < max; i++) {
    const t = await prisma.postTarget.findUnique({ where: { id: targetId } });
    if (!t || t.status !== 'PENDING') break;
    await pub.publishOne(targetId).catch(() => {});
  }
}
async function reconcile(pub) { await pub.reconcileTikTokDirectPosts(Date.now() + 10_000).catch(() => {}); }
const isUnresolved = (s) => s.targets.some((t) => t.unresolved) ;
/** Runs fn and reports whether the crashOnce fault it armed actually fired. */
async function injected(fn) { const before = crashOnce.fired; await fn(); return crashOnce.fired > before; }

const BACKFILL_SQL = require('fs').readFileSync(require('path').join(__dirname, '../../../apps/api/prisma/migrations/20261017150000_publish_submission_state/migration.sql'), 'utf8').split('-- Backfill')[1].replace(/^.*$/m, '').replace(/^--.*$/gm, '').trim().replace(/;$/, '');
/** FP-18: the platform accepted, then the success transaction (2nd $transaction: claim, success) fails. */
async function fp18(kind) {
  const t = await seedTenant(); const p = await seedPost(t, { kind });
  const pub = makePublisher(crashOnce('$transaction', '$transaction', (_ops, call) => call === 2));
  const inj = await injected(() => pub.publishOne(p.target.id).catch(() => {}));
  await ageClaim(p.target.id);
  const pub2 = makePublisher(); await pub2.publishDuePosts(t.brand.id).catch(() => {}); await passes(pub2, p.target.id); await reconcile(pub2);
  return { sends: mock.count(p.marker), final: await state(p.post.id), injected: inj };
}

const SCENARIOS = {
  // FP-21: an outcome-unknown photo post, then the creator presses Retry.
  'FP-21 retry after photo outcome-unknown': async () => {
    const t = await seedTenant(); const p = await seedPost(t, { kind: 'photo' });
    const pub = makePublisher(); const engine = makeEngine(pub);
    mock.fault('photoInit', 'timeoutAfterAccept');
    await pub.publishOne(p.target.id).catch(() => {});
    const afterFirst = await state(p.post.id);
    let retryRefused = false;
    try { await engine.retryPost(t.brand.id, p.post.id); } catch (e) { retryRefused = /not on TikTok|confirm|check/i.test(e.message); }
    return { sends: mock.count(p.marker), afterFirst, final: await state(p.post.id), retryRefused };
  },
  // FP-21 with two concurrent Retry requests.
  'FP-21 concurrent retries after outcome-unknown': async () => {
    const t = await seedTenant(); const p = await seedPost(t, { kind: 'photo' });
    const pub = makePublisher(); const engine = makeEngine(pub);
    mock.fault('photoInit', 'timeoutAfterAccept');
    await pub.publishOne(p.target.id).catch(() => {});
    await Promise.allSettled([engine.retryPost(t.brand.id, p.post.id), engine.retryPost(t.brand.id, p.post.id)]);
    return { sends: mock.count(p.marker), final: await state(p.post.id) };
  },
  // FP-25/FP-23: run A pauses before init, its claim goes stale, run B reclaims,
  // the creator retries (C), then A resumes.
  'FP-25 resumed holder after stale reclaim (photo)': async () => fencing('photo', 'photoInit'),
  'FP-25 resumed holder after stale reclaim (video)': async () => fencing('video', 'videoInit'),
  // FP-25 variants: pause at the upload (video) and before the success write.
  'FP-25 resumed holder paused before upload (video)': async () => fencingAt('video', 'upload'),
  'FP-25 resumed holder paused after sending (photo status)': async () => fencingAfterSend(),
  // Unresolved, then the creator confirms it is not live (it was not) and retries.
  'FP-21 confirmed retry when the first attempt never arrived': async () => {
    const t = await seedTenant(); const p = await seedPost(t, { kind: 'photo' });
    const pub = makePublisher(); const engine = makeEngine(pub);
    mock.fault('photoInit', 'dropBeforeAccept');
    await pub.publishOne(p.target.id).catch(() => {});
    const afterFirst = await state(p.post.id);
    await engine.retryPost(t.brand.id, p.post.id, { confirmNotPublished: true }).catch(() => {});
    return { sends: mock.count(p.marker), afterFirst, final: await state(p.post.id), unresolvedFirst: afterFirst.targets.some((x) => x.unresolved) };
  },
  // FP-03/FP-19: all targets resolved but the post was left PUBLISHING (crash before finalize).
  'FP-19 crash between target success and post finalize': async () => {
    const t = await seedTenant(); const p = await seedPost(t, { kind: 'video' });
    const pub = makePublisher(); await pub.publishOne(p.target.id).catch(() => {}); await reconcile(pub);
    await prisma.post.update({ where: { id: p.post.id }, data: { status: 'PUBLISHING', updatedAt: new Date(Date.now() - 10 * 60e3) } });
    await prisma.$executeRawUnsafe(`UPDATE "Post" SET "updatedAt" = now() - interval '10 minutes' WHERE id = '${p.post.id}'`);
    await makePublisher().publishDuePosts(t.brand.id);
    return { sends: mock.count(p.marker), final: await state(p.post.id) };
  },
  // FP-09: reading the video from storage fails; FP-10: creator_info fails.
  'FP-09 media download fails': async () => ambiguous('video', 'blob', 'rejectBeforeAccept'),
  'FP-10 creator info fails': async () => ambiguous('video', 'creator', 'rejectBeforeAccept'),
  // FP-26: the status check itself fails, then succeeds on a later pass.
  'FP-26 status check fails once': async () => {
    const t = await seedTenant(); const p = await seedPost(t, { kind: 'video' });
    const pub = makePublisher(); await pub.publishOne(p.target.id).catch(() => {});
    mock.fault('status', 'rejectBeforeAccept'); await reconcile(pub); const mid = await state(p.post.id); await reconcile(pub);
    return { sends: mock.count(p.marker), mid, final: await state(p.post.id) };
  },
  // FP-27: two reconcilers confirm the same job at once.
  'FP-27 concurrent confirmation': async () => {
    const t = await seedTenant(); const p = await seedPost(t, { kind: 'video' });
    const pub = makePublisher(); await pub.publishOne(p.target.id).catch(() => {});
    await Promise.all([reconcile(makePublisher()), reconcile(makePublisher()), reconcile(makePublisher())]);
    const logs = await prisma.publishingLog.count({ where: { postTargetId: p.target.id, status: 'PUBLISHED' } });
    return { sends: mock.count(p.marker), final: await state(p.post.id), duplicateSuccessRecords: logs > 1 };
  },
  // FP-33: Direct Post still processing after 24 hours.
  'FP-33 direct post not finished within 24h': async () => {
    const t = await seedTenant(); const p = await seedPost(t, { kind: 'video' });
    mock.fault('upload', 'rejectBeforeAccept'); // TikTok never receives the file; job stays PROCESSING_UPLOAD
    const pub = makePublisher(); await pub.publishOne(p.target.id).catch(() => {});
    await prisma.postTarget.update({ where: { id: p.target.id }, data: { status: 'PUBLISHING', claimedAt: null, providerPostId: [...mock.jobs.keys()][0], lastAttemptAt: new Date(Date.now() - 25 * 3600e3) } });
    await reconcile(pub);
    return { sends: mock.count(p.marker), final: await state(p.post.id) };
  },
  // FP-08: token refresh succeeds at TikTok but saving it fails.
  'FP-08 refreshed token not persisted': async () => {
    const t = await seedTenant(); const p = await seedPost(t, { kind: 'video' });
    await prisma.socialAccount.update({ where: { id: t.account.id }, data: { tokenExpiresAt: new Date(Date.now() + 60e3) } });
    const pub = makePublisher(crashOnce('socialAccount', 'update'));
    await passes(pub, p.target.id); await reconcile(pub);
    const acct = await prisma.socialAccount.findUnique({ where: { id: t.account.id } });
    return { sends: mock.count(p.marker), final: await state(p.post.id), refreshLost: h.encryption.decrypt(acct.refreshToken) === 'rt-live' };
  },
  // Assumption D / FP-32: approved with TikTok consent -> Direct Post; caption edited after approval -> inbox, with a visible event.
  'FP-32 approved post goes Direct; edited after approval goes to inbox with notice': async () => {
    const t = await seedTenant(); const direct = await seedPost(t, { kind: 'video' }); const edited = await seedPost(t, { kind: 'video' });
    const pub = makePublisher(); const engine = makeEngine(pub); const events = [];
    engine.logEvent = async (_b, type, o) => { events.push(o.message); };
    await engine.editPost(t.brand.id, edited.post.id, { caption: `${edited.marker} changed` });
    await pub.publishOne(direct.target.id).catch(() => {}); await pub.publishOne(edited.target.id).catch(() => {});
    const inits = mock.calls.filter((c) => c.kind === 'videoInit').map((c) => (c.url.includes('/inbox/') ? 'inbox' : 'direct'));
    const routedAsExpected = inits[0] === 'direct' && inits[1] === 'inbox' && events.some((m) => /TikTok inbox/.test(m || ''));
    return { sends: mock.count(direct.marker), final: await state(direct.post.id), routedAsExpected };
  },
  // FP-16: ambiguous responses from the photo init (which is the publish).
  'FP-16 photo init 5xx after accept': async () => ambiguous('photo', 'photoInit', '5xxAfterAccept'),
  'FP-16 photo init HTML after accept': async () => ambiguous('photo', 'photoInit', 'htmlAfterAccept'),
  'FP-16 photo init connection drop after accept': async () => ambiguous('photo', 'photoInit', 'dropAfterAccept'),
  // FP-14: ambiguous response to the final upload chunk.
  'FP-14 video upload 5xx after accept': async () => ambiguous('video', 'upload', '5xxAfterAccept'),
  'FP-14 video upload drop after accept': async () => ambiguous('video', 'upload', 'dropAfterAccept'),
  // FP-17: an error whose log_id contains "401" triggers the auth-retry branch.
  'FP-17 auth-retry on a log_id containing 401': async () => ambiguous('photo', 'photoInit', 'auth401LogIdAfterAccept'),
  // FP-11: video init times out after TikTok created the job (no upload yet).
  'FP-11 video init timeout after accept': async () => ambiguous('video', 'videoInit', 'timeoutAfterAccept'),
  'FP-11 video init rejected': async () => ambiguous('video', 'videoInit', 'rejectBeforeAccept'),
  // FP-13: upload times out after TikTok received it; reconciliation by publish id.
  'FP-13 video upload timeout after accept': async () => ambiguous('video', 'upload', 'timeoutAfterAccept'),
  // FP-05: function dies right after the claim, before any platform call.
  'FP-05 crash after claim, before sending': async () => {
    const t = await seedTenant(); const p = await seedPost(t, { kind: 'photo' });
    await prisma.postTarget.update({ where: { id: p.target.id }, data: { status: 'PUBLISHING', claimedAt: new Date(), attemptCount: 1 } });
    await prisma.post.update({ where: { id: p.post.id }, data: { status: 'PUBLISHING' } });
    await ageClaim(p.target.id);
    const pub = makePublisher(); await pub.publishDuePosts(t.brand.id).catch(() => {}); await passes(pub, p.target.id);
    const s = await state(p.post.id);
    return { sends: mock.count(p.marker), final: s, falseUnknown: mock.count(p.marker) === 0 && s.post === 'FAILED' };
  },
  // FP-07: the PUBLISH_STARTED event insert fails right after the claim.
  'FP-07 event insert fails after claim': async () => {
    const t = await seedTenant(); const p = await seedPost(t, { kind: 'video' });
    const pub = makePublisher(crashOnce('engineEvent', 'create'));
    await pub.publishOne(p.target.id).catch(() => {});
    await ageClaim(p.target.id);
    const pub2 = makePublisher(); await pub2.publishDuePosts(t.brand.id).catch(() => {}); await passes(pub2, p.target.id); await reconcile(pub2);
    const s = await state(p.post.id);
    return { sends: mock.count(p.marker), final: s, falseUnknown: mock.count(p.marker) === 0 && s.post === 'FAILED' };
  },
  // FP-12: saving the publish id fails, then the upload times out.
  'FP-12 publish id not saved, then upload timeout': async () => {
    const t = await seedTenant(); const p = await seedPost(t, { kind: 'video' });
    const pub = makePublisher(crashOnce('postTarget', 'updateMany', (a) => a?.data?.providerPostId));
    mock.fault('upload', 'timeoutAfterAccept');
    const inj = await injected(() => pub.publishOne(p.target.id).catch(() => {}));
    const pub2 = makePublisher(); await passes(pub2, p.target.id); await reconcile(pub2);
    const s = await state(p.post.id);
    return { sends: mock.count(p.marker), final: s, injected: inj };
  },
  // FP-18: TikTok accepted, but the success write crashes; reclaimed later.
  'FP-18 success write crashes after TikTok accepted': async () => fp18('video'),
  'FP-18 success write crashes after TikTok accepted (photo)': async () => fp18('photo'),
  // FP-05b: a row a pre-migration instance left claimed, whose old run had
  // already sent (counted as one send). The migration backfill must make the
  // reclaim treat it as unknown; without it the new code would send again.
  'FP-05b legacy claim left by old code, already sent': async () => {
    const t = await seedTenant(); const p = await seedPost(t, { kind: 'photo' });
    await prisma.postTarget.update({ where: { id: p.target.id }, data: { status: 'PUBLISHING', claimedAt: new Date(), attemptCount: 1, submittedAt: null } });
    await prisma.post.update({ where: { id: p.post.id }, data: { status: 'PUBLISHING' } });
    await ageClaim(p.target.id);
    if (!process.env.SKIP_BACKFILL) await prisma.$executeRawUnsafe(BACKFILL_SQL);
    const pub = makePublisher(); await pub.publishDuePosts(t.brand.id).catch(() => {}); await passes(pub, p.target.id);
    const s = await state(p.post.id);
    return { sends: 1 + mock.count(p.marker), final: s };
  },
  // FP-20: a retryable failure whose release write crashes.
  'FP-20 failure-path write crashes': async () => {
    const t = await seedTenant(); const p = await seedPost(t, { kind: 'video' });
    mock.fault('videoInit', 'rejectBeforeAccept');
    const pub = makePublisher(crashOnce('$transaction', '$transaction', (_ops, call) => call === 2));
    const inj = await injected(() => pub.publishOne(p.target.id).catch(() => {}));
    await ageClaim(p.target.id);
    const pub2 = makePublisher(); await pub2.publishDuePosts(t.brand.id).catch(() => {}); await passes(pub2, p.target.id); await reconcile(pub2);
    const s = await state(p.post.id);
    return { sends: mock.count(p.marker), final: s, falseUnknown: mock.count(p.marker) === 0 && s.post === 'FAILED', injected: inj };
  },
  // Duplicate delivery: 10 concurrent publishOne for the same target.
  'FP-25b concurrent delivery of the same target': async () => {
    const t = await seedTenant(); const p = await seedPost(t, { kind: 'photo' });
    const pub = makePublisher();
    await Promise.all(Array.from({ length: 10 }, () => pub.publishOne(p.target.id).catch(() => {})));
    return { sends: mock.count(p.marker), final: await state(p.post.id) };
  },
  // FP-01: 60 inbox posts waiting in PUBLISHING crowd out a due post.
  'FP-01 starvation by waiting inbox posts': async () => {
    const t = await seedTenant();
    // The due post was scheduled before the waiting ones and created first, so
    // nothing about insertion order or scheduledAt favours selecting it.
    const p = await seedPost(t, { kind: 'photo', scheduledAt: new Date(Date.now() - 72 * 3600e3) });
    for (let i = 0; i < 60; i++) {
      const w = await seedPost(t, { kind: 'video', status: 'PUBLISHING', scheduledAt: new Date(Date.now() - (i + 2) * 3600e3), settings: false });
      await prisma.postTarget.update({ where: { id: w.target.id }, data: { status: 'PUBLISHING', claimedAt: null, providerPostId: `inbox:v_inbox_file~${i}`, attemptCount: 1 } });
    }
    await prisma.$executeRawUnsafe(`UPDATE "Post" SET "updatedAt" = now() - interval '2 days' WHERE status = 'PUBLISHING'`);
    const pub = makePublisher(); await pub.publishDuePosts();
    const s = await state(p.post.id);
    return { sends: mock.count(p.marker), final: s, starved: s.targets[0].attempts === 0 };
  },
  // FP-06/FP-32: caption edited while the publish is in flight.
  'FP-06 edit during an in-flight publish': async () => {
    const t = await seedTenant(); const p = await seedPost(t, { kind: 'photo' });
    const pub = makePublisher(); const engine = makeEngine(pub);
    const g = mock.gate('photoInit');
    const run = pub.publishOne(p.target.id).catch(() => {});
    await g.entered;
    let editAccepted = true;
    try { await engine.editPost(t.brand.id, p.post.id, { caption: `${p.marker} EDITED` }); } catch { editAccepted = false; }
    g.release(); await run;
    const post = await prisma.post.findUnique({ where: { id: p.post.id } });
    return { sends: mock.count(p.marker), final: await state(p.post.id), editAccepted, storedCaptionDiffersFromPublished: post.caption !== p.marker && mock.count(p.marker) === 1 };
  },
  // FP-02: two passes heal the same target-less post at once.
  'FP-02 concurrent heal of a target-less post': async () => {
    const t = await seedTenant(); const p = await seedPost(t, { kind: 'photo' });
    await prisma.postTarget.delete({ where: { id: p.target.id } });
    const pub = makePublisher();
    const r = await Promise.allSettled([pub.publishDuePosts(t.brand.id), pub.publishDuePosts(t.brand.id)]);
    return { sends: mock.count(p.marker), final: await state(p.post.id), passErrors: r.filter((x) => x.status === 'rejected').length };
  },
};

async function fencing(kind, initKind) {
  const t = await seedTenant(); const p = await seedPost(t, { kind });
  const pubA = makePublisher(); const pubB = makePublisher(); const engine = makeEngine(pubB);
  const g = mock.gate(initKind);
  const runA = pubA.publishOne(p.target.id).catch(() => {});
  await g.entered;                       // A has claimed and is about to send
  await ageClaim(p.target.id);           // A is frozen past the stale window
  await pubB.publishDuePosts(t.brand.id).catch(() => {}); // B reclaims
  const afterReclaim = await state(p.post.id);
  await engine.retryPost(t.brand.id, p.post.id).catch(() => {}); // creator retries (C)
  g.release(); await runA;               // A resumes and continues
  await reconcile(pubB);
  return { sends: mock.count(p.marker), afterReclaim, final: await state(p.post.id) };
}

async function fencingAt(kind, gateKind) {
  const t = await seedTenant(); const p = await seedPost(t, { kind });
  const pubA = makePublisher(); const pubB = makePublisher(); const engine = makeEngine(pubB);
  const g = mock.gate(gateKind);
  const runA = pubA.publishOne(p.target.id).catch(() => {});
  await g.entered;
  await ageClaim(p.target.id);
  await pubB.publishDuePosts(t.brand.id).catch(() => {});
  await engine.retryPost(t.brand.id, p.post.id).catch(() => {});
  g.release(); await runA;
  await reconcile(pubB);
  return { sends: mock.count(p.marker), final: await state(p.post.id) };
}
async function fencingAfterSend() {
  // A publishes the photo; the success write is delayed past the stale window.
  const t = await seedTenant(); const p = await seedPost(t, { kind: 'photo' });
  let release; const hold = new Promise((r) => { release = r; }); let entered; const inside = new Promise((r) => { entered = r; });
  let call = 0;
  const slow = new Proxy(prisma, { get(tt, k) { if (k === '$transaction') return async (...args) => { call++; if (call === 2) { entered(); await hold; } return tt.$transaction(...args); }; const v = tt[k]; return typeof v === 'function' ? v.bind(tt) : v; } });
  const pubA = makePublisher(slow); const pubB = makePublisher(); const engine = makeEngine(pubB);
  const runA = pubA.publishOne(p.target.id).catch(() => {});
  await inside; await ageClaim(p.target.id);
  await pubB.publishDuePosts(t.brand.id).catch(() => {});
  await engine.retryPost(t.brand.id, p.post.id).catch(() => {});
  release(); await runA; await reconcile(pubB);
  return { sends: mock.count(p.marker), final: await state(p.post.id) };
}

async function ambiguous(kind, callKind, mode) {
  const t = await seedTenant(); const p = await seedPost(t, { kind });
  const pub = makePublisher();
  mock.fault(callKind, mode);
  await passes(pub, p.target.id);
  await reconcile(pub);
  return { sends: mock.count(p.marker), final: await state(p.post.id) };
}

(async () => {
  const summary = [];
  for (const [name, fn] of Object.entries(SCENARIOS)) {
    if (FILTER && !FILTER.test(name)) continue;
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
      await reset();
      try { runs.push(await fn()); } catch (e) { runs.push({ error: e.message }); }
    }
    const dist = {}; runs.forEach((r) => { const k = r.error ? 'error' : String(r.sends); dist[k] = (dist[k] || 0) + 1; });
    const duplicates = runs.filter((r) => r.sends > 1).length;
    const finals = {}; runs.forEach((r) => { const k = r.error ? `error: ${r.error.slice(0, 80)}` : `${r.final?.post}/${r.final?.targets?.map((x) => x.status + (x.unresolved ? '(unresolved)' : '')).join(',')}`; finals[k] = (finals[k] || 0) + 1; });
    const flags = {};
    for (const key of ['retryRefused', 'falseUnknown', 'starved', 'editAccepted', 'storedCaptionDiffersFromPublished', 'passErrors', 'duplicateSuccessRecords', 'refreshLost', 'unresolvedFirst', 'routedAsExpected', 'injected']) {
      const vals = runs.filter((r) => r[key] !== undefined).map((r) => (typeof r[key] === 'number' ? r[key] > 0 : r[key]));
      if (vals.length) flags[key] = `${vals.filter(Boolean).length}/${vals.length}`;
    }
    const row = { scenario: name, runs: RUNS, sendsDistribution: dist, runsWithDuplicates: duplicates, finalStates: finals, ...flags };
    summary.push(row);
    console.log(JSON.stringify(row));
  }
  console.log(`TOTAL runs ${summary.reduce((a, r) => a + r.runs, 0)}, scenarios ${summary.length}, runs with duplicate publications ${summary.reduce((a, r) => a + r.runsWithDuplicates, 0)}`);
  await prisma.$disconnect();
  process.exit(0);
})().catch(async (e) => { console.error('FAIL', e); await prisma.$disconnect(); process.exit(1); });
