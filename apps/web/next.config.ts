import type { NextConfig } from "next";
import path from "path";

// API routing: /api/* is handled natively by Next.js itself via the
// catch-all Route Handler at src/app/api/[...path]/route.ts, which boots
// the NestJS app (apps/api) in-process and reverse-proxies to it. This
// replaced an earlier vercel.json rewrite approach — Vercel's
// `framework: "nextjs"` mode reserves the whole /api/* namespace for Next's
// own router, so no rewrite (relative or absolute) could hand requests off
// to a separate sibling serverless function without either being silently
// swallowed into a 500 or, for a self-referencing absolute URL, causing an
// infinite rewrite loop. Do not reintroduce an /api rewrite here or in
// vercel.json.
//
// outputFileTracingRoot points at the monorepo root so Vercel's build
// correctly includes apps/api/src/** (imported by the route handler above)
// in the serverless function bundle, since it lives outside apps/web.
//
// serverExternalPackages: the NestJS/Prisma dependency tree relies on
// dynamic, try/catch-wrapped requires for optional peers it doesn't
// actually need (e.g. @nestjs/core opportunistically requires
// @nestjs/websockets and @nestjs/microservices, neither of which is
// installed since this app uses neither feature) and, for Prisma, native
// binary engines webpack can't statically bundle. Marking these packages
// external tells Next's build to leave them as plain runtime `require()`
// calls instead of trying to bundle them, which is what lets Nest's own
// optional-require fallback work the same way it does under a normal
// `node dist/main.js` run.
const nestAndPrismaPackages = [
  "@nestjs/bullmq",
  "@nestjs/common",
  "@nestjs/config",
  "@nestjs/core",
  "@nestjs/event-emitter",
  "@nestjs/jwt",
  "@nestjs/passport",
  "@nestjs/platform-express",
  "@nestjs/schedule",
  "@nestjs/throttler",
  "@prisma/client",
  "prisma",
  "bullmq",
  "class-transformer",
  "class-validator",
  "express",
  "passport",
  "passport-jwt",
  "passport-oauth2",
  "reflect-metadata",
  // @sentry/node patches Node's module loader at runtime (via
  // require-in-the-middle/import-in-the-middle) for its auto-instrumentation
  // -- the same "dynamic require" shape that breaks under webpack bundling
  // as the Nest/Prisma packages above, so it needs the same external
  // treatment.
  "@sentry/node",
  // sharp ships a platform-specific native (.node) binary, loaded via its
  // own optional-require resolution across several @img/sharp-* packages
  // (one per platform/libvips variant) -- the exact same shape of problem
  // Prisma's engine binaries have, and it was missing this same treatment.
  // Root-caused from production data: every OptimizedMediaAsset row ever
  // created for an image was zero (only video passthrough rows existed,
  // and those don't touch sharp), and Instagram aspect-ratio publish
  // failures (ensureInstagramAspectRatio, also sharp-based) were ~27% of
  // all publish failures. Webpack bundling sharp instead of leaving it as
  // a plain runtime require() breaks its ability to find the correct
  // native binary for Vercel's Lambda runtime -- every sharp call was
  // very likely throwing and being silently swallowed by a try/catch
  // that falls back to "use the original, unmodified file" (both the
  // Media Optimization Engine and the legacy Instagram crop fallback are
  // deliberately built to never block publishing on an optimization
  // failure, which is correct in general but meant this specific failure
  // mode produced no visible error -- just images that were never
  // actually cropped, silently rejected by Instagram's aspect-ratio rule
  // at publish time instead).
  "sharp",
];

