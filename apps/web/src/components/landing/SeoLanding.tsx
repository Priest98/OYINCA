import Link from 'next/link';
import { Suspense } from 'react';
import { AttributionTracker } from '@/components/marketing/AttributionTracker';
import type { Metadata } from 'next';
import Nav from './Nav';
import Footer from './Footer';
import { SEO_PAGES, SEO_STEPS, type SeoPage } from './seo-pages';
import { socialPreview } from '@/lib/social-preview';

const SITE = 'https://oyinca.com';

export function seoMetadata(page: SeoPage): Metadata {
  return {
    title: page.title,
    description: page.description,
    alternates: { canonical: `/${page.slug}` },
    ...socialPreview(page.title, page.description, `/${page.slug}`),
  };
}

function jsonLd(page: SeoPage) {
  const url = `${SITE}/${page.slug}`;
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: page.title,
      description: page.description,
      url,
      isPartOf: { '@type': 'WebSite', name: 'Oyinca', url: SITE },
      about: { '@type': 'SoftwareApplication', name: 'Oyinca', url: SITE, applicationCategory: 'BusinessApplication', operatingSystem: 'Web' },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Oyinca', item: SITE },
        { '@type': 'ListItem', position: 2, name: page.title, item: url },
      ],
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: page.faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
    },
  ];
}

/**
 * One search landing page: a direct headline, the four real steps, a few
 * plain sections, visible FAQ (also as FAQPage data) and links to the other
 * guides. Same acquisition styling as the home page (home.css + seo.css).
 */
export default function SeoLanding({ page }: { page: SeoPage }) {
  const related = SEO_PAGES.filter((p) => p.slug !== page.slug);
  return (
    <div className="light ls">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd(page)).replace(/</g, '\\u003c') }} />
      <a href="#main-content" className="ls-skip">Skip to main content</a>
      <Suspense fallback={null}><AttributionTracker pageName={page.slug} /></Suspense>
      <Nav onHome={false} />
      <main id="main-content">
        <section className="ls-campaign-hero">
          <div className="ls-container ls-campaign-grid">
            <div>
              <nav aria-label="Breadcrumb" className="ls-crumbs"><Link href="/">Oyinca</Link><span aria-hidden="true">/</span><span aria-current="page">{page.title}</span></nav>
              <h1 className="ls-campaign-title">{page.h1}</h1>
              <p className="ls-lede">{page.lede}</p>
              <div className="ls-hero-actions">
                <Link href="/register?plan=FREE" className="ls-btn ls-btn-primary">Start free</Link>
                <a href="#how" className="ls-btn ls-btn-quiet">How it works</a>
              </div>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element -- static transparent render */}
            <img className="ls-campaign-kayo" src="/kayo/kayo-hero-crop.webp" alt="" aria-hidden="true" width={496} height={1112} />
          </div>
        </section>

        <section id="how" className="ls-band ls-band-sand" aria-labelledby="how-title">
          <div className="ls-container">
            <h2 id="how-title" className="ls-heading">How it works</h2>
            <ol className="ls-seo-steps">
              {SEO_STEPS.map((s) => <li key={s.title}><strong>{s.title}</strong><span>{s.text}</span></li>)}
            </ol>
          </div>
        </section>

        {page.sections.map((section, i) => (
          <section key={section.heading} className={`ls-band ${i % 2 ? 'ls-band-sand' : ''}`} aria-labelledby={`s${i}`}>
            <div className="ls-container ls-seo-article">
              <h2 id={`s${i}`} className="ls-heading">{section.heading}</h2>
              {section.body.map((para) => <p key={para.slice(0, 24)} className="ls-seo-p">{para}</p>)}
              {section.points && (
                <ul className="ls-campaign-perks">
                  {section.points.map((p) => <li key={p.title}><strong>{p.title}</strong><span>{p.text}</span></li>)}
                </ul>
              )}
            </div>
          </section>
        ))}

        <section className="ls-band" aria-labelledby="faq-title">
          <div className="ls-container ls-seo-article">
            <h2 id="faq-title" className="ls-heading">Questions</h2>
            <dl className="ls-seo-faq">
              {page.faq.map((f) => (
                <div key={f.q}><dt>{f.q}</dt><dd>{f.a}</dd></div>
              ))}
            </dl>
          </div>
        </section>

        <section className="ls-band ls-band-sand" aria-labelledby="more-title">
          <div className="ls-container">
            <h2 id="more-title" className="ls-heading">More about Oyinca</h2>
            <ul className="ls-seo-links">
              {related.map((p) => <li key={p.slug}><Link href={`/${p.slug}`}>{p.title}</Link></li>)}
              <li><Link href="/#pricing">Plans and pricing</Link></li>
            </ul>
            <div className="ls-hero-actions">
              <Link href="/register?plan=FREE" className="ls-btn ls-btn-primary">Start free, no card</Link>
            </div>
          </div>
        </section>
      </main>
      <Footer onHome={false} />
    </div>
  );
}
