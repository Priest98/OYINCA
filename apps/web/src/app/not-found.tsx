import type { Metadata } from 'next';
import Link from 'next/link';
import '@/styles/home.css';

export const metadata: Metadata = {
  title: 'Page not found',
  robots: { index: false, follow: true },
};

/**
 * Custom 404 in the landing page's own system (home.css: the sage room,
 * display type, the same buttons), so a lost visitor stays in the product
 * they came from. Static and instant: no client JavaScript, no animation.
 */
export default function NotFound() {
  return (
    <main className="ls ls-404">
      <div className="ls-container ls-404-inner">
        {/* eslint-disable-next-line @next/next/no-img-element -- small static decorative render */}
        <img className="ls-404-kayo" src="/kayo/kayo-hero.webp" alt="" aria-hidden="true" width={496} height={1504} />
        <div>
          <p className="ls-hero-eyebrow">Error 404</p>
          <h1 className="ls-404-title">This page doesn&apos;t exist.</h1>
          <p className="ls-404-sub">The link may be broken, or the page may have moved.</p>
          <div className="ls-hero-actions">
            <Link href="/" className="ls-btn ls-btn-primary">Back to home</Link>
            <Link href="/login" className="ls-btn ls-btn-quiet">Sign in</Link>
          </div>
        </div>
      </div>
    </main>
  );
}
