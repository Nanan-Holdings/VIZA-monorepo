import type { Page } from "@playwright/test";
import type { OfficialHandoffInspection, OfficialHandoffInspector } from "../official-handoff";
import { parseTwOfficialReceiptEvidence } from "./receipt";

const TAIWAN_PORTAL_HOST = /(^|\.)coa\.immigration\.gov\.tw$/i;
/** The official success page may still ask for a fee; keep the session open for the applicant then. */
const PAYMENT_PENDING = /繳費|付款|繳款|payment/i;

export interface TaiwanHandoffSnapshot {
  url: string;
  text: string;
  capturedAt: string;
}

/**
 * Decide from one official page snapshot whether the applicant has submitted.
 * The official form page (with its final CAPTCHA) is never evidence; only the
 * official success page with a case number is (`parseTwOfficialReceiptEvidence`
 * requires success wording, a case number, and no CAPTCHA/error text).
 *
 * The NIA flow has no account login, so there is no logged-out state to
 * detect; an unsubmitted handoff simply expires.
 */
export function inspectTaiwanHandoffSnapshot(snapshot: TaiwanHandoffSnapshot): OfficialHandoffInspection {
  let host = "";
  try {
    host = new URL(snapshot.url).hostname;
  } catch {
    return { outcome: "pending", note: "invalid_url" };
  }
  if (!TAIWAN_PORTAL_HOST.test(host)) return { outcome: "pending", note: "not_official_portal" };
  const evidence = parseTwOfficialReceiptEvidence(snapshot.text, snapshot.url, snapshot.capturedAt);
  if (!evidence) return { outcome: "pending", note: "no_official_receipt" };
  const paymentPending = PAYMENT_PENDING.test(snapshot.text);
  return {
    outcome: "submitted",
    final: !paymentPending,
    receipt: {
      source: "official_portal_after_applicant_submit",
      reference: evidence.caseNumber,
      portalUrl: evidence.portalUrl,
      capturedAt: evidence.capturedAt,
      officialState: paymentPending ? "case_number_issued_payment_pending" : "case_number_issued",
    },
  };
}

export async function inspectTaiwanHandoffPage(page: Page): Promise<OfficialHandoffInspection> {
  if (page.isClosed()) return { outcome: "pending", note: "page_closed" };
  const text = await page.locator("body").innerText({ timeout: 5_000 }).catch(() => "");
  return inspectTaiwanHandoffSnapshot({ url: page.url(), text, capturedAt: new Date().toISOString() });
}

/** Read-only: reads URL and text only; never clicks, types, navigates, or closes. */
export const taiwanHandoffInspector: OfficialHandoffInspector = {
  inspect: inspectTaiwanHandoffPage,
};
