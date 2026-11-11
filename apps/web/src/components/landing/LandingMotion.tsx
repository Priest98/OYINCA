"use client";

import { useEffect } from "react";
import { prefersReducedMotion } from "./reduced-motion";

/**
 * The landing page's authored motion (GSAP + ScrollTrigger + SplitText).
 * Renders nothing; enhances server-rendered markup that is complete without it.
 *
 * Beats
 *  Hero: the headline line by line out of a mask, the
 *  supporting copy and actions; Kayo rises into the light and the journey card
 *  settles beside his phone, then plays a post's real trip on a loop (upload,
 *  caption written, approved, posted) with a pause control; it rests while
 *  the hero is off screen. Wide screens add a few pixels of pointer depth
 *  (Kayo one way, the card the other) and a gentle drift while scrolling away.
 *  Phones: the same order, and the Dynamic Island drops in.
 *  Sections: headings are static; panels settle a few pixels as they enter
 *  (never hidden). The four step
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
          const sub = document.querySelector(".ls-hero-sub");
          const actions = document.querySelector(".ls-hero-actions");
          const kayo = document.querySelector(".ls-kayo-figure");
          const card = document.querySelector(".ls-kayo-card");
          const copy = [sub, actions].filter(Boolean);

          const splitHeadline = () => {
            if (!h1) return null;
            // aria: the split keeps the heading's accessible name on the h1.
            const split = new SplitText(h1, { type: "lines", mask: "lines", linesClass: "oy-line" });
            return split;
          };

          // The journey card: one loop that plays the real trip of a post.
          // upload -> caption written -> approved -> scheduled and posted.
          // Transforms, opacity and the --f fill only, so the card never
          // resizes. Returns play/cleanup; nothing runs until play().
          const buildJourney = (cardEl: Element | null) => {
            const none = { play: () => {}, cleanup: () => {} };
            if (!cardEl) return none;
            const q = (name: string) => cardEl.querySelector<HTMLElement>(`[data-journey="${name}"]`);
            const body = q("body"), title = q("title"), meta = q("meta"), caption = q("caption"), tags = q("tags");
            const actions = q("actions"), approve = q("approve"), done = q("done"), doneText = q("done-text");
            const progress = q("progress"), toggle = q("toggle");
            const check = cardEl.querySelector<SVGPathElement>('[data-journey="check"]');
            const icon = cardEl.querySelector<SVGPathElement>('[data-journey="toggle-icon"]');
            const bars = gsap.utils.toArray<HTMLElement>(".ls-journey-rail span", cardEl);
            if (!body || !title || !meta || !caption || !tags || !actions || !approve || !done || !doneText || !progress || !check || bars.length !== 4) return none;

            const original = { title: title.textContent, meta: meta.textContent, doneText: doneText.textContent };
            const words = new SplitText(caption, { type: "words" });
            const loop = gsap.timeline({ paused: true, repeat: -1, repeatDelay: 0.5, defaults: { ease: "power2.out" } });
            // swap a label without moving anything: out, change, in
            const say = (el: HTMLElement, text: string, at: number) => {
              loop.to(el, { autoAlpha: 0, duration: 0.16, ease: "power1.in" }, at)
                .call(() => { el.textContent = text; }, undefined, at + 0.16)
                .to(el, { autoAlpha: 1, duration: 0.28 }, at + 0.17);
            };

            // 0.0  start clean: the video has just been added
            loop.call(() => { title.textContent = "Uploading your video"; meta.textContent = "Just now"; doneText.textContent = "Posts Thu 6:30 PM"; }, undefined, 0)
              .set(bars, { "--f": 0 }, 0)
              .set(progress, { scaleX: 0 }, 0)
              .set([words.words, tags, done], { autoAlpha: 0 }, 0)
              .set(actions, { autoAlpha: 0, y: 8 }, 0)
              .set(check, { strokeDashoffset: 1 }, 0)
              .fromTo(body, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.4 }, 0)
              // upload
              .to(progress, { scaleX: 1, duration: 1.3, ease: "power1.inOut" }, 0.3)
              .to(bars[0], { "--f": 1, duration: 1.3, ease: "power1.inOut" }, 0.3);
            // 1.8  Oyinca writes the caption, word by word, then the hashtags
            say(title, "Writing the caption", 1.8);
            say(meta, "Oyinca", 1.8);
            loop.to(words.words, { autoAlpha: 1, duration: 0.25, stagger: 0.08 }, 2.1)
              .to(bars[1], { "--f": 1, duration: 1.2, ease: "none" }, 2.1)
              .to(tags, { autoAlpha: 1, duration: 0.35 }, 3.2);
            // 3.8  it waits for the creator
            say(title, original.title || "Ready for your review", 3.8);
            say(meta, original.meta || "TikTok draft", 3.8);
            loop.to(actions, { autoAlpha: 1, y: 0, duration: 0.45 }, 3.95)
              .to(bars[2], { "--f": 0.5, duration: 0.5 }, 3.95)
              // 5.4  approve is pressed
              .to(approve, { scale: 0.94, duration: 0.12, ease: "power2.in" }, 5.4)
              .to(approve, { scale: 1, duration: 0.4, ease: "back.out(3)" }, 5.52)
              .to(bars[2], { "--f": 1, duration: 0.4 }, 5.45)
              .to(actions, { autoAlpha: 0, duration: 0.22 }, 5.9)
              .to(done, { autoAlpha: 1, duration: 0.3 }, 6.05)
              .to(check, { strokeDashoffset: 0, duration: 0.45, ease: "power2.inOut" }, 6.1);
            say(title, "Approved", 5.95);
            say(meta, "Scheduled", 5.95);
            // 7.6  the planned time arrives
            loop.to(bars[3], { "--f": 1, duration: 0.9, ease: "power1.inOut" }, 7.6);
            say(title, "Posted to TikTok", 8.2);
            say(meta, "Thu 6:30 PM", 8.2);
            say(doneText, "Live on TikTok", 8.2);
            // hold, then leave quietly before the loop starts again
            loop.to(body, { autoAlpha: 0, duration: 0.35, ease: "power1.in" }, 10.6);

            // Anything that moves for more than five seconds needs a pause.
            let userPaused = false, started = false, inView = true;
            const sync = () => { if (started && inView && !userPaused) loop.play(); else loop.pause(); };
            const onToggle = () => {
              userPaused = !userPaused;
              toggle?.setAttribute("aria-label", userPaused ? "Play the example" : "Pause the example");
              icon?.setAttribute("d", userPaused ? "M3.5 2v8l6.5-4z" : "M3 2h2v8H3zM7 2h2v8H7z");
              sync();
            };
            if (toggle) { toggle.hidden = false; toggle.addEventListener("click", onToggle); }
            // no work while the hero is off screen
            const watch = ScrollTrigger.create({ trigger: ".ls-hero", start: "top bottom", end: "bottom top", onToggle: (self) => { inView = self.isActive; sync(); } });

            return {
              play: () => { started = true; sync(); },
              cleanup: () => {
                watch.kill();
                loop.kill();
                words.revert();
                title.textContent = original.title; meta.textContent = original.meta; doneText.textContent = original.doneText;
                if (toggle) { toggle.removeEventListener("click", onToggle); toggle.hidden = true; toggle.setAttribute("aria-label", "Pause the example"); }
                icon?.setAttribute("d", "M3 2h2v8H3zM7 2h2v8H7z");
                gsap.set([body, title, meta, tags, actions, approve, done, progress, check, ...bars], { clearProps: "all" });
                bars.forEach((bar, i) => bar.style.setProperty("--f", i < 3 ? "1" : "0"));
              },
            };
          };

          // One entrance at every width: the message first, then Kayo rises
          // into the light, then the draft card settles beside his phone.
          const entrance = (wide: boolean) => {
            const split = splitHeadline();
            const tl = gsap.timeline({ defaults: { ease: "expo.out" } });
            tl.set([h1, ...copy, kayo, card], { autoAlpha: 1 });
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
            const journey = buildJourney(card);
            tl.call(() => journey.play());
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
            return () => { if (onMove) window.removeEventListener("pointermove", onMove); split?.revert(); journey.cleanup(); };
          });

          // ---- Phones ----
          mm.add("(max-width: 899px)", () => {
            const island = document.querySelector(".ls-island");
            const { tl, split } = entrance(false);
            if (island) tl.from(island, { y: -18, scale: 0.86, autoAlpha: 0, duration: 0.9, ease: "power3.out" }, 0.1);
            return () => split?.revert();
          });

          // ---- Sections, every width: rise once on entry ----
          // Section headings are never animated: they are always visible, for
          // readers, screen readers and crawlers alike. Panels settle a few
          // pixels as they enter but are never hidden (no opacity), so a page
          // that is never scrolled is still complete.
          const groups = [".ls-ledger > div", ".ls-steps li", "#control .ls-shot", ".ls-edit", ".ls-plan", ".ls-faq"];
          groups.forEach((sel) => {
            const els = gsap.utils.toArray<HTMLElement>(sel);
            if (!els.length) return;
            ScrollTrigger.batch(els, {
              start: "top 90%", once: true,
              onEnter: (batch) => gsap.from(batch, { y: 14, duration: 0.7, ease: "expo.out", stagger: 0.06, overwrite: "auto" }),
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
