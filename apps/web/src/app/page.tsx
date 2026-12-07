import type { Metadata } from 'next';
import { Suspense } from 'react';
import '@/styles/home.css';

import Nav from '@/components/landing/Nav';
import { FOUNDER_PROFILES, ORGANIZATION_PROFILES } from '@/lib/brand-profiles';
import HomeHero from '@/components/landing/HomeHero';
import { Ledger, Against, Steps, Control, Learning, Close } from '@/components/landing/HomeSections';
import Pricing from '@/components/landing/Pricing';
import FAQ from '@/components/landing/FAQ';
import { FAQ_ITEMS } from '@/components/landing/faq-items';
import Footer from '@/components/landing/Footer';
import LandingMotion from '@/components/landing/LandingMotion';
import { AttributionTracker } from '@/components/marketing/AttributionTracker';
import { headers } from 'next/headers';
import { currencyForCountry } from '@/lib/currency';

/**
 * Fetches the plan catalogue server-side so it's already baked into the
 * initial HTML instead of the Pricing section paying its own client-side
 * round trip after hydration.
 */
async function getPlansServerSide() {
  try {
    const h = await headers();
    const host = h.get('host') || 'localhost:3000';
    const protocol = host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https';
    const res = await fetch(`${protocol}://${host}/api/billing/plans`, {
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/** Stream the catalogue separately so a cold backend does not block the hero. */
async function PricingSection() {
  const h = await headers();
  const country =
    h.get('x-vercel-ip-country') ||
    h.get('cf-ipcountry') ||
    h.get('x-country-code');
  const currency = currencyForCountry(country);
  const initialPlansData = await getPlansServerSide();
  return <Pricing initialData={initialPlansData} currency={currency} />;
}

const TITLE = 'Oyinca: AI social media manager for TikTok';
const DESCRIPTION =
  'Upload a video and Oyinca writes the caption and hashtags, suggests a posting time and posts to TikTok after you approve it. Start free, no card needed.';

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  keywords: [
    'AI social media manager',
    'TikTok scheduler',
    'TikTok caption generator',
    'TikTok hashtag generator',
    'schedule TikTok posts',
    'TikTok approval workflow',
  ],
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: 'https://oyinca.com',
    siteName: 'Oyinca',
    images: [{ url: '/og-kayo.jpg', width: 1200, height: 630, alt: 'Oyinca: your content, handled. Kayo, the Oyinca character, beside the headline.' }],
    locale: 'en_US',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: DESCRIPTION,
    images: ['/og-kayo.jpg'],
  },
  alternates: { canonical: 'https://oyinca.com' },
};

const jsonLd = [
  {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'Oyinca',
    url: 'https://oyinca.com/',
    description: DESCRIPTION,
    publisher: { '@type': 'Organization', name: 'Oyinca', url: 'https://oyinca.com' },
  },
  {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': 'https://oyinca.com/#organization',
    name: 'Oyinca',
    url: 'https://oyinca.com',
    logo: 'https://oyinca.com/icon-512.png',
    founder: { '@id': 'https://oyinca.com/#founder' },
    ...(ORGANIZATION_PROFILES.length ? { sameAs: ORGANIZATION_PROFILES } : {}),
    email: 'hello@oyinca.com',
    description: 'Oyinca makes an AI social media manager for TikTok.',
  },
  {
    '@context': 'https://schema.org',
    '@type': 'Person',
    '@id': 'https://oyinca.com/#founder',
    name: 'Adam Olayinka',
    jobTitle: 'Founder',
    worksFor: { '@id': 'https://oyinca.com/#organization' },
    ...(FOUNDER_PROFILES.length ? { sameAs: FOUNDER_PROFILES } : {}),
  },
  {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    '@id': 'https://oyinca.com/#app',
    publisher: { '@id': 'https://oyinca.com/#organization' },
    name: 'Oyinca',
    url: 'https://oyinca.com',
    applicationCategory: 'BusinessApplication',
    applicationSubCategory: 'Social media management',
    operatingSystem: 'Web',
    description: DESCRIPTION,
    featureList: [
      'AI TikTok captions written from the video',
      '3 to 8 hashtags per post',
      'Suggested posting times in your time zone',
      'Approval before every post',
      'Posting through the TikTok Content Posting API',
      'Learns from your edits and post results',
    ],
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD', description: 'Free plan' },
  },
  {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: FAQ_ITEMS.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: { '@type': 'Answer', text: item.a },
    })),
  },
];

export default function Home() {
  return (
    <div className="light ls">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
      />
      {/* Before first paint: mark the page for the hero entrance (skipped for reduced motion). */}
      <script
        dangerouslySetInnerHTML={{ __html: "try{if(!matchMedia('(prefers-reduced-motion: reduce)').matches)document.documentElement.classList.add('oy-motion')}catch(e){}" }}
      />
      <LandingMotion />
      <Suspense fallback={null}><AttributionTracker pageName="home" /></Suspense>
      <a href="#main-content" className="ls-skip">Skip to main content</a>
      <Nav />
      <main id="main-content">
        <HomeHero />
        {/* One continuous sheet rises over the hero and carries every section to the close. */}
        <div className="ls-sheet">
        <Ledger />
        <Against />
        <Steps />
        <Control />
        <Learning />
        <Suspense
          fallback={
            <section id="pricing" className="ls-band" aria-busy="true">
              <div className="ls-container"><h2 className="ls-heading">Start free. Pay when you post more.</h2><p className="ls-lede">Loading plans&hellip;</p></div>
            </section>
          }
        >
          <PricingSection />
        </Suspense>
        <FAQ />
        </div>
        <Close />
      </main>
      <Footer />
    </div>
  );
}
