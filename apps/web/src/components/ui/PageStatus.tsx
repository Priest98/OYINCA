import SectionHeader from './SectionHeader';
import RetryPanel from './RetryPanel';

/**
 * A page's loading or load-error state, drawn with the page's own header so
 * the screen doesn't jump between a bare heading and the real layout.
 */
export default function PageStatus({
  title,
  subtitle,
  error,
  onRetry,
  retryLabel,
  className = 'space-y-6 max-w-6xl mx-auto',
}: {
  title: string;
  subtitle?: React.ReactNode;
  error?: string | null;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}) {
  return (
    <div className={className} aria-busy={!error}>
      <SectionHeader title={title} subtitle={subtitle} />
      {error && onRetry ? (
        <RetryPanel message={error} onRetry={onRetry} label={retryLabel} />
      ) : (
        <div role="status" className="space-y-4">
          <span className="sr-only">Loading…</span>
          <div className="skeleton h-28" />
          <div className="skeleton h-56" />
        </div>
      )}
    </div>
  );
}
