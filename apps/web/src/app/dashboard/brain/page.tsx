'use client';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { Megaphone, Users, PenLine, TrendingUp, ChevronDown, X } from 'lucide-react';
import SectionHeader from '@/components/ui/SectionHeader';
import PageStatus from '@/components/ui/PageStatus';
import { brandFetch } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { duration, ease } from '@/lib/motion';
import { groupBrain, type BrainGroupId, type BrainMemory, type BrainProfile } from '@/lib/brain-groups';

/**
 * Oyinca Brain: what Oyinca actually holds about this brand, in four groups
 * a person can open. Every line is either something the owner typed
 * (GET /business-brain) or a stored memory entry (GET /business-brain/memory),
 * sorted by lib/brain-groups.ts. A learned line can be removed; it leaves the
 * list only after the server confirms. Empty groups say what would fill them
 * instead of pretending to know something.
 */
const ICON: Record<BrainGroupId, React.ElementType> = { brand: Megaphone, audience: Users, content: PenLine, performance: TrendingUp };

export default function BrainPage() {
  const [profile, setProfile] = useState<BrainProfile | null>(null);
  const [memory, setMemory] = useState<BrainMemory[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [open, setOpen] = useState<BrainGroupId | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);

  const load = useCallback(async () => {
    setLoadError(false);
    setLoading(true);
    try {
      const [p, m] = await Promise.all([
        brandFetch<BrainProfile>('/business-brain'),
        brandFetch<BrainMemory[]>('/business-brain/memory'),
      ]);
      setProfile(p);
      setMemory(Array.isArray(m) ? m : []);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const groups = useMemo(() => groupBrain(profile, memory), [profile, memory]);

  const remove = async (id: string) => {
    if (removing) return;
    setNotice(null);
    setRemoving(id);
    try {
      await brandFetch(`/business-brain/memory/${id}/dismiss`, { method: 'POST', body: JSON.stringify({}) });
      setMemory((entries) => entries.filter((entry) => entry.id !== id));
      setNotice({ text: 'Removed. Oyinca won’t use it again.', tone: 'success' });
    } catch (e) {
      setNotice({ text: errorText(e) || 'Couldn’t remove that. Try again.', tone: 'error' });
    } finally {
      setRemoving(null);
    }
  };

  if (loading || loadError) {
    return (
      <PageStatus
        title="Oyinca Brain"
        subtitle="What Oyinca knows about you."
        error={loadError ? 'Couldn’t load. Nothing was changed.' : null}
        onRetry={() => void load()}
        retryLabel="Try again"
      />
    );
  }

  return (
    <div className="space-y-6 max-w-3xl mx-auto pb-24 sm:pb-12">
      <SectionHeader title="Oyinca Brain" subtitle="What Oyinca knows about you. Tap a group to see it." />

      {notice && (
        <p role={notice.tone === 'error' ? 'alert' : 'status'} className="text-body-sm font-semibold" style={{ color: notice.tone === 'error' ? 'var(--accent-error)' : 'var(--accent-success)' }}>
          {notice.text}
        </p>
      )}

      <Link href="/dashboard/brain/knowledge" className="exec-card block p-4 sm:p-5 min-h-[72px]">
        <span className="block text-h3" style={{ color: 'var(--text-primary)' }}>Knowledge bank</span>
        <span className="block text-body-sm" style={{ color: 'var(--text-secondary)' }}>Add research for Oyinca to use when it writes.</span>
      </Link>

      <div className="space-y-3">
        {groups.map((group) => {
          const Icon = ICON[group.id];
          const isOpen = open === group.id;
          const count = group.facts.length;
          const typed = group.id === 'brand' || group.id === 'audience';
          return (
            <section key={group.id} className="exec-card overflow-hidden">
              <h2 className="m-0">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={`brain-${group.id}`}
                  onClick={() => setOpen(isOpen ? null : group.id)}
                  className="w-full min-h-[72px] px-4 sm:px-5 py-3 flex items-center gap-4 text-left"
                >
                  <span className="h-11 w-11 shrink-0 rounded-full grid place-items-center" style={{ backgroundColor: count ? 'var(--accent-secondary-subtle)' : 'var(--surface-recessed)', color: count ? 'var(--accent-secondary)' : 'var(--text-muted)' }} aria-hidden="true">
                    <Icon className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-h3" style={{ color: 'var(--text-primary)' }}>{group.title}</span>
                    <span className="block text-body-sm" style={{ color: 'var(--text-secondary)' }}>{group.about}</span>
                  </span>
                  <span className="shrink-0 text-body-sm font-semibold text-numeric" style={{ color: count ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                    {count ? `${count} ${count === 1 ? 'thing' : 'things'}` : typed ? 'Not set' : 'Learning'}
                  </span>
                  <ChevronDown className={`h-4 w-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none ${isOpen ? 'rotate-180' : ''}`} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
                </button>
              </h2>
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div
                    id={`brain-${group.id}`}
                    role="region"
                    aria-label={group.title}
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1, transition: { duration: duration.page, ease: ease.premium } }}
                    exit={{ height: 0, opacity: 0, transition: { duration: duration.exit, ease: ease.exit } }}
                    className="overflow-hidden"
                  >
                    <div className="px-4 sm:px-5 pb-5 space-y-2.5 border-t pt-4" style={{ borderColor: 'var(--card-border)' }}>
                      {count === 0 ? (
                        <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>{group.empty}</p>
                      ) : (
                        <ul className="space-y-2">
                          <AnimatePresence initial={false}>
                            {group.facts.map((fact) => (
                              <motion.li
                                key={fact.memoryId || `${fact.label}-${fact.text}`}
                                layout
                                exit={{ opacity: 0, x: 24, transition: { duration: duration.base, ease: ease.exit } }}
                                className="surface-tile p-3.5 flex items-start gap-3"
                                style={{ opacity: removing && removing === fact.memoryId ? 0.6 : 1 }}
                              >
                                <div className="min-w-0 flex-1">
                                  <p className="text-body-sm break-words" style={{ color: 'var(--text-primary)' }}>
                                    {fact.label && <span className="font-semibold">{fact.label}: </span>}{fact.text}
                                  </p>
                                  <p className="text-caption mt-1" style={{ color: 'var(--text-muted)' }}>
                                    {fact.from}{fact.sure ? ` · ${fact.sure}` : ''}
                                  </p>
                                </div>
                                {fact.memoryId && (
                                  <button
                                    type="button"
                                    disabled={removing !== null}
                                    aria-busy={removing === fact.memoryId}
                                    onClick={() => void remove(fact.memoryId!)}
                                    className="btn-icon-glass h-11 w-11 shrink-0 flex items-center justify-center"
                                    aria-label={`Remove: ${fact.text.slice(0, 60)}`}
                                  >
                                    <X className="h-4 w-4" />
                                  </button>
                                )}
                              </motion.li>
                            ))}
                          </AnimatePresence>
                        </ul>
                      )}
                      {typed && (
                        <Link href="/dashboard/settings?tab=brain" className="link-neutral inline-flex min-h-[44px] items-center text-body-sm font-semibold hover:underline">
                          {count ? 'Change this' : 'Tell Oyinca'}
                        </Link>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </section>
          );
        })}
      </div>
    </div>
  );
}
