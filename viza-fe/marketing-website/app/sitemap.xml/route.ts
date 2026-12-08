import { sitemapIndexXml } from "@/lib/seo/sitemap-entries";

// Index of per-language sitemaps (/sitemaps/<locale>.xml). Kept at /sitemap.xml so Search Console, Bing and
// robots.txt keep one address.
export const dynamic = "force-static";

export function GET() {
  return new Response(sitemapIndexXml(), { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}
