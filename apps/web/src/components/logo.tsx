import type React from "react";

interface LogoProps extends React.ComponentProps<"div"> {
  variant?: "full" | "monogram";
  size?: "sm" | "md" | "lg";
}

export function Monogram({ className = "h-8 w-8", ...props }: React.ComponentProps<"svg">) {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      {...props}
    >
      {/* The Latch (Oyinca): an open ring, Oyinca's work, and a terracotta
          dot sitting exactly in its gap. The dot is the creator: the loop
          only closes when you approve. Flat colour so it holds up in one
          colour, at 16px and in print; the gap is deliberate. Colours are
          the brand's slate, cream and terracotta (styles/tokens.css). */}
      <rect width="40" height="40" rx="11" fill="#2E3D37" />
      <path d="M31.05 16.83A11.5 11.5 0 1 1 24.31 9.34" stroke="#F1E4D0" strokeWidth="4.6" fill="none" />
      <circle cx="28.55" cy="12.3" r="3.7" fill="#C98552" />
    </svg>
  );
}

export function Logo({ className = "", variant = "full", size = "md", ...props }: LogoProps) {
  if (variant === "monogram") {
    // LogoProps extends ComponentProps<"div">, so `props` carries
    // div-typed event handlers (onCopy, etc.) that are not assignable to
    // an <svg>'s SVG-typed equivalents -- spreading them here was a real
    // type error (TS2322), not a cosmetic one. Every call site passes only
    // className, so the monogram variant forwards just that rather than
    // casting div handlers onto an element that cannot receive them.
    return <Monogram className={className || "h-8 w-8"} />;
  }

  return (
    <div className={`flex items-center space-x-2.5 select-none ${className}`} {...props}>
      <Monogram className="h-8 w-8 flex-shrink-0" />
      {/* No trailing dot here -- the latch dot already lives inside the
          Monogram tile itself, so a second loose dot next to the wordmark
          would just be visual noise duplicating the same idea. */}
      <span className="font-extrabold tracking-[0.2em] uppercase font-sans text-xl" style={{ color: 'var(--text-primary)' }}>
        Oyinca
      </span>
    </div>
  );
}
