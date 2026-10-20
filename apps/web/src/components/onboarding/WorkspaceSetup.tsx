'use client';

import { Check, RotateCcw } from 'lucide-react';
import Button from '@/components/ui/Button';

export type SetupTaskState = 'upcoming' | 'current' | 'done' | 'failed';
export interface SetupTask { id: string; label: string; state: SetupTaskState }

/**
 * The moment between activating an account and the first screen. Purely
 * presentational: every task's state comes from the caller, which sets it
 * from a real request (verify-email, then loading the workspace). Nothing
 * here advances on a timer. A failed task shows a retry, never an endless
 * animation. Deliberately minimal: the mark, one heading, the tasks.
 * Uses the entrance mark and step styles in globals.css.
 */
export default function WorkspaceSetup({
  tasks,
  error,
  onRetry,
  onContinue,
}: {
  tasks: SetupTask[];
  error?: string | null;
  onRetry?: () => void;
  onContinue?: () => void;
}) {
  const allDone = tasks.every((t) => t.state === 'done');
  const current = tasks.find((t) => t.state === 'current');
  const heading = allDone ? 'You’re all set' : error ? 'Almost there' : 'Setting things up';
  const announcement = error || (allDone ? 'You’re all set.' : current ? `${current.label}…` : '');

  return (
    <div className="oy-setup" aria-busy={!allDone && !error}>
      <svg viewBox="0 0 40 40" className="oy-entrance-mark" aria-hidden="true">
        <rect className="oy-entrance-tile" width="40" height="40" rx="11" fill="#2E3D37" />
        <path className="oy-entrance-ring" d="M31.05 16.83A11.5 11.5 0 1 1 24.31 9.34" pathLength={1} stroke="#F1E4D0" strokeWidth="4.6" fill="none" />
        <circle className="oy-entrance-dot" cx="28.55" cy="12.3" r="3.7" fill="#C98552" />
      </svg>

      <h1 className="oy-setup-title">{heading}</h1>

      <ol className="oy-setup-tasks" aria-hidden="true">
        {tasks.map((task) => (
          <li key={task.id} className="oy-step" data-state={task.state}>
            <span className="oy-step-mark">
              {task.state === 'done' && <Check className="oy-stage-tick h-2.5 w-2.5" strokeWidth={3} />}
              {task.state === 'failed' && <span aria-hidden="true">!</span>}
            </span>
            <span className="oy-step-label">{task.label}</span>
          </li>
        ))}
      </ol>

      {/* One announcement per change, not every repaint. */}
      <p className="sr-only" role={error ? 'alert' : 'status'} aria-live="polite">{announcement}</p>

      {error && (
        <div className="oy-setup-error">
          <p>{error}</p>
          <div className="flex flex-wrap justify-center gap-2">
            {onRetry && <Button type="button" variant="primary" onClick={onRetry} icon={<RotateCcw className="h-4 w-4" />}>Try again</Button>}
            {onContinue && <Button type="button" variant="ghost" onClick={onContinue}>Continue</Button>}
          </div>
        </div>
      )}
    </div>
  );
}
