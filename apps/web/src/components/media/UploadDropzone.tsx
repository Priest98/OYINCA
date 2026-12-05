"use client";

import { errorText, plainFailure } from '@/lib/errors';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { upload } from "@vercel/blob/client";
import { uploadToR2 } from "@/lib/r2-upload";
import {
  UploadCloud, FolderUp, FileUp, CheckCircle, AlertCircle, Loader2, RotateCcw, X,
} from "lucide-react";
import { API_BASE, getBrandId, isAuthenticated } from "@/lib/api";
import { useEngineEvents } from "@/lib/useEngineEvents";
import { laterStage, stageFromAsset, stageFromEvent, type ProcessingStage } from "@/lib/processing-stages";
import ProcessingStages from "@/components/media/ProcessingStages";
import { capture } from "@/lib/posthog";
import { clearIsland, showIsland } from "@/lib/island";
import {
  checkFile, contentTypeOf, friendlyUploadError, uploadPathname, MULTIPART_THRESHOLD_BYTES, MAX_LARGE_VIDEO_SIZE_BYTES, type UploadPolicy,
} from "@/lib/upload-file";

interface UploadItem {
  id: string;
  file: File;
  relativePath: string;
  progress: number;
  status: "queued" | "uploading" | "processing" | "done" | "error";
  error?: string;
  assetId?: string;
  /** Latest Oyinca stage reached, driven by live SSE events for this asset. */
  stage: ProcessingStage;
  terminal?: "approval" | "scheduled";
  controller?: AbortController;
  /** When the server has scheduled an automatic retry (epoch ms). */
  autoRetryAt?: number;
  /** A person's retry request is in flight; guards duplicate clicks. */
  retrying?: boolean;
}

/** Status fields the upload poll reads for one asset. */
type PolledAsset = { id: string; status: string; processingNextAttemptAt?: string | null; processingAttempts?: number; createdAt: string; processingStage?: string | null; lastErrorMessage?: string | null };
/** What /media/register returns, as far as this component reads it. */
/** What /media/register returns: the new MediaAsset row (the fields this component itself reads). */
export interface RegisteredAsset { id: string; filename: string; blobUrl: string; mimeType: string; status: string; createdAt: string }
/** JSON bodies from the media endpoints (errors, policy, processing result). */
type MediaApiBody = { message?: string | string[]; status?: string; lastErrorMessage?: string | null } | null;

/** A registered upload still untouched after this long is re-requested once. */
const QUEUE_STALL_MS = 30_000;

