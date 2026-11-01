import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { socialPreview } from '@/lib/social-preview';
import '@/styles/home.css';
import { Monogram } from '@/components/logo';
import { EarlyAccessApplication } from '@/components/marketing/EarlyAccessApplication';
import { AttributionTracker } from '@/components/marketing/AttributionTracker';

const DESCRIPTION = 'For business owners and social media managers. Get Oyinca Pro free for 60 days and help shape what we build.';

export const metadata: Metadata = {
  title: 'Early access',
  description: DESCRIPTION,
  alternates: { canonical: '/early-access' },
  ...socialPreview('Early access', DESCRIPTION, '/early-access'),
};

/** The one application form. /founding, /founding-creators and /r/<code> redirect here. */
export default function EarlyAccessPage() {
  return (
    <div className="light ls ea-page">
      <Suspense fallback={null}>
        <AttributionTracker pageName="early-access" />
      </Suspense>
      <header className="ea-header">
        <Link href="/" className="ea-brand" aria-label="Oyinca home">
          <Monogram className="h-7 w-7" aria-hidden="true" />
          <span translate="no">OYINCA</span>
        </Link>
      </header>
      <main id="main-content">
        <EarlyAccessApplication />
      </main>
    </div>
  );
}
