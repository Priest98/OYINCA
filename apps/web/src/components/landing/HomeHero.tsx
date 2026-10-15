"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Pause, Play } from "lucide-react";

/** What Oyinca does with one upload, in the order it happens. */
const LOG = [
  { time: "09:41", text: "Watched your 8-second video" },
  { time: "09:41", text: "Wrote a caption in your voice" },
  { time: "09:42", text: "Picked 5 hashtags" },
  { time: "09:42", text: "Suggested Thursday, 6:15 PM" },
  { time: "09:42", text: "Ready for your review", final: true },
];

export default function HomeHero() {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);

  // The clip is decorative and loops; it only plays when the visitor has not
  // asked for reduced motion, and it can always be paused.
  useEffect(() => {
    const el = video.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
  }, []);

  const toggle = () => {
    const el = video.current;
    if (!el) return;
    if (el.paused) { void el.play().then(() => setPlaying(true)).catch(() => {}); }
    else { el.pause(); setPlaying(false); }
  };

  // One framed canvas: the copy on the field, the creator's clip as a full-height
  // vertical band (the TikTok post), and Oyinca's notes bridging the two. The
  // thread beside the notes fills as each step lands.
  return (
    <section className="ls-hero" aria-labelledby="hero-title">
      <div className="ls-hero-shell">
        <div className="ls-hero-canvas">
          <div className="ls-hero-copy">
            <h1 id="hero-title">You make the video. Oyinca runs your TikTok.</h1>
            <p className="ls-hero-sub">
              Oyinca watches each upload, writes the caption and hashtags, suggests a time your
              audience is around, and posts to TikTok once you approve it.
            </p>
            <div className="ls-hero-actions">
              <Link href="/register?plan=FREE" className="ls-btn ls-btn-primary">Start free</Link>
              <a href="#how-it-works" className="ls-btn ls-btn-quiet">See how it works</a>
            </div>
            <p className="ls-hero-note">Free plan, no card needed. Nothing posts without your approval.</p>
          </div>

          <div className="ls-hero-thread" aria-hidden="true"><span /></div>

          <figure className="ls-hero-media">
            <video
              ref={video}
              muted
              loop
              playsInline
              preload="metadata"
              poster="/hero/oyinca-poster.jpg"
              aria-hidden="true"
              tabIndex={-1}
            >
              <source src="/hero/oyinca-loop.mp4" type="video/mp4" />
            </video>
            <figcaption className="ls-phone-caption">
              <div className="ls-phone-handle">@adaskitchen</div>
              Three things I wish I knew before opening my small kitchen.
              <div className="ls-phone-tags">#smallbusiness #founderstory #lagosfood</div>
            </figcaption>
            <button
              type="button"
              onClick={toggle}
              className="ls-video-toggle"
              aria-label={playing ? "Pause background video" : "Play background video"}
            >
              {playing ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
            </button>
          </figure>

          <div className="ls-log" role="group" aria-label="What Oyinca did with this video">
            <div className="ls-log-title"><strong>Oyinca&rsquo;s notes</strong><span>Draft for TikTok</span></div>
            <ol>
              {LOG.map((l) => (
                <li key={l.text} data-final={l.final || undefined}>
                  <time>{l.time}</time>
                  <span>{l.text}</span>
                </li>
              ))}
            </ol>
            <div className="ls-log-actions" aria-hidden="true">
              <span>Edit</span>
              <span data-primary="">Approve</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
