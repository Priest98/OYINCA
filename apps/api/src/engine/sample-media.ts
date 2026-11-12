/**
 * The welcome screen offers a short AI-made sample clip so a new person can
 * see Oyinca write a caption before they have a video of their own. It goes
 * through the real pipeline and becomes a normal draft, so approval must
 * refuse it: it is not their footage and carries no AI label.
 */
export const SAMPLE_CLIP_FILENAME = 'oyinca-sample.mp4';
export const SAMPLE_CLIP_MESSAGE = 'This is the sample clip, so it can’t be posted. Upload your own video to post.';

export const isSampleClip = (filename: string | null | undefined) => (filename || '').trim().toLowerCase() === SAMPLE_CLIP_FILENAME;
