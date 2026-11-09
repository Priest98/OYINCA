/**
 * Oyinca-staff-only context for Kayo: platform-wide health, never customer
 * content. Loaded only when the signed-in user's platformRole (re-read from
 * the database, not the token) is a staff role AND the question is about the
 * platform. A customer, including an Agency owner, can never receive it:
 * selection requires the role, and KayoContextService.platformData checks it
 * again before touching any cross-customer table. Read-only: Kayo proposes no
 * platform changes. Pure parts: tests/kayo-platform.test.cjs.
 */

export const STAFF_ROLES = ['OWNER', 'ADMIN', 'SUPPORT', 'DEVELOPER', 'READONLY'] as const;
/** Staff who may change things (the same tiers PlatformAdminGuard lets past a non-GET). */
export const isStaffWriter = (role: unknown): boolean => role === 'OWNER' || role === 'ADMIN';
export const isStaffRole = (role: unknown): boolean => typeof role === 'string' && (STAFF_ROLES as readonly string[]).includes(role);

const PLATFORM_WORDS = [
  'platform', 'all customers', 'all users', 'customers', 'signups', 'sign-ups', 'sign ups', 'mrr', 'revenue', 'subscribers',
  'system', 'outage', 'incident', 'ai cost', 'ai errors', 'api key', 'keys', 'failing', 'failure rate', 'stuck', 'across brands',
  'across customers', 'admin', 'ops', 'operations', 'support queue', 'escalat', 'health check', 'expired connections',
];

/** Staff only, and only for platform questions. */
export function wantsPlatform(role: unknown, question: string): boolean {
  if (!isStaffRole(role)) return false;
  const q = ` ${(question || '').toLowerCase()} `;
  return PLATFORM_WORDS.some((w) => q.includes(w));
}

export interface PlatformData {
  windowDays: number;
  newUsers: number;
  postsPublished: number;
  failedPosts: number;
  failedUploads: number;
  stuckUploads: number;
  expiredConnections: number;
  ai: { calls: number; failures: number; failureRate: number; topErrors: { category: string; count: number }[] };
  topPublishErrors: { message: string; count: number }[];
  subscriptionsByPlan: { plan: string; count: number }[];
  support: { conversations: number; escalated: number };
  /** Uploads that failed or are stuck. `ref` (U1..) is how a retry is proposed; ids never reach the model. */
  uploads?: { ref: string; file: string; status: string; reason: string; attempts: number }[];
  customer?: CustomerLookup | { email: string; found: false };
  /** Server-side only: ref -> upload id. Stripped from the prompt. */
  refs?: Record<string, { id: string; file: string; status: string }>;
}

export interface CustomerLookup {
  email: string; found: true; signedUp: string; lastLogin: string | null; emailVerified: boolean; suspended?: boolean;
  plan: string | null; planStatus: string | null;
  brands: { name: string; posts: Record<string, number>; connections: { platform: string; status: string }[] }[];
  recentFailures: string[];
}

/** One plain email address in a staff question, lower-cased; nothing else is ever used to look someone up. */
export function extractEmail(question: string): string | null {
  const m = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}/.exec(question || '');
  return m ? m[0].toLowerCase() : null;
}

/** Counts, plan and connection health only: no captions, tokens, passwords or media. */
export function shapeCustomer(email: string, u: {
  createdAt: Date; lastLogin: Date | null; emailVerified: boolean;
  memberships: { organization: { subscription: { plan: string; status: string } | null; brands: { name: string; id: string }[] } }[];
}, postCounts: Record<string, Record<string, number>>, connections: Record<string, { platform: string; status: string }[]>, failures: string[]): CustomerLookup {
  const sub = u.memberships[0]?.organization.subscription ?? null;
  return {
    email, found: true, signedUp: u.createdAt.toISOString().slice(0, 10), lastLogin: u.lastLogin ? u.lastLogin.toISOString().slice(0, 10) : null,
    emailVerified: u.emailVerified, plan: sub?.plan ?? null, planStatus: sub?.status ?? null,
    brands: u.memberships.flatMap((m) => m.organization.brands).slice(0, 5).map((b) => ({ name: clip(b.name, 40), posts: postCounts[b.id] || {}, connections: (connections[b.id] || []).slice(0, 4) })),
    recentFailures: groupErrors(failures, 3).map((e) => `${e.count}x ${e.message}`),
  };
}

const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** Count messages after stripping ids/handles/numbers so the same error groups together. */
export function groupErrors(messages: (string | null | undefined)[], limit = 5): { message: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const m of messages) {
    const key = clip((m || 'Unknown error').replace(/https?:\/\/\S+/g, '[link]').replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '[id]').replace(/@\w+/g, '[handle]').replace(/\d{5,}/g, '[n]').replace(/\s+/g, ' ').trim(), 100);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([message, count]) => ({ message, count }));
}

export function shapeAiErrors(rows: { ok: boolean; errorCategory: string | null }[]): PlatformData['ai'] {
  const failed = rows.filter((r) => !r.ok);
  const by = new Map<string, number>();
  for (const r of failed) by.set(r.errorCategory || 'unknown', (by.get(r.errorCategory || 'unknown') || 0) + 1);
  return {
    calls: rows.length,
    failures: failed.length,
    failureRate: rows.length ? Math.round((failed.length / rows.length) * 1000) / 10 : 0,
    topErrors: [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([category, count]) => ({ category, count })),
  };
}

export function platformBlock(data: PlatformData | null): string {
  if (!data) return '';
  const { refs: _refs, ...visible } = data;
  const json = JSON.stringify(visible);
  return json.length > 4500 ? json.slice(0, 4500) : json;
}
