"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, RotateCcw, Trash2 } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { listItemExit } from "@/lib/motion";
import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";
import { brandFetch } from "@/lib/api";
import { platformLabel } from "@/lib/platform";

interface FailedPost {
  id: string;
  caption: string;
  updatedAt?: string;
  createdAt: string;
  targets?: { platform: string; status: string; publishingLogs?: { errorMessage: string | null }[] }[];
  media?: { asset: { blobUrl: string | null; mimeType: string } }[];
}

/** Only recent failures are offered for retry, so an old post can't go out stale by accident. */
const RECENT_MS = 14 * 24 * 3600 * 1000;

/**
 * Posts that did not publish, with the reason and two actions: Retry calls
 * POST /posts/:id/retry (preflight, then publish now); Delete asks first, then
 * calls DELETE /posts/:id, which the server allows only for failed posts with
 * nothing published. The media stays in the library.
 */
export default function FailedPosts({ variant = "section", onChange }: { variant?: "section" | "compact"; onChange?: () => void }) {
  const [posts, setPosts] = useState<FailedPost[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [messages, setMessages] = useState<Record<string, { tone: "ok" | "error"; text: string }>>({});
  const [confirming, setConfirming] = useState<FailedPost | null>(null);

  const load = useCallback(async () => {
    try {
      const all = await brandFetch<FailedPost[]>("/posts?status=FAILED");
      const cutoff = Date.now() - RECENT_MS;
      setPosts(all.filter((p) => new Date(p.updatedAt || p.createdAt).getTime() >= cutoff).slice(0, variant === "compact" ? 3 : 10));
    } catch {
      setPosts([]);
    }
  }, [variant]);

  useEffect(() => { void load(); }, [load]);

  const retry = async (id: string) => {
    setBusy(id);
    setMessages((m) => ({ ...m, [id]: undefined as never }));
    try {
      const result = await brandFetch<{ status?: string; publishErrors?: { platform: string; error: string }[] }>(`/posts/${id}/retry`, { method: "POST" });
      const err = result?.publishErrors?.[0];
      if (err) {
        setMessages((m) => ({ ...m, [id]: { tone: "error", text: err.error } }));
      } else {
        setMessages((m) => ({ ...m, [id]: { tone: "ok", text: result?.status === "PUBLISHED" ? "Published." : "Sent again. Oyinca will confirm when it is live." } }));
        setTimeout(() => { setPosts((p) => p?.filter((x) => x.id !== id) ?? null); onChange?.(); }, 1800);
      }
    } catch (e) {
      setMessages((m) => ({ ...m, [id]: { tone: "error", text: e instanceof Error ? e.message : "Retry failed. Try again in a moment." } }));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (post: FailedPost) => {
    setConfirming(null);
    setBusy(post.id);
    setMessages((m) => ({ ...m, [post.id]: undefined as never }));
    try {
      await brandFetch(`/posts/${post.id}`, { method: "DELETE" });
      // leaves only after the server confirmed the delete
      setPosts((p) => p?.filter((x) => x.id !== post.id) ?? null);
      onChange?.();
    } catch (e) {
      setMessages((m) => ({ ...m, [post.id]: { tone: "error", text: e instanceof Error ? e.message : "Delete failed. Try again in a moment." } }));
    } finally {
      setBusy(null);
    }
  };

  if (!posts || posts.length === 0) return null;

  return (
    <section className="exec-card p-5 sm:p-6" aria-labelledby="failed-posts-title" style={{ borderColor: "color-mix(in srgb, var(--accent-error) 30%, var(--card-border))" }}>
      <div className="flex items-start gap-3">
        <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" style={{ color: "var(--accent-error)" }} aria-hidden="true" />
        <div className="min-w-0">
          <h2 id="failed-posts-title" className="text-h3" style={{ color: "var(--text-primary)" }}>
            {posts.length === 1 ? "1 post didn't publish" : `${posts.length} posts didn't publish`}
          </h2>
          <p className="text-body-sm mt-1" style={{ color: "var(--text-secondary)" }}>
            Fix the reason shown, then retry, or delete the post. If a post may already be live, check your account first.
          </p>
        </div>
      </div>
      <ul className="mt-4 divide-y" style={{ borderColor: "var(--card-border)" }}>
        {/* a post leaves only after the retry call has returned without an error */}
        <AnimatePresence initial={false}>
        {posts.map((post) => {
          const target = post.targets?.find((t) => t.status === "FAILED") ?? post.targets?.[0];
          const reason = target?.publishingLogs?.[0]?.errorMessage || "Publishing failed.";
          const thumb = post.media?.[0]?.asset;
          const msg = messages[post.id];
          return (
            <motion.li key={post.id} layout="position" exit={listItemExit.exit} className="py-3 flex flex-col sm:flex-row sm:items-center gap-3" style={{ borderColor: "var(--card-border)" }}>
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div className="h-12 w-12 shrink-0 overflow-hidden rounded-[var(--radius-sm)]" style={{ background: "var(--surface-recessed)" }}>
                  {thumb?.blobUrl && thumb.mimeType.startsWith("image/") && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={thumb.blobUrl} alt="" className="h-full w-full object-cover" loading="lazy" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-body-sm font-semibold truncate" style={{ color: "var(--text-primary)" }}>{post.caption || "Untitled post"}</p>
                  <p className="text-caption mt-0.5" style={{ color: "var(--text-secondary)" }}>
                    {target ? `${platformLabel(target.platform)} · ` : ""}{reason}
                  </p>
                  {msg && (
                    <p className="text-caption mt-1 font-semibold" role="status" style={{ color: msg.tone === "ok" ? "var(--accent-success)" : "var(--accent-error)" }}>{msg.text}</p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
                <Button variant="secondary" size="sm" loading={busy === post.id} disabled={!!busy} icon={<RotateCcw className="h-4 w-4" />} onClick={() => void retry(post.id)}>
                  Retry
                </Button>
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => setConfirming(post)}
                  aria-label={`Delete post: ${post.caption || "Untitled post"}`}
                  className="touch-target inline-flex items-center justify-center gap-1.5 px-3 rounded-[var(--radius-md)] text-body-sm font-semibold disabled:opacity-50"
                  style={{ color: "var(--accent-error)" }}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  <span>Delete</span>
                </button>
              </div>
            </motion.li>
          );
        })}
        </AnimatePresence>
      </ul>

      <Modal open={!!confirming} onClose={() => setConfirming(null)} title="Delete this post?" maxWidth="440px">
        <p className="text-body-sm" style={{ color: "var(--text-secondary)" }}>
          &ldquo;{confirming?.caption || "Untitled post"}&rdquo; will be removed from Oyinca. Its media stays in your library. This can&rsquo;t be undone.
        </p>
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button variant="secondary" size="sm" onClick={() => setConfirming(null)}>Cancel</Button>
          <button
            type="button"
            onClick={() => confirming && void remove(confirming)}
            className="touch-target inline-flex items-center justify-center gap-1.5 px-4 rounded-[var(--radius-md)] text-body-sm font-semibold"
            style={{ background: "var(--accent-error)", color: "var(--text-on-accent)" }}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            Delete post
          </button>
        </div>
      </Modal>
    </section>
  );
}
