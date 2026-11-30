'use client';

import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { describeTrend, sparkGeometry } from '@/lib/results-motion';
import { ease } from '@/lib/motion';

/**
 * A small trend line that draws itself in, ending in a dot that gives a short
 * pulse. It plots real values only (oldest first); with fewer than two there
 * is no trend, so nothing is drawn. Colour is paired with the numbers the
 * parent shows as text, and the line has a text description for screen
 * readers. Under "reduce motion" it appears fully drawn with no pulse.
 */
export function Sparkline({ values, width = 96, height = 32, pulse = false, strokeWidth = 2, className }: {
  values: number[];
  width?: number;
  height?: number;
  /** A short pulse on the latest point (three beats, then still). */
  pulse?: boolean;
  strokeWidth?: number;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const { d, last, rising } = sparkGeometry(values, width, height, strokeWidth + 2);
  if (values.length < 2 || !d || !last) return null;
  const tone = rising ? 'var(--accent-success)' : 'var(--accent-secondary)';
  return (
    <svg
      className={className}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      role="img"
      aria-label={describeTrend(values)}
      style={{ overflow: 'visible', display: 'block' }}
    >
      <motion.path
        d={d}
        fill="none"
        stroke={tone}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={reduce ? false : { pathLength: 0, opacity: 0.4 }}
        animate={{ pathLength: 1, opacity: 1 }}
        transition={{ duration: 0.9, ease: ease.premium }}
      />
      {pulse && !reduce && (
        <motion.circle
          cx={last.x}
          cy={last.y}
          r={strokeWidth + 2}
          fill="none"
          stroke={tone}
          strokeWidth={1.5}
          initial={{ opacity: 0, scale: 1 }}
          animate={{ opacity: [0, 0.6, 0], scale: [1, 2.4, 2.4] }}
          transition={{ delay: 0.9, duration: 1.4, repeat: 2, ease: 'easeOut' }}
          style={{ transformOrigin: `${last.x}px ${last.y}px`, transformBox: 'fill-box' }}
        />
      )}
      <motion.circle
        cx={last.x}
        cy={last.y}
        r={strokeWidth + 0.5}
        fill={tone}
        initial={reduce ? false : { opacity: 0, scale: 0.4 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ delay: reduce ? 0 : 0.8, duration: 0.25, ease: ease.premium }}
        style={{ transformOrigin: `${last.x}px ${last.y}px`, transformBox: 'fill-box' }}
      />
    </svg>
  );
}
