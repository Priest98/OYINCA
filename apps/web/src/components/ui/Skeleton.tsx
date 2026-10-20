import React from "react";

interface SkeletonProps {
  className?: string;
  style?: React.CSSProperties;
}

/** Design System v2 loading primitive -- shimmering placeholder block. */
export function Skeleton({ className = "", style }: SkeletonProps) {
  return <div aria-hidden="true" className={`skeleton ${className}`} style={style} />;
}

/** A row of skeleton cards, sized like the app's standard grid tiles. */
export function SkeletonCardGrid({ count = 6 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
      {Array.from({ length: count }).map((_, i) => (
        <Skeleton key={i} className="aspect-square w-full" />
      ))}
    </div>
  );
}

/** A stack of skeleton list rows, sized like the app's standard list items. */
export function SkeletonListRows({ count = 4 }: { count?: number }) {
  return (
    <div className="space-y-2.5">
      {Array.from({ length: count }).map((_, i) => (
        <Skeleton key={i} className="h-16 w-full" />
      ))}
    </div>
  );
}

/** Announces loading to screen readers once, around purely visual placeholders. */
export function LoadingStatus({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div role="status" aria-busy="true" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

/** Placeholder review cards, laid out like the real ones: header, thumbnail, caption, actions. */
export function SkeletonPostCards({ count = 2 }: { count?: number }) {
  return (
    <div className="space-y-4">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="exec-card p-4 sm:p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Skeleton className="h-7 w-20 rounded-full" />
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-11 w-20 ml-auto" />
          </div>
          <Skeleton className="w-[72px] h-32" />
          <div className="space-y-2">
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-4/5" />
            <Skeleton className="h-3.5 w-1/3" />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Skeleton className="h-11 w-24" />
            <Skeleton className="h-11 w-28" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Seven day columns, matching the calendar's week grid. */
export function SkeletonWeek() {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-3">
      {Array.from({ length: 7 }).map((_, i) => (
        <div key={i} className="exec-card p-3 space-y-2.5">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-20 w-full" />
          {i % 3 === 0 && <Skeleton className="h-20 w-full" />}
        </div>
      ))}
    </div>
  );
}
