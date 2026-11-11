const path = require('node:path');
const fs = require('node:fs');

require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const { deriveConnectionHealth, withRefreshExpiry, readRefreshExpiresAt } = require('../apps/api/src/oauth/connection-health');

const now = new Date('2026-10-14T19:00:00Z');
const hours = (h) => new Date(now.getTime() + h * 3600_000);
const days = (d) => hours(d * 24);

test('a TikTok 24-hour access token with a refresh token is not "expiring"', () => {
  // Production: every TikTok connection showed "Token renewal due" /
  // "Expires today" because a 24h token was compared to a 3-day window.
  for (const accessExpiry of [hours(23), hours(1), hours(-2)]) {
    const h = deriveConnectionHealth({ status: 'CONNECTED', tokenExpiresAt: accessExpiry, refreshToken: 'enc', metadata: '{"handle":"@a"}' }, now);
    assert.equal(h.health, 'CONNECTED');
    assert.equal(h.needsReauth, false);
    assert.equal(h.daysUntilExpiry, null, 'no countdown is invented');
  }
});

test('warnings come from the platform-reported refresh-token expiry', () => {
  const meta = (expiresAt) => JSON.stringify({ handle: '@a', refreshExpiresAt: expiresAt.toISOString() });
  const healthy = deriveConnectionHealth({ status: 'CONNECTED', tokenExpiresAt: hours(5), refreshToken: 'enc', metadata: meta(days(300)) }, now);
  assert.equal(healthy.health, 'CONNECTED');
  const soon = deriveConnectionHealth({ status: 'CONNECTED', tokenExpiresAt: hours(5), refreshToken: 'enc', metadata: meta(days(2.5)) }, now);
  assert.equal(soon.health, 'EXPIRING_SOON');
  assert.equal(soon.needsReauth, true);
  assert.equal(soon.daysUntilExpiry, 2);
  const lapsed = deriveConnectionHealth({ status: 'CONNECTED', tokenExpiresAt: hours(5), refreshToken: 'enc', metadata: meta(hours(-1)) }, now);
  assert.equal(lapsed.health, 'REAUTH_REQUIRED');
  // A rejected refresh marks the row EXPIRED, which always wins.
  assert.equal(deriveConnectionHealth({ status: 'EXPIRED', tokenExpiresAt: hours(5), refreshToken: 'enc', metadata: meta(days(300)) }, now).health, 'REAUTH_REQUIRED');
  // No refresh token: the access token itself is what the user must renew.
  assert.equal(deriveConnectionHealth({ status: 'CONNECTED', tokenExpiresAt: hours(5), refreshToken: null }, now).health, 'EXPIRING_SOON');
  assert.equal(deriveConnectionHealth({ status: 'CONNECTED', tokenExpiresAt: days(30), refreshToken: null }, now).health, 'CONNECTED');
});

test('refresh-token expiry is stored from TikTok refresh_expires_in without losing metadata', () => {
  const merged = withRefreshExpiry('{"handle":"@a","stats":{"followerCount":3}}', 31536000, now);
  const parsed = JSON.parse(merged);
  assert.equal(parsed.handle, '@a');
  assert.equal(parsed.stats.followerCount, 3);
  assert.equal(readRefreshExpiresAt(merged).toISOString(), new Date(now.getTime() + 31536000_000).toISOString());
  assert.equal(withRefreshExpiry('{"handle":"@a"}', undefined, now), '{"handle":"@a"}', 'never invented');
  assert.equal(readRefreshExpiresAt('not json'), null);
  for (const file of ['apps/api/src/oauth/oauth.service.ts', 'apps/api/src/queue/publishing.service.ts']) {
    assert.match(read(file), /withRefreshExpiry\(/, file);
  }
  assert.equal((read('apps/api/src/queue/publishing.service.ts').match(/withRefreshExpiry\(/g) || []).length, 2, 'scheduled refresh and pre-publish refresh');
});

test('expiry wording uses time remaining, never "Expires today"', () => {
  const agency = read('apps/web/src/lib/agency.ts');
  assert.doesNotMatch(agency, /Expires today|Expires tomorrow/);
  assert.match(agency, /Reconnect within a day/);
  assert.doesNotMatch(read('apps/web/src/app/dashboard/integrations/page.tsx'), /Token renewal due/);
});

test('dashboard: status badges removed, Home stays short, workflow lives on Autopilot', () => {
  const page = read('apps/web/src/app/dashboard/page.tsx');
  assert.doesNotMatch(page, /Oyinca Active|Manual Approval|Auto Approval/);
  // Home answers "what needs me": no workflow diagram, account card or plan card for paid users.
  assert.doesNotMatch(page, /EngineWorkflowVisualization|Publishing workflow|Manage →/);
  assert.match(page, /billing\.plan === 'FREE'/);
  assert.match(read('apps/web/src/app/dashboard/engine/page.tsx'), /<EngineWorkflowVisualization \/>/);
  const collapsible = read('apps/web/src/components/ui/CollapsibleSection.tsx');
  assert.match(collapsible, /aria-expanded=\{open\}/);
  assert.match(collapsible, /aria-controls=\{bodyId\}/);
  assert.match(collapsible, /ChevronDown/);
  assert.match(collapsible, /motion-reduce:transition-none/);
  assert.match(page, /ChevronRight/);
});

test('Share label, compact search, conventional toggle, concise analytics, mobile settings nav', () => {
  const queue = read('apps/web/src/app/dashboard/approval-queue/page.tsx');
  assert.match(queue, /<span>Share<\/span>|: 'Share'\}<\/span>/);
  assert.doesNotMatch(queue, /<span>Publish Now<\/span>/);
  assert.match(queue, /onClick=\{\(\) => handlePublishNow\(post\.id\)\}/, 'Share still runs the publish flow');

  const media = read('apps/web/src/app/dashboard/media/page.tsx');
  assert.match(media, /placeholder="Search"/);
  assert.match(media, /input-compact w-full h-10/);
  assert.match(read('apps/web/src/app/globals.css'), /input\.input-compact \{ font-size: 14px !important; \}/);

  const toggle = read('apps/web/src/components/ui/GlassmorphicToggle.tsx');
  assert.match(toggle, /role="switch"/);
  assert.match(toggle, /aria-checked=\{checked\}/);
  assert.match(toggle, /h-6 w-11 rounded-full/, 'track is a fixed 44x24 pill inside the 44px target');

  const intel = read('apps/web/src/app/dashboard/intelligence/page.tsx');
  const gathering = intel.slice(intel.indexOf('function GatheringData'), intel.indexOf('export default function IntelligencePage'));
  assert.doesNotMatch(intel, /Sparkles/);
  assert.doesNotMatch(gathering, /&mdash;|—/);
  assert.match(intel, /It fills in once \{minRequired\} of them have stats: \{measuredCount\} so far\./);
  const analytics = read('apps/web/src/app/dashboard/analytics/page.tsx');
  assert.doesNotMatch(analytics, /How your content is moving through Oyinca|These totals describe publishing activity/);

  const settings = read('apps/web/src/app/dashboard/settings/page.tsx');
  assert.match(settings, /<nav aria-label="Settings sections" className="md:hidden/);
  assert.match(settings, /className="surface-tile p-1\.5 hidden md:flex gap-1\.5"/);
  assert.equal((settings.match(/SETTINGS_TABS\.map/g) || []).length, 2, 'one tab definition drives both layouts');
});