function subscribeCoarse(onChange: () => void) {
  const query = window.matchMedia('(pointer: coarse)');
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

// File type, size limits and error wording live in lib/upload-file.ts.
// How many files upload+register+trigger concurrently. Registration is now
// fast (it no longer waits on the AI pipeline — see MediaService.createAssetRecord)
// and Oyinca processing runs as its own decoupled request, so there's no
// reason to force every file through one at a time anymore. Capped rather
// than fully unbounded so a 35-file batch doesn't open 35 simultaneous Blob
// transfers on the user's connection at once.
const UPLOAD_CONCURRENCY = 3;

/**
 * Uploads directly from the browser to Vercel Blob storage (bypassing the
 * serverless function's ~4.5MB request-body cap that was rejecting videos
 * with a platform-level 413), then registers the resulting blob as a
 * MediaAsset via the lightweight JSON /media/register endpoint. Both the
 * Blob upload and the register call accept an AbortSignal so a queued item
 * can be cancelled mid-flight from the UI.
 */
async function uploadAndRegister(
  file: File,
  onProgress: (pct: number) => void,
  signal: AbortSignal,
  mode: 'single' | 'carousel',
): Promise<RegisteredAsset> {
  const brandId = getBrandId();
  // Security audit fix (3.5): no client-readable token to check or attach
  // anymore -- the httpOnly session cookie travels automatically on these
  // same-origin requests. isAuthenticated() is still a useful early guard
  // (fail fast with a clear message instead of a confusing 401 partway
  // through an upload), it just checks the cached user snapshot instead of
  // a raw token now.
  if (!isAuthenticated()) throw new Error("You’re signed out. Sign in and try again.");

  // Check against this brand's live limits (storage left, video cap) before
  // sending any bytes, so the creator sees a clear reason instead of Blob's.
  const policyRes = await fetch(`${API_BASE}/brands/${brandId}/media/upload-policy`, { signal, credentials: "include" });
  let policyBody: (MediaApiBody & Partial<UploadPolicy>) | null = null;
  try { policyBody = await policyRes.json(); } catch {}
  if (!policyRes.ok) {
    if (policyRes.status === 401) throw new Error("You’ve been signed out. Sign in again.");
    const message = policyBody?.message;
    throw new Error((Array.isArray(message) ? message.join(", ") : message) || "Upload not allowed. Check your brand access and storage limit.");
  }
  const check = checkFile(file, policyBody as UploadPolicy);
  if (!check.ok) throw new Error(check.reason);

  // Brands on R2 upload in signed parts straight to R2; everyone else uploads to Blob.
  let fileUrl: string;
  if ((policyBody as { storage?: string } | null)?.storage === "R2") {
    fileUrl = await uploadToR2(brandId, file, contentTypeOf(file) || "application/octet-stream", onProgress, signal);
  } else {
    // The path's extension always matches the file's real type; the token
    // route picks the image or video limit from it.
    const pathname = uploadPathname(brandId, file);

    const blob = await upload(pathname, file, {
      access: "public",
      contentType: contentTypeOf(file),
      multipart: file.size > MULTIPART_THRESHOLD_BYTES,
      handleUploadUrl: "/api/media-upload-token",
      abortSignal: signal,
      onUploadProgress: (progressEvent) => {
        onProgress(Math.round(progressEvent.percentage));
      },
    });
    fileUrl = blob.url;
  }

  const res = await fetch(`${API_BASE}/brands/${brandId}/media/register`, {
    method: "POST",
    signal,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      url: fileUrl,
      size: file.size,
      mimeType: contentTypeOf(file) || "application/octet-stream",
      filename: file.name,
      mode,
    }),
  });

  let body: MediaApiBody = null;
  try { body = await res.json(); } catch {}

  if (!res.ok) {
    if (res.status === 401) throw new Error("You’ve been signed out. Sign in again.");
    const message = body?.message
      ? (Array.isArray(body.message) ? body.message.join(", ") : body.message)
      : "The file uploaded but didn’t save to your library. Retry it.";
    throw new Error(message);
  }

  return body as unknown as RegisteredAsset;
}

/** Fires Oyinca's processing pipeline for a just-registered asset.
 * Deliberately a separate request from register() — see MediaService's
 * createAssetRecord/triggerProcessing for why. Not awaited by the upload
 * queue loop (so the next file can start immediately); its own resolution
 * is used purely to catch the case where the request itself never made it
 * (network drop) since the live stage checklist otherwise comes from SSE. */
async function triggerProcessing(brandId: string, assetId: string, automatic = false): Promise<MediaApiBody> {
  // automatic: only starts a retry the server already scheduled and that is
  // now due (the server checks); it never resets the attempt limit.
  const res = await fetch(`${API_BASE}/brands/${brandId}/media/assets/${assetId}/process${automatic ? "?mode=auto" : ""}`, {
    method: "POST",
    credentials: "include",
  });
  let body: MediaApiBody = null;
  try { body = await res.json(); } catch {}
  if (!res.ok) {
    const message = body?.message || "This file didn’t start processing. Retry it.";
    throw new Error(Array.isArray(message) ? message.join(", ") : message);
  }
  if (body?.status === "FAILED") {
    throw new Error(plainFailure(body.lastErrorMessage) || "The caption didn’t generate. Retry it.");
  }
  return body;
}

interface UploadDropzoneProps {
  onUploaded?: (asset: RegisteredAsset) => void;
  /**
   * 'single' (default): unchanged behavior -- every uploaded file
   * immediately triggers the automatic Oyinca pipeline and becomes its
   * own post. 'carousel': photos and videos are uploaded and registered but
   * NOT auto-triggered -- they're handed to onCarouselAssetReady instead,
   * so the caller can stage them (in any image/video mix) and later
   * compose them into ONE carousel post via POST /posts/compose. This is
   * what makes "upload 5 files at once" mean "1 post with 5 items" instead
   * of "5 separate posts" when the user has explicitly chosen Carousel
   * mode.
   */
  mode?: 'single' | 'carousel';
  onCarouselAssetReady?: (asset: { id: string; filename: string; blobUrl: string; mimeType: string }) => void;
  /** Called once per upload when Oyinca has finished preparing it: a draft in the Approval Queue, or already scheduled (Autopilot). */
  onDraftReady?: (result: { assetId: string; terminal: "approval" | "scheduled" }) => void;
  /** Phone layout (the mobile app): no drag-and-drop wording and no folder picker. */
  touch?: boolean;
  /** Offers a short sample clip for people with nothing to upload yet. It goes through the same upload and caption steps as their own video. */
  sample?: { url: string; filename: string };
  /** Called once the sample clip has been handed to the upload. */
  onSampleAdded?: () => void;
}

