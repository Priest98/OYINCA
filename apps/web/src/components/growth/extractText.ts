/**
 * Reads text out of a document in the admin's browser, so large files never hit the API's request
 * limit. PDF uses pdf.js (loaded on demand); EPUB is unzipped with fflate. DRM-protected EPUBs are
 * refused: Oyinca never bypasses copy protection.
 */
import { unzipSync, strFromU8 } from 'fflate';

const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build';
const MAX_BYTES = 40 * 1024 * 1024;
const PART = 80_000;

export interface Extracted { text: string; format: 'txt' | 'md' | 'pdf' | 'epub'; note: string }

export async function extractFile(file: File): Promise<Extracted> {
  if (file.size > MAX_BYTES) throw new Error('That file is over 40 MB. Split it or paste the chapters you need.');
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf') || file.type === 'application/pdf') return extractPdf(file);
  if (name.endsWith('.epub') || file.type === 'application/epub+zip') return extractEpub(file);
  if (/\.(txt|md|markdown)$/.test(name) || file.type.startsWith('text/')) return { text: await file.text(), format: name.endsWith('.txt') ? 'txt' : 'md', note: '' };
  throw new Error('Use a PDF, EPUB, TXT or Markdown file.');
}

/** Splits text into parts the API accepts, breaking on paragraph boundaries. */
export function splitParts(text: string): string[] {
  const out: string[] = []; let buf = '';
  for (const para of text.split(/\n{2,}/)) {
    if (buf.length + para.length + 2 > PART && buf) { out.push(buf); buf = ''; }
    if (para.length > PART) { for (let i = 0; i < para.length; i += PART) out.push(para.slice(i, i + PART)); continue; }
    buf += (buf ? '\n\n' : '') + para;
  }
  if (buf) out.push(buf);
  return out.slice(0, 60);
}

type PdfPage = { getTextContent: () => Promise<{ items: unknown[] }> };
type PdfDoc = { numPages: number; getPage: (n: number) => Promise<PdfPage> };
type PdfLib = { getDocument: (src: { data: ArrayBuffer }) => { promise: Promise<PdfDoc> }; GlobalWorkerOptions: { workerSrc: string } };
let pdfLib: Promise<PdfLib> | null = null;
function loadPdfJs(): Promise<PdfLib> {
  if (pdfLib) return pdfLib;
  pdfLib = new Promise<PdfLib>((resolve, reject) => {
    const w = window as unknown as { __oyincaPdf?: PdfLib };
    if (w.__oyincaPdf) { resolve(w.__oyincaPdf); return; }
    const timer = window.setTimeout(() => { pdfLib = null; reject(new Error('The PDF reader did not load. Check your connection, or paste the text instead.')); }, 20_000);
    window.addEventListener('oyinca-pdf-ready', () => { window.clearTimeout(timer); resolve(w.__oyincaPdf!); }, { once: true });
    const s = document.createElement('script');
    s.type = 'module';
    s.textContent = `import * as p from '${PDFJS}/pdf.min.mjs'; p.GlobalWorkerOptions.workerSrc = '${PDFJS}/pdf.worker.min.mjs'; window.__oyincaPdf = p; window.dispatchEvent(new Event('oyinca-pdf-ready'));`;
    document.head.appendChild(s);
  });
  return pdfLib;
}

async function extractPdf(file: File): Promise<Extracted> {
  const lib = await loadPdfJs();
  const doc = await lib.getDocument({ data: await file.arrayBuffer() }).promise;
  const pages: string[] = []; let empty = 0;
  for (let i = 1; i <= Math.min(doc.numPages, 1500); i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    let line = ''; const lines: string[] = [];
    for (const item of content.items as { str?: string; hasEOL?: boolean }[]) {
      line += item.str ?? '';
      if (item.hasEOL) { lines.push(line); line = ''; } else line += ' ';
    }
    if (line.trim()) lines.push(line);
    const text = lines.join('\n').replace(/[ \t]+/g, ' ').trim();
    if (!text) empty++;
    pages.push(text);
  }
  const note = empty > doc.numPages / 2 ? `${empty} of ${doc.numPages} pages had no text layer (scanned pages are not read).` : '';
  return { text: pages.join('\n\n'), format: 'pdf', note };
}

async function extractEpub(file: File): Promise<Extracted> {
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
  const read = (p: string) => (files[p] ? strFromU8(files[p]) : '');
  if (files['META-INF/rights.xml']) throw new Error('This EPUB is DRM-protected. Oyinca does not bypass copy protection.');
  const enc = read('META-INF/encryption.xml');
  if (enc) {
    // Font obfuscation is common and harmless; encrypted chapters mean DRM.
    const refs = [...enc.matchAll(/URI="([^"]+)"/g)].map((m) => m[1]);
    if (refs.some((u) => !/\.(otf|ttf|woff2?)$/i.test(u))) throw new Error('This EPUB is DRM-protected. Oyinca does not bypass copy protection.');
  }
  const container = read('META-INF/container.xml');
  const opfPath = /full-path="([^"]+)"/.exec(container)?.[1];
  if (!opfPath) throw new Error('That EPUB could not be read.');
  const base = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const opf = new DOMParser().parseFromString(read(opfPath), 'application/xml');
  const manifest = new Map<string, string>();
  opf.querySelectorAll('manifest > item').forEach((i) => manifest.set(i.getAttribute('id') ?? '', i.getAttribute('href') ?? ''));
  const chapters: string[] = [];
  opf.querySelectorAll('spine > itemref').forEach((ref) => {
    const href = manifest.get(ref.getAttribute('idref') ?? '');
    if (!href) return;
    const html = read(decodeURIComponent(base + href));
    if (!html) return;
    const dom = new DOMParser().parseFromString(html, 'text/html');
    dom.querySelectorAll('script, style').forEach((n) => n.remove());
    dom.querySelectorAll('h1, h2, h3').forEach((h) => { h.textContent = `\n\n# ${h.textContent?.trim()}\n\n`; });
    dom.querySelectorAll('p, li, div, br').forEach((p) => p.append('\n\n'));
    chapters.push((dom.body?.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim());
  });
  return { text: chapters.filter(Boolean).join('\n\n'), format: 'epub', note: '' };
}
