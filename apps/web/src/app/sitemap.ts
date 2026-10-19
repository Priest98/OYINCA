import type { MetadataRoute } from "next";

/** Public, indexable pages only. Sign-in, account and dashboard pages are excluded (see robots.ts). */
const PAGES: { path: string; priority: number; changeFrequency: "weekly" | "monthly" | "yearly" }[] = [
  { path: "", priority: 1, changeFrequency: "weekly" },
  { path: "/register", priority: 0.8, changeFrequency: "monthly" },
  { path: "/early-access", priority: 0.5, changeFrequency: "monthly" },
  { path: "/founding-creators", priority: 0.5, changeFrequency: "monthly" },
  { path: "/privacy", priority: 0.3, changeFrequency: "yearly" },
  { path: "/terms", priority: 0.3, changeFrequency: "yearly" },
];

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date("2026-10-18");
  return PAGES.map(({ path, priority, changeFrequency }) => ({
    url: `https://oyinca.com${path}`,
    lastModified,
    changeFrequency,
    priority,
  }));
}
