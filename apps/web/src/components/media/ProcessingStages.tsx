import { Check } from 'lucide-react';
import { PROCESSING_STEPS, currentStepLabel, stepStates, type ProcessingStage } from '@/lib/processing-stages';

/**
 * What Oyinca is doing with one upload, step by step. A step is ticked only
 * when the server confirms it (see lib/processing-stages.ts), so the list
 * never runs ahead of the real pipeline. The current step carries a quiet
 * pulse; reduced-motion users get the same states without movement.
 */
export default function ProcessingStages({
  stage,
  outcome,
}: {
  stage: ProcessingStage;
  /** Where the finished draft went, for the final line. */
  outcome?: 'approval' | 'scheduled';
}) {
  const states = stepStates(stage);
  const done = stage === 'done';
  return (
    <div className="oy-steps mt-2">
      {/* Announce the step in progress, not every repaint of the list. */}
      <p className="sr-only" aria-live="polite">
        {done ? (outcome === 'scheduled' ? 'Post scheduled.' : 'Draft ready for review.') : `${currentStepLabel(stage)}…`}
      </p>
      <ol className="space-y-1" aria-hidden="true">
        {PROCESSING_STEPS.map((step, i) => (
          <li key={step.stage} className="oy-step" data-state={states[i]}>
            <span className="oy-step-mark">
              {states[i] === 'done' && <Check className="oy-stage-tick h-2.5 w-2.5" strokeWidth={3} />}
            </span>
            <span className="oy-step-label">
              {step.label}
              {states[i] === 'current' && '…'}
            </span>
          </li>
        ))}
        {done && (
          <li className="oy-step" data-state="done">
            <span className="oy-step-mark"><Check className="oy-stage-tick h-2.5 w-2.5" strokeWidth={3} /></span>
            <span className="oy-step-label font-semibold" style={{ color: 'var(--text-primary)' }}>
              {outcome === 'scheduled' ? 'Scheduled' : 'Ready for review'}
            </span>
          </li>
        )}
      </ol>
    </div>
  );
}
