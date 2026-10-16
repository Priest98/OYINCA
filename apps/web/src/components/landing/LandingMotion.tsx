"use client";

import { useEffect } from "react";
import { prefersReducedMotion } from "./reduced-motion";

/**
 * The landing page's authored motion (GSAP + ScrollTrigger + SplitText).
 * Renders nothing; enhances server-rendered markup that is complete without it.
 *
 * Beats
 *  Hero, wide screens: the headline rises line by line out of a mask, the actions
 *  follow, the product panels lift off the wall one after another (the draft
 *  first), and the felt form rises last in front of them. Oyinca's notes keep
 *  their own CSS arrival. While reading, the panels answer the pointer with a
 *  few pixels of depth; scrolling away, the board and the form drift at
 *  different rates, so the room keeps its depth.
 *  Hero, phones: the clip settles from a slight zoom, the headline rises, the
 *  actions follow, the Dynamic Island drops in.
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
          const actions = document.querySelector(".ls-hero-actions");
          const tiles = gsap.utils.toArray<HTMLElement>(".ls-board > .ls-tile");
          const form = document.querySelector(".ls-hero-form");

          const splitHeadline = () => {
            if (!h1) return null;
            // aria: the split keeps the heading's accessible name on the h1.
            const split = new SplitText(h1, { type: "lines", mask: "lines", linesClass: "oy-line" });
            return split;
          };

          // ---- Wide screens: the room ----
          mm.add("(min-width: 900px)", () => {
            const split = splitHeadline();
            const tl = gsap.timeline({ defaults: { ease: "expo.out" } });
            tl.set([h1, actions, ...tiles, form], { autoAlpha: 1 });
            if (split) tl.from(split.lines, { yPercent: 105, duration: 1.0, stagger: 0.08 }, 0);
            tl.from(actions, { y: 18, autoAlpha: 0, duration: 0.8 }, 0.32);
            tl.from(tiles, {
              y: 56, rotationX: 9, transformPerspective: 1400, transformOrigin: "50% 100%",
              autoAlpha: 0, duration: 1.1, stagger: 0.09,
            }, 0.18);
            if (form) tl.from(form, { y: 70, autoAlpha: 0, duration: 1.3 }, 0.62);
            tl.add(() => split?.revert());

            // depth on pointer: panels a few pixels, the form further, opposite way
            const fine = window.matchMedia("(pointer: fine)").matches;
            let onMove: ((e: PointerEvent) => void) | null = null;
            if (fine) {
              const movers = tiles.map((el, i) => ({
                x: gsap.quickTo(el, "x", { duration: 0.9, ease: "power3.out" }),
                y: gsap.quickTo(el, "y", { duration: 0.9, ease: "power3.out" }),
                depth: [7, 5, 4, 5, 6][i] ?? 5,
              }));
              const fx = form ? gsap.quickTo(form, "x", { duration: 1.1, ease: "power3.out" }) : null;
              const hero = document.querySelector<HTMLElement>(".ls-hero");
              onMove = (e) => {
                const r = hero!.getBoundingClientRect();
                if (e.clientY > r.bottom) return;
                const nx = (e.clientX / window.innerWidth) * 2 - 1;
                const ny = ((e.clientY - r.top) / r.height) * 2 - 1;
                movers.forEach((m) => { m.x(nx * m.depth); m.y(ny * m.depth * 0.6); });
                fx?.(-nx * 12);
              };
              tl.eventCallback("onComplete", () => { if (onMove) window.addEventListener("pointermove", onMove, { passive: true }); });
            }

            // leaving the hero: board and form drift at different rates
            const board = document.querySelector(".ls-board");
            if (board) {
              gsap.to(board, { yPercent: -6, ease: "none", scrollTrigger: { trigger: ".ls-hero", start: "top top", end: "bottom top", scrub: 0.6 } });
            }
            if (form) {
              gsap.to(form, { yPercent: -28, ease: "none", scrollTrigger: { trigger: ".ls-hero", start: "top top", end: "bottom top", scrub: 0.6 } });
            }
            return () => { if (onMove) window.removeEventListener("pointermove", onMove); split?.revert(); };
          });

          // ---- Phones: one full-bleed frame ----
          mm.add("(max-width: 899px)", () => {
            const split = splitHeadline();
            const media = document.querySelector(".ls-hero-media");
            const island = document.querySelector(".ls-island");
            const tl = gsap.timeline({ defaults: { ease: "expo.out" } });
            tl.set([h1, actions], { autoAlpha: 1 });
            if (media) tl.from(media, { scale: 1.08, autoAlpha: 0, duration: 1.4 }, 0);
            if (island) tl.from(island, { y: -18, scale: 0.86, autoAlpha: 0, duration: 0.9, ease: "power3.out" }, 0.1);
            if (split) tl.from(split.lines, { yPercent: 105, duration: 0.95, stagger: 0.08 }, 0.25);
            tl.from(actions, { y: 16, autoAlpha: 0, duration: 0.8 }, 0.55);
            tl.add(() => split?.revert());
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
