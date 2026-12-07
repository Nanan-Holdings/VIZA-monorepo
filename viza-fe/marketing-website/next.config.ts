import type { NextConfig } from "next";
import path from "path";
import { fileURLToPath } from "url";
import createNextIntlPlugin from "next-intl/plugin";
import { REDIRECTS } from "./lib/seo/redirects";

const withNextIntl = createNextIntlPlugin("./i18n.ts");
const projectRoot = path.dirname(fileURLToPath(import.meta.url));

const SECURITY_HEADERS = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(self), usb=(), interest-cohort=()",
  },
  {
    // Observe the production dependency set before promoting this to an
    // enforcing CSP; blocking an analytics or checkout handoff at launch is
    // worse than collecting a short report-only baseline first.
    key: "Content-Security-Policy",
    // AdSense needs its whole serving chain allowlisted here or the ad code is
    // blocked outright: the loader and creatives come from googlesyndication /
    // googleadservices / doubleclick, ad slots render in cross-origin iframes
    // (frame-src), and the tag beacons to adtrafficquality.google for invalid
    // traffic detection (connect-src). img-src already allows https:.
    // Microsoft Clarity: the loader on www.clarity.ms pulls clarity.js from
    // scripts.clarity.ms and uploads to *.clarity.ms and c.bing.com, hence the
    // wildcard in both script-src and connect-src.
    // PostHog: events, flags and replay snapshots go to us.i.posthog.com; the
    // SDK lazy-loads its recorder, exception and remote-config scripts from
    // us-assets.i.posthog.com, hence that host in script-src and connect-src.
    value: [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "form-action 'self' https://app.viza.it.com",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://www.googletagmanager.com https://www.google-analytics.com https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.googleadservices.com https://*.doubleclick.net https://*.gstatic.com https://*.clarity.ms https://c.bing.com https://us-assets.i.posthog.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data: blob: https:",
      "connect-src 'self' https://app.viza.it.com https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com https://*.googlesyndication.com https://*.doubleclick.net https://*.google.com https://*.gstatic.com https://*.adtrafficquality.google https://*.clarity.ms https://c.bing.com https://us.i.posthog.com https://us-assets.i.posthog.com",
      "frame-src 'self' https://www.googletagmanager.com https://*.googlesyndication.com https://*.doubleclick.net https://www.google.com https://*.adtrafficquality.google",
      "worker-src 'self' blob:",
      "manifest-src 'self'",
      "report-uri /api/csp-report",
      "report-to csp-endpoint",
    ].join("; "),
  },
  { key: "Reporting-Endpoints", value: 'csp-endpoint="/api/csp-report"' },
];

const nextConfig: NextConfig = {
  output: "standalone",
  turbopack: {
    root: projectRoot,
  },
  reactStrictMode: true,
  images: {
    remotePatterns: [{ protocol: "https", hostname: "images.unsplash.com" }],
  },
  async redirects() {
    return REDIRECTS;
  },
  // The public MCP server lives in the portal (it reads VIZA's reference data);
  // viza.it.com/mcp is its short address for AI apps and directories.
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/mcp", destination: "https://app.viza.it.com/api/public/mcp" },
        { source: "/.well-known/mcp/server-card.json", destination: "/mcp-server-card.json" },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // AI apps call the MCP server from other origins.
      { source: "/mcp", headers: [{ key: "Access-Control-Allow-Origin", value: "*" }] },
      // Discovery links for agents on the home page (RFC 8288).
      {
        source: "/",
        headers: [
          {
            key: "Link",
            value: '</index.md>; rel="alternate"; type="text/markdown", </llms.txt>; rel="describedby"; type="text/plain", </sitemap.xml>; rel="sitemap"; type="application/xml", </mcp>; rel="mcp-server"',
          },
        ],
      },
      // Static assets: long browser and CDN caching. Fonts never change under the same name; link previews
      // and brand assets are only replaced by a deploy, so a month plus a long stale window is safe.
      { source: "/fonts/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
      { source: "/og/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=2592000, s-maxage=2592000, stale-while-revalidate=604800" }] },
      { source: "/assets/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=2592000, s-maxage=2592000, stale-while-revalidate=604800" }] },
    ];
  },
};

export default withNextIntl(nextConfig);
