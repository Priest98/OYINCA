"use client";

import { useEffect } from "react";
import { prefersReducedMotion } from "./reduced-motion";

/**
 * The landing page's authored motion (GSAP + ScrollTrigger + SplitText).
 * Renders nothing; enhances server-rendered markup that is complete without it.
 *
 * Beats
 *  Hero: the eyebrow, then the headline line by line out of a mask, the
 *  supporting copy and actions; Kayo rises into the light and the draft card
 *  settles beside his phone. Wide screens add a few pixels of pointer depth
 *  (Kayo one way, the card the other) and a gentle drift while scrolling away.
 *  Phones: the same order, and the Dynamic Island drops in.
 *  Sections: each heading and its panels rise once as they enter. The four step
 *  rings fill to their quarter in sequence, the one place where motion carries
 *  meaning (progress through the steps).
 *
 * Safeguards: GSAP is fetched only when the visitor has not asked for reduced
 * motion; one gsap.context + matchMedia owns every tween and trigger and is
 * reverted on unmount (no duplicate ScrollTriggers across remounts or Strict
 * Mode); the headline split is reverted after it lands, so the DOM and its
 * wrapping are exactly the server's; transforms and opacity only; no scroll
 * hijacking. If anything fails, a CSS failsafe reveals the hero.
 */
