/**
 * Knowledge packs: the founder's per-agent RAG files. A pack has optional front matter
 * (agent_id, role, doctrine) and one "## n. [PRIMARY BIBLE|SUPPORTING] Title — Author" block per
 * book. Each block is kept whole as one passage (frameworks are never split), tagged with the
 * agent, its priority tier, the book title and the framework names it contains.
 */
import { AgentKey, AGENT_KEYS } from './growth-os.agents';

export const AGENT_IDS: Record<AgentKey, string> = {
  growth_manager: 'agent_01_cgo', market_intel: 'agent_02_market_intel', content_strategy: 'agent_03_content_strategy', content_ops: 'agent_04_content_ops',
  lead_gen: 'agent_05_lead_gen', outreach: 'agent_06_outreach', partnership: 'agent_07_partnerships', customer_success: 'agent_08_customer_success',
  analytics: 'agent_09_growth_analytics', product_intel: 'agent_10_product_intel',
};
const BY_ID = new Map(Object.entries(AGENT_IDS).map(([k, v]) => [v, k as AgentKey]));

export type Tier = 'primary_bible' | 'supporting';
export interface PackBook { title: string; author: string; tier: Tier; block: string; tags: string[] }
export interface Pack { agentKey: AgentKey; agentId: string; role: string | null; doctrine: string | null; books: PackBook[] }

const GENERIC = new Set(['core thesis', 'key frameworks', 'operational decision rules', 'core principles', 'decision-making frameworks', 'practical procedures', 'limitations & applicability', 'limitations and applicability', 'operational rules']);

/** Framework names are the bold terms in a block ("The Kernel of Good Strategy", "STEPPS Framework"). */
export function frameworkTags(block: string): string[] {
  const out: string[] = [];
  for (const m of block.matchAll(/\*\*([^*\n]{2,70}?)\*\*/g)) {
    const t = m[1].replace(/[:.]\s*$/, '').trim();
    if (t && !GENERIC.has(t.toLowerCase()) && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out.slice(0, 20);
}

const HEADING = /^##\s+(?:\d+\.\s*)?\[(PRIMARY BIBLE|PRIMARY|SUPPORTING)\]\s*(.+?)\s+[—–]\s+(.+?)\s*$/gim;

export function parsePack(text: string): Pack {
  const src = String(text ?? '').replace(/\r/g, '').replace(/​/g, '');
  const fm = /^\s*---\n([\s\S]*?)\n---/.exec(src)?.[1] ?? '';
  const field = (k: string) => { const m = new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(fm); return m ? m[1].trim().replace(/^["']|["']$/g, '') : null; };
  const rawId = field('agent_id');
  const agentKey = rawId ? (BY_ID.get(rawId) ?? ((AGENT_KEYS as readonly string[]).includes(rawId) ? (rawId as AgentKey) : null)) : null;
  if (!agentKey) throw new Error(rawId ? `Unknown agent_id "${rawId}". Use one of: ${Object.values(AGENT_IDS).join(', ')}.` : 'The pack needs front matter with an agent_id (for example agent_05_lead_gen).');
  const heads = [...src.matchAll(HEADING)];
  if (!heads.length) throw new Error('No book sections found. Each book starts with a line like "## 1. [PRIMARY BIBLE] Title — Author".');
  const books: PackBook[] = heads.map((h, i) => {
    const end = i + 1 < heads.length ? heads[i + 1].index! : src.length;
    let block = src.slice(h.index!, end).trim();
    // a trailing note about ingestion is not part of the book
    block = block.replace(/\n+(Suggested Ingestion Schema|To maximize retrieval accuracy)[\s\S]*$/i, '').trim();
    return { title: h[2].trim().slice(0, 200), author: h[3].trim().slice(0, 200), tier: h[1].toUpperCase().startsWith('PRIMARY') ? 'primary_bible' : 'supporting', block: block.slice(0, 6000), tags: frameworkTags(block) };
  });
  if (books.filter((b) => b.tier === 'primary_bible').length > 1) throw new Error('A pack can have only one PRIMARY BIBLE.');
  return { agentKey, agentId: AGENT_IDS[agentKey], role: field('role'), doctrine: field('doctrine'), books };
}

export const bookKey = (title: string) => `book-${title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80)}`;
