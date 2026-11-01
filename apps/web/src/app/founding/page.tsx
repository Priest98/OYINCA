import type { Metadata } from 'next';
import { socialPreview } from '@/lib/social-preview';
import { Suspense } from 'react';
import '@/styles/home.css';
import Nav from '@/components/landing/Nav';
import Footer from '@/components/landing/Footer';
import { FoundingMemberForm } from '@/components/marketing/FoundingMemberForm';
import { AttributionTracker } from '@/components/marketing/AttributionTracker';

const DESCRIPTION = 'For business owners and social media managers. Use Oyinca free for 60 days and help shape what we build.';

export const metadata: Metadata = {
  title: 'Founding members',
  description: DESCRIPTION,
  alternates: { canonical: '/founding' },
  ...socialPreview('Founding members', DESCRIPTION, '/founding'),
};

const PERKS = [
  { title: 'Free for 60 days', body: 'No card needed.' },
  { title: 'Shape the product', body: 'Your feedback decides what we build next.' },
  { title: 'A direct line', body: 'WhatsApp with the founder.' },
];

export default function FoundingPage() {
  return (
    <div className="light ls">
      <Suspense fallback={null}>
        <AttributionTracker pageName="founding" />
      </Suspense>
      <a href="#main-content" className="ls-skip">Skip to main content</a>
      <Nav onHome={false} />
      <main id="main-content">
        <section className="ls-campaign-hero">
          <div className="ls-container ls-campaign-grid">
            <div>
              <p className="ls-hero-eyebrow">Founding members · 20 places</p>
              <h1 className="ls-campaign-title">Your social media, handled.</h1>
              <p className="ls-lede">For business owners and social media managers. Use Oyinca free for 60 days and help shape what we build.</p>
              <div className="ls-hero-actions">
                <a href="#apply" className="ls-btn ls-btn-primary">Apply in 3 minutes</a>
              </div>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element -- static transparent render */}
            <img className="ls-campaign-kayo" src="/kayo/kayo-hero-crop.webp" alt="" aria-hidden="true" width={496} height={1112} />
          </div>
        </section>

        <section className="ls-band ls-band-sand" aria-labelledby="perks-title">
          <div className="ls-container">
            <h2 id="perks-title" className="ls-heading">What you get</h2>
            <ul className="ls-campaign-perks">
              {PERKS.map((p) => (
                <li key={p.title}><strong>{p.title}</strong><span>{p.body}</span></li>
              ))}
            </ul>
            <div className="ls-campaign-note">
              <strong>What Oyinca does</strong>
              <span>Writes your captions and hashtags, picks a time, and posts to TikTok once you approve. Instagram is next.</span>
            </div>
          </div>
        </section>

        <section id="apply" className="ls-band ls-campaign-form" aria-label="Founding member application">
          <div className="ls-container">
            <FoundingMemberForm />
          </div>
        </section>
      </main>
      <Footer onHome={false} />
    </div>
  );
}
