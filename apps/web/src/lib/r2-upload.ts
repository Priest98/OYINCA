/**
 * Browser-direct multipart upload to Cloudflare R2.
 *
 * The API decides what may be uploaded and signs short-lived part URLs; this
 * code PUTs the parts straight to R2 (3 in parallel, each retried), reports
 * overall progress, and can pick up where it left off if the page is
 * reloaded. The finished file is then registered through /media/register like any other.
 */
import { API_BASE } from "@/lib/api";

const PART_CONCURRENCY = 3;
const PART_RETRIES = 3;
/** A saved upload is only resumed within this window (R2 aborts stale multipart uploads after about a day). */
const RESUME_WINDOW_MS = 20 * 60 * 60 * 1000;

interface StartResponse { key: string; uploadId: string; partSize: number; partCount: number; urls: string[]; url: string }
interface SavedUpload { key: string; uploadId: string; partSize: number; partCount: number; url: string; parts: Record<number, string>; savedAt: number }

class PartRejected extends Error {
  constructor(readonly status: number) { super(`Part upload rejected (${status})`); }
}

function fingerprint(brandId: string, file: File): string {
  return `oyinca:r2-upload:${brandId}:${file.name}:${file.size}:${file.lastModified}`;
}

function loadSaved(fp: string): SavedUpload | null {
  try {
    const raw = window.localStorage.getItem(fp);
    if (!raw) return null;
    const saved = JSON.parse(raw) as SavedUpload;
    if (Date.now() - saved.savedAt > RESUME_WINDOW_MS) { window.localStorage.removeItem(fp); return null; }
    return saved;
  } catch { return null; }
}
function persist(fp: string, saved: SavedUpload & { urls?: string[] }) {
  // Signed part URLs expire, so only the upload's identity and finished parts are kept.
  const { urls: _urls, ...durable } = saved;
  void _urls;
  try { window.localStorage.setItem(fp, JSON.stringify({ ...durable, savedAt: Date.now() })); } catch { /* storage unavailable: no resume, upload still works */ }
}
function forget(fp: string) {
  try { window.localStorage.removeItem(fp); } catch { /* ignore */ }
}

async function api<T>(brandId: string, path: string, body: unknown, signal: AbortSignal): Promise<T> {
  const res = await fetch(`${API_BASE}/brands/${brandId}/media/uploads/r2/${path}`, {
    method: "POST",
    credentials: "include",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  let json: { message?: string | string[] } | null = null;
  try { json = await res.json(); } catch { /* no body */ }
  if (!res.ok) {
    if (res.status === 401) throw new Error("You’ve been signed out. Sign in again.");
    const message = json?.message;
    throw new Error((Array.isArray(message) ? message.join(", ") : message) || "Upload could not start. Please try again.");
  }
  return json as T;
}

/** PUTs one part and resolves with its ETag. Uses XHR because fetch cannot report upload progress. */
function putPart(url: string, blob: Blob, signal: AbortSignal, onBytes: (loaded: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const onAbort = () => xhr.abort();
    signal.addEventListener("abort", onAbort, { once: true });
    xhr.open("PUT", url);
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) onBytes(event.loaded); };
    xhr.onload = () => {
      signal.removeEventListener("abort", onAbort);
      const etag = xhr.getResponseHeader("ETag");
      if (xhr.status >= 200 && xhr.status < 300 && etag) resolve(etag);
      else reject(new PartRejected(xhr.status));
    };
    xhr.onerror = () => { signal.removeEventListener("abort", onAbort); reject(new Error("network")); };
    xhr.onabort = () => { signal.removeEventListener("abort", onAbort); reject(new DOMException("Aborted", "AbortError")); };
    xhr.send(blob);
  });
}

