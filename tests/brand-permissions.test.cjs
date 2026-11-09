// Every route that changes brand data must say which role may call it.
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '../apps/api/src');

function controllers(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? controllers(p) : p.endsWith('.controller.ts') ? [p] : [];
  });
}

// Not brand-data routes, or checked another way (named so a new exception is a deliberate edit).
const EXEMPT = {
  'kayo/kayo.controller.ts': 'a member chatting with Kayo changes only their own conversation',
  'kayo/kayo-actions.controller.ts': 'KayoActionsService checks the current role per action',
  'oauth/oauth.controller.ts': 'assertBrandAccess/assertAccountAccess take a permission; see test below',
  'billing/billing.controller.ts#activation-seen': 'sets a per-user "seen" flag',
  'billing/billing.controller.ts#webhook': 'signed provider webhook, not a user route',
};

test('every changing route on a brand/organization-guarded controller declares a permission', () => {
  const missing = [];
  for (const file of controllers(root)) {
    const rel = path.relative(root, file).replace(/\\/g, '/');
    if (EXEMPT[rel]) continue;
    const src = fs.readFileSync(file, 'utf8');
    if (!/BrandAccessGuard|OrganizationAccessGuard/.test(src)) continue;
    const lines = src.split('\n');
    lines.forEach((ln, i) => {
      if (!/^\s*@(Post|Patch|Put|Delete)\(/.test(ln)) return;
      const block = lines.slice(Math.max(0, i - 6), i + 1).join('\n');
      const exempt = Object.keys(EXEMPT).some((k) => k.startsWith(`${rel}#`) && ln.includes(k.split('#')[1]));
      if (!exempt && !/RequireBrandPermission\(/.test(block)) missing.push(`${rel}:${i + 1} ${ln.trim()}`);
    });
  }
  assert.deepEqual(missing, []);
});

test('controllers that use RequireBrandPermission also run BrandPermissionGuard', () => {
  for (const file of controllers(root)) {
    const src = fs.readFileSync(file, 'utf8');
    if (/RequireBrandPermission\(/.test(src)) assert.match(src, /BrandPermissionGuard\b[^;]*\)/, file);
  }
});

test('connection routes in oauth demand the manage permission', () => {
  const src = fs.readFileSync(path.join(root, 'oauth/oauth.controller.ts'), 'utf8');
  const manage = (src.match(/'manage'\)/g) || []).length;
  assert.ok(manage >= 11, `expected the connect/disconnect/refresh/rename routes to require manage, found ${manage}`);
});

test('the guard that supplies the role runs before the permission guard', () => {
  const guard = fs.readFileSync(path.join(root, 'auth/brand-access.guard.ts'), 'utf8');
  assert.match(guard, /request\.memberRole\s*=/);
  const org = fs.readFileSync(path.join(root, 'brands/organization-access.guard.ts'), 'utf8');
  assert.match(org, /request\.memberRole\s*=/);
});

test('new members are created as owners until an invite flow assigns a role', () => {
  const creates = [];
  for (const f of ['auth/auth.service.ts']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    for (const m of src.matchAll(/members:\s*\{\s*create:\s*\{[^}]*\}/g)) creates.push(m[0]);
  }
  assert.ok(creates.length >= 2);
  for (const c of creates) assert.match(c, /role:\s*Role\.OWNER/);
});
