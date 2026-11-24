"use client";
import { errorText, plainFailure } from '@/lib/errors';
import { currentStepLabel, stageFromAsset } from '@/lib/processing-stages';
import React, { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Image from 'next/image';
import { motion, AnimatePresence } from 'framer-motion';
import UploadDropzone from "@/components/media/UploadDropzone";
import EmptyState from "@/components/ui/EmptyState";
import { SkeletonCardGrid } from "@/components/ui/Skeleton";
import { apiFetch, brandFetch, getBrandId, isAuthenticated, API_BASE } from '@/lib/api';
import SectionHeader from '@/components/ui/SectionHeader';
import RetryPanel from '@/components/ui/RetryPanel';
import { useEngineEvents } from '@/lib/useEngineEvents';
import { GoogleDriveLogo } from '@/components/icons/platform-logos';
import { pickGoogleDriveFolder } from '@/lib/googleDrivePicker';
import { GOOGLE_DRIVE_ENABLED } from '@/lib/featureFlags';
import {
  Trash2, Film, Loader2, AlertCircle, CheckCircle2, MoreVertical,
  RefreshCw, FolderSync, LogOut, X, Upload, Images, Image as ImageIcon,
  ArrowUp, ArrowDown, CheckSquare, Square, Wand2, Search,
} from 'lucide-react';

interface MediaAsset {
  id: string;
  filename: string;
  mimeType: string;
  blobUrl: string | null;
  status: 'PENDING' | 'PROCESSING' | 'READY' | 'SCHEDULED' | 'PUBLISHED' | 'FAILED';
  lastErrorMessage?: string | null;
  createdAt: string;
  processingIntent?: string;
  processingAttempts?: number;
  processingNextAttemptAt?: string | null;
  processingStage?: string | null;
  // P1 media intelligence: the AI-derived category/pillar, once the Oyinca
  // Engine pipeline has run on this asset (null until then -- never guessed).
  contentCategory?: string | null;
  contentPillar?: string | null;
  // Content-library intelligence: the real Gemini vision description of
  // what's actually in this specific file (null for videos, or for assets
  // whose topic came from the filename-heuristic fallback rather than a
  // real vision call). Powers the search box below so the library is
  // searchable by what's actually depicted, not just filename.
  visionTopic?: string | null;
  // Whether this asset already belongs to a post (single or carousel).
  // Only assets with no linkedPostId are eligible to be picked into a new
  // Carousel/Single composer selection -- everything else is already
  // spoken for by the automatic pipeline or a previous composer post.
  linkedPostId?: string | null;
}

/** One photo or video staged in the manual Single/Carousel composer, in the order the user arranged it. */
interface CarouselItem {
  id: string;
  filename: string;
  blobUrl: string;
  mimeType: string;
}

// Matches the API's limit (Instagram carousels hold 10; TikTok photo posts 35).
const MAX_CAROUSEL_ITEMS = 10;

const CATEGORY_LABEL: Record<string, string> = {
  promotional: 'Promotional',
  educational: 'Educational',
  behind_the_scenes: 'Behind the scenes',
  product: 'Product',
  general: 'General',
};

interface GoogleDriveConfig {
  id: string;
  status: string;
  driveFolderId: string;
  folderName: string;
  accountEmail: string;
  updatedAt: string;
}

const STATUS_LABEL: Record<string, { label: string; className: string }> = {
  PENDING: { label: 'Uploaded', className: 'bg-slate-500/20 text-slate-300 border-slate-500/30' },
  PROCESSING: { label: 'Oyinca is preparing this…', className: 'bg-[var(--accent-warning)]/20 text-[var(--accent-warning)] border-[var(--accent-warning)]/30' },
  READY: { label: 'Ready for review', className: 'bg-sky-500/20 text-sky-400 border-sky-500/30' },
  SCHEDULED: { label: 'Scheduled', className: 'bg-[var(--accent-success)]/20 text-[var(--accent-success)] border-[var(--accent-success)]/30' },
  PUBLISHED: { label: 'Published', className: 'bg-[var(--accent-success)]/20 text-[var(--accent-success)] border-[var(--accent-success)]/30' },
  FAILED: { label: 'Failed', className: 'bg-[var(--accent-error)]/20 text-[var(--accent-error)] border-[var(--accent-error)]/30' },
};

/** An upload whose processing never started (e.g. the queue was down). */
const STALLED_AFTER_MS = 2 * 60_000;
function isStalledUpload(asset: MediaAsset, now: number): boolean {
  return asset.status === 'PENDING'
    && (asset.processingIntent ?? 'SINGLE') === 'SINGLE'
    && !asset.processingAttempts
    && !asset.linkedPostId
    && now - new Date(asset.createdAt).getTime() > STALLED_AFTER_MS;
}
function retryScheduledAt(asset: MediaAsset): number | null {
  return asset.status === 'FAILED' && asset.processingNextAttemptAt ? new Date(asset.processingNextAttemptAt).getTime() : null;
}

/**
 * While Google Drive import is paused nothing about Drive is shown. This only
 * clears a stale "connected" marker an earlier session may have left in the
 * browser, and drops any leftover ?error/?success params from an old link.
 */
function DrivePausedCleanup() {
  useEffect(() => {
    try { localStorage.removeItem('amai_connected_google'); } catch {}
    if (window.location.search) window.history.replaceState({}, document.title, window.location.pathname);
  }, []);
  return null;
}

function MediaSourceSection() {
  const searchParams = useSearchParams();
  const [googleDrive, setGoogleDrive] = useState<GoogleDriveConfig | null>(null);
  const [localGoogle, setLocalGoogle] = useState<{ email: string; folderName?: string } | null>(null);
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [updatingFolder, setUpdatingFolder] = useState(false);

  const fetchDriveStatus = useCallback(async () => {
    try {
      const data = await apiFetch<{ googleDrive?: GoogleDriveConfig }>('/oauth/accounts');
      if (data?.googleDrive) setGoogleDrive(data.googleDrive);
    } catch {
      // Non-fatal — the card just shows "not connected" until this succeeds.
    }
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        const g = localStorage.getItem('amai_connected_google');
        if (g) setLocalGoogle(JSON.parse(g));
      } catch {}
    }
    fetchDriveStatus();
  }, [fetchDriveStatus]);

  useEffect(() => {
    const success = searchParams.get('success');
    const error = searchParams.get('error');
    const platform = searchParams.get('platform');
    const account = searchParams.get('account');

    if (success && platform) {
      const gData = { email: account || 'Google Account', folderName: 'content', connectedAt: new Date().toISOString() };
      localStorage.setItem('amai_connected_google', JSON.stringify(gData));
      setLocalGoogle(gData);
      setMessage({ text: `Google Drive connected${account ? ` (${account})` : ''}.`, type: 'success' });
      window.history.replaceState({}, document.title, window.location.pathname);
      fetchDriveStatus();
    } else if (error) {
      setMessage({ text: error, type: 'error' });
      window.history.replaceState({}, document.title, window.location.pathname);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isConnected = googleDrive?.status === 'CONNECTED' || !!localGoogle;
  const email = googleDrive?.accountEmail || localGoogle?.email || 'Google Workspace';
  const folder = googleDrive?.folderName || localGoogle?.folderName || 'content';

  const handleConnect = () => {
    // Security audit fix (3.5): this is a full browser navigation
    // (window.location.href), which can't carry an Authorization header --
    // that's why the token used to be appended as a `?token=` query param.
    // With the session now in an httpOnly cookie, the browser attaches it
    // automatically to this same-origin navigation, so there's nothing left
    // to append. google/connect still re-verifies brand membership
    // server-side regardless (see OAuthController.assertBrandAccess).
    if (!isAuthenticated()) { window.location.href = '/login'; return; }
    window.location.href = `${API_BASE}/oauth/google/connect?brandId=${encodeURIComponent(getBrandId())}`;
  };

  const handleDisconnect = async () => {
    try {
      await apiFetch(`/oauth/google/disconnect?brandId=${getBrandId()}`, { method: 'DELETE' });
    } catch {}
    localStorage.removeItem('amai_connected_google');
    setLocalGoogle(null);
    setGoogleDrive(null);
    setMenuOpen(false);
    setMessage({ text: 'Google Drive disconnected.', type: 'success' });
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    setMenuOpen(false);
    try {
      const result = await brandFetch<{ ingested: number; connected: boolean }>('/engine/sync-drive', { method: 'POST' });
      if (!result.connected) {
        setMessage({ text: 'Connect a Drive folder first.', type: 'error' });
      } else if (result.ingested > 0) {
        setMessage({ text: `Synced. Imported ${result.ingested} new file${result.ingested === 1 ? '' : 's'}.`, type: 'success' });
      } else {
        setMessage({ text: 'Synced. No new files.', type: 'success' });
      }
    } catch (e) {
      setMessage({ text: errorText(e) || 'Sync failed. Try again.', type: 'error' });
    } finally {
      setSyncing(false);
    }
  };

  /**
   * Opens Google's own Picker UI (drive.file-scoped, see
   * lib/googleDrivePicker.ts) instead of the old dropdown backed by a
   * backend `files.list` call across the user's entire Drive -- that
   * approach needed the drive.readonly scope, which is why it's gone.
   * Picking a folder here is also what grants the app drive.file access to
   * it, so the existing POST /oauth/google/select-folder call below (and
   * the backend's later per-folder file listing) needs no changes.
   */
  const handleChooseFolder = async () => {
    setMenuOpen(false);
    setUpdatingFolder(true);
    try {
      const chosen = await pickGoogleDriveFolder();
      if (!chosen) {
        setUpdatingFolder(false);
        return;
      }
      await apiFetch('/oauth/google/select-folder', {
        method: 'POST',
        body: JSON.stringify({ brandId: getBrandId(), folderId: chosen.id, folderName: chosen.name }),
      });
      setMessage({ text: `Watching folder "${chosen.name}".`, type: 'success' });
      fetchDriveStatus();
    } catch (e) {
      setMessage({ text: errorText(e) || 'Couldn’t change the folder. Try again.', type: 'error' });
    } finally {
      setUpdatingFolder(false);
    }
  };

  return (
    <div className="exec-card p-5 sm:p-6">
      <h2 className="text-h3 mb-4" style={{ color: 'var(--text-primary)' }}>Import new files</h2>

      <AnimatePresence>
        {message && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className={`mb-3 p-3 rounded-xl text-xs font-semibold flex items-center justify-between border ${
              message.type === 'success'
                ? 'bg-[var(--accent-success)]/10 text-[var(--accent-success)] border-[var(--accent-success)]/20'
                : 'bg-[var(--accent-error)]/10 text-[var(--accent-error)] border-[var(--accent-error)]/20'
            }`}
          >
            <span>{message.text}</span>
            <button onClick={() => setMessage(null)} style={{ color: 'var(--text-secondary)' }}>
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="grid grid-cols-1 gap-4">
        {/* Google Drive */}
        <div className="surface-tile p-4 space-y-3 relative">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <div className="h-9 w-9 rounded-lg flex items-center justify-center p-1.5" style={{ backgroundColor: 'var(--bg-surface-raised)' }}>
                <GoogleDriveLogo className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>Google Drive</p>
                <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>Sync a folder</p>
              </div>
            </div>

            {isConnected ? (
              <div className="relative">
                <button
                  onClick={() => setMenuOpen(!menuOpen)}
                  className="h-8 w-8 rounded-lg border flex items-center justify-center touch-target"
                  style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}
                >
                  <MoreVertical className="h-4 w-4" />
                </button>
                <AnimatePresence>
                  {menuOpen && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.95, y: 5 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.95, y: 5 }}
                      className="absolute right-0 top-10 w-44 rounded-xl border shadow-2xl p-1.5 z-30 text-xs font-semibold space-y-0.5"
                      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--card-border)' }}
                    >
                      <button
                        onClick={handleSyncNow}
                        disabled={syncing}
                        className="w-full text-left px-3 py-2 rounded-lg flex items-center space-x-2 touch-target disabled:opacity-50"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        <RefreshCw className={`h-3.5 w-3.5 text-blue-500 ${syncing ? 'animate-spin' : ''}`} />
                        <span>{syncing ? 'Syncing…' : 'Sync now'}</span>
                      </button>
                      <button
                        onClick={handleChooseFolder}
                        disabled={updatingFolder}
                        className="w-full text-left px-3 py-2 rounded-lg flex items-center space-x-2 touch-target disabled:opacity-50"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        <FolderSync className="h-3.5 w-3.5 text-blue-500" />
                        <span>{updatingFolder ? 'Opening picker…' : 'Change folder'}</span>
                      </button>
                      <button
                        onClick={handleDisconnect}
                        className="w-full text-left px-3 py-2 rounded-lg text-[var(--accent-error)] flex items-center space-x-2 touch-target"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Disconnect</span>
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            ) : (
              <button
                onClick={handleConnect}
                className="px-3 py-1.5 rounded-lg text-xs font-bold transition shadow-sm btn-gold-cta touch-target"
              >
                Connect
              </button>
            )}
          </div>

          {isConnected ? (
            <div className="p-2.5 rounded-lg border text-[11px] space-y-1" style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)' }}>
              <div className="flex items-center justify-between">
                <span className="flex items-center space-x-1 font-bold text-[var(--accent-success)]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Watching</span>
                </span>
                <span className="font-mono font-bold" style={{ color: 'var(--text-primary)' }}>/{folder}</span>
              </div>
              <p style={{ color: 'var(--text-secondary)' }}>{email}</p>
            </div>
          ) : (
            <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              Connect a folder and Oyinca imports new files from it.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export default function MediaLibraryPage() {
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // Content-library search: filters the grid client-side by filename or
  // vision-derived description (all assets are already fetched in one
  // capped request, so no separate search endpoint is needed for this).
  const [librarySearch, setLibrarySearch] = useState('');
  const filteredAssets = librarySearch.trim()
    ? assets.filter((a) => {
        const q = librarySearch.trim().toLowerCase();
        return a.filename?.toLowerCase().includes(q) || a.visionTopic?.toLowerCase().includes(q);
      })
    : assets;

  // ── Manual composer: Single Image / Carousel ──────────────────────────
  // 'single' is the existing, unchanged behavior: every uploaded file
  // immediately becomes its own post via the automatic Oyinca
  // pipeline (1 image -> 1 caption -> 1 hashtag set -> 1 post). 'carousel'
  // routes through the new manual composer below: photos and videos (any
  // mix) are staged, not auto-posted, until the user explicitly hits
  // "Create carousel" -- that's what makes "upload 5 files" mean ONE
  // post with 5 items instead of 5 separate posts.
  const [composerMode, setComposerMode] = useState<'single' | 'carousel'>('single');
  // The Single / Carousel switch stays out of the way until a carousel is asked for.
  const [showPostType, setShowPostType] = useState(false);
  const [carouselItems, setCarouselItems] = useState<CarouselItem[]>([]);
  const [composing, setComposing] = useState(false);
  const [composeMessage, setComposeMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [retryingAssetIds, setRetryingAssetIds] = useState<Set<string>>(() => new Set());

  // Automatic retries already scheduled by the server (or uploads whose
  // processing never started) are resumed when the library is open, so
  // recovery does not depend on the background queue being available.
  // The server re-checks due time and attempt limits; at most two per load.
  const resumedRef = useRef<Set<string>>(new Set());
  const resumeDueWork = useCallback((list: MediaAsset[]) => {
    const now = Date.now();
    const due = list.filter((asset) => {
      const key = `${asset.id}@${asset.processingNextAttemptAt ?? 'start'}`;
      if (resumedRef.current.has(key)) return false;
      const retryAt = retryScheduledAt(asset);
      return isStalledUpload(asset, now) || (retryAt !== null && retryAt <= now && (asset.processingAttempts ?? 0) < 3);
    }).slice(0, 2);
    for (const asset of due) {
      resumedRef.current.add(`${asset.id}@${asset.processingNextAttemptAt ?? 'start'}`);
      void brandFetch(`/media/assets/${asset.id}/process?mode=auto`, { method: 'POST' }).catch(() => { /* the next refresh shows the state */ });
    }
  }, []);

  const [libraryError, setLibraryError] = useState(false);
  const fetchMediaAssets = useCallback(async () => {
    try {
      const data = await brandFetch<MediaAsset[]>('/media/assets');
      setAssets(Array.isArray(data) ? data : []);
      if (Array.isArray(data)) resumeDueWork(data);
      setLibraryError(false);
    } catch {
      setLibraryError(true);
    } finally {
      setLoading(false);
    }
  }, [resumeDueWork]);

  useEffect(() => { fetchMediaAssets(); }, [fetchMediaAssets]);

  // Live updates: as soon as Oyinca finishes analysing/preparing an
  // uploaded file (whether it came from a direct upload or a Drive sync),
  // this refetches so the status badge updates without a page refresh. A
  // full refetch (rather than patching just the one asset) is deliberate —
  // it also catches Google Drive imports and any other brand activity that
  // didn't originate from this tab's own upload flow.
  useEngineEvents((event) => {
    if (event.mediaAssetId || event.type === 'MEDIA_UPLOADED') {
      fetchMediaAssets();
    }
  });

  const handleUploaded = (asset: MediaAsset) => {
    // Optimistic insert — the asset appears in the grid the instant
    // register() resolves, instead of waiting on a round-trip refetch.
    // register() now returns immediately after the DB write (it no longer
    // blocks on the AI pipeline), so this reflects the true PENDING state;
    // the SSE listener above reconciles it to PROCESSING/READY/SCHEDULED/
    // FAILED as Oyinca actually works through it.
    setAssets((prev) => (prev.some((a) => a.id === asset.id) ? prev : [asset, ...prev]));
  };

  const handleDeleteAsset = async (id: string) => {
    const prev = assets;
    setAssets(assets.filter((a) => a.id !== id));
    setCarouselItems((c) => c.filter((i) => i.id !== id));
    try {
      await brandFetch(`/media/assets/${id}`, { method: 'DELETE' });
    } catch (e) {
      setAssets(prev); // revert on failure
      setError(errorText(e) || 'Couldn’t delete that file. Try again.');
    }
  };

  const handleRetryGeneration = async (asset: MediaAsset) => {
    if (retryingAssetIds.has(asset.id)) return;
    setRetryingAssetIds((prev) => new Set(prev).add(asset.id));
    setAssets((prev) => prev.map((item) => item.id === asset.id
      ? { ...item, status: 'PROCESSING', lastErrorMessage: null }
      : item));
    try {
      const updated = await brandFetch<MediaAsset>(`/media/assets/${asset.id}/process`, { method: 'POST' });
      setAssets((prev) => prev.map((item) => item.id === asset.id ? { ...item, ...updated } : item));
      if (updated.status === 'FAILED') {
        setError(plainFailure(updated.lastErrorMessage) || 'Your file is saved, but captions are unavailable right now. Try again in a few minutes.');
      }
    } catch (e) {
      setAssets((prev) => prev.map((item) => item.id === asset.id
        ? { ...item, status: 'FAILED', lastErrorMessage: errorText(e) || asset.lastErrorMessage }
        : item));
      setError(errorText(e) || 'Your file is saved, but the caption couldn’t be retried. Try again.');
    } finally {
      setRetryingAssetIds((prev) => {
        const next = new Set(prev);
        next.delete(asset.id);
        return next;
      });
    }
  };

  // A freshly-uploaded image in Carousel mode: add it to the staged
  // selection, up to the hard 10-item cap. Never silently drops it —
  // beyond the cap, the file is still uploaded and sits in the library
  // (selectable manually below), it's just not auto-added to this batch.
  const handleCarouselAssetReady = (asset: CarouselItem) => {
    setCarouselItems((prev) => {
      if (prev.some((i) => i.id === asset.id)) return prev;
      if (prev.length >= MAX_CAROUSEL_ITEMS) {
        setComposeMessage({ text: `A carousel holds up to ${MAX_CAROUSEL_ITEMS} items.`, type: 'error' });
        return prev;
      }
      return [...prev, asset];
    });
    // Keep the grid in sync so the eligibility check (linkedPostId) below
    // reflects newly-uploaded assets without waiting for a full refetch.
    fetchMediaAssets();
  };

  const toggleAssetForCarousel = (asset: MediaAsset) => {
    if (!asset.blobUrl) return;
    setCarouselItems((prev) => {
      if (prev.some((i) => i.id === asset.id)) {
        return prev.filter((i) => i.id !== asset.id);
      }
      if (prev.length >= MAX_CAROUSEL_ITEMS) {
        setComposeMessage({ text: `A carousel holds up to ${MAX_CAROUSEL_ITEMS} items.`, type: 'error' });
        return prev;
      }
      return [...prev, { id: asset.id, filename: asset.filename, blobUrl: asset.blobUrl!, mimeType: asset.mimeType }];
    });
  };

  const moveCarouselItem = (index: number, direction: -1 | 1) => {
    setCarouselItems((prev) => {
      const next = [...prev];
      const target = index + direction;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const removeCarouselItem = (id: string) => {
    setCarouselItems((prev) => prev.filter((i) => i.id !== id));
  };

  const handleComposeCarousel = async () => {
    if (carouselItems.length < 2) return;
    setComposing(true);
    setComposeMessage(null);
    try {
      await brandFetch('/posts/compose', {
        method: 'POST',
        body: JSON.stringify({ mediaAssetIds: carouselItems.map((i) => i.id), postType: 'CAROUSEL' }),
      });
      setComposeMessage({ text: `Carousel created with ${carouselItems.length} items. It’s ready to review.`, type: 'success' });
      setCarouselItems([]);
      fetchMediaAssets();
    } catch (e) {
      setComposeMessage({ text: errorText(e) || 'Couldn’t create the carousel. Try again.', type: 'error' });
    } finally {
      setComposing(false);
    }
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-24 sm:pb-12">
      <SectionHeader title="Upload" subtitle="Add a video or photo. Oyinca writes the caption and picks a time." />

      {error && (
        <div className="p-3.5 rounded-[var(--radius-lg)] border text-xs font-semibold flex items-center space-x-2" style={{ backgroundColor: 'var(--accent-error-subtle)', borderColor: 'var(--accent-error)', color: 'var(--accent-error)' }}>
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Upload Dropzone Component */}
      <div data-tour="tour-upload-dropzone" className="exec-card card-pad space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h2 className="text-h3" style={{ color: 'var(--text-primary)' }}>New post</h2>

          {/* One file = one post is the default and needs no choice. The
              Single / Carousel switch only appears once someone asks for a
              carousel (below), so a first upload has one thing to press. */}
          {showPostType && (
            <div className="inline-flex rounded-xl border p-1 gap-1" style={{ backgroundColor: 'var(--bg-surface-sunken)', borderColor: 'var(--card-border)' }}>
              <button
                type="button"
                aria-pressed={composerMode === 'single'}
                onClick={() => setComposerMode('single')}
                className={`touch-target px-3 py-1.5 rounded-lg text-xs font-bold flex items-center space-x-1.5 transition ${composerMode === 'single' ? 'btn-emerald-cta' : ''}`}
                style={composerMode !== 'single' ? { color: 'var(--text-secondary)' } : undefined}
              >
                <ImageIcon className="h-3.5 w-3.5" />
                <span>Single post</span>
              </button>
              <button
                type="button"
                aria-pressed={composerMode === 'carousel'}
                onClick={() => setComposerMode('carousel')}
                className={`touch-target px-3 py-1.5 rounded-lg text-xs font-bold flex items-center space-x-1.5 transition ${composerMode === 'carousel' ? 'btn-emerald-cta' : ''}`}
                style={composerMode !== 'carousel' ? { color: 'var(--text-secondary)' } : undefined}
              >
                <Images className="h-3.5 w-3.5" />
                <span>Carousel</span>
              </button>
            </div>
          )}
        </div>

        {composerMode === 'carousel' && (
          <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>
            2 to 5 photos become one post. Upload them here or pick from your uploads below.
          </p>
        )}

        <UploadDropzone
          // register returns the full MediaAsset row; the dropzone only types what it reads.
          onUploaded={(asset) => handleUploaded(asset as unknown as MediaAsset)}
          mode={composerMode}
          onCarouselAssetReady={handleCarouselAssetReady}
        />

        {!showPostType && (
          <div className="rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:justify-between" style={{ borderColor: 'var(--card-border)', backgroundColor: 'var(--bg-surface-sunken)' }}>
            <p className="text-body-sm" style={{ color: 'var(--text-secondary)' }}>
              Each photo or video becomes its own post. Want one post with several photos?
            </p>
            <button
              type="button"
              onClick={() => { setShowPostType(true); setComposerMode('carousel'); }}
              className="touch-target shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl border px-4 text-body-sm font-semibold"
              style={{ borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}
            >
              <Images className="h-4 w-4" aria-hidden />
              Make a carousel
            </button>
          </div>
        )}

        {composerMode === 'carousel' && (
          <div className="rounded-xl border p-4 space-y-3" style={{ backgroundColor: 'var(--bg-surface-raised)', borderColor: 'var(--card-border)' }}>
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold flex items-center space-x-1.5" style={{ color: 'var(--text-primary)' }}>
                <Images className="h-3.5 w-3.5" />
                <span>Carousel ({carouselItems.length}/{MAX_CAROUSEL_ITEMS})</span>
              </h3>
              {carouselItems.length > 0 && (
                <button onClick={() => setCarouselItems([])} className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                  Clear all
                </button>
              )}
            </div>

            <AnimatePresence>
              {composeMessage && (
                <motion.div
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  className={`p-2.5 rounded-lg text-[11px] font-semibold flex items-center justify-between border ${
                    composeMessage.type === 'success'
                      ? 'bg-[var(--accent-success)]/10 text-[var(--accent-success)] border-[var(--accent-success)]/20'
                      : 'bg-[var(--accent-error)]/10 text-[var(--accent-error)] border-[var(--accent-error)]/20'
                  }`}
                >
                  <span>{composeMessage.text}</span>
                  <button onClick={() => setComposeMessage(null)}><X className="h-3 w-3" /></button>
                </motion.div>
              )}
            </AnimatePresence>

            {carouselItems.length === 0 ? (
              <p className="text-[11px] text-center py-3" style={{ color: 'var(--text-muted)' }}>
                Upload above or pick from your library below. Items post in this order.
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {carouselItems.map((item, i) => (
                  <div key={item.id} className="relative aspect-[3/4] rounded-xl overflow-hidden border" style={{ borderColor: 'var(--card-border)' }}>
                    {item.mimeType?.startsWith('video') ? (
                      <div className="relative w-full h-full bg-zinc-900">
                        <video src={item.blobUrl} preload="metadata" muted playsInline className="w-full h-full object-cover" />
                        <Film className="absolute top-2 right-2 h-4 w-4 text-[var(--accent-warning)] drop-shadow" />
                      </div>
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={item.blobUrl} alt={item.filename} className="w-full h-full object-cover" />
                    )}
                    <span className="absolute top-2 left-2 h-6 w-6 rounded-full bg-black/70 text-white text-xs font-bold flex items-center justify-center">{i + 1}</span>
                    {/* Always visible: touch screens have no hover. */}
                    <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 p-1.5 bg-gradient-to-t from-black/75 to-transparent">
                      <div className="flex gap-1">
                        <button type="button" aria-label={`Move item ${i + 1} earlier`} onClick={() => moveCarouselItem(i, -1)} disabled={i === 0} className="h-9 w-9 flex items-center justify-center rounded-lg bg-white/25 disabled:opacity-30 text-white">
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <button type="button" aria-label={`Move item ${i + 1} later`} onClick={() => moveCarouselItem(i, 1)} disabled={i === carouselItems.length - 1} className="h-9 w-9 flex items-center justify-center rounded-lg bg-white/25 disabled:opacity-30 text-white">
                          <ArrowDown className="h-4 w-4" />
                        </button>
                      </div>
                      <button type="button" aria-label={`Remove item ${i + 1}`} onClick={() => removeCarouselItem(item.id)} className="h-9 w-9 flex items-center justify-center rounded-lg bg-[var(--accent-error)] text-white">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Proactive TikTok compatibility warning: the backend only
                enforces this at actual publish time (composeManualPost
                deliberately allows any mix through to Approval Queue --
                see engine.service.ts's comment on why), which meant a user
                could build an invalid carousel, get it approved/scheduled,
                and only find out it can't publish minutes or hours later.
                Since TikTok is the only fully-enabled platform today
                (INSTAGRAM_ENABLED=false), catching this before submission
                is a real, safe improvement -- warns, doesn't block, so
                nothing changes for a future Instagram-only or multi-
                platform brand once that's re-enabled. */}
            {(() => {
              const videoCount = carouselItems.filter((i) => i.mimeType?.startsWith('video/')).length;
              const imageCount = carouselItems.length - videoCount;
              if (videoCount > 0 && imageCount > 0) {
                return (
                  <div className="p-2.5 rounded-lg text-[11px] font-semibold flex items-center gap-2 border bg-[var(--accent-warning)]/10 text-[var(--accent-warning)] border-[var(--accent-warning)]/20">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>TikTok can&apos;t post a carousel that mixes photos and videos. Use all photos or one video.</span>
                  </div>
                );
              }
              if (videoCount > 1) {
                return (
                  <div className="p-2.5 rounded-lg text-[11px] font-semibold flex items-center gap-2 border bg-[var(--accent-warning)]/10 text-[var(--accent-warning)] border-[var(--accent-warning)]/20">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>TikTok allows one video per post. Keep one video, or post them separately.</span>
                  </div>
                );
              }
              return null;
            })()}

            <div className="flex items-center justify-between pt-1">
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {carouselItems.length < 2 ? 'Add at least 2 items to make a carousel.' : 'Items post in this order. TikTok carousels are photos only.'}
              </p>
              <button
                onClick={handleComposeCarousel}
                disabled={carouselItems.length < 2 || composing}
                className="px-4 py-2 rounded-xl text-xs font-bold text-white transition flex items-center space-x-1.5 shadow-md btn-emerald-cta disabled:opacity-40"
              >
                {composing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                <span>Create carousel</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Automatic import (Google Drive) — secondary to direct upload. Paused: see GOOGLE_DRIVE_ENABLED. */}
      <Suspense fallback={null}>
        {GOOGLE_DRIVE_ENABLED ? <MediaSourceSection /> : <DrivePausedCleanup />}
      </Suspense>

      {/* Media Gallery */}
      <div className="exec-card p-5 sm:p-6 space-y-5">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h2 className="text-h3" style={{ color: 'var(--text-primary)' }}>Your uploads</h2>
          <div className="flex items-center gap-3 w-full sm:w-auto">
            {assets.length > 0 && (
              <label className="relative flex-1 sm:flex-none sm:w-60">
                <span className="sr-only">Search your uploads</span>
                <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5" style={{ color: 'var(--text-muted)' }} />
                <input
                  type="search"
                  value={librarySearch}
                  onChange={(e) => setLibrarySearch(e.target.value)}
                  placeholder="Search"
                  className="input-compact w-full h-10 rounded-[var(--radius-md)] border pl-8 pr-3 leading-none"
                  style={{ borderColor: 'var(--card-border)', backgroundColor: 'var(--bg-surface-sunken)', color: 'var(--text-primary)' }}
                />
              </label>
            )}
            <span className="text-caption whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
              {librarySearch.trim() ? `${filteredAssets.length} of ${assets.length}` : `${assets.length} ${assets.length === 1 ? 'file' : 'files'}`}
            </span>
          </div>
        </div>

        {loading ? (
          <SkeletonCardGrid count={10} />
        ) : libraryError ? (
          <RetryPanel message="Couldn’t load. Your files are safe." onRetry={() => { setLoading(true); void fetchMediaAssets(); }} label="Try again" />
        ) : assets.length === 0 ? (
          <EmptyState
            icon={<Upload className="h-6 w-6" />}
            title="Nothing here yet"
            description="Your uploads show up here."
          />
        ) : filteredAssets.length === 0 ? (
          <EmptyState
            icon={<Upload className="h-6 w-6" />}
            title="No matches"
            description="Nothing matches that search."
          />
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
            {filteredAssets.map((asset) => {
              const stalled = isStalledUpload(asset, Date.now());
              const retryAt = retryScheduledAt(asset);
              const statusInfo = stalled
                ? { label: 'Waiting to start', className: STATUS_LABEL.PENDING.className }
                : retryAt && retryAt > Date.now()
                  ? { label: 'Retrying soon', className: STATUS_LABEL.PROCESSING.className }
                  : asset.status === 'PROCESSING'
                    // The step the server has confirmed, not a generic "preparing".
                    ? { label: `${currentStepLabel(stageFromAsset(asset))}…`, className: STATUS_LABEL.PROCESSING.className }
                    : STATUS_LABEL[asset.status] || STATUS_LABEL.PENDING;
              // Carousel-mode selection: any photo or video not already
              // linked to another post can be picked into the batch above,
              // in any order/mix -- an asset that's already
              // SCHEDULED/PUBLISHED as its own single post (or part of
              // another carousel) can't also be reused here.
              const isEligibleForCarousel = composerMode === 'carousel' && !asset.linkedPostId && !!asset.blobUrl;
              const isSelectedForCarousel = carouselItems.some((i) => i.id === asset.id);
              return (
                <div
                  key={asset.id}
                  onClick={isEligibleForCarousel ? () => toggleAssetForCarousel(asset) : undefined}
                  title={asset.visionTopic || asset.filename}
                  className={`group relative aspect-square rounded-[var(--radius-lg)] border overflow-hidden transition-all duration-200 ${isEligibleForCarousel ? 'cursor-pointer' : ''} ${
                    composerMode === 'carousel' && !isEligibleForCarousel ? 'opacity-40' : ''
                  }`}
                  style={{
                    borderColor: isSelectedForCarousel ? 'var(--accent-primary, #10b981)' : 'var(--card-border)',
                    backgroundColor: 'var(--bg-surface-sunken)',
                    ...(isSelectedForCarousel ? { boxShadow: '0 0 0 2px var(--accent-primary, #10b981)' } : {}),
                  }}
                >
                  {composerMode === 'carousel' && isEligibleForCarousel && (
                    <div className="absolute top-2 right-2 z-10">
                      {isSelectedForCarousel ? (
                        <CheckSquare className="h-5 w-5 text-[var(--accent-success)] drop-shadow" />
                      ) : (
                        <Square className="h-5 w-5 text-white/80 drop-shadow" />
                      )}
                    </div>
                  )}

                  {asset.blobUrl ? (
                    asset.mimeType?.startsWith('video') ? (
                      <div className="relative w-full h-full bg-zinc-900">
                        {/* preload="metadata" pulls just enough of the file to
                            render the first frame as a real thumbnail, without
                            downloading the whole video. */}
                        <video
                          src={asset.blobUrl}
                          preload="metadata"
                          muted
                          playsInline
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute bottom-1 left-1 right-1 flex items-center space-x-1 bg-black/60 rounded px-1.5 py-0.5">
                          <Film className="h-3 w-3 text-[var(--accent-warning)] shrink-0" />
                          <span className="text-[11px] font-mono truncate text-white">{asset.filename}</span>
                        </div>
                      </div>
                    ) : (
                      <Image
                        src={asset.blobUrl}
                        alt={asset.filename || "Uploaded media"}
                        fill
                        loading="lazy"
                        sizes="(max-width: 640px) 50vw, (max-width: 768px) 33vw, (max-width: 1024px) 25vw, 20vw"
                        className="object-cover"
                      />
                    )
                  ) : (
                    // No stored file: published media is removed once the platform
                    // has its copy; anything else simply has no preview. Never
                    // label a failed or pending upload as published.
                    <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center" style={{ background: 'var(--surface-recessed)' }}>
                      {asset.status === 'PUBLISHED'
                        ? <CheckCircle2 className="h-6 w-6 mb-1" style={{ color: 'var(--accent-success)' }} aria-hidden />
                        : <Film className="h-6 w-6 mb-1" style={{ color: 'var(--text-muted)' }} aria-hidden />}
                      <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                        {asset.status === 'PUBLISHED' ? 'Live on your account' : 'No preview'}
                      </span>
                      <span className="text-[11px] truncate w-full mt-0.5" style={{ color: 'var(--text-muted)' }}>{asset.filename}</span>
                    </div>
                  )}

                  <div className="absolute top-2 left-2 right-2">
                    <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-bold border ${statusInfo.className}`}>
                      {asset.status === 'PROCESSING' && <Loader2 className="inline h-2.5 w-2.5 mr-1 animate-spin" />}
                      {statusInfo.label}
                    </span>
                  </div>

                  {asset.status === 'FAILED' && asset.lastErrorMessage && (
                    <div className="absolute bottom-0 inset-x-0 bg-black/70 px-2 py-1">
                      <p className="text-[11px] text-[var(--accent-error)] truncate">{plainFailure(asset.lastErrorMessage)}</p>
                    </div>
                  )}

                  {/* P1 media intelligence: shows once Oyinca has
                      actually classified this asset (i.e. it has a real,
                      generated caption behind it) -- absent for anything
                      still PENDING/PROCESSING, never guessed. */}
                  {asset.contentCategory && asset.status !== 'FAILED' && (
                    <div className="absolute bottom-1 right-1">
                      <span
                        className="inline-block px-1.5 py-0.5 rounded-full text-[8px] font-bold bg-black/60 text-white truncate max-w-[90px]"
                        title={asset.contentPillar ? `${CATEGORY_LABEL[asset.contentCategory] || asset.contentCategory} · ${asset.contentPillar}` : undefined}
                      >
                        {CATEGORY_LABEL[asset.contentCategory] || asset.contentCategory}
                      </span>
                    </div>
                  )}

                  <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition duration-200 flex items-center justify-center gap-2">
                    {(asset.status === 'FAILED' || stalled) && !asset.linkedPostId && (
                      <button
                        onClick={(e) => { e.stopPropagation(); void handleRetryGeneration(asset); }}
                        disabled={retryingAssetIds.has(asset.id)}
                        className="px-2.5 py-2 rounded-xl bg-[var(--accent-warning)] text-zinc-950 shadow-lg hover:scale-105 transition touch-target disabled:opacity-60"
                        title="Retry the caption without uploading again"
                      >
                        {retryingAssetIds.has(asset.id) ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                        <span className="sr-only">Retry caption</span>
                      </button>
                    )}
                    <button
                      onClick={(e) => { e.stopPropagation(); handleDeleteAsset(asset.id); }}
                      className="p-2 rounded-xl bg-[var(--accent-error)] text-white shadow-lg hover:scale-105 transition touch-target"
                      title="Delete file"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
