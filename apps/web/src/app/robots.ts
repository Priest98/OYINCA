import type { MetadataRoute } from "next";
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/dashboard/",
        "/admin/",
        "/api/",
        "/login",
        "/verify-email",
        "/forgot-password",
        "/reset-password",
        "/auth/",
        "/r/",
        "/welcome",
        "/connect/",
      ],
    },
    sitemap: "https://oyinca.com/sitemap.xml",
  };
}
