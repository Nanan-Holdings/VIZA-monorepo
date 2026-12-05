import type { Page } from "@playwright/test";
import type { OfficialHandoffInspection, OfficialHandoffInspector } from "../official-handoff";
import { extractReferenceNumbers, isConfirmationBody } from "./runner";

const ICA_PORTAL_HOST = /^eservices\.ica\.gov\.sg$/i;
/** Words only ICA's Review step shows: the page the runner hands over is never evidence. */
const REVIEW_STEP = /Please review your details carefully|I have read and agreed to the declaration/i;

export interface SgacHandoffSnapshot {
  url: string;
  text: string;
  capturedAt: string;
}

/**
 * Decides from one ICA page snapshot whether the applicant has submitted the
 * SG Arrival Card. Only ICA's confirmation page with a reference number
 * counts; the Review page, a step page or the security verification never do.
 *
 * The SG Arrival Card has no login and no fee, so there is no logged-out state
 * and a confirmation is final. An unsubmitted handoff simply expires.
 */
export function inspectSgacHandoffSnapshot(snapshot: SgacHandoffSnapshot): OfficialHandoffInspection {
  let host = "";
  try {
    host = new URL(snapshot.url).hostname;
  } catch {
    return { outcome: "pending", note: "invalid_url" };
  }
  if (!ICA_PORTAL_HOST.test(host)) return { outcome: "pending", note: "not_official_portal" };
  const text = snapshot.text.replace(/\s+/g, " ");
  if (REVIEW_STEP.test(text)) return { outcome: "pending", note: "official_review_page" };
  if (!isConfirmationBody(text)) return { outcome: "pending", note: "no_official_confirmation" };
  const { confirmationNumber, referenceNumber } = extractReferenceNumbers(text);
  const reference = confirmationNumber ?? referenceNumber;
  if (!reference) return { outcome: "pending", note: "confirmation_without_reference" };
  return {
    outcome: "submitted",
    final: true,
    receipt: {
      source: "official_portal_after_applicant_submit",
      reference,
      portalUrl: snapshot.url,
      capturedAt: snapshot.capturedAt,
      officialState: "sg_arrival_card_submitted",
    },
  };
}

export async function inspectSgacHandoffPage(page: Page): Promise<OfficialHandoffInspection> {
  if (page.isClosed()) return { outcome: "pending", note: "page_closed" };
  const text = await page.locator("body").innerText({ timeout: 5_000 }).catch(() => "");
  return inspectSgacHandoffSnapshot({ url: page.url(), text, capturedAt: new Date().toISOString() });
}

/** Read-only: reads URL and text only; never clicks, types, navigates, or closes. */
export const sgacHandoffInspector: OfficialHandoffInspector = {
  inspect: inspectSgacHandoffPage,
};