// Baseline browser protections for every route. A Content-Security-Policy
// is not set here: Next.js 15 did not emit a Report-Only CSP declared in
// headers() (verified with next start), and an enforced policy needs an
// allow-list for the Google Picker, Sentry, PostHog and landing media first.
// Roll it out from middleware in report-only mode.
const securityHeaders = [
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=(), payment=()" },
  // Structural CSP only: no plugins, no <base> hijacking, no framing by
  // other sites, no mixed content. Script and style sources stay open until
  // a report-only rollout has listed every third party (see above).
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; upgrade-insecure-requests" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // `next dev` would otherwise write apps/web/AGENTS.md; the repo keeps its own at the root.
  agentRules: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  typescript: {
    ignoreBuildErrors: false,
  },
  outputFileTracingRoot: path.join(__dirname, "../../"),
  // sharp loads its platform binary with a computed require(), which file
  // tracing cannot follow. Ship the Linux x64 binaries (Vercel's runtime)
  // with every function that can reach the image pipeline.
  outputFileTracingIncludes: {
    // The TikTok video conversion job alone carries the ffmpeg binary
    // (fetched by scripts/ensure-ffmpeg.cjs), so other API functions stay small.
    "/api/cron/fix-tiktok-video/**/*": ["../../node_modules/ffmpeg-static/ffmpeg"],
    // The AI preview job for large videos carries it too.
    "/api/cron/make-video-preview/**/*": ["../../node_modules/ffmpeg-static/ffmpeg"],
    // Keys are globs, so "[...path]" would be read as a character class.
    "/api/**/*": [
      "../../node_modules/sharp/**/*",
      "../../node_modules/@img/sharp-linux-x64/**/*",
      "../../node_modules/@img/sharp-libvips-linux-x64/**/*",
    ],
  },
  // Vercel functions run on glibc Linux x64. The musl (Alpine) builds of
  // sharp/libvips are pulled in by sharp's optional-package list but can never
  // load there; dropping them saves ~19 MB per function per deployment, which
  // counts against Functions Storage on every build that is kept.
  outputFileTracingExcludes: {
    "/api/**/*": [
      "../../node_modules/@img/sharp-libvips-linuxmusl-x64/**/*",
      "../../node_modules/@img/sharp-linuxmusl-x64/**/*",
    ],
  },
  serverExternalPackages: nestAndPrismaPackages,
  webpack: (config) => {
    // sharp's own lib/utility.js does a guarded, try/catch-wrapped
    // require() of whichever @img/sharp-<platform>-* (or, for the wasm
    // fallback path, @img/sharp-wasm32) optional package matches the
    // machine it's running on, purely to read version metadata -- see
    // sharp's source. That package is deliberately NOT installed here
    // (npm's own cpu/os matching skips it, since Vercel's Lambda runtime
    // is linux-x64, not wasm32/darwin/win32), which is fine at runtime
    // since the require is inside a try/catch. It is NOT fine at build
    // time: even with "sharp" listed in serverExternalPackages above,
    // webpack still statically traces into this nested require chain
    // (reached via apps/api/src/queue/publishing.service.ts's sharp
    // import) and fails the whole build with a hard "Module not found"
    // instead of leaving it as an external runtime require. Explicitly
    // externalizing every @img/sharp-* platform/libvips variant name
    // (not just the one literal package that failed here) stops webpack
    // from resolving any of them, matching how the already-externalized
    // "sharp" package itself is supposed to behave.
    config.externals = config.externals || [];
    (config.externals as unknown[]).push(
      ({ request }: { request?: string }, callback: (err?: null, result?: string) => void) => {
        // sharp itself is also forced external. serverExternalPackages alone
        // did not catch it when it resolved from apps/api/node_modules, so the
        // native loader was bundled and every image optimization failed.
        if (request && (request === "sharp" || /^@img\/sharp-/.test(request))) {
          return callback(null, `commonjs ${request}`);
        }
        callback();
      },
    );
    return config;
  },
  images: {
    qualities: [75, 90],
    // Media Library thumbnails are served straight from Vercel Blob
    // storage (see apps/api/src/storage/storage.service.ts). Allow-listing
    // the host lets next/image resize/re-encode them on the fly instead of
    // the browser downloading full-resolution originals for a small grid
    // thumbnail.
    remotePatterns: [
      {
        protocol: "https",
        hostname: "*.public.blob.vercel-storage.com",
      },
      {
        // Cloudflare R2 media, served through our own domain (see apps/api/src/storage/r2-urls.ts).
        protocol: "https",
        hostname: "oyinca.com",
        pathname: "/api/media/r2/**",
      },
      {
        // Higgsfield-generated cinematic landing-page background assets.
        protocol: "https",
        hostname: "d8j0ntlcm91z4.cloudfront.net",
      },
    ],
  },
};

export default nextConfig;
