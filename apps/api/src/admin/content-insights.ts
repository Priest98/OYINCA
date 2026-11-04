import { analyzeVideoHistory, beforeAfter, median, scopeVideos, type HistoryVideoRow, type VideoScope } from '../metrics/video-insights';

/**
 * Platform-wide view of every TikTok video Oyinca has pulled from users'
 * connected accounts (PlatformVideo), for the admin dashboard.
 *
 * Accounts differ hugely in size, so patterns across users are computed on
 * an index: each video's views divided by its own account's median, times
 * 100 (100 = that account's typical video). Otherwise one big account would
 * decide every finding.
 */
export type AdminVideoRow = HistoryVideoRow & {
  socialAccountId: string;
  postTargetId: string | null;
  connectedAt: Date | null;
  brandName: string;
  accountName: string | null;
};

export function accountHandle(metadata: string | null | undefined): string | null {
  try {
    const meta = metadata ? JSON.parse(metadata) : null;
    return meta?.username || meta?.handle || meta?.display_name || meta?.name || null;
  } catch {
    return null;
  }
}

export function buildAdminContentInsights(allRows: AdminVideoRow[], timeZone = 'Africa/Lagos', now = Date.now(), scope: VideoScope = 'all') {
  const rows = scopeVideos(allRows, scope);
  const byAccount = new Map<string, AdminVideoRow[]>();
  // push, not spread: copying the array per row made grouping quadratic.
  for (const r of rows) { const list = byAccount.get(r.socialAccountId); if (list) list.push(r); else byAccount.set(r.socialAccountId, [r]); }
  const fullByAccount = new Map<string, AdminVideoRow[]>();
  for (const r of allRows) { const list = fullByAccount.get(r.socialAccountId); if (list) list.push(r); else fullByAccount.set(r.socialAccountId, [r]); }

  const engagement = (v: { views: number; likes: number; comments: number; shares: number }[]) => {
    const views = v.reduce((s, x) => s + x.views, 0);
    return views ? v.reduce((s, x) => s + x.likes + x.comments + x.shares, 0) / views : 0;
  };
  const card = (r: AdminVideoRow, accountMedian?: number) => ({
    id: r.platformVideoId,
    account: r.accountName || r.brandName,
    caption: (r.caption || '').slice(0, 160),
    postedAt: r.postedAt ? r.postedAt.toISOString() : null,
    durationSec: r.durationSec,
    views: r.views, likes: r.likes, comments: r.comments, shares: r.shares,
    engagementRate: r.views ? (r.likes + r.comments + r.shares) / r.views : 0,
    viaOyinca: Boolean(r.postTargetId),
    vsTypical: accountMedian && accountMedian > 0 ? r.views / accountMedian : null,
  });

  const medians = new Map<string, number>();
  const accounts = [...byAccount.entries()].map(([id, vids]) => {
    const med = median(vids.map((v) => v.views));
    medians.set(id, med);
    const best = [...vids].sort((a, b) => b.views - a.views)[0];
    const dates = vids.map((v) => v.postedAt?.getTime() ?? 0).filter(Boolean);
    return {
      socialAccountId: id,
      account: vids[0].accountName || vids[0].brandName,
      brand: vids[0].brandName,
      videos: vids.length,
      viaOyinca: vids.filter((v) => v.postTargetId).length,
      totalViews: vids.reduce((s, v) => s + v.views, 0),
      medianViews: med,
      engagementRate: engagement(vids),
      lastPostedAt: dates.length ? new Date(Math.max(...dates)).toISOString() : null,
      connectedAt: vids[0].connectedAt ? vids[0].connectedAt.toISOString() : null,
      beforeAfter: beforeAfter(fullByAccount.get(id) ?? [], now),
      best: best ? card(best, med) : null,
    };
  }).sort((a, b) => b.totalViews - a.totalViews);

  // Index each video against its own account so patterns aren't one account's.
  const indexed: HistoryVideoRow[] = rows.map((r) => {
    const med = medians.get(r.socialAccountId) || 0;
    return { ...r, views: med > 0 ? Math.round((r.views / med) * 100) : 0 };
  });
  const patterns = analyzeVideoHistory(indexed, timeZone, now);

  const viaOyinca = rows.filter((r) => r.postTargetId);
  const indexOf = (list: AdminVideoRow[]) => median(list.map((r) => {
    const m = medians.get(r.socialAccountId) || 0;
    return m > 0 ? (r.views / m) * 100 : 0;
  }));

  const sorted = [...rows].sort((a, b) => b.views - a.views);
  const recent = [...rows].sort((a, b) => (b.postedAt?.getTime() ?? 0) - (a.postedAt?.getTime() ?? 0));

  // What Oyinca has done: per account, typical views since vs before, then
  // the median of those changes (each account counts once).
  const changes = [...fullByAccount.values()].map((v) => beforeAfter(v, now).change).filter((c): c is number => c !== null);
  return {
    scope,
    oyincaEffect: { accountsCompared: changes.length, medianChange: changes.length ? median(changes) : null },
    totals: {
      accounts: accounts.length,
      videos: rows.length,
      views: rows.reduce((s, r) => s + r.views, 0),
      likes: rows.reduce((s, r) => s + r.likes, 0),
      comments: rows.reduce((s, r) => s + r.comments, 0),
      shares: rows.reduce((s, r) => s + r.shares, 0),
      engagementRate: engagement(rows),
      viaOyinca: viaOyinca.length,
    },
    oyincaVsOther: {
      viaOyinca: { videos: viaOyinca.length, index: viaOyinca.length ? indexOf(viaOyinca) : null },
      other: { videos: rows.length - viaOyinca.length, index: rows.length - viaOyinca.length ? indexOf(rows.filter((r) => !r.postTargetId)) : null },
    },
    patterns: {
      hasEnoughData: patterns.hasEnoughData,
      analysedCount: patterns.analysedCount,
      minRequired: patterns.minRequired,
      timeZone: patterns.timeZone,
      factors: patterns.factors,
      findings: patterns.findings.map((t) => t.replace(/views than usual/g, 'views than the account’s usual').replace(/\(median ([\d,]+) vs [\d,]+, /g, '(index $1 vs 100, ').replace(/\(median ([\d,]+), /g, '(index $1, ')),
      trend: patterns.trend,
    },
    accounts,
    topVideos: sorted.slice(0, 15).map((r) => card(r, medians.get(r.socialAccountId))),
    bottomVideos: sorted.filter((r) => r.postedAt && now - r.postedAt.getTime() > 48 * 3600_000).slice(-10).reverse().map((r) => card(r, medians.get(r.socialAccountId))),
    recentVideos: recent.slice(0, 40).map((r) => card(r, medians.get(r.socialAccountId))),
  };
}
