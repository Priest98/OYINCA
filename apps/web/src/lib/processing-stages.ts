/**
 * The upload-to-draft pipeline as the creator sees it. Every stage here is
 * confirmed by the server, either a live engine event or the asset's stored
 * processingStage; nothing is advanced on a timer and there is no invented
 * percentage. Event names come from EngineService.processMediaAsset:
 *   ANALYSIS_STARTED                      → understanding the content
 *   (processingStage GENERATING, poll)    → writing the caption
 *   CAPTION_GENERATED / HASHTAGS_GENERATED
 *   / BEST_TIME_DETERMINED                → caption written; preparing the post
 *   APPROVAL_QUEUED / AUTO_SCHEDULED      → done
 */
export type ProcessingStage = 'queued' | 'understanding' | 'caption' | 'preparing' | 'done';

const ORDER: ProcessingStage[] = ['queued', 'understanding', 'caption', 'preparing', 'done'];

export const PROCESSING_STEPS: { stage: Exclude<ProcessingStage, 'done'>; label: string }[] = [
  { stage: 'queued', label: 'Processing media' },
  { stage: 'understanding', label: 'Understanding the content' },
  { stage: 'caption', label: 'Writing the caption' },
  { stage: 'preparing', label: 'Preparing the post' },
];

const EVENT_STAGE: Record<string, ProcessingStage> = {
  ANALYSIS_STARTED: 'understanding',
  CAPTION_GENERATED: 'preparing',
  HASHTAGS_GENERATED: 'preparing',
  BEST_TIME_DETERMINED: 'preparing',
  APPROVAL_QUEUED: 'done',
  AUTO_SCHEDULED: 'done',
};

/** The stage a live engine event confirms, or null if it isn't a pipeline event. */
export function stageFromEvent(type: string): ProcessingStage | null {
  return EVENT_STAGE[type] ?? null;
}

/** The stage stored on the asset (the poll), for when live events were missed. */
export function stageFromAsset(asset: { status?: string; processingStage?: string | null }): ProcessingStage {
  if (asset.status && ['READY', 'SCHEDULED', 'PUBLISHED'].includes(asset.status)) return 'done';
  switch (asset.processingStage) {
    case 'ANALYZING': return 'understanding';
    case 'GENERATING': return 'caption';
    case 'PREPARING_POST': return 'preparing';
    default: return 'queued';
  }
}

/**
 * Stages only move forward: an event and a poll can arrive out of order, and
 * a slower source must not make a finished step look unfinished again. A
 * retry resets the stage explicitly instead.
 */
export function laterStage(current: ProcessingStage, next: ProcessingStage): ProcessingStage {
  return ORDER.indexOf(next) > ORDER.indexOf(current) ? next : current;
}

export type StepState = 'done' | 'current' | 'upcoming';

/** Each visible step's state for a stage. */
export function stepStates(stage: ProcessingStage): StepState[] {
  const at = ORDER.indexOf(stage);
  return PROCESSING_STEPS.map((_, i) => (i < at ? 'done' : i === at ? 'current' : 'upcoming'));
}

/** The one-line label for the current step, e.g. on a media library card. */
export function currentStepLabel(stage: ProcessingStage): string {
  return PROCESSING_STEPS.find((s) => s.stage === stage)?.label ?? 'Ready';
}
