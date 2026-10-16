"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { upload } from "@vercel/blob/client";
import {
  UploadCloud, FolderUp, FileUp, CheckCircle, AlertCircle, Loader2, RotateCcw, X, Circle, CheckCircle2,
} from "lucide-react";
import { API_BASE, getBrandId, isAuthenticated } from "@/lib/api";
import { useEngineEvents } from "@/lib/useEngineEvents";

interface UploadItem {
  id: string;
  file: File;
  relativePath: string;
  progress: number;
  status: "queued" | "uploading" | "processing" | "done" | "error";
  error?: string;
  assetId?: string;
  /** Latest Oyinca stage reached, driven by live SSE events for this asset. */
  stage: StageKey;
  terminal?: "approval" | "scheduled";
  controller?: AbortController;
  /** When the server has scheduled an automatic retry (epoch ms). */
  autoRetryAt?: number;
  /** A person's retry request is in flight; guards duplicate clicks. */
  retrying?: boolean;
}

/** Status fields the upload poll reads for one asset. */
type PolledAsset = { id: string; status: string; processingNextAttemptAt?: string | null };

/** A registered upload still untouched after this long is re-requested once. */
const QUEUE_STALL_MS = 30_000;

const ALLOWED_EXTENSIONS = [".mp4", ".mov", ".webm", ".jpg", ".jpeg", ".png", ".webp", ".gif"];
const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg", "image/png", "image/gif", "image/webp",
  "video/mp4", "video/quicktime", "video/webm",
]);
// Vercel Blob client-direct-upload bypasses the ~4.5MB serverless body-size
// ceiling entirely, so this is now a generous sanity limit rather than a
// platform constraint.
const MAX_SIZE_BYTES = 500 * 1024 * 1024;
/** Matches the server's video-analysis limit (MAX_VIDEO_ANALYSIS_BYTES). */
const MAX_VIDEO_SIZE_BYTES = 14 * 1024 * 1024;
// How many files upload+register+trigger concurrently. Registration is now
// fast (it no longer waits on the AI pipeline — see MediaService.createAssetRecord)
// and Oyinca processing runs as its own decoupled request, so there's no
// reason to force every file through one at a time anymore. Capped rather
// than fully unbounded so a 35-file batch doesn't open 35 simultaneous Blob
// transfers on the user's connection at once.
const UPLOAD_CONCURRENCY = 3;

const STAGE_ORDER = ["uploaded", "analyzing", "caption", "hashtags", "scheduling", "done"] as const;
type StageKey = typeof STAGE_ORDER[number] | "idle";

const STAGE_LABEL: Record<Exclude<StageKey, "idle">, string> = {
  uploaded: "Upload complete",
  analyzing: "Oyinca analyzing media…",
  caption: "Generating caption…",
  hashtags: "Generating hashtags…",
  scheduling: "Calculating content score & best posting time…",
  done: "Workflow complete",
};

function isValidMediaFile(file: File): { ok: boolean; reason?: string } {
  const typeOk = file.type
    ? ALLOWED_MIME_TYPES.has(file.type.toLowerCase())
    : ALLOWED_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext));

  if (!typeOk) {
    return { ok: false, reason: "Unsupported file type. Allowed: JPG, PNG, GIF, WEBP images and MP4, MOV, WebM videos." };
  }
  // Carousel/Single composer mode accepts both images and videos, in any
  // mix -- a Carousel is generic ordered media items (see PostMedia in the
  // schema), not an images-only post type. Whether a *specific* platform
  // can actually publish a given image/video mix (TikTok can't mix or do
  // multi-video; Instagram can mix freely) is enforced server-side at
  // publish time, not here at upload time, since it depends on which
  // platforms are connected -- see assertCarouselPlatformSupport.
  const isVideo = file.type ? file.type.toLowerCase().startsWith("video/") : /\.(mp4|mov|webm)$/i.test(file.name);
  if (isVideo && file.size > MAX_VIDEO_SIZE_BYTES) {
    return { ok: false, reason: "Videos can be up to 14 MB for automatic captions. Export a shorter or compressed MP4 and try again." };
  }
  if (file.size > MAX_SIZE_BYTES) {
    return { ok: false, reason: `File is too large (max ${MAX_SIZE_BYTES / (1024 * 1024)}MB).` };
  }
  return { ok: true };
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_");
}

