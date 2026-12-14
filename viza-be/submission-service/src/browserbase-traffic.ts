import type { BrowserContext, Route } from "@playwright/test";

/**
 * Browserbase bills proxy traffic per GB. Text fonts and third-party
 * analytics are the largest downloads on the arrival-card portals (OpenSans is
 * about half of the TDAC landing page) and no runner needs them. Icon fonts
 * stay so evidence screenshots still show icons; images are never blocked
 * because CAPTCHA, slider and QR-code images must load.
 */
const PROXY_TRAFFIC_SAVER_PATTERN =
  /\.(?:woff2?|ttf|otf|eot)(?:[?#]|$)|^https?:\/\/(?:[^/]+\.)?(?:googletagmanager\.com|google-analytics\.com|cloudflareinsights\.com|wogaa\.sg|doubleclick\.net|clarity\.ms|hotjar\.com)(?:[:/]|$)/iu;
const ICON_FONT_PATTERN = /icon|material|fontawesome|fa-(?:solid|regular|brands|light)|glyph/iu;

export function shouldBlockProxyTraffic(url: string): boolean {
  if (!PROXY_TRAFFIC_SAVER_PATTERN.test(url)) return false;
  const path = url.split(/[?#]/u, 1)[0] ?? url;
  return !ICON_FONT_PATTERN.test(path);
}

/** Abort text fonts and analytics for every page in a proxied context. */
export async function installProxyTrafficSaver(context: BrowserContext): Promise<void> {
  await context.route(PROXY_TRAFFIC_SAVER_PATTERN, async (route: Route) => {
    if (shouldBlockProxyTraffic(route.request().url())) {
      await route.abort("blockedbyclient").catch(() => undefined);
      return;
    }
    await route.fallback();
  });
}

/**
 * Whether this attempt should use the paid residential proxy. A country can set
 * `<PREFIX>_BROWSERBASE_PROXY_FROM_ATTEMPT=2` to try its first queue attempt
 * without the proxy; if the official site blocks that attempt, the normal retry
 * uses the proxy. Calls outside the queue (no attempt number) keep the proxy.
 */
export function proxyAllowedForAttempt(proxyFromAttempt: number, attempt: number | undefined): boolean {
  if (attempt === undefined) return true;
  return attempt >= proxyFromAttempt;
}
