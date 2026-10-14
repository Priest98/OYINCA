"use client";

import React from "react";

interface GlassmorphicToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel?: string;
}

/**
 * A conventional switch. The button itself is the 44px touch target and is
 * transparent; the visible 44×24 track sits inside it. Previously the track
 * was the button, so the 44px touch-target minimum stretched it into a
 * near-circle. The public API is unchanged for callers.
 */
export default function GlassmorphicToggle({
  checked,
  onChange,
  ariaLabel = "Toggle Oyinca",
}: GlassmorphicToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className="touch-target shrink-0 cursor-pointer select-none rounded-[var(--radius-md)]"
    >
      <span
        aria-hidden="true"
        className="relative inline-block h-6 w-11 rounded-full border transition-colors duration-200 motion-reduce:transition-none"
        style={{
          backgroundColor: checked ? "var(--accent-success)" : "var(--surface-recessed)",
          borderColor: checked ? "var(--accent-success)" : "var(--border-interactive)",
        }}
      >
        <span
          className="absolute top-1/2 left-0.5 h-5 w-5 rounded-full transition-transform duration-200 motion-reduce:transition-none"
          style={{
            transform: `translate(${checked ? "20px" : "0px"}, -50%)`,
            backgroundColor: "var(--bg-surface-raised)",
            boxShadow: "0 1px 2px rgba(10, 25, 49, 0.25)",
          }}
        />
      </span>
    </button>
  );
}
