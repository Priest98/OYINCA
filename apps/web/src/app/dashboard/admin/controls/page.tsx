"use client";

import { errorText } from '@/lib/errors';
import { LoadingStatus, SkeletonListRows } from '@/components/ui/Skeleton';
import React, { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import RetryPanel from '@/components/ui/RetryPanel';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import { PageHead, RefreshButton, ReasonField, when } from '../AdminParts';

/**
 * Server-enforced switches. Each is checked where the feature runs
 * (FeatureFlagsService), so off really means off, not hidden. Changes need
 * a note, are audited, and reach every server within 30 seconds.
 */

type Switch = { key: string; label: string; help: string; enabled: boolean; note: string | null; updatedBy: string | null; updatedAt: string | null };

export default function ControlsPage() {
  const [switches, setSwitches] = useState<Switch[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<Switch | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    apiFetch<{ switches: Switch[] }>('/admin/controls')
      .then((d) => setSwitches(d.switches))
      .catch((e: unknown) => setError(errorText(e) || "Couldn't load controls."));
  }, [reload]);

  const open = (s: Switch) => { setEditing(s); setNote(''); setSaveError(null); };

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    setSaveError(null);
    try {
      const d = await apiFetch<{ switches: Switch[] }>(`/admin/controls/${editing.key}`, { method: 'POST', body: JSON.stringify({ enabled: !editing.enabled, note }) });
      setSwitches(d.switches);
      setEditing(null);
    } catch (e: unknown) {
      setSaveError(errorText(e) || 'Could not change the switch.');
    } finally {
      setSaving(false);
    }
  };

  if (error) return <RetryPanel message={error} onRetry={() => setReload((v) => v + 1)} label="Retry controls" />;
  if (!switches) return <LoadingStatus label="Loading…" className="p-5"><SkeletonListRows count={5} /></LoadingStatus>;

  const turningOff = editing?.enabled === true;

  return (
    <div className="page-shell space-y-6">
      <PageHead title="Controls" sub="Switches enforced on the server. A change reaches every server within 30 seconds and is kept in the audit log." right={<RefreshButton onRefresh={() => setReload((v) => v + 1)} />} />

      <div className="space-y-3">
        {switches.map((s) => (
          <div key={s.key} className="exec-card card-pad flex items-start justify-between gap-4 flex-wrap">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="text-body-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{s.label}</p>
                <Badge variant={s.enabled ? 'success' : 'warning'}>{s.enabled ? 'On' : 'Off'}</Badge>
              </div>
              <p className="text-caption" style={{ color: 'var(--text-secondary)' }}>{s.help}</p>
              {s.updatedAt && (
                <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
                  Last changed {when(s.updatedAt)}{s.note ? `: ${s.note}` : ''}
                </p>
              )}
            </div>
            <Button size="sm" variant={s.enabled ? 'danger' : 'primary'} onClick={() => open(s)}>
              {s.enabled ? 'Turn off' : 'Turn on'}
            </Button>
          </div>
        ))}
      </div>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing ? `${turningOff ? 'Turn off' : 'Turn on'} ${editing.label.toLowerCase()}?` : undefined}>
        {editing && (
          <div className="space-y-4">
            <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>{editing.help}</p>
            <ReasonField id="switch-note" value={note} onChange={setNote} placeholder={turningOff ? 'e.g. TikTok API returning errors, pausing until fixed' : 'e.g. Issue resolved'} />
            {saveError && <p className="text-body-sm" role="alert" style={{ color: 'var(--accent-error)' }}>{saveError}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
              <Button variant={turningOff ? 'danger' : 'primary'} loading={saving} disabled={note.trim().length < 5} onClick={save}>
                {turningOff ? 'Turn off' : 'Turn on'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
