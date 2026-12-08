import { notFound } from "next/navigation";
import { ENABLED_LOCALES } from "@/lib/locales";
import { buildSitemapEntries, localeOfUrl, urlsetXml } from "@/lib/seo/sitemap-entries";

// One plain urlset per enabled locale: /sitemaps/en.xml, /sitemaps/zh-CN.xml ...
export const dynamic = "force-static";
export const revalidate = false;

export function generateStaticParams() {
  return ENABLED_LOCALES.map((l) => ({ file: `${l}.xml` }));
}

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const locale = file.replace(/\.xml$/, "");
  if (!file.endsWith(".xml") || !(ENABLED_LOCALES as readonly string[]).includes(locale)) notFound();
  const entries = (await buildSitemapEntries()).filter((e) => localeOfUrl(e.url) === locale);
  return new Response(urlsetXml(entries), { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}