export default function UploadDropzone({ onUploaded, mode = 'single', onCarouselAssetReady, onDraftReady, touch = false, sample, onSampleAdded }: UploadDropzoneProps) {
  const [sampleBusy, setSampleBusy] = useState(false);
  const [sampleError, setSampleError] = useState('');
  const [items, setItems] = useState<UploadItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  // Phones and tablets: no drag-and-drop wording, no folder picker (they can't pick folders).
  const coarse = useSyncExternalStore(subscribeCoarse, () => window.matchMedia('(pointer: coarse)').matches, () => false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  // Single shared SSE subscription for every in-flight item — routes each
  // incoming engine.activity event to whichever queued item's assetId it
  // matches, driving the live stage checklist without any polling.
  useEngineEvents((event) => {
    if (!event.mediaAssetId) return;
    const confirmed = stageFromEvent(event.type);
    if (!confirmed) return;
    setItems((prev) => prev.map((i) => {
      if (i.assetId !== event.mediaAssetId) return i;
      const stage = laterStage(i.stage, confirmed);
      const isTerminal = stage === "done";
      return {
        ...i,
        stage,
        status: isTerminal ? "done" : "processing",
        terminal: event.type === "AUTO_SCHEDULED" ? "scheduled" : i.terminal,
      };
    }));
  });

  // The mobile app's status island shows overall upload progress while you
  // move around the app (lib/island.ts); on the website nothing listens.
  const uploading = items.filter((i) => i.status === "uploading");
  const uploadPct = uploading.length ? Math.round(uploading.reduce((n, i) => n + i.progress, 0) / uploading.length) : null;
  useEffect(() => {
    if (uploadPct == null) { clearIsland("upload"); return; }
    showIsland({ id: "upload", kind: "progress", title: uploading.length > 1 ? `Uploading ${uploading.length} files` : "Uploading", progress: uploadPct, detail: "Keep the app open." });
  }, [uploadPct, uploading.length]);
  useEffect(() => () => clearIsland("upload"), []);
  const failedUploads = items.filter((i) => i.status === "error").length;
  useEffect(() => {
    if (!failedUploads) { clearIsland("upload-failed"); return; }
    showIsland({ id: "upload-failed", kind: "error", title: "Upload didn’t finish", detail: "See the file for what to do.", ttl: 8000 });
  }, [failedUploads]);

  // Report each finished single upload once (funnel tracking + the setup flow's next step).
  const reportedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (mode !== "single") return;
    for (const item of items) {
      if (item.status !== "done" || !item.assetId || reportedRef.current.has(item.assetId)) continue;
      reportedRef.current.add(item.assetId);
      const terminal = item.terminal ?? "approval";
      capture("draft_ready", { terminal });
      onDraftReady?.({ assetId: item.assetId, terminal });
    }
  }, [items, mode, onDraftReady]);

  const nudgedRef = useRef<Set<string>>(new Set());
  // Watch uploads that are processing, plus failed ones the server will
  // retry automatically, so the row converges to the server's real state.
  const pendingAssetIds = items
    .filter((item) => item.assetId && (item.status === "processing" || (item.status === "error" && item.autoRetryAt)))
    .map((item) => item.assetId)
    .join(",");
  useEffect(() => {
    if (!pendingAssetIds) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        // Only the uploads being tracked, in any folder. The previous
        // whole-library read missed uploads made inside a folder.
        const response = await fetch(`${API_BASE}/brands/${getBrandId()}/media/assets?ids=${encodeURIComponent(pendingAssetIds)}`, { credentials: "include", signal: controller.signal });
        if (response.ok) {
          const assets = await response.json();
          // Queue delivery never arrived (e.g. dispatch refused): ask the
          // server once per upload to start it; it processes inline if the
          // queue is unavailable.
          const stalled = Array.isArray(assets) ? (assets as PolledAsset[]).filter((asset) => asset.status === "PENDING"
            && !asset.processingAttempts
            && !nudgedRef.current.has(asset.id)
            && Date.now() - new Date(asset.createdAt).getTime() > QUEUE_STALL_MS).map((asset) => asset.id) : [];
          for (const assetId of stalled) {
            nudgedRef.current.add(assetId);
            void triggerProcessing(getBrandId(), assetId, true).catch(() => { /* the poll reports the eventual state */ });
          }
          // A scheduled automatic retry is due: ask the server to start it
          // (once per scheduled time). The server re-checks due time and the
          // attempt limit, so this cannot loop AI calls.
          const dueRetries = Array.isArray(assets) ? (assets as PolledAsset[]).filter((asset) => asset.status === "FAILED"
            && asset.processingNextAttemptAt
            && new Date(asset.processingNextAttemptAt).getTime() <= Date.now()
            && !nudgedRef.current.has(`${asset.id}@${asset.processingNextAttemptAt}`)) : [];
          for (const asset of dueRetries) {
            nudgedRef.current.add(`${asset.id}@${asset.processingNextAttemptAt}`);
            void triggerProcessing(getBrandId(), asset.id, true).catch(() => { /* the poll reports the eventual state */ });
          }
          if (Array.isArray(assets)) setItems((current) => current.map((item) => {
            if (item.status !== "processing" && !(item.status === "error" && item.autoRetryAt)) return item;
            const asset = (assets as PolledAsset[]).find((value) => value.id === item.assetId);
            if (!asset) return item;
            if (asset.status === "FAILED") {
              const autoRetryAt = asset.processingNextAttemptAt ? new Date(asset.processingNextAttemptAt).getTime() : undefined;
              return { ...item, status: "error", error: plainFailure(asset.lastErrorMessage) || "Something went wrong. Try again.", autoRetryAt };
            }
            if (asset.status === "PENDING" || asset.status === "PROCESSING") {
              if (item.status === "error") return { ...item, status: "processing", error: undefined, autoRetryAt: undefined, stage: "queued" };
            }
            if (["READY", "SCHEDULED", "PUBLISHED"].includes(asset.status)) return { ...item, status: "done", stage: "done", terminal: asset.status === "READY" ? "approval" : "scheduled" };
            return { ...item, stage: laterStage(item.stage, stageFromAsset(asset)) };
          }));
        }
      } catch { /* A temporary disconnect does not cancel the durable job. */ }
      if (!controller.signal.aborted) timer = setTimeout(poll, 4000);
    };
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [pendingAssetIds]);

  const processSingleUpload = async (item: UploadItem) => {
    const controller = new AbortController();
    setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, status: "uploading", progress: 0, error: undefined, controller, stage: "queued" } : i)));

    try {
      const asset = await uploadAndRegister(
        item.file,
        (pct) => setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, progress: pct } : i))),
        controller.signal,
        mode,
      );

      onUploaded?.(asset);

      if (mode === "carousel") {
        // Deliberately skip triggerProcessing -- this asset is being staged
        // for the manual composer, not handed to the automatic per-file
        // pipeline. It's "done" as far as this dropzone is concerned the
        // moment the upload is registered.
        setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, status: "done", progress: 100, assetId: asset.id, stage: "queued" } : i)));
        onCarouselAssetReady?.({ id: asset.id, filename: asset.filename, blobUrl: asset.blobUrl, mimeType: asset.mimeType });
        return;
      }

      setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, status: "processing", progress: 100, assetId: asset.id, stage: "queued" } : i)));

      // Registration durably queues the work. SSE observes its progress.

    } catch (err) {
      setItems((prev) =>
        prev.map((i) => (i.id === item.id ? { ...i, status: "error", error: friendlyUploadError(err, controller.signal.aborted) } : i))
      );
    }
  };

  const uploadFiles = useCallback(
    async (files: { file: File; relativePath: string }[]) => {
      const newItems: UploadItem[] = [];
      for (const f of files) {
        // Type and absolute size only here; the video cap (64 MB, or 1 GB on R2) is applied per brand from the server's upload policy.
        const check = checkFile(f.file, { maximumSizeInBytes: Number.MAX_SAFE_INTEGER, maximumVideoSizeInBytes: MAX_LARGE_VIDEO_SIZE_BYTES });
        newItems.push({
          id: `${f.file.name}_${Math.random().toString(36).slice(2, 8)}`,
          file: f.file,
          relativePath: f.relativePath,
          progress: 0,
          status: check.ok ? "queued" : "error",
          error: check.ok ? undefined : check.reason,
          stage: "queued",
        });
      }

      setItems((prev) => [...prev, ...newItems]);

      const queue = newItems.filter((i) => i.status === "queued");
      let cursor = 0;
      const worker = async () => {
        while (cursor < queue.length) {
          const next = queue[cursor];
          cursor += 1;
          await processSingleUpload(next);
        }
      };
      await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, queue.length) }, worker));
    },
    // mode/onCarouselAssetReady included so toggling Single<->Carousel
    // without remounting the dropzone doesn't upload against a stale
    // closure's mode.
    [onUploaded, mode, onCarouselAssetReady]
  );

  const cancelUpload = (item: UploadItem) => {
    item.controller?.abort();
  };

  const retryProcessing = async (item: UploadItem) => {
    if (!item.assetId) return processSingleUpload(item); // never even registered — redo the whole upload
    if (!isAuthenticated() || item.retrying) return;
    setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, status: "processing", error: undefined, autoRetryAt: undefined, retrying: true, stage: "queued" } : i)));
    try {
      await triggerProcessing(getBrandId(), item.assetId);
      setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, retrying: false } : i)));
    } catch (err) {
      // The upload itself is safe; only this processing attempt failed.
      setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, status: "error", retrying: false, error: errorText(err) || "Oyinca failed to start." } : i)));
    }
  };

  function handleFileInput(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).map((f) => ({
      file: f,
      relativePath: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
    }));
    uploadFiles(files);
  }

  async function addSample() {
    if (!sample || sampleBusy) return;
    setSampleBusy(true);
    setSampleError('');
    try {
      const res = await fetch(sample.url);
      if (!res.ok) throw new Error('sample unavailable');
      const blob = await res.blob();
      onSampleAdded?.();
      await uploadFiles([{ file: new File([blob], sample.filename, { type: blob.type || 'video/mp4' }), relativePath: sample.filename }]);
    } catch {
      setSampleError('The sample clip couldn’t load. Check your connection and try again.');
    } finally {
      setSampleBusy(false);
    }
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    handleFileInput(e.dataTransfer.files);
  }

  return (
    <div className="space-y-4">
      <div
        onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`rounded-[var(--radius-lg)] border border-dashed p-6 text-center transition-colors duration-200 ${
          isDragging
            ? "border-[var(--accent-primary)] bg-[var(--accent-primary-subtle)]"
            : "hover:border-[var(--card-hover-border)]"
        }`}
        style={!isDragging ? { backgroundColor: 'var(--surface-recessed)', borderColor: 'var(--border-interactive)' } : undefined}
      >
        <div className="h-10 w-10 rounded-[var(--radius-md)] flex items-center justify-center mx-auto mb-3" style={{ backgroundColor: 'var(--accent-secondary-subtle)', color: 'var(--accent-secondary)' }}>
          <UploadCloud className="h-5 w-5" />
        </div>

        <p className="text-xs sm:text-sm font-bold mb-1" style={{ color: 'var(--text-primary)' }}>
          {touch || coarse ? "Add a video or photo" : "Drop a video or photo here"}
        </p>
        <p className="text-[11px] sm:text-xs mb-4" style={{ color: 'var(--text-muted)' }}>
          Videos up to 1 GB.
        </p>

        <div className="flex flex-col justify-center items-center gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-5 py-3 rounded-[var(--radius-md)] text-sm font-semibold transition flex items-center space-x-2 touch-target btn-primary-gradient"
          >
            <FileUp className="h-4 w-4" />
            <span>Choose a video or photo</span>
          </button>

