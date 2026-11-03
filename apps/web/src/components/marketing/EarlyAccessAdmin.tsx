'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, MessageCircle, RefreshCw, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { errorText } from '@/lib/errors';
import Badge from '@/components/ui/Badge';
import RetryPanel from '@/components/ui/RetryPanel';
import { BarList, ChartCard, ColumnChart, type Datum } from '@/components/charts/MiniCharts';

/**
 * Early access applications (/early-access): charts of what applicants told
 * us, and the list to accept or decline from. Accepting switches on Pro for
 * 60 days, now if they already have an account, otherwise when they sign up
 * with the same email.
 */
type Applicant = {
  id: string; fullName: string; email: string; whatsappNumber: string | null; location: string; status: string; score: number;
  applicantType: string; createdAt: string; describesYou: string | null; accounts: string | null; tiktokUsername: string | null;
  niches: string[]; brandDescription: string | null; targetAudience: string | null; tone: string | null;
  contentReadiness: string | null; videosReady: string | null; postsPerWeek: string | null; goal: string | null; successIn30Days: string | null;
  willConnectTikTok: string | null; willUse30Days: string | null; willGiveFeedback: string | null;
  priceResponse: string | null; priceComment: string | null; proUntil: string | null; registered: boolean; placeNumber: number | null;
};
type Summary = {
  places: number; taken: number; remaining: number; open: boolean;
  total: number; thisWeek: number; byStatus: Datum[]; perDay: Datum[]; describesYou: Datum[]; accounts: Datum[];
  niches: Datum[]; contentTypes: Datum[]; tones: Datum[]; contentReadiness: Datum[]; videosReady: Datum[]; postsPerWeek: Datum[];
  challenges: Datum[]; goals: Datum[]; willConnect: Datum[]; willUse30Days: Datum[]; priceResponse: Datum[];
  scores: Datum[]; applicants: Applicant[];
};

const STATUS_LABEL: Record<string, string> = { CREATOR_REVIEW: 'New', ACCEPTED: 'Accepted', REJECTED: 'Declined', WAITLISTED: 'Waitlist' };
const FILTERS = ['ALL', 'CREATOR_REVIEW', 'ACCEPTED', 'REJECTED'] as const;
const READY_TONE: Record<string, Datum['tone']> = {
  'Enough for 30+ days': 'good', 'Enough for 14–29 days': 'good', '30+ days ready': 'good', '14–29 days ready': 'good',
  'Nothing ready, but I create regularly': 'bad', 'Not yet': 'bad',
};
const NOT_READY = new Set(['Nothing ready, but I create regularly', 'Not yet']);
const yesTone = (d: Datum): Datum => ({ ...d, tone: d.label === 'Yes' ? 'good' : d.label === 'No' ? 'bad' : 'neutral' });

function Stat({ label, value, note }: { label: string; value: React.ReactNode; note?: string }) {
  return (
    <div className="exec-card card-pad">
      <p className="text-caption" style={{ color: 'var(--text-muted)' }}>{label}</p>
      <p className="text-h1 mt-2 tabular-nums" style={{ color: 'var(--text-primary)' }}>{value}</p>
      {note && <p className="text-caption mt-1" style={{ color: 'var(--text-muted)' }}>{note}</p>}
    </div>
  );
}

type Outcome = {
  joinedAt: string; daysIn: number; publishedViaOyinca: number; upcoming: number; failed: number;
  postsPerWeekBefore: number | null; postsPerWeekSince: number; consistency: { activeWeeks: number; weeks: number };
  views: { before: number | null; since: number | null; change: number | null }; lastPostAt: string | null;
  status: 'not_started' | 'quiet' | 'on_track' | 'started';
};
type Outcomes = {
  accepted: number; withAccount: number; publishing: number; onTrack: number; wouldPay: number;
  members: { id: string; fullName: string; email: string; placeNumber: number | null; tiktokUsername: string | null; wouldPay: string | null; proUntil: string | null; hasAccount: boolean; outcome: Outcome | null }[];
};
const OUTCOME_STATUS: Record<Outcome['status'], { label: string; variant: 'success' | 'warning' | 'neutral' | 'purple' }> = {
  on_track: { label: 'On track', variant: 'success' },
  started: { label: 'Started', variant: 'purple' },
  quiet: { label: 'Gone quiet', variant: 'warning' },
  not_started: { label: 'Not started', variant: 'warning' },
};
const shortNum = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(Math.round(n)));