export async function uploadToR2(
  brandId: string,
  file: File,
  contentType: string,
  onProgress: (pct: number) => void,
  signal: AbortSignal,
): Promise<string> {
  const fp = fingerprint(brandId, file);
  let saved = loadSaved(fp);

  const begin = async (): Promise<SavedUpload> => {
    const started = await api<StartResponse>(brandId, "start", { filename: file.name, mimeType: contentType, size: file.size }, signal);
    const fresh: SavedUpload = { key: started.key, uploadId: started.uploadId, partSize: started.partSize, partCount: started.partCount, url: started.url, parts: {}, savedAt: Date.now() };
    (fresh as SavedUpload & { urls?: string[] }).urls = started.urls;
    persist(fp, fresh);
    return fresh;
  };

  let session: SavedUpload & { urls?: string[] } = saved && saved.partCount === Math.ceil(file.size / saved.partSize) ? saved : await begin();

  const run = async (current: SavedUpload & { urls?: string[] }): Promise<SavedUpload> => {
    const done = current.parts;
    const loaded = new Map<number, number>();
    const report = () => {
      let bytes = 0;
      for (let n = 1; n <= current.partCount; n++) {
        bytes += done[n] ? Math.min(current.partSize, file.size - (n - 1) * current.partSize) : (loaded.get(n) ?? 0);
      }
      onProgress(Math.min(99, Math.round((bytes / file.size) * 100)));
    };
    report();

    const pending: number[] = [];
    for (let n = 1; n <= current.partCount; n++) if (!done[n]) pending.push(n);
    const urls: Record<number, string> = {};
    if (current.urls) current.urls.forEach((u, i) => { urls[i + 1] = u; });
    const missing = pending.filter((n) => !urls[n]);
    if (missing.length) {
      const signedUrls = await api<{ urls: string[] }>(brandId, "sign", { key: current.key, uploadId: current.uploadId, partNumbers: missing }, signal);
      missing.forEach((n, i) => { urls[n] = signedUrls.urls[i]; });
    }

    let next = 0;
    const worker = async () => {
      while (next < pending.length) {
        const n = pending[next++];
        const slice = file.slice((n - 1) * current.partSize, Math.min(file.size, n * current.partSize));
        let attempt = 0;
        for (;;) {
          try {
            done[n] = await putPart(urls[n], slice, signal, (b) => { loaded.set(n, b); report(); });
            loaded.delete(n);
            persist(fp, { ...current, parts: done });
            report();
            break;
          } catch (error) {
            loaded.delete(n);
            if (signal.aborted || (error as Error)?.name === "AbortError") throw error;
            // The multipart upload no longer exists on R2 (aborted or expired): start over.
            if (error instanceof PartRejected && error.status === 404) throw error;
            attempt += 1;
            if (attempt > PART_RETRIES) throw error;
            await new Promise((r) => setTimeout(r, 800 * 2 ** (attempt - 1)));
            if (error instanceof PartRejected && (error.status === 403 || error.status === 400)) {
              const fresh = await api<{ urls: string[] }>(brandId, "sign", { key: current.key, uploadId: current.uploadId, partNumbers: [n] }, signal);
              urls[n] = fresh.urls[0];
            }
          }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(PART_CONCURRENCY, pending.length) }, worker));
    return current;
  };

  try {
    try {
      session = await run(session);
    } catch (error) {
      // A resumed upload that R2 no longer knows about: abandon it and upload from scratch.
      if (saved && error instanceof PartRejected && error.status === 404) {
        forget(fp);
        saved = null;
        session = await begin();
        session = await run(session);
      } else {
        throw error;
      }
    }
    const parts = Object.entries(session.parts).map(([n, etag]) => ({ partNumber: Number(n), etag }));
    const completed = await api<{ url: string }>(brandId, "complete", { key: session.key, uploadId: session.uploadId, parts }, signal);
    forget(fp);
    onProgress(100);
    return completed.url;
  } catch (error) {
    // A person cancelling, or a hard failure after retries: release the stored parts.
    if (signal.aborted) {
      forget(fp);
      void api(brandId, "abort", { key: session.key, uploadId: session.uploadId }, new AbortController().signal).catch(() => {});
    }
    throw error;
  }
}
