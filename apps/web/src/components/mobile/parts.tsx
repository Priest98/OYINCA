"use client";

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useCallback, useState } from 'react';
import { ArrowLeft, ArrowRight, ImageIcon, Play } from 'lucide-react';
import { platformLabel } from '@/lib/platform';

export interface MobilePost {
  id: string;
  caption: string;
  hashtags?: string[];
  status?: string;
  scheduledAt?: string | null;
  publishedAt?: string | null;
  createdAt?: string;
  targets?: { platform: string; socialAccountId?: string; status?: string; publishingLogs?: { errorMessage?: string | null }[] }[];
  media?: { order?: number; asset: { blobUrl: string | null; mimeType: string } }[];
  postType?: 'SINGLE' | 'CAROUSEL';
}

export function firstMedia(post: Pick<MobilePost, 'media'>) {
  return [...(post.media || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))[0]?.asset ?? null;
}

/** A post's first photo or video frame; a quiet placeholder when the file is gone. */
export function PostMedia({ post, className = '', controls = false }: { post: Pick<MobilePost, 'media'>; className?: string; controls?: boolean }) {
  const m = firstMedia(post);
  if (!m?.blobUrl) return <div className={`grid h-full w-full place-items-center ${className}`} aria-label="No preview"><ImageIcon className="h-6 w-6 opacity-50" aria-hidden /></div>;
  if (m.mimeType?.startsWith('video/')) {
    const video = <video className={className} src={`${m.blobUrl}#t=0.1`} muted playsInline preload="metadata" controls={controls} aria-label="Post video" />;
    // Thumbnails mark videos, so they read as videos even before a frame loads.
    return controls ? video : <>{video}<span className="m-play" aria-hidden><Play className="h-3.5 w-3.5" fill="currentColor" /></span></>;
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={className} src={m.blobUrl} alt="" loading="lazy" />;
}

/**
 * The app's signature card: the creator's own photo or video fills it, and a
 * frosted panel floats inside the bottom edge with the caption, the time and
 * one round action. Controls on the media (the platform chip) use glass; the
 * card itself stays solid (Apple: glass belongs to floating controls only).
 */
export function PostCard({ post, href, time, action = 'Review', style }: { post: MobilePost; href: string; time: string; action?: string; style?: React.CSSProperties }) {
  const isVideo = firstMedia(post)?.mimeType?.startsWith('video/');
  return (
    <Link href={href} className="m-card" style={style} aria-label={`${action}: ${post.caption || 'post without a caption'}, ${time}`}>
      <span className="m-card-media"><PostMedia post={post} className="h-full w-full object-cover" /></span>
      <span className="m-glass m-card-chip">{platformLabel(post.targets?.[0]?.platform || 'TIKTOK')}{isVideo ? ' video' : ' photo'}</span>
      <span className="m-card-panel">
        <span className="m-card-caption">{post.caption || 'No caption yet'}</span>
        <span className="m-card-foot">
          <span className="m-card-time">{time}</span>
          <span className="m-card-go" aria-hidden><ArrowRight className="h-5 w-5" /></span>
        </span>
      </span>
    </Link>
  );
}

/** Compact media card for grids (published history). */
export function MiniCard({ post, time, badge, style }: { post: MobilePost; time: string; badge?: string; style?: React.CSSProperties }) {
  return (
    <div className="m-mini" style={style}>
      <span className="m-mini-media"><PostMedia post={post} className="h-full w-full object-cover" />{badge && <span className="m-glass m-card-chip">{badge}</span>}</span>
      <span className="m-mini-caption">{post.caption || 'No caption'}</span>
      <span className="m-mini-time">{time}</span>
    </div>
  );
}

export function when(iso?: string | null, withDay = true): string {
  if (!iso) return 'Time to be suggested';
  const d = new Date(iso);
  const today = new Date();
  const tomorrow = new Date(); tomorrow.setDate(today.getDate() + 1);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (!withDay) return time;
  if (d.toDateString() === today.toDateString()) return `Today, ${time}`;
  if (d.toDateString() === tomorrow.toDateString()) return `Tomorrow, ${time}`;
  return `${d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}, ${time}`;
}

export function greeting(d = new Date()): string {
  const h = d.getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export function TopBar({ title, back, right }: { title?: React.ReactNode; back?: string | true; right?: React.ReactNode }) {
  const router = useRouter();
  return (
    <div className="m-top">
      {back ? (
        <button type="button" className="m-iconbtn" aria-label="Back" onClick={() => (back === true ? router.back() : router.push(back))}>
          <ArrowLeft className="h-5 w-5" aria-hidden />
        </button>
      ) : <span />}
      {title ? <h1 className="m-h3 text-center flex-1 truncate">{title}</h1> : <span className="flex-1" />}
      {right ?? <span className="w-12" />}
    </div>
  );
}

export function Cta({ href, onClick, title, sub, dark = false, disabled = false, type = 'button' }: { href?: string; onClick?: () => void; title: string; sub?: string; dark?: boolean; disabled?: boolean; type?: 'button' | 'submit' }) {
  const inner = (
    <>
      <span>{title}{sub && <small>{sub}</small>}</span>
      <span className="m-cta-arrow" aria-hidden><ArrowRight className="h-5 w-5" /></span>
    </>
  );
  if (href) return <Link href={href} className={`m-cta ${dark ? 'dark' : ''}`}>{inner}</Link>;
  return <button type={type} onClick={onClick} disabled={disabled} className={`m-cta ${dark ? 'dark' : ''}`}>{inner}</button>;
}

export function SectionHead({ title, href, linkLabel = 'See all' }: { title: string; href?: string; linkLabel?: string }) {
  return (
    <div className="m-section-head">
      <h2 className="m-h2">{title}</h2>
      {href && <Link href={href} className="m-link">{linkLabel}</Link>}
    </div>
  );
}

export function RowSkeleton({ count = 3 }: { count?: number }) {
  return <div className="m-list" aria-busy="true" aria-label="Loading">{Array.from({ length: count }, (_, i) => <div key={i} className="m-skel" style={{ height: 96 }} />)}</div>;
}

/** Delay for the nth item of a list entering (first six only, so long lists don't wait). */
export const stagger = (i: number) => ({ ['--i' as string]: Math.min(i, 6) } as React.CSSProperties);

/** One short message at a time, announced politely. */
export function useNotice() {
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'err' | 'warn' } | null>(null);
  const show = useCallback((text: string, tone: 'ok' | 'err' | 'warn' = 'ok') => {
    setNotice({ text, tone });
    window.setTimeout(() => setNotice((n) => (n?.text === text ? null : n)), 4200);
  }, []);
  const node = notice ? <div role="status" aria-live="polite" className={`m-banner ${notice.tone} m-fadein`} style={{ marginTop: 14 }}>{notice.text}</div> : null;
  return { show, node };
}