export default function LandingMotion() {
  useEffect(() => {
    const root = document.documentElement;
    if (prefersReducedMotion()) { root.classList.remove("oy-motion"); return; }
    let revert = () => {};
    let cancelled = false;

    (async () => {
      try {
        const [{ gsap, ScrollTrigger, ensureGsapPlugins }, { SplitText }] = await Promise.all([
          import("./gsap-setup"),
          import("gsap/SplitText"),
        ]);
        if (cancelled) return;
        ensureGsapPlugins();
        gsap.registerPlugin(SplitText);
        await document.fonts.ready;
        if (cancelled) return;

        const mm = gsap.matchMedia();
        const ctx = gsap.context(() => {
          const h1 = document.querySelector<HTMLElement>(".ls-hero h1");
          const eyebrow = document.querySelector(".ls-hero-eyebrow");
          const sub = document.querySelector(".ls-hero-sub");
          const actions = document.querySelector(".ls-hero-actions");
          const kayo = document.querySelector(".ls-kayo-figure");
          const card = document.querySelector(".ls-kayo-card");
          const copy = [eyebrow, sub, actions].filter(Boolean);

          const splitHeadline = () => {
            if (!h1) return null;
            // aria: the split keeps the heading's accessible name on the h1.
            const split = new SplitText(h1, { type: "lines", mask: "lines", linesClass: "oy-line" });
            return split;
          };

          // One entrance at every width: the message first, then Kayo rises
          // into the light, then the draft card settles beside his phone.
          const entrance = (wide: boolean) => {
            const split = splitHeadline();
            const tl = gsap.timeline({ defaults: { ease: "expo.out" } });
            tl.set([h1, ...copy, kayo, card], { autoAlpha: 1 });
            if (eyebrow) tl.from(eyebrow, { y: 12, autoAlpha: 0, duration: 0.7 }, 0);
            if (split) tl.from(split.lines, { yPercent: 105, duration: 1.0, stagger: 0.08 }, 0.08);
            if (sub) tl.from(sub, { y: 16, autoAlpha: 0, duration: 0.8 }, 0.3);
            if (actions) tl.from(actions, { y: 16, autoAlpha: 0, duration: 0.8 }, 0.42);
            if (kayo) tl.from(kayo, { y: wide ? 48 : 32, autoAlpha: 0, duration: 1.3 }, wide ? 0.2 : 0.5);
            if (card) tl.from(card, { y: 24, autoAlpha: 0, duration: 0.9 }, wide ? 0.85 : 1.0);
            tl.add(() => split?.revert());
            return { tl, split };
          };

          // ---- Wide screens ----
          mm.add("(min-width: 900px)", () => {
            const { tl, split } = entrance(true);
            // depth on pointer: Kayo a few pixels, the card the other way
            const fine = window.matchMedia("(pointer: fine)").matches;
            let onMove: ((e: PointerEvent) => void) | null = null;
            if (fine && kayo && card) {
              const kx = gsap.quickTo(kayo, "x", { duration: 1.0, ease: "power3.out" });
              const cx = gsap.quickTo(card, "x", { duration: 1.0, ease: "power3.out" });
              const cy = gsap.quickTo(card, "y", { duration: 1.0, ease: "power3.out" });
              const hero = document.querySelector<HTMLElement>(".ls-hero");
              onMove = (e) => {
                const r = hero!.getBoundingClientRect();
                if (e.clientY > r.bottom) return;
                const nx = (e.clientX / window.innerWidth) * 2 - 1;
                const ny = ((e.clientY - r.top) / r.height) * 2 - 1;
                kx(nx * 5); cx(-nx * 7); cy(-ny * 4);
              };
              tl.eventCallback("onComplete", () => { if (onMove) window.addEventListener("pointermove", onMove, { passive: true }); });
            }
            // leaving the hero: Kayo and the card drift at slightly different rates
            const stage = document.querySelector(".ls-kayo");
            if (stage) gsap.to(stage, { yPercent: -5, ease: "none", scrollTrigger: { trigger: ".ls-hero", start: "top top", end: "bottom top", scrub: 0.6 } });
            return () => { if (onMove) window.removeEventListener("pointermove", onMove); split?.revert(); };
          });

          // ---- Phones ----
          mm.add("(max-width: 899px)", () => {
            const island = document.querySelector(".ls-island");
            const { tl, split } = entrance(false);
            if (island) tl.from(island, { y: -18, scale: 0.86, autoAlpha: 0, duration: 0.9, ease: "power3.out" }, 0.1);
            return () => split?.revert();
          });

          // ---- Sections, every width: rise once on entry ----
          gsap.utils.toArray<HTMLElement>("main .ls-band .ls-heading, main .ls-close .ls-heading").forEach((el) => {
            gsap.from(el, { y: 26, autoAlpha: 0, duration: 0.8, ease: "expo.out", scrollTrigger: { trigger: el, start: "top 88%", once: true } });
          });
          const groups = [".ls-ledger > div", ".ls-steps li", "#control .ls-panel", ".ls-edit", ".ls-plan", ".ls-faq", ".ls-close .ls-btn", ".ls-lede", ".ls-points"];
          groups.forEach((sel) => {
            const els = gsap.utils.toArray<HTMLElement>(sel);
            if (!els.length) return;
            ScrollTrigger.batch(els, {
              start: "top 90%", once: true,
              onEnter: (batch) => gsap.from(batch, { y: 34, autoAlpha: 0, duration: 0.9, ease: "expo.out", stagger: 0.08, overwrite: "auto" }),
            });
          });
          // the step rings fill to their quarter, in order
          const steps = gsap.utils.toArray<HTMLElement>(".ls-steps li");
          if (steps.length) {
            steps.forEach((el) => gsap.set(el, { "--p": "0%" }));
            ScrollTrigger.create({
              trigger: ".ls-steps", start: "top 82%", once: true,
              onEnter: () => gsap.to(steps, { "--p": (i: number) => `${(i + 1) * 25}%`, duration: 0.9, ease: "power2.out", stagger: 0.18, delay: 0.25 }),
            });
          }
        });

        root.classList.add("oy-motion-live");
        revert = () => { mm.revert(); ctx.revert(); };
      } catch {
        // Optional enhancement: the CSS failsafe reveals the hero.
      } finally {
        root.classList.remove("oy-motion");
      }
    })();

    return () => { cancelled = true; revert(); root.classList.remove("oy-motion-live"); };
  }, []);

  return null;
}
