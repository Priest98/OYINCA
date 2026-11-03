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