/** Accepted members' first 30 days: are they publishing, more consistently, with better views. */
function MemberOutcomes() {
  const [data, setData] = useState<Outcomes | null>(null);
  useEffect(() => {
    apiFetch<Outcomes>('/marketing/admin/early-access-outcomes').then(setData).catch(() => setData(null));
  }, []);
  if (!data) return null;
  return (
    <section className="exec-card card-pad">
      <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>Members’ first 30 days</h3>
      <p className="text-caption mt-1" style={{ color: 'var(--text-muted)' }}>
        From their own posts and TikTok videos. Before = the 30 days before they joined; since = joining to now. Views compare videos older than 2 days, with 3+ on each side.
      </p>
      <div className="mt-4 grid grid-cols-2 lg:grid-cols-5 gap-3">
        {([
          ['Accepted', data.accepted],
          ['Signed up', data.withAccount],
          ['Publishing via Oyinca', data.publishing],
          ['On track', data.onTrack],
          ['Said they’d pay', data.wouldPay],
        ] as const).map(([label, value]) => (
          <div key={label} className="rounded-[var(--radius-md)] p-3" style={{ backgroundColor: 'var(--bg-surface-raised)' }}>
            <p className="text-caption" style={{ color: 'var(--text-muted)' }}>{label}</p>
            <p className="text-h2 mt-1 tabular-nums" style={{ color: 'var(--text-primary)' }}>{value}</p>
          </div>
        ))}
      </div>
      {data.members.length === 0 ? (
        <p className="mt-4 text-body-sm" style={{ color: 'var(--text-muted)' }}>No accepted members yet. Accept applicants below and their progress shows here.</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-body-sm min-w-[860px]">
            <thead>
              <tr className="text-left text-caption" style={{ color: 'var(--text-muted)' }}>
                <th className="py-2 pr-2 font-medium">Member</th>
                <th className="py-2 pr-2 font-medium">Status</th>
                <th className="py-2 pr-2 font-medium text-right">Day</th>
                <th className="py-2 pr-2 font-medium text-right">Published</th>
                <th className="py-2 pr-2 font-medium text-right">Posts/week before → since</th>
                <th className="py-2 pr-2 font-medium text-right">Weeks active</th>
                <th className="py-2 pr-2 font-medium text-right">Typical views before → since</th>
                <th className="py-2 font-medium">Would pay</th>
              </tr>
            </thead>
            <tbody>
              {data.members.map((m) => {
                const o = m.outcome;
                const st = o ? OUTCOME_STATUS[o.status] : { label: 'No account yet', variant: 'neutral' as const };
                return (
                  <tr key={m.id} className="border-t align-top" style={{ borderColor: 'var(--card-border)' }}>
                    <td className="py-2 pr-2">
                      <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>{m.placeNumber ? `#${m.placeNumber} ` : ''}{m.fullName}</span>
                      <span className="block text-caption" style={{ color: 'var(--text-muted)' }}>{m.tiktokUsername ? `@${m.tiktokUsername}` : m.email}</span>
                    </td>
                    <td className="py-2 pr-2"><Badge variant={st.variant}>{st.label}</Badge></td>
                    <td className="py-2 pr-2 text-right tabular-nums">{o ? Math.min(o.daysIn, 60) : '–'}</td>
                    <td className="py-2 pr-2 text-right tabular-nums">
                      {o ? o.publishedViaOyinca : '–'}
                      {o && o.upcoming ? <span className="block text-caption" style={{ color: 'var(--text-muted)' }}>{o.upcoming} queued</span> : null}
                      {o && o.failed ? <span className="block text-caption" style={{ color: 'var(--accent-warning)' }}>{o.failed} failed</span> : null}
                    </td>
                    <td className="py-2 pr-2 text-right tabular-nums">{o ? `${o.postsPerWeekBefore ?? '–'} → ${o.postsPerWeekSince}` : '–'}</td>
                    <td className="py-2 pr-2 text-right tabular-nums">{o ? `${o.consistency.activeWeeks} of ${o.consistency.weeks}` : '–'}</td>
                    <td className="py-2 pr-2 text-right tabular-nums whitespace-nowrap">
                      {o ? `${o.views.before != null ? shortNum(o.views.before) : '–'} → ${o.views.since != null ? shortNum(o.views.since) : '–'}` : '–'}
                      {o?.views.change != null && (
                        <span className="ml-1.5 font-semibold" style={{ color: o.views.change >= 0 ? 'var(--accent-success)' : 'var(--accent-error)' }}>
                          {o.views.change >= 0 ? '+' : '−'}{Math.round(Math.abs(o.views.change) * 100)}%
                        </span>
                      )}
                    </td>
                    <td className="py-2">{m.wouldPay ?? '–'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function EarlyAccessAdmin() {
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('CREATOR_REVIEW');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await apiFetch<Summary>('/marketing/admin/early-access-summary'));
    } catch (e) {
      setError(errorText(e) || 'Couldn’t load applications.');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const decide = async (a: Applicant, status: 'ACCEPTED' | 'REJECTED') => {
    setBusy(a.id);
    setNotice(null);
    try {
      const res = await apiFetch<{ proGrant?: { granted: boolean; reason: string } | null }>(`/marketing/admin/creators/${a.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      if (status === 'ACCEPTED') {
        const g = res.proGrant;
        setNotice(g?.granted
          ? `${a.fullName} accepted. Pro is on for 60 days.`
          : g?.reason === 'no-account-yet'
            ? `${a.fullName} accepted. Pro switches on when they sign up with ${a.email}.`
            : g?.reason === 'not-on-free'
              ? `${a.fullName} accepted. They already have a paid plan, so nothing changed.`
              : `${a.fullName} accepted.`);
      } else {
        setNotice(`${a.fullName} declined.`);
      }
      await load();
    } catch (e) {
      setNotice(errorText(e) || 'That didn’t save. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const list = useMemo(
    () => (data?.applicants ?? []).filter((a) => filter === 'ALL' || a.status === filter),
    [data, filter],
  );

  if (error) return <RetryPanel message={error} onRetry={load} />;
  if (!data) {
    return <div className="exec-card card-pad flex items-center gap-2 text-body-sm" style={{ color: 'var(--text-muted)' }}><RefreshCw className="w-4 h-4 animate-spin" /> Loading applications…</div>;
  }

  const count = (status: string) => data.byStatus.find((s) => s.label === status)?.value ?? 0;
  const ready = data.contentReadiness.filter((d) => !NOT_READY.has(d.label)).reduce((s, d) => s + d.value, 0);
  const wouldPay = data.priceResponse.find((d) => d.label === 'Yes')?.value ?? 0;
  const pct = (n: number) => (data.total ? `${Math.round((n / data.total) * 100)}%` : '–');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-h2" style={{ color: 'var(--text-primary)' }}>Early access applications</h2>
          <p className="text-body-sm mt-1" style={{ color: 'var(--text-secondary)' }}>{data.total} applications from oyinca.com/early-access ({data.thisWeek} this week). Each one also goes to Telegram.</p>
        </div>
        <button type="button" onClick={() => void load()} className="btn-secondary inline-flex items-center gap-2 min-h-[44px] px-4 rounded-[var(--radius-md)]">
          <RefreshCw className="w-4 h-4" /> Refresh
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Places taken" value={`${data.taken}/${data.places}`} note={data.open ? `${data.remaining} left · form open` : 'Form closed · declining reopens a place'} />
        <Stat label="To review" value={count('CREATOR_REVIEW')} note={`${count('ACCEPTED')} accepted`} />
        <Stat label="Have content ready" value={pct(ready)} note="At least a few videos ready" />
        <Stat label="Would pay the price" value={pct(wouldPay)} note="Answered Yes" />
      </div>

      <MemberOutcomes />

      <ChartCard title="Applications per day" subtitle="Last 30 days">
        <ColumnChart label="Applications per day" data={data.perDay.map((d) => ({ ...d, label: d.label.slice(5) }))} />
      </ChartCard>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <ChartCard title="Content ready to post" subtitle="Our main selection signal">
          <BarList showShare data={data.contentReadiness.map((d) => ({ ...d, tone: READY_TONE[d.label] ?? 'neutral' }))} />
        </ChartCard>
        <ChartCard title="Videos ready to upload">
          <BarList showShare data={data.videosReady} />
        </ChartCard>
        <ChartCard title="Posts a week now">
          <BarList showShare data={data.postsPerWeek} />
        </ChartCard>
        <ChartCard title="Who they are">
          <BarList showShare data={data.describesYou} />
        </ChartCard>
        <ChartCard title="Niche">
          <BarList data={data.niches} />
        </ChartCard>
        <ChartCard title="Content they post">
          <BarList data={data.contentTypes} />
        </ChartCard>
        <ChartCard title="Tone">
          <BarList showShare data={data.tones} />
        </ChartCard>
        <ChartCard title="What makes posting hard">
          <BarList data={data.challenges} />
        </ChartCard>
        <ChartCard title="Main goal">
          <BarList showShare data={data.goals} />
        </ChartCard>
        <ChartCard title="Will connect TikTok">
          <BarList showShare data={data.willConnect.map(yesTone)} />
        </ChartCard>
        <ChartCard title="Will use it for 30 days">
          <BarList showShare data={data.willUse30Days.map(yesTone)} />
        </ChartCard>
        <ChartCard title="Would pay after early access">
          <BarList showShare data={data.priceResponse.map(yesTone)} />
        </ChartCard>
        <ChartCard title="Score" subtitle="Out of 100. Content readiness weighs most.">
          <BarList showShare data={data.scores.map((d) => ({ ...d, tone: d.label === '80–100' ? 'good' : d.label === 'Under 40' ? 'bad' : 'neutral' }))} />
        </ChartCard>
      </div>

      <section className="exec-card card-pad">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-h3" style={{ color: 'var(--text-primary)' }}>Applicants</h3>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by status">
            {FILTERS.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={filter === s}
                onClick={() => setFilter(s)}
                className="min-h-[36px] px-3 rounded-full text-caption border"
                style={{
                  borderColor: filter === s ? 'var(--accent-primary)' : 'var(--card-border)',
                  background: filter === s ? 'var(--accent-primary)' : 'transparent',
                  color: filter === s ? 'var(--text-on-accent)' : 'var(--text-secondary)',
                }}
              >
                {s === 'ALL' ? `All (${data.total})` : `${STATUS_LABEL[s]} (${count(s)})`}
              </button>
            ))}
          </div>
        </div>
        {notice && <p className="mt-3 text-body-sm" role="status" style={{ color: 'var(--text-secondary)' }}>{notice}</p>}

        {list.length === 0 ? (
          <p className="mt-6 text-body-sm" style={{ color: 'var(--text-muted)' }}>Nobody here yet.</p>
        ) : (
          <ul className="mt-4 divide-y" style={{ borderColor: 'var(--card-border)' }}>
            {list.map((a) => {
              const wa = (a.whatsappNumber || '').replace(/\D/g, '');
              return (
                <li key={a.id} className="py-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto]" style={{ borderColor: 'var(--card-border)' }}>
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-body" style={{ color: 'var(--text-primary)' }}>{a.placeNumber ? `#${a.placeNumber} ` : ''}{a.fullName}</strong>
                      <Badge variant={a.score >= 70 ? 'success' : a.score >= 45 ? 'neutral' : 'warning'}>{a.score}/100</Badge>
                      <Badge variant={a.status === 'ACCEPTED' ? 'success' : a.status === 'REJECTED' ? 'warning' : 'neutral'}>{STATUS_LABEL[a.status] ?? a.status}</Badge>
                      {a.registered && <Badge variant="purple">Has an account</Badge>}
                      {a.proUntil && <Badge variant="success">Pro until {new Date(a.proUntil).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</Badge>}
                    </div>
                    <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>
                      {[a.describesYou, a.accounts ? `${a.accounts} accounts` : null, a.tiktokUsername ? `@${a.tiktokUsername}` : null, a.niches.join(', ') || null, a.location].filter(Boolean).join(' · ')}
                    </p>
                    {a.brandDescription && <p className="text-body-sm" style={{ color: 'var(--text-primary)' }}>{a.brandDescription}{a.targetAudience ? <span style={{ color: 'var(--text-muted)' }}> · for {a.targetAudience}</span> : null}</p>}
                    <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>
                      <span style={{ color: 'var(--text-primary)' }}>Content:</span> {a.contentReadiness ?? '–'}{a.videosReady ? ` · ${a.videosReady} videos` : ''}{a.postsPerWeek ? ` · posts ${a.postsPerWeek}/week` : ''}
                    </p>
                    <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>
                      <span style={{ color: 'var(--text-primary)' }}>Commitment:</span> TikTok {a.willConnectTikTok ?? '–'} · 30 days {a.willUse30Days ?? '–'} · feedback {a.willGiveFeedback ?? '–'}
                      {' · '}<span style={{ color: 'var(--text-primary)' }}>Price:</span> {a.priceResponse ?? '–'}{a.priceComment ? ` (${a.priceComment})` : ''}
                    </p>
                    {(a.goal || a.successIn30Days) && (
                      <p className="text-body-sm italic" style={{ color: 'var(--text-muted)' }}>
                        {a.goal ? `Goal: ${a.goal}. ` : ''}{a.successIn30Days ? `“${a.successIn30Days}”` : ''}
                      </p>
                    )}
                    <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
                      {a.email} · {new Date(a.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-start gap-2">
                    {wa && (
                      <a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer" className="btn-secondary inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-[var(--radius-md)] text-body-sm">
                        <MessageCircle className="w-4 h-4" /> WhatsApp
                      </a>
                    )}
                    {a.status !== 'ACCEPTED' && (
                      <button type="button" disabled={busy === a.id} onClick={() => void decide(a, 'ACCEPTED')} className="btn-primary-gradient inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-[var(--radius-md)] text-body-sm">
                        <Check className="w-4 h-4" /> Accept
                      </button>
                    )}
                    {a.status !== 'REJECTED' && a.status !== 'ACCEPTED' && (
                      <button type="button" disabled={busy === a.id} onClick={() => void decide(a, 'REJECTED')} className="btn-secondary inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-[var(--radius-md)] text-body-sm">
                        <X className="w-4 h-4" /> Decline
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
