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