{/* Folder picking is a computer-only extra, kept as a quiet link. */}
          {!touch && !coarse && <button
            type="button"
            onClick={() => folderInputRef.current?.click()}
            className="touch-target text-xs font-semibold link-neutral hover:underline flex items-center space-x-1.5"
          >
            <FolderUp className="h-3.5 w-3.5" />
            <span>or upload a whole folder</span>
          </button>}
          {sample && (
            <button
              type="button"
              onClick={() => void addSample()}
              disabled={sampleBusy}
              className="touch-target text-xs font-semibold link-neutral hover:underline"
            >
              {sampleBusy ? 'Adding the sample…' : 'No video handy? Try a sample clip'}
            </button>
          )}
        </div>
        {sample && <p className="text-[11px] mt-2" style={{ color: 'var(--text-muted)' }}>The sample is a short AI-made clip, only for seeing how Oyinca writes a caption. It can’t be posted, and it uses one of your captions this month.</p>}
        {sampleError && <p className="text-[11px] mt-2" role="alert" style={{ color: 'var(--accent-error)' }}>{sampleError}</p>}

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="video/mp4,video/quicktime,video/webm,image/*,.mp4,.mov,.webm,.jpg,.jpeg,.png,.webp,.gif"
          className="hidden"
          onChange={(e) => { handleFileInput(e.target.files); e.target.value = ''; }}
        />

        <input
          ref={folderInputRef}
          type="file"
          // @ts-expect-error — webkitdirectory is a standard browser feature for folder picks
          webkitdirectory=""
          directory=""
          multiple
          className="hidden"
          onChange={(e) => { handleFileInput(e.target.files); e.target.value = ''; }}
        />
      </div>

      {items.length > 0 && (
        <ul className="space-y-2">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-start justify-between rounded-xl border px-4 py-3 text-xs gap-3"
              style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)' }}
            >
              <div className="min-w-0 flex-1">
                <span className="truncate block max-w-full font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {item.relativePath}
                </span>
                {(item.status === "processing" || (item.status === "done" && item.stage === "done")) && (
                  <ProcessingStages stage={item.stage} outcome={item.terminal} />
                )}
              </div>

              <div className="max-w-full flex items-center space-x-2">
                {item.status === "uploading" && (
                  <>
                    <span className="text-[var(--accent-warning)] font-bold flex items-center space-x-1.5">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Uploading {item.progress}%</span>
                    </span>
                    <button
                      onClick={() => cancelUpload(item)}
                      className="p-1 rounded bg-slate-500/10 hover:bg-slate-500/20 text-slate-400"
                      title="Cancel upload"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}

                {item.status === "processing" && (
                  <span className="text-[var(--accent-secondary)] font-bold flex items-center space-x-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Processing</span>
                  </span>
                )}

                {item.status === "done" && (
                  <span className="text-[var(--accent-success)] font-bold flex items-center space-x-1">
                    <CheckCircle className="h-3.5 w-3.5" />
                    <span>{mode === "carousel" ? "Added to carousel" : item.terminal === "scheduled" ? "Scheduled" : "Ready for review"}</span>
                  </span>
                )}

                {item.status === "error" && (
                  <div className="flex items-start gap-2 min-w-0 w-full sm:w-auto sm:max-w-[280px]">
                    <span className="text-[var(--accent-error)] font-semibold flex items-start gap-1 min-w-0" title={item.error}>
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      <span className="whitespace-normal leading-relaxed">
                        {item.assetId ? `Uploaded safely. ${item.error || "Caption generation failed."}` : item.error}
                        {item.assetId && item.autoRetryAt && item.autoRetryAt > Date.now() && (
                          <span className="block font-normal text-[11px]" style={{ color: "var(--text-muted)" }}>
                            Next automatic try at {new Date(item.autoRetryAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.
                          </span>
                        )}
                      </span>
                    </span>
                    <button
                      onClick={() => retryProcessing(item)}
                      disabled={item.retrying}
                      className="min-h-[44px] px-3 rounded-lg bg-[var(--accent-error)]/10 hover:bg-[var(--accent-error)]/20 text-[var(--accent-error)] font-bold text-[12px] flex items-center space-x-1 shrink-0 disabled:opacity-50"
                      title={item.assetId ? "Retry caption generation" : "Retry upload"}
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>{item.assetId ? "Retry caption" : "Retry upload"}</span>
                    </button>
                  </div>
                )}

                {item.status === "queued" && (
                  <span className="text-slate-400 font-semibold">Queued…</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