function friendlyUploadError(err: any): string {
  if (err?.name === "AbortError") return "Upload cancelled.";
  if (err instanceof TypeError || /fetch|network/i.test(err?.message || "")) {
    return "Upload failed due to a network interruption. Please try again.";
  }
  return err?.message || "Upload failed. Please try again.";
}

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
): Promise<any> {
  const brandId = getBrandId();
  // Security audit fix (3.5): no client-readable token to check or attach
  // anymore -- the httpOnly session cookie travels automatically on these
  // same-origin requests. isAuthenticated() is still a useful early guard
  // (fail fast with a clear message instead of a confusing 401 partway
  // through an upload), it just checks the cached user snapshot instead of
  // a raw token now.
  if (!isAuthenticated()) throw new Error("You are not signed in. Please log in and try again.");

  const pathname = `${brandId}/${Date.now()}-${sanitizeFilename(file.name)}`;

  const blob = await upload(pathname, file, {
    access: "public",
    handleUploadUrl: "/api/media-upload-token",
    abortSignal: signal,
    onUploadProgress: (progressEvent) => {
      onProgress(Math.round(progressEvent.percentage));
    },
  });

  const res = await fetch(`${API_BASE}/brands/${brandId}/media/register`, {
    method: "POST",
    signal,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      url: blob.url,
      size: file.size,
      mimeType: file.type || "application/octet-stream",
      filename: file.name,
      mode,
    }),
  });

  let body: any = null;
  try { body = await res.json(); } catch {}

  if (!res.ok) {
    if (res.status === 401) throw new Error("Your session has expired. Please sign in again.");
    const message = body?.message
      ? (Array.isArray(body.message) ? body.message.join(", ") : body.message)
      : "Upload succeeded but registering the file failed.";
    throw new Error(message);
  }

  return body;
}

/** Fires Oyinca's processing pipeline for a just-registered asset.
 * Deliberately a separate request from register() — see MediaService's
 * createAssetRecord/triggerProcessing for why. Not awaited by the upload
 * queue loop (so the next file can start immediately); its own resolution
 * is used purely to catch the case where the request itself never made it
 * (network drop) since the live stage checklist otherwise comes from SSE. */
async function triggerProcessing(brandId: string, assetId: string, automatic = false): Promise<any> {
  // automatic: only starts a retry the server already scheduled and that is
  // now due (the server checks); it never resets the attempt limit.
  const res = await fetch(`${API_BASE}/brands/${brandId}/media/assets/${assetId}/process${automatic ? "?mode=auto" : ""}`, {
    method: "POST",
    credentials: "include",
  });
  let body: any = null;
  try { body = await res.json(); } catch {}
  if (!res.ok) {
    const message = body?.message || "Oyinca failed to start for this file.";
    throw new Error(Array.isArray(message) ? message.join(", ") : message);
  }
  if (body?.status === "FAILED") {
    throw new Error(body.lastErrorMessage || "Content generation failed. Please retry.");
  }
  return body;
}

const EVENT_TYPE_TO_STAGE: Record<string, StageKey> = {
  ANALYSIS_STARTED: "analyzing",
  CAPTION_GENERATED: "caption",
  HASHTAGS_GENERATED: "hashtags",
  BEST_TIME_DETERMINED: "scheduling",
  AUTO_SCHEDULED: "done",
  APPROVAL_QUEUED: "done",
};

