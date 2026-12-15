import type { Page } from "@playwright/test";
import type { OfficialHandoffInspection, OfficialHandoffInspector } from "../official-handoff";
import { classifyIndonesiaPortalSnapshot, type IndonesiaPortalSnapshot } from "./portal-state";

const INDONESIA_PORTAL_HOST = /(^|\.)imigrasi\.go\.id$/i;
/** Official card payment gateway the portal hands the applicant to for the fee. */
const INDONESIA_PAYMENT_GATEWAY_HOST = /^live\.finpay\.id$/i;
const CARD_PAYMENT_SUCCESS_PATH = /^\/pg\/payment\/card\/result\/success(?:\/|$)/i;

const WAITING_FOR_PAYMENT = /waiting for payment|menunggu pembayaran|belum bayar/i;

export function extractIndonesiaOfficialReference(text: string): string | undefined {
  const patterns = [
    /(?:application|reference|transaction|register(?:ation)?)\s*(?:number|no\.?|id|code)\s*[:#-]?\s*([A-Z0-9][A-Z0-9/_-]{5,})/i,
    /(?:nomor|no\.?)\s*(?:permohonan|referensi|transaksi|registrasi)\s*[:#-]?\s*([A-Z0-9][A-Z0-9/_-]{5,})/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern)?.[1]?.trim();
    if (match) return match;
  }
  return undefined;
}

function applicationIdFromUrl(url: string): string | undefined {
  return (
    /\/front\/application\/([a-f0-9-]{8,})/i.exec(url)?.[1] ??
    /\/web\/application\/([^/?#]{4,})\/detail/i.exec(url)?.[1]
  );
}

/**
 * Decide from one official page snapshot whether the applicant has already
 * clicked the official final submit. A draft, a step page, or the review page
 * is never evidence of submission.
 */
export function inspectIndonesiaHandoffSnapshot(
  snapshot: IndonesiaPortalSnapshot & { capturedAt: string },
): OfficialHandoffInspection {
  let host = "";
  try {
    host = new URL(snapshot.url).hostname;
  } catch {
    return { outcome: "pending", note: "invalid_url" };
  }
  if (INDONESIA_PAYMENT_GATEWAY_HOST.test(host)) {
    // The gateway page carries no official reference, so it never records a
    // submit; after one it only tells the watcher the fee is paid and the
    // session can close.
    return CARD_PAYMENT_SUCCESS_PATH.test(new URL(snapshot.url).pathname)
      ? { outcome: "paid", note: "official_card_payment_success" }
      : { outcome: "pending", note: "official_payment_gateway_page" };
  }
  if (!INDONESIA_PORTAL_HOST.test(host)) return { outcome: "pending", note: "not_official_portal" };
  const text = snapshot.text ?? "";
  if (isIndonesiaLoggedOutSnapshot(snapshot)) {
    return { outcome: "lost", note: "official_portal_logged_out" };
  }
  if (/\/step_[1-4]\b/i.test(snapshot.url) && !/waiting for payment|menunggu pembayaran|billing code/i.test(text)) {
    return { outcome: "pending", note: "application_step_page" };
  }
  if (/\bdraft\b/i.test(text) && /\/applications\/.+\/list\b/i.test(snapshot.url)) {
    return { outcome: "pending", note: "draft_application_list" };
  }

  // Only explicit official post-submit pages count. The general classifier's
  // payment/OTP heuristics also match pages that are not evidence of submit.
  const state = classifyIndonesiaPortalSnapshot(snapshot);
  const waitingOnList =
    /\/(?:web|front)\/applications\/.+\/list\b/i.test(snapshot.url) && WAITING_FOR_PAYMENT.test(text);
  const waitingOnDetail =
    /\/web\/application\/[^/?#]+\/detail/i.test(snapshot.url) && WAITING_FOR_PAYMENT.test(text);
  const officialCardResult = /\/pg\/payment\/card\/result\/(?:success|failed)(?:[/?#]|$)/i.test(snapshot.url);
  const complete = state === "submitted_or_approved";
  if (!waitingOnList && !waitingOnDetail && !officialCardResult && !complete) {
    return { outcome: "pending", note: `state_${state}` };
  }

  const reference = extractIndonesiaOfficialReference(text) ?? applicationIdFromUrl(snapshot.url);
  if (!reference) return { outcome: "pending", note: `post_submit_without_reference_${state}` };
  return {
    outcome: "submitted",
    final: state === "submitted_or_approved",
    receipt: {
      source: "official_portal_after_applicant_submit",
      reference,
      portalUrl: snapshot.url,
      capturedAt: snapshot.capturedAt,
      officialState: waitingOnList || waitingOnDetail ? "waiting_for_payment" : state,
    },
  };
}

/**
 * True when the official portal has dropped the applicant's login: its home
 * page, the passport-country / visa selection page, or the sign-in form. A
 * filled application, the application list, detail/OTP and payment pages are
 * never treated as logged out.
 */
export function isIndonesiaLoggedOutSnapshot(snapshot: IndonesiaPortalSnapshot): boolean {
  let url: URL;
  try {
    url = new URL(snapshot.url);
  } catch {
    return false;
  }
  if (!INDONESIA_PORTAL_HOST.test(url.hostname)) return false;
  // The official Submit asks for an emailed OTP on a login-style page; the
  // applicant is mid-verification there, not logged out.
  if (/\botp\b/i.test(url.pathname) || /enter otp code|kode otp/i.test(snapshot.text ?? "")) return false;
  const path = url.pathname.replace(/\/+$/, "").toLowerCase();
  if (path === "" || path === "/web" || path === "/front") return true;
  if (/^\/(?:web|front)\/(?:visa-selection|login|register)(?:\/|$)/.test(path)) return true;
  return false;
}

/** Read-only page inspection used by the official handoff watcher. */
export async function inspectIndonesiaHandoffPage(page: Page): Promise<OfficialHandoffInspection> {
  if (page.isClosed()) return { outcome: "pending", note: "page_closed" };
  const url = page.url();
  const title = await page.title().catch(() => null);
  const text = await page.locator("body").innerText({ timeout: 5_000 }).catch(() => "");
  return inspectIndonesiaHandoffSnapshot({ url, title, text, capturedAt: new Date().toISOString() });
}

/**
 * Keep the official login alive: one same-origin background GET of the portal
 * root with the session cookie. It does not navigate, click, or change the
 * page the applicant sees.
 */
export async function keepIndonesiaHandoffAlive(page: Page): Promise<void> {
  if (page.isClosed()) return;
  let host = "";
  try {
    host = new URL(page.url()).hostname;
  } catch {
    return;
  }
  if (!INDONESIA_PORTAL_HOST.test(host)) return;
  await page.evaluate(async () => {
    await fetch("/", { credentials: "include", cache: "no-store", redirect: "manual" });
  });
}

export const indonesiaHandoffInspector: OfficialHandoffInspector = {
  inspect: inspectIndonesiaHandoffPage,
  keepAlive: keepIndonesiaHandoffAlive,
};
