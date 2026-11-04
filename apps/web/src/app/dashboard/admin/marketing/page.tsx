'use client';

import '@/styles/landing.css';
import { useState } from 'react';
import { EarlyAccessAdmin } from '@/components/marketing/EarlyAccessAdmin';
import { MarketingAdminDashboard } from '@/components/marketing/MarketingAdminDashboard';

/** Early access applications first; the retired waitlist and founding-creator data stay readable below. Behind the admin gate (layout). */
export default function AdminMarketingPage() {
  // The retired section loads only when opened: it used to fetch on every visit, collapsed or not.
  const [legacyOpen, setLegacyOpen] = useState(false);
  return (
    <div className="space-y-8">
      <EarlyAccessAdmin />
      <details className="exec-card card-pad" onToggle={(e) => setLegacyOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary className="cursor-pointer text-h3" style={{ color: 'var(--text-primary)' }}>Older forms (retired): waitlist and founding creators</summary>
        <div className="amai-landing rounded-2xl p-4 md:p-6 mt-4" style={{ background: 'var(--lp-bg)' }}>
          {legacyOpen && <MarketingAdminDashboard />}
        </div>
      </details>
    </div>
  );
}