function StageChecklist({ item }: { item: UploadItem }) {
  if (item.status !== "processing" && item.status !== "done") return null;
  const currentIndex = STAGE_ORDER.indexOf(item.stage === "idle" ? "uploaded" : item.stage);
  return (
    <ul className="mt-1.5 space-y-0.5">
      {STAGE_ORDER.map((stage, i) => {
        const reached = i <= currentIndex;
        const isCurrent = i === currentIndex && item.status === "processing";
        return (
          <li key={stage} className="flex items-center space-x-1.5 text-[11px]">
            {reached && !isCurrent ? (
              <CheckCircle2 className="oy-stage-tick h-2.5 w-2.5 text-emerald-500 shrink-0" />
            ) : isCurrent ? (
              <Loader2 className="h-2.5 w-2.5 text-amber-500 animate-spin shrink-0" />
            ) : (
              <Circle className="h-2.5 w-2.5 text-slate-300 dark:text-zinc-700 shrink-0" />
            )}
            <span className={reached ? "text-slate-600 dark:text-zinc-300" : "text-slate-350 dark:text-zinc-600"}>
              {stage === "done"
                ? (item.terminal === "scheduled" ? "Scheduled successfully ✓" : "Moved to Approval Queue ✓")
                : STAGE_LABEL[stage]}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

interface UploadDropzoneProps {
  onUploaded?: (asset: any) => void;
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
}

export default function UploadDropzone({ onUploaded, mode = 'single', onCarouselAssetReady }: UploadDropzoneProps) {
  const [items, setItems] = useState<UploadItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  // Single shared SSE subscription for every in-flight item — routes each
  // incoming engine.activity event to whichever queued item's assetId it
  // matches, driving the live stage checklist without any polling.
  useEngineEvents((event) => {
    if (!event.mediaAssetId) return;
    const stage = EVENT_TYPE_TO_STAGE[event.type];
    if (!stage) return;
    setItems((prev) => prev.map((i) => {
      if (i.assetId !== event.mediaAssetId) return i;
      const isTerminal = stage === "done";
      return {
        ...i,
        stage,
        status: isTerminal ? "done" : "processing",
        terminal: event.type === "AUTO_SCHEDULED" ? "scheduled" : i.terminal,
      };
    }));
  });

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
          const stalled = Array.isArray(assets) ? assets.filter((asset: any) => asset.status === "PENDING"
            && !asset.processingAttempts
            && !nudgedRef.current.has(asset.id)
            && Date.now() - new Date(asset.createdAt).getTime() > QUEUE_STALL_MS).map((asset: any) => asset.id as string) : [];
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
            const asset = assets.find((value: any) => value.id === item.assetId);
            if (!asset) return item;
            if (asset.status === "FAILED") {
              const autoRetryAt = asset.processingNextAttemptAt ? new Date(asset.processingNextAttemptAt).getTime() : undefined;
              return { ...item, status: "error", error: asset.lastErrorMessage || "Processing failed. Please retry.", autoRetryAt };
            }
            if (asset.status === "PENDING" || asset.status === "PROCESSING") {
              if (item.status === "error") return { ...item, status: "processing", error: undefined, autoRetryAt: undefined, stage: "uploaded" };
            }
            if (["READY", "SCHEDULED", "PUBLISHED"].includes(asset.status)) return { ...item, status: "done", stage: "done", terminal: asset.status === "READY" ? "approval" : "scheduled" };
            const stage: StageKey = asset.processingStage === "GENERATING" ? "caption" : asset.processingStage === "PREPARING_POST" ? "scheduling" : asset.processingStage === "ANALYZING" ? "analyzing" : "uploaded";
            return { ...item, stage };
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
    setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, status: "uploading", progress: 0, error: undefined, controller, stage: "idle" } : i)));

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
        setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, status: "done", progress: 100, assetId: asset.id, stage: "uploaded" } : i)));
        onCarouselAssetReady?.({ id: asset.id, filename: asset.filename, blobUrl: asset.blobUrl, mimeType: asset.mimeType });
        return;
      }

      setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, status: "processing", progress: 100, assetId: asset.id, stage: "uploaded" } : i)));

      // Registration durably queues the work. SSE observes its progress.

    } catch (err: any) {
      setItems((prev) =>
        prev.map((i) => (i.id === item.id ? { ...i, status: "error", error: friendlyUploadError(err) } : i))
      );
    }
  };

  const uploadFiles = useCallback(
    async (files: { file: File; relativePath: string }[]) => {
      const newItems: UploadItem[] = [];
      for (const f of files) {
        const check = isValidMediaFile(f.file);
        newItems.push({
          id: `${f.file.name}_${Math.random().toString(36).slice(2, 8)}`,
          file: f.file,
          relativePath: f.relativePath,
          progress: 0,
          status: check.ok ? "queued" : "error",
          error: check.ok ? undefined : check.reason,
          stage: "idle",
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
    setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, status: "processing", error: undefined, autoRetryAt: undefined, retrying: true, stage: "uploaded" } : i)));
    try {
      await triggerProcessing(getBrandId(), item.assetId);
      setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, retrying: false } : i)));
    } catch (err: any) {
      // The upload itself is safe; only this processing attempt failed.
      setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, status: "error", retrying: false, error: err?.message || "Oyinca failed to start." } : i)));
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
            ? "border-blue-500 bg-blue-500/5 dark:bg-blue-500/10"
            : "hover:border-slate-400 dark:hover:border-white/20"
        }`}
        style={!isDragging ? { backgroundColor: 'var(--surface-recessed)', borderColor: 'var(--border-interactive)' } : undefined}
      >
        <div className="h-10 w-10 rounded-[var(--radius-md)] flex items-center justify-center mx-auto mb-3" style={{ backgroundColor: 'var(--accent-secondary-subtle)', color: 'var(--accent-secondary)' }}>
          <UploadCloud className="h-5 w-5" />
        </div>

        <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white mb-1">
          Drag and drop videos or photos here
        </p>
        <p className="text-[11px] sm:text-xs text-slate-400 dark:text-zinc-500 mb-4">
          Photos: JPEG, PNG, WebP, GIF. Videos: MP4, MOV, WebM up to 14 MB.
        </p>

        <div className="flex flex-wrap justify-center items-center gap-3">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-4 rounded-[var(--radius-md)] text-xs font-semibold transition flex items-center space-x-1.5 touch-target btn-primary-gradient"
          >
            <FileUp className="h-3.5 w-3.5" />
            <span>Choose Files</span>
          </button>

          <button
            type="button"
            onClick={() => folderInputRef.current?.click()}
            className="px-4 rounded-[var(--radius-md)] text-xs font-semibold transition flex items-center space-x-1.5 touch-target btn-secondary"
          >
            <FolderUp className="h-3.5 w-3.5" />
            <span>Choose Folder</span>
          </button>
        </div>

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
              className="flex items-start justify-between rounded-xl border border-slate-200/60 dark:border-white/10 bg-white dark:bg-[#12151D] px-4 py-3 text-xs gap-3"
            >
              <div className="min-w-0 flex-1">
                <span className="truncate block max-w-full font-mono font-semibold text-slate-900 dark:text-white">
                  {item.relativePath}
                </span>
                <StageChecklist item={item} />
              </div>

              <div className="shrink-0 flex items-center space-x-2">
                {item.status === "uploading" && (
                  <>
                    <span className="text-amber-500 font-bold flex items-center space-x-1.5">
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
                  <span className="text-sky-500 font-bold flex items-center space-x-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Processing</span>
                  </span>
                )}

                {item.status === "done" && (
                  <span className="text-emerald-500 font-bold flex items-center space-x-1">
                    <CheckCircle className="h-3.5 w-3.5" />
                    <span>{mode === "carousel" ? "Added to carousel" : item.terminal === "scheduled" ? "Scheduled" : "In Approval Queue"}</span>
                  </span>
                )}

                {item.status === "error" && (
                  <div className="flex items-start gap-2 min-w-0 max-w-[280px]">
                    <span className="text-red-500 font-semibold flex items-start gap-1 min-w-0" title={item.error}>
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
                      className="p-1 rounded bg-red-500/10 hover:bg-red-500/20 text-red-400 font-bold text-[11px] flex items-center space-x-1 shrink-0 disabled:opacity-50"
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
