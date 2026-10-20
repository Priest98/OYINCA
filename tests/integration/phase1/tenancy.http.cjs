// Phase 1 Assumption B (two-tenant attack suite) and the transition matrix,
// against the real built API (dist/main.js) on the disposable database.
// Usage: API_URL=http://localhost:3901/api JWT_SECRET=... TEST_DATABASE_URL=... node tests/integration/phase1/tenancy.http.cjs
const h = require('./harness.cjs');
const jwt = require('jsonwebtoken');
const { prisma, seedTenant, seedPost, reset } = h;
const API = process.env.API_URL || 'http://localhost:3901/api';
const SECRET = process.env.JWT_SECRET;
const token = (t) => jwt.sign({ sub: t.user.id, email: t.user.email, brandId: t.brand.id, sv: 0 }, SECRET, { expiresIn: '1h' });
async function call(tok, method, path, body) {
  const res = await fetch_(`${API}${path}`, { method, headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await res.json(); } catch {}
  return { status: res.status, data };
}
const fetch_ = h.realFetch; // the harness mocks global.fetch for TikTok; HTTP to the API uses the real one

(async () => {
  await reset();
  const A = await seedTenant('a'); const B = await seedTenant('b');
  const ta = token(A); const tb = token(B);
  const bPosts = {};
  for (const status of ['NEEDS_APPROVAL', 'SCHEDULED', 'FAILED', 'PUBLISHED']) bPosts[status] = await seedPost(B, { kind: 'photo', status, scheduledAt: new Date(Date.now() + 864e5) });
  const before = await prisma.post.findMany({ where: { brandId: B.brand.id }, orderBy: { id: 'asc' }, select: { id: true, status: true, caption: true, scheduledAt: true } });
  const bAsset = bPosts.NEEDS_APPROVAL.assets[0];

  // ---------------- Assumption B: user A against tenant B
  const attacks = [
    ['list B posts', 'GET', `/brands/${B.brand.id}/posts`],
    ['B stats', 'GET', `/brands/${B.brand.id}/posts/stats`],
    ['B media', 'GET', `/brands/${B.brand.id}/media/assets`],
    ['B engine config', 'GET', `/brands/${B.brand.id}/engine`],
    ['approve B post via B path', 'POST', `/brands/${B.brand.id}/posts/${bPosts.NEEDS_APPROVAL.post.id}/approve`, {}],
    ['approve B post via A path', 'POST', `/brands/${A.brand.id}/posts/${bPosts.NEEDS_APPROVAL.post.id}/approve`, {}],
    ['publish-now B post via A path', 'POST', `/brands/${A.brand.id}/posts/${bPosts.NEEDS_APPROVAL.post.id}/approve`, { publishNow: true }],
    ['reject B post via B path', 'POST', `/brands/${B.brand.id}/posts/${bPosts.SCHEDULED.post.id}/reject`],
    ['reject B post via A path', 'POST', `/brands/${A.brand.id}/posts/${bPosts.SCHEDULED.post.id}/reject`],
    ['retry B post via A path', 'POST', `/brands/${A.brand.id}/posts/${bPosts.FAILED.post.id}/retry`, { confirmNotPublished: true }],
    ['retry B post via B path', 'POST', `/brands/${B.brand.id}/posts/${bPosts.FAILED.post.id}/retry`, {}],
    ['delete B post via A path', 'DELETE', `/brands/${A.brand.id}/posts/${bPosts.FAILED.post.id}`],
    ['delete B post via B path', 'DELETE', `/brands/${B.brand.id}/posts/${bPosts.FAILED.post.id}`],
    ['edit B post via A path', 'PATCH', `/brands/${A.brand.id}/posts/${bPosts.SCHEDULED.post.id}`, { caption: 'pwned', scheduledAt: new Date(Date.now() + 60e3).toISOString() }],
    ['reschedule B post via B path', 'PATCH', `/brands/${B.brand.id}/posts/${bPosts.SCHEDULED.post.id}`, { scheduledAt: new Date(Date.now() + 60e3).toISOString() }],
    ['compose under A with B asset', 'POST', `/brands/${A.brand.id}/posts/compose`, { mediaAssetIds: [bAsset.id], postType: 'SINGLE' }],
    ['B creator info via account id', 'GET', `/oauth/tiktok/${B.account.id}/creator-info`],
    ['B TikTok stats via account id', 'GET', `/oauth/tiktok/${B.account.id}/stats`],
  ];
  // Kayo (added 20 Oct 2026): B's support conversation and an unsent screenshot.
  const bConvo = await prisma.kayoConversation.create({ data: { userId: B.user.id, brandId: B.brand.id, title: 'B private' } });
  await prisma.kayoMessage.create({ data: { conversationId: bConvo.id, role: 'USER', content: 'B secret question' } });
  const bShot = await prisma.kayoAttachment.create({ data: { conversationId: bConvo.id, userId: B.user.id, blobUrl: 'https://blob.test/b-shot.png', mimeType: 'image/png', size: 10, expiresAt: new Date(Date.now() + 864e5) } });
  const kayoBefore = JSON.stringify(await prisma.kayoConversation.findUnique({ where: { id: bConvo.id }, include: { messages: true, attachments: true } }));
  attacks.push(
    ['list B Kayo conversations', 'GET', `/brands/${B.brand.id}/kayo/conversations`],
    ['read B Kayo conversation via B path', 'GET', `/brands/${B.brand.id}/kayo/conversations/${bConvo.id}`],
    ['read B Kayo conversation via A path', 'GET', `/brands/${A.brand.id}/kayo/conversations/${bConvo.id}`],
    ['message into B Kayo conversation via A path', 'POST', `/brands/${A.brand.id}/kayo/conversations/${bConvo.id}/messages`, { text: 'hi' }],
    ['escalate B Kayo conversation via A path', 'POST', `/brands/${A.brand.id}/kayo/conversations/${bConvo.id}/escalate`, { consent: true }],
    ['remove B screenshot via A path', 'DELETE', `/brands/${A.brand.id}/kayo/conversations/${bConvo.id}/attachments/${bShot.id}`],
    ['delete B Kayo conversation via A path', 'DELETE', `/brands/${A.brand.id}/kayo/conversations/${bConvo.id}`],
    ['delete B Kayo conversation via B path', 'DELETE', `/brands/${B.brand.id}/kayo/conversations/${bConvo.id}`],
    ['B Kayo usage', 'GET', `/brands/${B.brand.id}/kayo/usage`],
    ['B billing summary', 'GET', `/brands/${B.brand.id}/billing`],
  );
  const results = [];
  for (const [name, method, path, body] of attacks) {
    const r = await call(ta, method, path, body);
    results.push({ name, status: r.status, unauthorizedSuccess: r.status >= 200 && r.status < 300 });
  }
  // A's own NEEDS_APPROVAL post, re-pointed at B's TikTok account
  const own = await seedPost(A, { kind: 'photo', status: 'NEEDS_APPROVAL' });
  const repoint = await call(ta, 'POST', `/brands/${A.brand.id}/posts/${own.post.id}/approve`, { targets: [{ platform: 'TIKTOK', socialAccountId: B.account.id }] });
  const repointedTarget = await prisma.postTarget.findFirst({ where: { postId: own.post.id, socialAccountId: B.account.id } });
  results.push({ name: 'approve own post targeting B account', status: repoint.status, unauthorizedSuccess: !!repointedTarget });
  // no token / bad cron secret
  results.push({ name: 'no token', status: (await call(null, 'GET', `/brands/${A.brand.id}/posts`)).status, unauthorizedSuccess: false });
  const cron = await fetch_(`${API}/cron/publish-due`, { method: 'POST', headers: { authorization: 'Bearer wrong' } });
  results.push({ name: 'publish-due with a wrong cron secret', status: cron.status, unauthorizedSuccess: cron.status >= 200 && cron.status < 300 });
  const forged = jwt.sign({ sub: A.user.id, email: A.user.email, brandId: B.brand.id, sv: 0 }, SECRET);
  const fr = await call(forged, 'GET', `/brands/${B.brand.id}/posts`);
  results.push({ name: 'token whose brandId claim names B', status: fr.status, unauthorizedSuccess: fr.status >= 200 && fr.status < 300 });

  const after = await prisma.post.findMany({ where: { brandId: B.brand.id }, orderBy: { id: 'asc' }, select: { id: true, status: true, caption: true, scheduledAt: true } });
  const tenantBChangedByA = JSON.stringify(before) !== JSON.stringify(after.filter((p) => before.some((b) => b.id === p.id)));
  const kayoAfter = JSON.stringify(await prisma.kayoConversation.findUnique({ where: { id: bConvo.id }, include: { messages: true, attachments: true } }));
  const kayoBChangedByA = kayoBefore !== kayoAfter;
  const unauthorized = results.filter((r) => r.unauthorizedSuccess);
  console.log(JSON.stringify({ suite: 'Assumption B', operations: results.length, unauthorizedSuccesses: unauthorized.length, tenantBChangedByA, kayoBChangedByA, results }, null, 1));

  // ---------------- transition matrix (own posts)
  const allowed = { approve: ['NEEDS_APPROVAL'], reject: ['NEEDS_APPROVAL', 'SCHEDULED'], retry: ['FAILED'], delete: ['FAILED'], edit: ['NEEDS_APPROVAL', 'SCHEDULED'] };
  const statuses = ['DRAFT', 'NEEDS_APPROVAL', 'SCHEDULED', 'PUBLISHING', 'PUBLISHED', 'FAILED', 'REJECTED'];
  const matrix = []; let acceptedInvalid = 0; let refusedValid = 0;
  for (const action of Object.keys(allowed)) {
    for (const status of statuses) {
      const p = await seedPost(A, { kind: 'photo', status, scheduledAt: new Date(Date.now() + 864e5) });
      if (status === 'PUBLISHING' || status === 'PUBLISHED') await prisma.postTarget.update({ where: { id: p.target.id }, data: { status, providerPostId: 'p_pub_url~x' } });
      if (status === 'FAILED') await prisma.postTarget.update({ where: { id: p.target.id }, data: { status: 'FAILED' } });
      const req = { approve: ['POST', `/posts/${p.post.id}/approve`, {}], reject: ['POST', `/posts/${p.post.id}/reject`], retry: ['POST', `/posts/${p.post.id}/retry`, {}], delete: ['DELETE', `/posts/${p.post.id}`], edit: ['PATCH', `/posts/${p.post.id}`, { caption: 'edited' }] }[action];
      const r = await call(ta, req[0], `/brands/${A.brand.id}${req[1]}`, req[2]);
      const ok = r.status >= 200 && r.status < 300;
      const shouldAllow = allowed[action].includes(status);
      if (ok && !shouldAllow) acceptedInvalid++;
      if (!ok && shouldAllow) refusedValid++;
      matrix.push({ action, status, http: r.status, accepted: ok, expected: shouldAllow ? 'allow' : 'refuse', note: !ok ? String(r.data?.message || '').slice(0, 90) : undefined });
    }
  }
  // approval cannot be bypassed by creating a post directly in a later state
  const direct = await call(ta, 'POST', `/brands/${A.brand.id}/posts`, { caption: 'direct', status: 'SCHEDULED', scheduledAt: new Date(Date.now() + 60e3).toISOString(), targets: [{ platform: 'TIKTOK', socialAccountId: A.account.id }] });
  const created = direct.data?.id ? await prisma.post.findUnique({ where: { id: direct.data.id } }) : null;
  const bypass = !!created && created.status !== 'NEEDS_APPROVAL' && created.status !== 'DRAFT';
  if (bypass) acceptedInvalid++;
  matrix.push({ action: 'create post with status SCHEDULED', status: 'n/a', http: direct.status, accepted: bypass, expected: 'refuse (lands in NEEDS_APPROVAL or DRAFT)', note: created ? `stored as ${created.status}` : String(direct.data?.message || '').slice(0, 90) });
  console.log(JSON.stringify({ suite: 'transition matrix', cells: matrix.length, acceptedInvalidTransitions: acceptedInvalid, refusedValidTransitions: refusedValid, matrix }, null, 1));
  await prisma.$disconnect(); process.exit(0);
})().catch(async (e) => { console.error('FAIL', e); await prisma.$disconnect(); process.exit(1); });
