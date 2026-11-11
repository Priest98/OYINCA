/**
 * Sorts what Oyinca really holds about a brand into the four groups the
 * Oyinca Brain page shows. Pure, so it can be tested. Every fact comes from
 * the owner's profile (GET /business-brain) or a stored memory entry
 * (GET /business-brain/memory); nothing is derived or guessed here.
 */
export interface BrainProfile {
  businessDescription?: string | null;
  targetAudience?: string | null;
  audienceAgeRange?: string | null;
  audienceLocation?: string | null;
  brandVoice?: string | null;
  brandPersonality?: string[];
  contentPillars?: string[];
  goals?: string[];
  avoidTopics?: string[];
  bannedPhrases?: string[];
}

export interface BrainMemory {
  id: string;
  type: string; // PREFERENCE | CORRECTION | PERFORMANCE_INSIGHT
  key: string;
  value: string;
  confidence: number;
}

export type BrainGroupId = 'brand' | 'audience' | 'content' | 'performance';

export interface BrainFact {
  /** Set when the fact is one stored memory entry the owner can remove. */
  memoryId?: string;
  label?: string;
  text: string;
  /** Where it came from, in plain words. */
  from: string;
  /** How sure Oyinca is, for learned facts only. */
  sure?: string;
}

export interface BrainGroup {
  id: BrainGroupId;
  title: string;
  about: string;
  facts: BrainFact[];
  /** Shown when the group is empty: what would fill it. */
  empty: string;
}

const TOLD = 'You told Oyinca';
/** Memory keys that describe how the content itself is made, not when or how well it did overall. */
const CONTENT_KEY = /^history_(caption|hook|hashtags|length|content_)/;

export function sureness(confidence: number): string {
  if (confidence >= 0.85) return 'Sure';
  if (confidence >= 0.65) return 'Fairly sure';
  return 'Early sign';
}

const clean = (value: string) => value.replace(/^On this TikTok account:\s*/i, '').trim();
const list = (items?: string[]) => (items || []).map((s) => s.trim()).filter(Boolean).join(', ');
const told = (label: string, text?: string | null): BrainFact[] => (text && text.trim() ? [{ label, text: text.trim(), from: TOLD }] : []);

export function groupBrain(profile: BrainProfile | null, memory: BrainMemory[]): BrainGroup[] {
  const p = profile || {};
  const rejected = memory.filter((m) => m.type === 'CORRECTION' && m.key.startsWith('rejected_generation'));
  const rewritten = memory.filter((m) => m.type === 'CORRECTION' && m.key.startsWith('approval_edit'));
  const otherCorrections = memory.filter((m) => m.type === 'CORRECTION' && !rejected.includes(m) && !rewritten.includes(m));
  const preferences = memory.filter((m) => m.type === 'PREFERENCE');
  const insights = memory.filter((m) => m.type === 'PERFORMANCE_INSIGHT');
  const learned = (m: BrainMemory, from: string): BrainFact => ({ memoryId: m.id, text: clean(m.value), from, sure: sureness(m.confidence) });

  const content: BrainFact[] = [
    ...preferences.map((m) => learned(m, 'From what you asked for')),
    // Many identical entries (one per draft) read better as one counted line.
    ...(rejected.length ? [{ text: `You turned down ${rejected.length} ${rejected.length === 1 ? 'draft' : 'drafts'}. Oyinca avoids repeating their approach.`, from: 'From your choices in Review' }] : []),
    ...(rewritten.length ? [{ text: `You rewrote ${rewritten.length} ${rewritten.length === 1 ? 'caption' : 'captions'} before approving. Oyinca follows your wording.`, from: 'From your edits' }] : []),
    ...otherCorrections.map((m) => learned(m, 'From your edits')),
    ...insights.filter((m) => CONTENT_KEY.test(m.key)).map((m) => learned(m, 'From your published videos')),
  ];

  return [
    {
      id: 'brand', title: 'Brand', about: 'How you want to sound',
      facts: [
        ...told('What you do', p.businessDescription),
        ...told('Voice', p.brandVoice),
        ...told('Personality', list(p.brandPersonality)),
        ...told('Topics', list(p.contentPillars)),
        ...told('Goals', list(p.goals)),
        ...told('Never mention', list(p.avoidTopics)),
        ...told('Words to avoid', list(p.bannedPhrases)),
      ],
      empty: 'Tell Oyinca what your business does and captions will fit it.',
    },
    {
      id: 'audience', title: 'Audience', about: 'Who you want to reach',
      facts: [
        ...told('Who', p.targetAudience),
        ...told('Age', p.audienceAgeRange),
        ...told('Where', p.audienceLocation),
      ],
      empty: 'Tell Oyinca who you want to reach. It does not work this out by itself yet.',
    },
    {
      id: 'content', title: 'Content', about: 'What Oyinca learned from your choices',
      facts: content,
      empty: 'Still learning. Oyinca picks this up when you edit, approve or turn down drafts.',
    },
    {
      id: 'performance', title: 'Performance', about: 'What your results show',
      facts: insights.filter((m) => !CONTENT_KEY.test(m.key)).map((m) => learned(m, 'From your published videos')),
      empty: 'Still learning. This fills in once your published videos have results.',
    },
  ];
}
