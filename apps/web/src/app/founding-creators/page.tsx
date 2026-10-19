import type { Metadata } from 'next';
import { socialPreview } from '@/lib/social-preview';
import { Suspense } from 'react';
import '@/styles/home.css';
import Nav from '@/components/landing/Nav';
import Footer from '@/components/landing/Footer';
import { FoundingCreatorForm } from '@/components/marketing/FoundingCreatorForm';
import { AttributionTracker } from '@/components/marketing/AttributionTracker';

export const metadata: Metadata = {
  title: 'Founding creators',
  description:
    "We're inviting 25 TikTok creators to use Oyinca early, shape the product and tell us honestly what works.",
  alternates: { canonical: '/founding-creators' },
  ...socialPreview('Founding creators', "We're inviting 25 TikTok creators to use Oyinca early, shape the product and tell us honestly what works.", '/founding-creators'),
};

const PERKS = [
  { title: 'Free Creator plan', body: 'Complimentary access to the Creator plan during the launch window.' },
  { title: 'A direct line to the team', body: 'A Slack or WhatsApp channel with the people building Oyinca.' },
  { title: 'Founding creator badge', body: 'A permanent badge on your account and early access to new features.' },
  { title: 'Campaign placement', body: 'Priority for brand deals and affiliate campaigns we run.' },
];

export default function FoundingCreatorsPage() {
  return (
    <div className="light ls">
      <Suspense fallback={null}>
        <AttributionTracker pageName="founding-creators" />
      </Suspense>
      <a href="#main-content" className="ls-skip">Skip to main content</a>
      <Nav onHome={false} />
      <main id="main-content">
        <section className="ls-campaign-hero">
          <div className="ls-container ls-campaign-grid">
            <div>
              <p className="ls-hero-eyebrow">Founding creators · Cohort 1</p>
              <h1 className="ls-campaign-title">Help shape Oyinca.</h1>
              <p className="ls-lede">
                We&apos;re inviting 25 TikTok creators to use Oyinca early and tell us what works. Applications are reviewed on
                engagement, consistency and fit.
              </p>
              <div className="ls-hero-actions">
                <a href="#application-form" className="ls-btn ls-btn-primary">Apply now</a>
              </div>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element -- static transparent render */}
            <img className="ls-campaign-kayo" src="/kayo/kayo-hero-crop.webp" alt="" aria-hidden="true" width={496} height={1112} />
          </div>
        </section>

        <section className="ls-band ls-band-sand" aria-labelledby="perks-title">
          <div className="ls-container">
            <h2 id="perks-title" className="ls-heading">What founding creators get</h2>
            <ul className="ls-campaign-perks">
              {PERKS.map((p) => (
                <li key={p.title}><strong>{p.title}</strong><span>{p.body}</span></li>
              ))}
            </ul>
            <div className="ls-campaign-note">
              <strong>The 7-day challenge</strong>
              <span>Selected creators use Oyinca for seven days and share an honest account of how it went, from day 1 to day 7.</span>
            </div>
          </div>
        </section>

        <section id="application-form" className="ls-band ls-campaign-form" aria-label="Founding creator application">
          <div className="ls-container">
            <FoundingCreatorForm />
          </div>
        </section>
      </main>
      <Footer onHome={false} />
    </div>
  );
}
