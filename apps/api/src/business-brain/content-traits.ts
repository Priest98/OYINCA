/**
 * Content traits: observable things about what is IN a video, recorded once
 * per upload so the Brain can learn which kinds of content work for each
 * creator (not only which captions, times and hashtags).
 *
 * The traits come from the research Oyinca builds on, limited to what a
 * creator can actually change and what a model can see:
 * - opening: how the video starts (hook and curiosity: Iron Light Labs;
 *   Saad's "break a belief");
 * - format and angle: talking head vs demonstration vs story, and whether it
 *   teaches, entertains or moves people (Saad's value / entertainment /
 *   emotion; "document, don't preach");
 * - onScreenText, framing, speaksToCamera: the content features most linked
 *   to virality in Ling et al. (on-screen text, close/medium shots, second
 *   person);
 * - invitesResponse: participation (2025 consumer-behaviour review).
 *
 * Deliberately NOT recorded: follower count (not changeable), a "virality
 * score" (no representative data), and timing rules such as "15 seconds"
 * (tested from each creator's results instead).
 */
export const FORMATS = ['talking_head', 'demonstration', 'tutorial', 'behind_the_scenes', 'product_showcase', 'story', 'other'] as const;
export const ANGLES = ['value', 'entertainment', 'emotion', 'promotion'] as const;
export const OPENINGS = ['question', 'bold_claim', 'demonstration', 'story', 'slow_intro', 'other'] as const;
export const FRAMINGS = ['close', 'medium', 'wide'] as const;

export type ContentFormat = (typeof FORMATS)[number];
export type ContentAngle = (typeof ANGLES)[number];
export type ContentOpening = (typeof OPENINGS)[number];
export type ContentFraming = (typeof FRAMINGS)[number];

export type ContentTraits = {
  format: ContentFormat | null;
  angle: ContentAngle | null;
  opening: ContentOpening | null;
  onScreenText: boolean | null;
  framing: ContentFraming | null;
  speaksToCamera: boolean | null;
  invitesResponse: boolean | null;
};

export const TRAIT_LABELS = {
  format: { talking_head: 'Talking to camera', demonstration: 'Demonstration', tutorial: 'Tutorial / how-to', behind_the_scenes: 'Behind the scenes', product_showcase: 'Product showcase', story: 'Story / experience', other: 'Other format' },
  angle: { value: 'Teaches something', entertainment: 'Entertains', emotion: 'Personal / emotional', promotion: 'Promotes a product or offer' },
  opening: { question: 'Opens with a question', bold_claim: 'Opens with a bold claim', demonstration: 'Opens by showing it', story: 'Opens with a story', slow_intro: 'Slow introduction', other: 'Other opening' },
  framing: { close: 'Close-up', medium: 'Medium shot', wide: 'Wide shot' },
} as const;

/** The instruction appended to the video description prompt; same call, no extra AI cost. */
export const TRAITS_INSTRUCTION =
  'After the description, on its own final line, write TRAITS: followed by one JSON object with exactly these keys, judged only from what you saw and heard: ' +
  `"format" (one of ${FORMATS.join(', ')}), ` +
  `"angle" (one of ${ANGLES.join(', ')}: value = teaches or informs, entertainment = mainly fun, emotion = personal experience or feeling, promotion = sells a product or offer), ` +
  `"opening" (how the first 3 seconds start, one of ${OPENINGS.join(', ')}), ` +
  '"onScreenText" (true if text is overlaid on the video, else false), ' +
  `"framing" (main shot, one of ${FRAMINGS.join(', ')}), ` +
  '"speaksToCamera" (true if a person addresses the viewer directly), ' +
  '"invitesResponse" (true if the video asks viewers to comment, answer, share or take part). ' +
  'Use null for anything you cannot tell.';

const pick = <T extends string>(allowed: readonly T[], v: unknown): T | null =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v.trim().toLowerCase()) ? (v.trim().toLowerCase() as T) : null;
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : v === 'true' ? true : v === 'false' ? false : null);

