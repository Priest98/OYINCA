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
  { path: "/early-access", priority: 0.5, changeFrequency: "monthly" },
  { path: "/founding-creators", priority: 0.5, changeFrequency: "monthly" },
  { path: "/founding-operators", priority: 0.6, changeFrequency: "monthly" },
  { path: "/privacy", priority: 0.3, changeFrequency: "yearly" },
  { path: "/terms", priority: 0.3, changeFrequency: "yearly" },
];

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date("2026-10-27");
  return PAGES.map(({ path, priority, changeFrequency }) => ({
    url: path ? `https://oyinca.com${path}` : "https://oyinca.com/",
    lastModified,
    changeFrequency,
    priority,
  }));
}
