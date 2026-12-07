import React from 'react';
import '@/styles/kayo.css';
import KayoArt from '@/components/kayo/KayoArt';
import type { KayoMood } from '@/lib/kayo-mood';

/**
 * Kayo, Oyinca's guide: the fluffy creature drawn in KayoArt. Three pieces:
 *  - KayoAvatar: its face with a mood. The mood changes the expression and
 *    adds one small CSS move (styles/kayo.css).
 *  - KayoSays: the avatar beside one short line. The line carries the
 *    meaning; the drawing is decorative.
 *  - KayoFigure: the whole creature, for the setup page.
 */
export function KayoAvatar({ size = 44, mood = 'idle', className = '' }: { size?: number; mood?: KayoMood; className?: string }) {
  return <KayoArt crop="face" pose={mood} width={size} height={size} data-kayo-mood={mood} className={`kayo-avatar ${className}`} />;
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
      <KayoArt crop="face" width={size} height={size} className="kayo-says-avatar" style={{ width: size, height: size }} />
      <p className="kayo-says-line" aria-live={live ? 'polite' : undefined}>
        <span className="sr-only">Kayo says: </span>
        {children}
      </p>
    </div>
  );
}

export function KayoFigure({ className = '' }: { className?: string }) {
  return <KayoArt pose="welcome" className={`kayo-figure ${className}`} />;
}
