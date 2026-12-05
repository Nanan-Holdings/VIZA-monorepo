/**
 * Taiwan Online Entry Permit session bootstrap.
 *
 * Reuses the shared stealth browser (same one src/uk uses) and navigates to
 * the real official entry point:
 * https://coa.immigration.gov.tw/coa-frontend/overseas-foreign-china
 *
 * Product policy (2026-11): production runs fill inside a keepAlive
 * Browserbase session (`applicantHandoff`) that VIZA hands to the applicant
 * for the official final CAPTCHA and "確認資料" click. Local test runs use the
 * stealth browser and also stop before that step.
 *
 * Unlike UK/France/Australia there is no persistent portal account and no
 * multi-day resume — every run starts a fresh browser session at this URL,
 * clicks through "我要申請" + the terms modal, and walks the single
 * continuous "遞送地點" → "申請表" flow (see src/tw/apply.ts).
 *
 * TODO(proxy egress — unconfirmed, low priority per the design doc):
 * whether coa.immigration.gov.tw geo-restricts non-Taiwan egress IPs has not
 * been tested. This intentionally does NOT wire up UK-style residential
 * proxy egress (src/uk/proxy-egress.ts) — default is a plain local-IP
 * launch. If live runs get blocked/redirected, revisit and add a Taiwan-
 * specific egress module then, rather than guessing a policy now.
 */

import type { Browser, BrowserContext, Page } from "@playwright/test";
import { launchStealthBrowser } from "../ceac/stealth-browser";
import {
  browserbaseEnabled,
  connectBrowserbaseCloudBrowser,
  releaseBrowserbaseCloudSession,
} from "../browserbase-session";
import { OFFICIAL_HANDOFF_SESSION_TIMEOUT_SECONDS } from "../official-handoff";
import { assertNoGate } from "./gates";
import { TwSessionBootstrapError } from "./errors";

export const TW_URLS = {
  /** Real official entry point (境外人士線上申辦系統). */
  START: "https://coa.immigration.gov.tw/coa-frontend/overseas-foreign-china",
  /** CAPTCHA image endpoint — informational only, used by fillers.ts to
   *  detect the halt boundary, never fetched/solved here. */
  CAPTCHA_IMAGE_PATH: "/coa-frontend/captcha",
} as const;

export interface TwSessionOptions {
  headless?: boolean;
  navigationTimeoutMs?: number;
  userAgent?: string;
  runId?: string;
  /**
   * Fill inside a keepAlive Browserbase session that can be handed to the
   * applicant for the official final confirmation (product policy 2026-11).
   * Requires TW_ENTRY_PERMIT_BROWSERBASE_ENABLED=true; fails closed otherwise.
   */
  applicantHandoff?: boolean;
}

export interface TwSession {
  browser: Browser;
  context: BrowserContext;
  page: Page;
  readonly runId?: string;
  /** Set only for a keepAlive Browserbase session (applicantHandoff). */
  readonly browserbaseSessionId?: string;
  /** Browserbase timeouts count from creation; the handoff expiry is bounded by it. */
  readonly createdAtMs: number;
  /**
   * Local browser: close it. Browserbase: disconnect this worker only; the
   * keepAlive session and the applicant's page stay open.
   */
  close(): Promise<void>;
  /** Browserbase: end the keepAlive session. Call on every exit that does not hand off. */
  release(): Promise<void>;
}

export async function startTwSession(options: TwSessionOptions = {}): Promise<TwSession> {
  const headless = options.headless ?? true;
  const navigationTimeoutMs = options.navigationTimeoutMs ?? 60_000;
  const createdAtMs = Date.now();

  let browser: Browser | null = null;
  let context: BrowserContext | null = null;
  let browserbaseSessionId: string | undefined;
  let page: Page | null = null;

  try {
    if (options.applicantHandoff) {
      if (!browserbaseEnabled("TW_ENTRY_PERMIT")) {
        throw new TwSessionBootstrapError(
          "TW_ENTRY_PERMIT_BROWSERBASE_ENABLED must be true for the applicant official-site handoff",
          { url: TW_URLS.START, details: { runId: options.runId } },
        );
      }
      const cloud = await connectBrowserbaseCloudBrowser({
        prefix: "TW_ENTRY_PERMIT",
        keepAlive: true,
        timeoutSeconds: OFFICIAL_HANDOFF_SESSION_TIMEOUT_SECONDS,
      });
      browser = cloud.browser;
      context = cloud.context;
      browserbaseSessionId = cloud.sessionId;
      page = cloud.page;
    } else {
      const handles = await launchStealthBrowser({
        headless,
        acceptDownloads: false,
        userAgent: options.userAgent,
        residentialProxy: false,
      });
      browser = handles.browser;
      context = handles.context;
      page = handles.page;
    }

    try {
      await page.goto(TW_URLS.START, { waitUntil: "domcontentloaded", timeout: navigationTimeoutMs });
    } catch (err) {
      throw new TwSessionBootstrapError(
        `Failed to load coa.immigration.gov.tw start page within ${navigationTimeoutMs}ms`,
        {
          url: TW_URLS.START,
          details: { cause: err instanceof Error ? err.message : String(err), runId: options.runId },
        },
      );
    }

    await assertNoGate(page);

    const sessionId = browserbaseSessionId;
    return {
      browser,
      context,
      page,
      runId: options.runId,
      ...(sessionId ? { browserbaseSessionId: sessionId } : {}),
      createdAtMs,
      close: sessionId ? makeDisconnector(browser) : makeCloser(browser, context),
      release: sessionId ? makeReleaser(sessionId) : async () => undefined,
    };
  } catch (err) {
    if (browserbaseSessionId) {
      await (browser ? makeDisconnector(browser)() : Promise.resolve());
      await releaseBrowserbaseCloudSession(browserbaseSessionId).catch(() => undefined);
      throw err;
    }
    try {
      if (context) await context.close();
    } catch {
      /* best-effort */
    }
    try {
      if (browser) await browser.close();
    } catch {
      /* best-effort */
    }
    throw err;
  }
}

/**
 * For a CDP-connected Browserbase browser, Browser.close() only drops this
 * worker's connection. Never close the context: that would close the page the
 * applicant is about to take over.
 */
function makeDisconnector(browser: Browser): () => Promise<void> {
  let closed = false;
  return async () => {
    if (closed) return;
    closed = true;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      browser.close().catch(() => undefined),
      new Promise<void>((resolve) => {
        timeout = setTimeout(resolve, 5_000);
      }),
    ]);
    if (timeout) clearTimeout(timeout);
  };
}

function makeReleaser(sessionId: string): () => Promise<void> {
  let released = false;
  return async () => {
    if (released) return;
    released = true;
    await releaseBrowserbaseCloudSession(sessionId).catch(() => undefined);
  };
}

function makeCloser(browser: Browser, context: BrowserContext): () => Promise<void> {
  let closed = false;
  return async () => {
    if (closed) return;
    closed = true;
    try {
      await context.close();
    } catch {
      /* best-effort */
    }
    try {
      await browser.close();
    } catch {
      /* best-effort */
    }
  };
}
