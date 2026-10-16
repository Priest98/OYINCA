/**
 * Motion tokens for Framer Motion, mirroring the CSS tokens in app/globals.css
 * (--duration-*, --ease-*, --stagger). Use these instead of ad-hoc numbers so
 * product motion stays consistent. Reduced motion: Framer Motion respects the
 * user's setting when <MotionConfig reducedMotion="user"> wraps the app, and
 * these variants only animate opacity and small transforms.
 */
export const duration = { fast: 0.12, base: 0.2, slow: 0.36, page: 0.28, promo: 0.7, exit: 0.16 } as const;
export const ease = {
  premium: [0.16, 1, 0.3, 1],
  standard: [0.4, 0, 0.2, 1],
  exit: [0.4, 0, 1, 1],
} as const;
export const stagger = 0.06;

/** A page's sections entering together, a short stagger apart. */
export const pageContainer = {
  hidden: { opacity: 1 },
  show: { opacity: 1, transition: { staggerChildren: stagger } },
};
export const pageItem = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: { duration: duration.page, ease: ease.premium } },
};

/**
 * Sheet curve: iOS's expand/collapse curve, used for the Dynamic Island,
 * drawers and anything that opens from a point. Mirrors --ease-sheet.
 */
export const sheet = [0.32, 0.72, 0, 1] as const;

/** Snappy springs for spatial continuity (active nav pill, reordering). Low bounce by design. */
export const spring = {
  snappy: { type: 'spring', stiffness: 520, damping: 42, mass: 0.9 },
  gentle: { type: 'spring', stiffness: 300, damping: 34 },
} as const;

/** Route change inside the dashboard: content settles in place, no exit wait. */
export const routeEnter = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0, transition: { duration: duration.page, ease: ease.premium } },
};

/**
 * A list item that leaves because the user acted on it (approved, rejected,
 * dismissed). Present at first paint (use initial={false} on AnimatePresence);
 * the exit only runs after the action, and siblings close the gap via layout.
 */
export const listItemExit = {
  exit: { opacity: 0, x: 28, transition: { duration: duration.base, ease: ease.exit } },
};

/** Banners and inline notices appearing in response to an action. */
export const notice = {
  initial: { opacity: 0, y: -6 },
  animate: { opacity: 1, y: 0, transition: { duration: duration.base, ease: ease.premium } },
  exit: { opacity: 0, y: -4, transition: { duration: duration.exit, ease: ease.exit } },
};

/**
 * Landing (GSAP) equivalents. GSAP eases chosen to match the tokens above:
 * premium [0.16,1,0.3,1] ≈ "expo.out", standard ≈ "power2.inOut", exit ≈ "power2.in".
 */
export const gsapEase = { premium: 'expo.out', standard: 'power2.inOut', exit: 'power2.in', sheet: 'power3.out' } as const;
