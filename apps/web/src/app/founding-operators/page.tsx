import type { Metadata } from 'next';
import { socialPreview } from '@/lib/social-preview';
import { Suspense } from 'react';
import '@/styles/home.css';
import Nav from '@/components/landing/Nav';
import Footer from '@/components/landing/Footer';
import { FoundingOperatorForm } from '@/components/marketing/FoundingOperatorForm';
import { AttributionTracker } from '@/components/marketing/AttributionTracker';

const DESCRIPTION =
  'We’re choosing 20 freelance social media managers and small agencies to use Oyinca free with their clients and shape what we build next.';

export const metadata: Metadata = {
  title: 'Founding operators',
  description: DESCRIPTION,
  alternates: { canonical: '/founding-operators' },
  ...socialPreview('Founding operators', DESCRIPTION, '/founding-operators'),
};

const PERKS = [
  {
    title: 'Free for your first 60 days',
    body: 'Agency plan access for up to 5 client accounts. After that, ₦12,000 a month per client account, minimum 3. Nothing is charged without your go-ahead.',
  },
  {
    title: 'Built around your workflow',
    body: 'Client approval links that need no login and a weekly report for each client are next on our list. Founding operators decide how they work.',
  },
  {
    title: 'A direct line to the founder',
    body: 'A WhatsApp group with the person building Oyinca. What you tell us shapes what ships.',
  },
];

export default function FoundingOperatorsPage() {
  return (
    <div className="light ls">
      <Suspense fallback={null}>
        <AttributionTracker pageName="founding-operators" />
      </Suspense>
      <a href="#main-content" className="ls-skip">Skip to main content</a>
      <Nav onHome={false} />
      <main id="main-content">
        <section className="ls-campaign-hero">
          <div className="ls-container ls-campaign-grid">
            <div>
              <p className="ls-hero-eyebrow">Founding operators · Cohort 1</p>
              <h1 className="ls-campaign-title">Run more clients with less back-and-forth.</h1>
              <p className="ls-lede">
                We&apos;re choosing 20 freelance social media managers and small agencies to use Oyinca free with their clients,
                and to shape what we build next. Every applicant is reviewed by hand.
              </p>
              <div className="ls-hero-actions">
                <a href="#application-form" className="ls-btn ls-btn-primary">Apply in 4 minutes</a>
              </div>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element -- static transparent render */}
            <img className="ls-campaign-kayo" src="/kayo/kayo-hero-crop.webp" alt="" aria-hidden="true" width={496} height={1112} />
          </div>
        </section>

        <section className="ls-band ls-band-sand" aria-labelledby="perks-title">
          <div className="ls-container">
            <h2 id="perks-title" className="ls-heading">What founding operators get</h2>
            <ul className="ls-campaign-perks">
              {PERKS.map((p) => (
                <li key={p.title}><strong>{p.title}</strong><span>{p.body}</span></li>
              ))}
            </ul>
            <div className="ls-campaign-note">
              <strong>What Oyinca does today</strong>
              <span>
                For each client account, Oyinca writes the caption and hashtags, suggests a posting time and posts to TikTok after
                you approve. Instagram is next.
              </span>
            </div>
          </div>
        </section>

        <section id="application-form" className="ls-band ls-campaign-form" aria-label="Founding operator application">
          <div className="ls-container">
            <FoundingOperatorForm />
          </div>
        </section>
      </main>
      <Footer onHome={false} />
    </div>
  );
}
