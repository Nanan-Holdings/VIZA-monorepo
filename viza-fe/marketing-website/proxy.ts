import createMiddleware from "next-intl/middleware";
import { NextResponse, type NextRequest } from "next/server";
import { routing } from "./navigation";
import { LOCALE_COOKIE, ENABLED_LOCALES, DEFAULT_LOCALE } from "./lib/locales";
import { isBlockedAgent } from "./lib/bots/policy";

const intlMiddleware = createMiddleware(routing);

const PREFIXED = ENABLED_LOCALES.filter((l) => l !== DEFAULT_LOCALE);

/**
 * Locale routing only. No locale is ever forced: /visa/japan is English and
 * /zh-CN/visa/japan is Chinese for every visitor, Googlebot included.
 *
 * The one redirect here: a returning visitor who explicitly picked a language
 * (viza_locale cookie) lands on that language's home page when they open "/".
 * Deep links are never second-guessed. First-visit country redirects for
 * Chinese-speaking regions live in vercel.json and skip crawlers.
 */
export default function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // /mcp is rewritten to the portal's MCP server (next.config.ts). MCP clients use plain HTTP
  // libraries, so neither the scraper guard nor locale routing may touch it.
  if (pathname === "/mcp") return NextResponse.next();
  // Scraping libraries, site downloaders and bulk crawlers get no pages (lib/bots/policy.ts).
  if (isBlockedAgent(request.headers.get("user-agent"))) {
    return new NextResponse("Automated copying of this site is not permitted.\n", { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  // Agents that ask for markdown get the markdown twin of the home page.
  const ua = request.headers.get("user-agent") ?? "";
  const wantsMarkdown = request.headers.get("accept")?.includes("text/markdown") || /ChatGPT-User|Claude-User|Perplexity-User/i.test(ua);
  if (pathname === "/" && wantsMarkdown) {
    const url = request.nextUrl.clone();
    url.pathname = "/index.md";
    const res = NextResponse.redirect(url, 307);
    res.headers.set("Vary", "Accept, User-Agent");
    return res;
  }
  if (pathname === "/") {
    const chosen = request.cookies.get(LOCALE_COOKIE)?.value;
    const prefixed = PREFIXED.find((l) => l === chosen);
    if (prefixed) {
      const url = request.nextUrl.clone();
      url.pathname = `/${prefixed}`;
      return NextResponse.redirect(url);
    }
  }
  return intlMiddleware(request);
}

export const config = {
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
