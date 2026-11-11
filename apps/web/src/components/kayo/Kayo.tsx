import React from 'react';
import '@/styles/kayo.css';
import type { KayoMood } from '@/lib/kayo-mood';

/**
 * Kayo, Oyinca's guide. Three pieces:
 *  - KayoAvatar: his head and shoulders with a mood. The one place Kayo's
 *    motion lives: today the mood drives small CSS moves on the image
 *    (styles/kayo.css); a Rive character can replace the <img> here later
 *    without touching the screens that show him.
 *  - KayoSays: his avatar beside one short line. The line carries the
 *    meaning; the image is decorative, so the UI reads the same if it
 *    fails to load.
 *  - KayoFigure: the full render, for the setup page.
 * Assets: /kayo/kayo-avatar.webp (192px head and shoulders) and
 * /kayo/kayo-hero-crop.webp (head to mid-thigh). Both come from the
 * approved render; replace in place when new expressions exist.
 */
export function KayoAvatar({ size = 44, mood = 'idle', className = '' }: { size?: number; mood?: KayoMood; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- small static decorative render
    <img src="/kayo/kayo-avatar.webp" alt="" aria-hidden="true" width={size} height={size} data-kayo-mood={mood} className={className} />
  );
}

export function KayoSays({ children, size = 44, live = false, className = '' }: {
  children: React.ReactNode;
  size?: number;
  /** Announce changes to screen readers (for lines that update as the user moves through steps). */
  live?: boolean;
  className?: string;
}) {
  return (
    <div className={`kayo-says ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- small static decorative render */}
      <img src="/kayo/kayo-avatar.webp" alt="" aria-hidden="true" width={size} height={size} className="kayo-says-avatar" style={{ width: size, height: size }} />
      <p className="kayo-says-line" aria-live={live ? 'polite' : undefined}>
        <span className="sr-only">Kayo says: </span>
        {children}
      </p>
    </div>
  );
}

export function KayoFigure({ className = '' }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- static transparent render, sized by CSS
    <img
      src="/kayo/kayo-hero-crop.webp"
      alt=""
      aria-hidden="true"
      width={496}
      height={1112}
      className={`kayo-figure ${className}`}
      decoding="async"
    />
  );
}