/** Validates untrusted model output into ContentTraits; null when nothing usable. */
export function normalizeTraits(raw: unknown): ContentTraits | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const traits: ContentTraits = {
    format: pick(FORMATS, r.format),
    angle: pick(ANGLES, r.angle),
    opening: pick(OPENINGS, r.opening),
    onScreenText: bool(r.onScreenText),
    framing: pick(FRAMINGS, r.framing),
    speaksToCamera: bool(r.speaksToCamera),
    invitesResponse: bool(r.invitesResponse),
  };
  return Object.values(traits).some((v) => v !== null) ? traits : null;
}

/**
 * Splits the vision answer into the plain description (what captions are
 * written from) and the traits. The description never contains the JSON,
 * whether or not the model followed the format.
 */
export function splitDescriptionAndTraits(text: string): { description: string; traits: ContentTraits | null } {
  const raw = (text || '').trim();
  const marker = raw.search(/\n?\s*\**TRAITS\**\s*:/i);
  let description = raw;
  let jsonPart = '';
  if (marker >= 0) {
    description = raw.slice(0, marker).trim();
    jsonPart = raw.slice(marker).replace(/^\s*\**TRAITS\**\s*:/i, '');
  } else {
    // No marker: accept a trailing JSON object (optionally fenced) and strip it.
    const m = raw.match(/```(?:json)?\s*(\{[\s\S]*\})\s*```\s*$|(\{[^{}]*"format"[\s\S]*\})\s*$/i);
    if (m) {
      jsonPart = m[1] || m[2] || '';
      description = raw.slice(0, m.index).trim();
    }
  }
  let traits: ContentTraits | null = null;
  const objectText = jsonPart.match(/\{[\s\S]*\}/)?.[0];
  if (objectText) {
    try { traits = normalizeTraits(JSON.parse(objectText)); } catch { traits = null; }
  }
  return { description: description.replace(/```(?:json)?\s*$/i, '').trim(), traits };
}

/** Grouping keys used by the learning (one factor per trait). */
export const TRAIT_FACTORS: { key: string; label: string; of: (t: ContentTraits) => { key: string; label: string } | null; order: string[] }[] = [
  { key: 'format', label: 'Video format', order: [...FORMATS], of: (t) => (t.format ? { key: t.format, label: TRAIT_LABELS.format[t.format] } : null) },
  { key: 'angle', label: 'Content angle', order: [...ANGLES], of: (t) => (t.angle ? { key: t.angle, label: TRAIT_LABELS.angle[t.angle] } : null) },
  { key: 'opening', label: 'How the video opens', order: [...OPENINGS], of: (t) => (t.opening ? { key: t.opening, label: TRAIT_LABELS.opening[t.opening] } : null) },
  { key: 'onScreenText', label: 'On-screen text', order: ['yes', 'no'], of: (t) => (t.onScreenText === null ? null : t.onScreenText ? { key: 'yes', label: 'With on-screen text' } : { key: 'no', label: 'No on-screen text' }) },
  { key: 'framing', label: 'Framing', order: [...FRAMINGS], of: (t) => (t.framing ? { key: t.framing, label: TRAIT_LABELS.framing[t.framing] } : null) },
  { key: 'speaksToCamera', label: 'Talking to the viewer', order: ['yes', 'no'], of: (t) => (t.speaksToCamera === null ? null : t.speaksToCamera ? { key: 'yes', label: 'Talks to the viewer' } : { key: 'no', label: 'Doesn’t talk to the viewer' }) },
  { key: 'invitesResponse', label: 'Asks viewers to respond', order: ['yes', 'no'], of: (t) => (t.invitesResponse === null ? null : t.invitesResponse ? { key: 'yes', label: 'Asks viewers to respond' } : { key: 'no', label: 'Doesn’t ask for a response' }) },
];
