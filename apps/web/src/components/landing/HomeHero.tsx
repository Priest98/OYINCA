import type React from "react";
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
 * entrance and plays the journey card; prefers-reduced-motion leaves
 * everything static.
 * Asset: /kayo/kayo-hero-crop.webp (head to mid-thigh, 496×1112), a transparent
 * cut-out of the official render (the full figure is /kayo/kayo-hero.webp).
 * Replace in place with a larger render when available.
 */
export default function HomeHero() {
  return (
    <section className="ls-hero" aria-labelledby="hero-title">
      <div className="ls-container ls-hero-grid">
        <div className="ls-hero-copy">
          <h1 id="hero-title">Your content. Handled.</h1>
          <p className="ls-hero-sub">
            For small businesses and creators who have the videos but keep missing the posting. Upload one and Oyinca writes the caption, picks the time and posts it to TikTok once you approve.
          </p>
          <div className="ls-hero-actions">
            <Link href="/register?plan=FREE" className="ls-btn ls-btn-primary">Get started</Link>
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
          {/* The journey card. Server-rendered at the "ready for your review"
              moment, which is a complete picture on its own. When motion is
              allowed, LandingMotion plays the whole trip on a loop: the video
              uploads, Oyinca writes the caption, the creator approves, it is
              scheduled and posted. The text inside changes while it plays, so
              it is hidden from assistive tech and the group label says it all. */}
          <div
            className="ls-kayo-card ls-journey"
            role="group"
            aria-label="Example: a video goes from upload to posted. Oyinca writes the caption and hashtags, you approve, and it posts to TikTok at the planned time."
          >
            <div className="ls-journey-body" data-journey="body" aria-hidden="true">
              <div className="ls-journey-rail">
                <span style={{ "--f": 1 } as React.CSSProperties} />
                <span style={{ "--f": 1 } as React.CSSProperties} />
                <span style={{ "--f": 1 } as React.CSSProperties} />
                <span style={{ "--f": 0 } as React.CSSProperties} />
              </div>
              <div className="ls-journey-clip">
                <span className="ls-journey-thumb">
                  <svg viewBox="0 0 12 12" width="10" height="10"><path d="M3 1.5v9l7.5-4.5z" fill="currentColor" /></svg>
                </span>
                <span className="ls-journey-file">
                  <b>new-drop.mp4</b>
                  <i><em data-journey="progress" /></i>
                </span>
              </div>
              <div className="ls-kayo-card-head">
                <strong data-journey="title">Ready for your review</strong>
                <span data-journey="meta">TikTok draft</span>
              </div>
              <p className="ls-kayo-card-caption" data-journey="caption">New drop, same Lagos energy. Which colourway are you taking?</p>
              <p className="ls-kayo-card-tags" data-journey="tags">#sneakers #lagosstyle #ootd</p>
              <div className="ls-journey-foot">
                <div className="ls-kayo-card-actions" data-journey="actions">
                  <span>Edit</span>
                  <span data-primary="" data-journey="approve">Approve</span>
                </div>
                <div className="ls-journey-done" data-journey="done">
                  <svg viewBox="0 0 20 20" width="20" height="20">
                    <circle cx="10" cy="10" r="9" fill="currentColor" opacity="0.14" />
                    <path data-journey="check" d="M5.8 10.4l2.8 2.8 5.6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
                  </svg>
                  <span data-journey="done-text">Posts Thu 6:30 PM</span>
                </div>
              </div>
            </div>
            {/* Shown by LandingMotion only while the loop exists. */}
            <button type="button" className="ls-journey-toggle" data-journey="toggle" hidden aria-label="Pause the example">
              <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><path data-journey="toggle-icon" d="M3 2h2v8H3zM7 2h2v8H7z" fill="currentColor" /></svg>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
