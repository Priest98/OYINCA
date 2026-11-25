import Link from 'next/link';
import { Suspense } from 'react';
import type { Metadata } from 'next';
import '@/styles/home.css';
import Nav from '@/components/landing/Nav';
import Footer from '@/components/landing/Footer';
import { AttributionTracker } from '@/components/marketing/AttributionTracker';
import { socialPreview } from '@/lib/social-preview';

const TITLE = 'See Oyinca in 30 seconds';
const DESCRIPTION = 'A 30-second look at Oyinca: upload a video, approve the caption, and it posts to TikTok.';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: '/demo' },
  ...socialPreview(TITLE, DESCRIPTION, '/demo'),
};

const STEPS = [
  { title: 'Upload once.', text: 'Oyinca drafts the caption and hashtags in your brand’s voice.' },
  { title: 'You approve.', text: 'Nothing goes to TikTok until you say so.' },
  { title: 'It learns your brand.', text: 'Every caption sounds more like you.' },
  { title: 'See what worked.', text: 'Views, likes, comments and shares in one place.' },
  { title: 'Posted to TikTok.', text: 'Connect your account once. Oyinca handles the posting.' },
];

const jsonLd = {
  '@context': 'https://schema.org',
  '@type': 'VideoObject',
  name: TITLE,
  description: DESCRIPTION,
  thumbnailUrl: ['https://oyinca.com/demo/oyinca-demo-wide-poster.jpg', 'https://oyinca.com/demo/oyinca-demo-poster.jpg'],
  contentUrl: 'https://oyinca.com/demo/oyinca-demo-wide.mp4',
  uploadDate: '2026-11-25',
  duration: 'PT36S',
  encodingFormat: 'video/mp4',
  publisher: { '@id': 'https://oyinca.com/#organization' },
};

export default function DemoPage() {
  return (
    <div className="light ls">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }} />
      <a href="#main-content" className="ls-skip">Skip to main content</a>
      <Suspense fallback={null}><AttributionTracker pageName="demo" /></Suspense>
      <Nav onHome={false} />
      <main id="main-content">
        <section className="ls-campaign-hero">
          <div className="ls-container" style={{ textAlign: 'center' }}>
            <nav aria-label="Breadcrumb" className="ls-crumbs" style={{ justifyContent: 'center' }}>
              <Link href="/">Oyinca</Link><span aria-hidden="true">/</span><span aria-current="page">Demo</span>
            </nav>
            <h1 className="ls-campaign-title">{TITLE}</h1>
            <p className="ls-lede" style={{ marginInline: 'auto' }}>
              Upload a video. Oyinca writes the caption and hashtags. You approve, and it posts to TikTok.
            </p>
            <style>{`
              .demo-wide{display:none}
              @media (min-width:900px){.demo-wide{display:block}.demo-mobile{display:none}}
            `}</style>
            <div className="demo-mobile" style={{ margin: '2rem auto', maxWidth: 360, width: '100%' }}>
              <video
                controls
                playsInline
                preload="none"
                poster="/demo/oyinca-demo-poster.jpg"
                width={1080}
                height={1920}
                style={{ width: '100%', height: 'auto', borderRadius: 16, background: '#1f2a26' }}
                aria-label="Oyinca demo video, phone version. It has no sound. The steps are listed below."
              >
                <source src="/demo/oyinca-demo.mp4" type="video/mp4" />
                Your browser can’t play this video. The steps are listed below.
              </video>
            </div>
            <div className="demo-wide" style={{ margin: '2rem auto', maxWidth: 960, width: '100%' }}>
              <video
                controls
                playsInline
                preload="none"
                poster="/demo/oyinca-demo-wide-poster.jpg"
                width={1920}
                height={1080}
                style={{ width: '100%', height: 'auto', borderRadius: 16, background: '#1f2a26' }}
                aria-label="Oyinca demo video, laptop version. It has no sound. The steps are listed below."
              >
                <source src="/demo/oyinca-demo-wide.mp4" type="video/mp4" />
                Your browser can’t play this video. The steps are listed below.
              </video>
            </div>
            <div className="ls-hero-actions" style={{ justifyContent: 'center' }}>
              <Link href="/register?plan=FREE" className="ls-btn ls-btn-primary">Start free</Link>
            </div>
          </div>
        </section>

        <section className="ls-band ls-band-sand" aria-labelledby="steps-title">
          <div className="ls-container">
            <h2 id="steps-title" className="ls-heading">What the video shows</h2>
            <ol className="ls-seo-steps">
              {STEPS.map((s) => <li key={s.title}><strong>{s.title}</strong><span>{s.text}</span></li>)}
            </ol>
          </div>
        </section>
      </main>
      <Footer onHome={false} />
    </div>
  );
}
