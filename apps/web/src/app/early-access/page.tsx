import type { Metadata } from 'next';
import { socialPreview } from '@/lib/social-preview';
import { Suspense } from 'react';
import '@/styles/home.css';
import Nav from '@/components/landing/Nav';
import Footer from '@/components/landing/Footer';
import { EarlyAccessForm } from '@/components/marketing/EarlyAccessForm';
import { AttributionTracker } from '@/components/marketing/AttributionTracker';

export const metadata: Metadata = {
  title: 'Early access',
  description:
    'Oyinca drafts your captions and hashtags, suggests when to post and schedules each post after you approve it. Join early access and earn rewards for inviting friends.',
  alternates: { canonical: '/early-access' },
  ...socialPreview('Early access', 'Oyinca drafts your captions and hashtags, suggests when to post and schedules each post after you approve it. Join early access and earn rewards for inviting friends.', '/early-access'),
};

const PERKS = [
  { title: 'Priority access', body: "You're first in line each time we open new spots." },
  { title: 'Founding member badge', body: 'A permanent badge on your account and a direct line to the team for feedback.' },
  { title: 'Referral rewards', body: 'Earn extra months of Pro for the creators you invite.' },
];

/** The referral landing page (/r/<code> redirects here with ?ref=). Built in the home page's system. */
export default async function EarlyAccessPage({ searchParams }: { searchParams: Promise<{ ref?: string }> }) {
  const params = await searchParams;

  return (
    <div className="light ls">
      <Suspense fallback={null}>
        <AttributionTracker pageName="early-access" />
      </Suspense>
      <a href="#main-content" className="ls-skip">Skip to main content</a>
      <Nav onHome={false} />
      <main id="main-content">
        <section className="ls-campaign-hero">
          <div className="ls-container ls-campaign-grid">
            <div>
              <p className="ls-hero-eyebrow">Early access</p>
              <h1 className="ls-campaign-title">You create. Oyinca handles the rest.</h1>
              <p className="ls-lede">
                Oyinca drafts your captions and hashtags, suggests when to post and schedules each post after you approve it.
                Join early access to be among the first to use it.
              </p>
              <div className="ls-hero-actions">
                <a href="#signup-form" className="ls-btn ls-btn-primary">Get early access</a>
              </div>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element -- static transparent render */}
            <img className="ls-campaign-kayo" src="/kayo/kayo-hero-crop.webp" alt="" aria-hidden="true" width={496} height={1112} />
          </div>
        </section>

        <section className="ls-band ls-band-sand" aria-labelledby="perks-title">
          <div className="ls-container">
            <h2 id="perks-title" className="ls-heading">What early members get</h2>
            <ul className="ls-campaign-perks">
              {PERKS.map((p) => (
                <li key={p.title}><strong>{p.title}</strong><span>{p.body}</span></li>
              ))}
            </ul>
          </div>
        </section>

        <section id="signup-form" className="ls-band ls-campaign-form" aria-label="Early access sign-up">
          <div className="ls-container">
            <EarlyAccessForm initialReferralCode={params?.ref} />
          </div>
        </section>
      </main>
      <Footer onHome={false} />
    </div>
  );
}
