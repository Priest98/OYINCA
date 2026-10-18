import Link from "next/link";

/**
 * The landing hero, led by Kayo, Oyinca's brand character.
 *
 * Wide screens: the message on the left; Kayo large and close on the right,
 * running past the hero's lower edge, with one small accurate product moment
 * beside his phone hand (a TikTok draft waiting for review: Oyinca drafts the
 * caption and hashtags; the creator approves before anything is posted).
 * Phones: one full-bleed frame. Kayo fills the screen and the headline and
 * actions sit over the lower part of it; copy is cut to the essentials.
 *
 * Server-rendered and complete without JavaScript. LandingMotion adds the
 * entrance; prefers-reduced-motion leaves everything static.
 * Asset: /kayo/kayo-hero-crop.webp (head to mid-thigh, 496×1112), a transparent
 * cut-out of the official render (the full figure is /kayo/kayo-hero.webp).
 * Replace in place with a larger render when available.
 */
export default function HomeHero() {
  return (
    <section className="ls-hero" aria-labelledby="hero-title">
      <div className="ls-container ls-hero-grid">
        <div className="ls-hero-copy">
          <p className="ls-hero-eyebrow">Your AI social media manager</p>
          <h1 id="hero-title">Your content. Handled.</h1>
          <p className="ls-hero-sub">
            Plan, create, and manage your social media content with less repetitive work and more room to grow your business.
          </p>
          <div className="ls-hero-actions">
            <Link href="/register?plan=FREE" className="ls-btn ls-btn-primary">Get started</Link>
            <a href="#how-it-works" className="ls-btn ls-btn-quiet">See how it works</a>
          </div>
        </div>

        <div className="ls-kayo">
          <div className="ls-kayo-stage" aria-hidden="true">
            <span className="ls-kayo-halo" />
            <span className="ls-kayo-floor" />
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element -- a static transparent render, sized by its attributes and CSS */}
          <img
            className="ls-kayo-figure"
            src="/kayo/kayo-hero-crop.webp"
            alt="Kayo, Oyinca's character: a young creator in a black Oyinca hoodie, phone in hand"
            width={496}
            height={1112}
            fetchPriority="high"
            decoding="async"
          />
          <div className="ls-kayo-card" role="group" aria-label="Example: a TikTok draft Oyinca prepared, waiting for review">
            <div className="ls-kayo-card-head">
              <span className="ls-kayo-dot" aria-hidden="true" />
              <strong>Ready for your review</strong>
              <span>TikTok draft</span>
            </div>
            <p className="ls-kayo-card-caption">New drop, same Lagos energy. Which colourway are you taking?</p>
            <p className="ls-kayo-card-tags">#sneakers #lagosstyle #ootd</p>
            <div className="ls-kayo-card-actions" aria-hidden="true">
              <span>Edit</span>
              <span data-primary="">Approve</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
