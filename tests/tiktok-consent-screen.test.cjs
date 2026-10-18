const path = require('node:path');

require('ts-node').register({ project: path.join(__dirname, '../apps/api/tsconfig.json'), transpileOnly: true });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { OAuthService } = require('../apps/api/src/oauth/oauth.service');

function service() {
  const prisma = { oAuthTransaction: { create: async () => ({}) } };
  return new OAuthService(prisma, {}, {}, {}, {}, {});
}

test('connecting TikTok always shows the permission screen; sign-in does not force it', async () => {
  const previous = process.env.TIKTOK_CLIENT_KEY;
  process.env.TIKTOK_CLIENT_KEY = 'test-client-key';
  try {
    const link = await service().getTikTokAuthUrl({ intent: 'LINK', userId: 'u1', brandId: 'b1', nonce: 'n1' });
    const linkUrl = new URL(link.url);
    assert.equal(linkUrl.origin + linkUrl.pathname, 'https://www.tiktok.com/v2/auth/authorize/');
    assert.equal(linkUrl.searchParams.get('disable_auto_auth'), '1');
    assert.equal(
      linkUrl.searchParams.get('scope'),
      'user.info.basic,user.info.profile,user.info.stats,video.list,video.publish,video.upload',
      'scopes are unchanged',
    );
    assert.equal(linkUrl.searchParams.get('state'), link.state);

    const login = await service().getTikTokAuthUrl({ intent: 'LOGIN', nonce: 'n2' });
    const loginUrl = new URL(login.url);
    assert.equal(loginUrl.searchParams.get('disable_auto_auth'), null);
    assert.equal(loginUrl.searchParams.get('scope'), 'user.info.basic');
  } finally {
    if (previous === undefined) delete process.env.TIKTOK_CLIENT_KEY;
    else process.env.TIKTOK_CLIENT_KEY = previous;
  }
});
