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

/** The four real steps (same as the "four steps" section); the draft above is at step 3. */
const STEPS = ["Add your content", "Oyinca prepares the post", "You review it", "It goes live on TikTok"];

/** TikTok's privacy choices, as offered on the approval screen. */
const AUDIENCE = [
  { label: "Everyone", tone: "sage" },
  { label: "Followers", tone: "warm", chosen: true },
  { label: "Only me", tone: "cream" },
];

// Pie geometry: equal slices; a chosen slice is lifted out of the disc.
function slice(i: number, n: number, r: number, lift = 0) {
  const a0 = (i / n) * Math.PI * 2 - Math.PI / 2, a1 = ((i + 1) / n) * Math.PI * 2 - Math.PI / 2;
  const mid = (a0 + a1) / 2, ox = Math.cos(mid) * lift, oy = Math.sin(mid) * lift;
  const p = (a: number) => `${(50 + ox + Math.cos(a) * r).toFixed(2)} ${(50 + oy + Math.sin(a) * r).toFixed(2)}`;
  return `M ${(50 + ox).toFixed(2)} ${(50 + oy).toFixed(2)} L ${p(a0)} A ${r} ${r} 0 0 1 ${p(a1)} Z`;
}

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

  // The sculpted sage room: copy on the calm wall, the product as a balanced
  // set of matte panels (one wide and one small, then three), and a felt form
  // in the foreground resting against the panels' lower edge.
  return (
    <section className="ls-hero" aria-labelledby="hero-title">
      <div className="ls-container ls-hero-grid">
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

        <div className="ls-board">
          {/* The draft: the creator's clip and what Oyinca did with it */}
          <div className="ls-tile ls-tile-draft">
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
              <div className="ls-log-title"><span className="oy-orb" aria-hidden="true" /><strong>Oyinca&rsquo;s notes</strong><span>Draft for TikTok</span></div>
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

          {/* Who can see it: TikTok's privacy choice */}
          <div className="ls-tile ls-tile-audience" aria-hidden="true">
            <div className="ls-tile-head"><span className="oy-orb" /><span>Who can view this video</span></div>
            <svg className="ls-pie" viewBox="0 0 100 100">
              {AUDIENCE.map((a, i) => (
                <path key={a.label} d={slice(i, AUDIENCE.length, 40, a.chosen ? 5 : 0)} data-tone={a.tone} data-chosen={a.chosen || undefined} />
              ))}
            </svg>
            <ul className="ls-legend">
              {AUDIENCE.map((a) => <li key={a.label} data-tone={a.tone} data-chosen={a.chosen || undefined}>{a.label}</li>)}
            </ul>
          </div>

          {/* Where the draft is in the four steps */}
          <div className="ls-tile ls-tile-steps" aria-hidden="true">
            <div className="ls-tile-head"><span className="oy-orb" /><span>From upload to posted</span></div>
            <svg className="ls-wheel" viewBox="0 0 100 100">
              {STEPS.map((s, i) => <path key={s} d={slice(i, 4, 40)} data-step={i + 1} />)}
              <circle cx="50" cy="50" r="15" />
            </svg>
            <ol className="ls-steplist">
              {STEPS.map((s, i) => <li key={s} data-done={i < 2 || undefined} data-now={i === 2 || undefined}>{s}</li>)}
            </ol>
          </div>

          {/* When it should go out */}
          <div className="ls-tile ls-tile-time" aria-hidden="true">
            <div className="ls-tile-head"><span className="oy-orb" /><span>Suggested time</span></div>
            <div className="ls-time">Thursday, 6:15 PM</div>
            <div className="ls-days">
              {["Tue", "Wed", "Thu", "Fri"].map((d) => <span key={d} data-chosen={d === "Thu" || undefined}>{d}</span>)}
            </div>
          </div>

          {/* What viewers may do with it */}
          <div className="ls-tile ls-tile-allow" aria-hidden="true">
            <div className="ls-tile-head"><span className="oy-orb" /><span>Allow users to</span></div>
            <div className="ls-knobs">
              {([["Comment", true], ["Duet", false], ["Stitch", false]] as const).map(([k, on]) => (
                <span key={k} className="ls-knob" data-on={on || undefined}><i /><b>{k}</b></span>
              ))}
            </div>
          </div>

          {/* eslint-disable-next-line @next/next/no-img-element -- static decorative layer, sized by CSS */}
          <img className="ls-hero-form" src="/sculpture/form-foreground.webp" alt="" aria-hidden="true" width={800} height={350} decoding="async" />
        </div>
      </div>
    </section>
  );
}
