'use client';

import '@/styles/landing.css';
import { MarketingAdminDashboard } from '@/components/marketing/MarketingAdminDashboard';

/** Early-access signups, referrals and founding-creator applications. Behind the admin gate (layout). */
export default function AdminMarketingPage() {
  return (
    <div className="amai-landing rounded-2xl p-4 md:p-6" style={{ background: 'var(--lp-bg)' }}>
      <MarketingAdminDashboard />
    </div>
  );
}
