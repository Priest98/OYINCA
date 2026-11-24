'use client';

import { useEffect } from 'react';
import { useSearchParams } from 'next/navigation';

export function AttributionTracker({ pageName }: { pageName: string }) {
  const searchParams = useSearchParams();

  useEffect(() => {
    try {
      let sessionId = localStorage.getItem('oyinca_session_id');
      if (!sessionId) {
        sessionId = 'oy_sess_' + Math.random().toString(36).substring(2, 11) + '_' + Date.now();
        localStorage.setItem('oyinca_session_id', sessionId);
      }

      const utmSource = searchParams.get('utm_source');
      const utmMedium = searchParams.get('utm_medium');
      const utmCampaign = searchParams.get('utm_campaign');
      const ref = searchParams.get('ref');

      if (utmSource || utmMedium || utmCampaign || ref) {
        const attribution = {
          utmSource: utmSource || (ref ? 'referral' : undefined),
          utmMedium: utmMedium || (ref ? 'link' : undefined),
          utmCampaign: utmCampaign || undefined,
          referralCode: ref || undefined,
        };
        localStorage.setItem('oyinca_attribution', JSON.stringify(attribution));
      }

      // Log attribution event to API
      fetch('/api/marketing/attribution', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          eventType: 'PAGE_VIEW',
          utmSource: utmSource || undefined,
          utmMedium: utmMedium || undefined,
          utmCampaign: utmCampaign || undefined,
          referrerUrl: typeof document !== 'undefined' ? document.referrer : undefined,
          landingPage: pageName,
        }),
      }).catch(() => {
        // Silent catch for background attribution
      });
    } catch {
      // LocalStorage access safeguard
    }
  }, [searchParams, pageName]);

  return null;
}

/**
 * Called once after a successful sign-up. Sends only the traffic source the
 * visitor arrived with (utm tags) and the anonymous browser session id, never
 * their name, email or account id, so the owner can see which listing or page
 * produced sign-ups.
 */
export function recordSignupAttribution() {
  try {
    const sessionId = localStorage.getItem('oyinca_session_id');
    if (!sessionId) return;
    const stored = localStorage.getItem('oyinca_attribution');
    const attribution = stored ? (JSON.parse(stored) as { utmSource?: string; utmMedium?: string; utmCampaign?: string }) : {};
    void fetch('/api/marketing/attribution', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        sessionId,
        eventType: 'SIGNUP',
        utmSource: attribution.utmSource || undefined,
        utmMedium: attribution.utmMedium || undefined,
        utmCampaign: attribution.utmCampaign || undefined,
        landingPage: 'register',
      }),
    }).catch(() => {});
  } catch {
    // Storage can be unavailable; attribution is best effort.
  }
}
