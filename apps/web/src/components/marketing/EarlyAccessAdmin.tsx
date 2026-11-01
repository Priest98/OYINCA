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
  applicantType: string; createdAt: string; managesFor: string | null; accounts: string | null; platforms: string[];
  businessTypes: string | null; contentReadiness: string | null; contentLocation: string | null; priceResponse: string | null;
  priceComment: string | null; biggestHeadache: string | null; feePerClient: string | null; proUntil: string | null; registered: boolean; placeNumber: number | null;
};
type Summary = {
  places: number; taken: number; remaining: number; open: boolean;
  total: number; thisWeek: number; byStatus: Datum[]; perDay: Datum[]; managesFor: Datum[]; accounts: Datum[]; platforms: Datum[];
  contentReadiness: Datum[]; contentLocation: Datum[]; priceResponse: Datum[]; fees: Datum[]; timeSinks: Datum[]; willConnect: Datum[];
  scores: Datum[]; applicants: Applicant[];
};

const STATUS_LABEL: Record<string, string> = { CREATOR_REVIEW: 'New', ACCEPTED: 'Accepted', REJECTED: 'Declined', WAITLISTED: 'Waitlist' };
const FILTERS = ['ALL', 'CREATOR_REVIEW', 'ACCEPTED', 'REJECTED'] as const;
const READY_TONE: Record<string, Datum['tone']> = { '30+ days ready': 'good', '14–29 days ready': 'good', 'Not yet': 'bad' };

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
  const ready = data.contentReadiness.filter((d) => d.label !== 'Not yet').reduce((s, d) => s + d.value, 0);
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
        <Stat label="Have content ready" value={pct(ready)} note="Ready now or can create more" />
        <Stat label="Would pay the price" value={pct(wouldPay)} note="Answered Yes" />
      </div>

      <ChartCard title="Applications per day" subtitle="Last 30 days">
        <ColumnChart label="Applications per day" data={data.perDay.map((d) => ({ ...d, label: d.label.slice(5) }))} />
      </ChartCard>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <ChartCard title="Content ready to post" subtitle="Our main selection signal">
          <BarList showShare data={data.contentReadiness.map((d) => ({ ...d, tone: READY_TONE[d.label] ?? 'neutral' }))} />
        </ChartCard>
        <ChartCard title="Where the content is">
          <BarList showShare data={data.contentLocation.map((d) => ({ ...d, tone: d.label === 'Only in TikTok drafts' ? 'bad' : 'neutral' }))} />
        </ChartCard>
        <ChartCard title="Would pay after early access">
          <BarList showShare data={data.priceResponse.map((d) => ({ ...d, tone: d.label === 'Yes' ? 'good' : d.label === 'No' ? 'bad' : 'neutral' }))} />
        </ChartCard>
        <ChartCard title="Who they run social for">
          <BarList showShare data={data.managesFor} />
        </ChartCard>
        <ChartCard title="Accounts they run">
          <BarList showShare data={data.accounts} />
        </ChartCard>
        <ChartCard title="Platforms">
          <BarList data={data.platforms} />
        </ChartCard>
        <ChartCard title="What takes their time">
          <BarList data={data.timeSinks} />
        </ChartCard>
        <ChartCard title="Fee per client" subtitle="Page managers only">
          <BarList showShare data={data.fees} />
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
                      {[a.managesFor === 'My business' ? 'Business owner' : a.managesFor === 'Clients' ? 'Page manager' : a.managesFor === 'Both' ? 'Business + clients' : null,
                        a.accounts ? `${a.accounts} accounts` : null, a.businessTypes, a.location].filter(Boolean).join(' · ')}
                    </p>
                    <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>
                      <span style={{ color: 'var(--text-primary)' }}>Content:</span> {a.contentReadiness ?? '–'}{a.contentLocation ? ` · ${a.contentLocation}` : ''}
                      {' · '}<span style={{ color: 'var(--text-primary)' }}>Price:</span> {a.priceResponse ?? '–'}{a.priceComment ? ` (${a.priceComment})` : ''}
                      {a.feePerClient ? ` · Charges ${a.feePerClient}` : ''}
                    </p>
                    {a.biggestHeadache && <p className="text-body-sm italic" style={{ color: 'var(--text-muted)' }}>“{a.biggestHeadache}”</p>}
                    <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
                      {a.email} · {a.platforms.join(', ')} · {new Date(a.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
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
