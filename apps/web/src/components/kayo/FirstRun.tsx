'use client';

import React, { useSyncExternalStore } from 'react';
import Link from 'next/link';
import { Check, X } from 'lucide-react';
import { KayoSays } from './Kayo';
import { openKayo } from '@/lib/kayo';
import { connectionAttention, firstRunChecklist, firstRunLine, type AccountHealth, type FirstRunFacts } from '@/lib/setup-flow';

const HIDE_KEY = 'oyinca_first_run_hidden';
const HIDE_EVENT = 'oyinca-first-run-hidden';

// Read from localStorage without an effect: hidden on the server render (no flash
// of a checklist the user dismissed), then the browser's stored choice.
function readHidden(): boolean {
  try { return localStorage.getItem(HIDE_KEY) === '1'; } catch { return false; }
}
function subscribeHidden(onChange: () => void) {
  window.addEventListener(HIDE_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => { window.removeEventListener(HIDE_EVENT, onChange); window.removeEventListener('storage', onChange); };
}
function hideChecklist() {
  try { localStorage.setItem(HIDE_KEY, '1'); } catch { /* storage blocked: stays hidden only until reload */ }
  window.dispatchEvent(new Event(HIDE_EVENT));
}

/**
 * Dashboard first run: three real steps (from server state, never ticked by
 * hand) with Kayo's line for the next one. Disappears once all three are
 * done; "Hide" tucks it away earlier (per browser) without losing anything.
 */
export function FirstRunChecklist({ facts }: { facts: FirstRunFacts }) {
  const storedHidden = useSyncExternalStore(subscribeHidden, readHidden, () => true);
  const [hiddenNow, setHiddenNow] = React.useState(false);
  const hidden = storedHidden || hiddenNow;

  const items = firstRunChecklist(facts);
  const line = firstRunLine(facts);
  if (!line || hidden) return null;
  const doneCount = items.filter((i) => i.done).length;
  const nextKey = items.find((i) => !i.done)?.key;

  return (
    <section className="exec-card p-5 sm:p-6" aria-labelledby="first-run-title">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="first-run-title" className="text-h3" style={{ color: 'var(--text-primary)' }}>Get your first post out</h2>
          <p className="text-caption mt-1" style={{ color: 'var(--text-secondary)' }}>{doneCount} of {items.length} done</p>
        </div>
        <button
          type="button"
          aria-label="Hide this checklist"
          onClick={() => { setHiddenNow(true); hideChecklist(); }}
          className="touch-target -mr-2 -mt-2 rounded-[var(--radius-md)] hover:opacity-70"
          style={{ color: 'var(--text-secondary)' }}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="mt-4"><KayoSays size={40}>{line}</KayoSays></div>
      <ol className="space-y-2">
        {items.map((item, i) => {
          const isNext = item.key === nextKey;
          return (
            <li key={item.key}>
              <Link
                href={item.href}
                className="surface-tile flex items-center gap-3 p-3 min-h-[48px] hover:opacity-90"
                aria-label={`${item.label}${item.done ? ', done' : ''}`}
              >
                <span
                  aria-hidden="true"
                  className="h-6 w-6 shrink-0 rounded-full flex items-center justify-center text-caption font-semibold"
                  style={item.done
                    ? { background: 'var(--accent-success)', color: 'var(--text-on-accent)' }
                    : { border: '1px solid var(--card-border)', color: 'var(--text-secondary)' }}
                >
                  {item.done ? <Check className="h-3.5 w-3.5" /> : i + 1}
                </span>
                <span className="text-body-sm" style={{ color: item.done ? 'var(--text-secondary)' : 'var(--text-primary)', fontWeight: isNext ? 600 : 400, textDecoration: item.done ? 'line-through' : 'none' }}>
                  {item.label}
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Kayo flags a TikTok connection that needs the user. Calm, no jokes: posts depend on it. */
export function ConnectionAttention({ accounts }: { accounts: AccountHealth[] }) {
  const attention = connectionAttention(accounts);
  if (!attention) return null;
  const color = attention.tone === 'error' ? 'var(--accent-error)' : 'var(--accent-warning)';
  return (
    <section
      role={attention.tone === 'error' ? 'alert' : 'status'}
      className="exec-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
      style={{ borderColor: color }}
    >
      <div className="min-w-0 [&_.kayo-says]:mb-0"><KayoSays size={40}>{attention.line}</KayoSays></div>
      <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
        <button type="button" className="touch-target px-3 text-body-sm font-semibold" style={{ color: 'var(--accent-secondary)' }} onClick={() => openKayo({ question: 'Why does TikTok need reconnecting?', from: 'connection_attention' })}>Ask Kayo why</button>
        <Link href="/dashboard/integrations" className="btn-primary-gradient touch-target px-5">Reconnect TikTok</Link>
      </div>
    </section>
  );
}
