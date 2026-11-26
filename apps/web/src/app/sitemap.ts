import type { MetadataRoute } from "next";

/** Public, indexable pages only. Sign-in, account and dashboard pages are excluded (see robots.ts). */
const PAGES: { path: string; priority: number; changeFrequency: "weekly" | "monthly" | "yearly" }[] = [
  { path: "", priority: 1, changeFrequency: "weekly" },
  { path: "/register", priority: 0.8, changeFrequency: "monthly" },
  // Search landing pages (components/landing/seo-pages.ts).
  { path: "/tiktok-scheduler", priority: 0.9, changeFrequency: "monthly" },
  { path: "/tiktok-caption-generator", priority: 0.9, changeFrequency: "monthly" },
  { path: "/ai-social-media-manager", priority: 0.9, changeFrequency: "monthly" },
  { path: "/tiktok-marketing-nigeria", priority: 0.8, changeFrequency: "monthly" },
  { path: "/how-to-schedule-tiktok-posts", priority: 0.7, changeFrequency: "monthly" },
  { path: "/tiktok-hashtag-generator", priority: 0.7, changeFrequency: "monthly" },
  { path: "/tiktok-content-calendar", priority: 0.7, changeFrequency: "monthly" },
  { path: "/tiktok-scheduler-nigeria", priority: 0.7, changeFrequency: "monthly" },
  { path: "/tiktok-approval-workflow", priority: 0.7, changeFrequency: "monthly" },
  { path: "/tiktok-captions-for-business", priority: 0.7, changeFrequency: "monthly" },
  { path: "/how-often-to-post-on-tiktok", priority: 0.7, changeFrequency: "monthly" },
  { path: "/demo", priority: 0.6, changeFrequency: "monthly" },
  { path: "/oyinca-vs-buffer", priority: 0.7, changeFrequency: "monthly" },
  { path: "/oyinca-vs-hootsuite", priority: 0.7, changeFrequency: "monthly" },
  { path: "/oyinca-vs-tiktok-scheduler", priority: 0.7, changeFrequency: "monthly" },
  { path: "/early-access", priority: 0.6, changeFrequency: "monthly" },
  { path: "/privacy", priority: 0.3, changeFrequency: "yearly" },
  { path: "/terms", priority: 0.3, changeFrequency: "yearly" },
];

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date("2026-11-24");
  return PAGES.map(({ path, priority, changeFrequency }) => ({
    url: path ? `https://oyinca.com${path}` : "https://oyinca.com/",
    lastModified,
    changeFrequency,
    priority,
  }));
}
