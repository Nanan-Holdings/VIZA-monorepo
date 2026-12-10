import { reportRunProgress } from "../run-progress.js";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import type { Page } from "@playwright/test";
import { createArrivalCardBrowserSession } from "../arrival-card-browser";
import { solveCaptcha } from "../captcha";
import {
  fillPhEtravelOfficialDeclaration,
  isPhEtravelPublicLandingText,
  PH_ETRAVEL_OCCUPATION_LABELS,
  PhEtravelFormFillError,
  phEtravelSummaryExpectations,
  phEtravelSummaryMismatches,
} from "./form-filler";
import { PH_ETRAVEL_OFFICIAL_PORTAL_URL, type PhEtravelPortalPayload } from "./normalize";
import { createPhEtravelMailboxProvider, type PhEtravelMailboxProvider } from "./mailbox-provider";
import { safePhEtravelDiagnosticLogs } from "./error-safety";
import {
  gatePhEtravelAuthoritativeResult,
  type PhEtravelAuthoritativeRegistrationRead,
  type PhEtravelDerivedQrRenderMetadata,
} from "./result-evidence";

export interface PhEtravelPortalSubmissionResult {
  submitted: boolean;
  confirmationNumber?: string | null;
  referenceNumber?: string | null;
  officialAccountPassword?: string;
  portalUrl: string;
  portalResponseSummary: string;
  screenshots: string[];
  qrCodes: string[];
  pdfs: string[];
  logs: string[];
  authoritativeRead?: PhEtravelAuthoritativeRegistrationRead;
  qrRender?: PhEtravelDerivedQrRenderMetadata;
}

export class PhEtravelPortalError extends Error {
  readonly screenshotPaths: string[];
  readonly portalSummary?: string;
  readonly code: string;
  logs: string[];
  readonly filledFields: string[];
  readonly reachedReview: boolean;

  constructor(message: string, options: { code: string; screenshotPaths?: string[]; portalSummary?: string; logs?: string[]; filledFields?: string[]; reachedReview?: boolean }) {
    super(message);
    this.name = "PhEtravelPortalError";
    this.code = options.code;
    this.screenshotPaths = options.screenshotPaths ?? [];
    this.portalSummary = options.portalSummary;
    this.logs = options.logs ?? [];
    this.filledFields = options.filledFields ?? [];
    this.reachedReview = options.reachedReview ?? false;
  }
}

export interface PhEtravelRunnerOptions {
  headless?: boolean;
  stopBeforeSubmit?: boolean;
  applicantId?: string;
  profilePhotoPath?: string;
  officialAccountEmail?: string;
  officialAccountPassword?: string | null;
  officialAccountMpin?: string | null;
  forceAccountRegistration?: boolean;
  forceLocalBrowser?: boolean;
  mailbox?: PhEtravelMailboxProvider;
  onOfficialAccountPassword?: (password: string) => Promise<void>;
  emailVerificationTimeoutMs?: number;
  recoverReferenceNumber?: string;
}

/** E16: no browser final-submit path is enabled until controlled live evidence closes. */
export const PH_ETRAVEL_FINAL_SUBMIT_ENABLED = false;

function phEtravelSignatureImageDataUrl(filePath: string | null): string | null {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const bytes = fs.readFileSync(filePath);
  if (bytes.length === 0 || bytes.length > 5 * 1024 * 1024) return null;
  const extension = path.extname(filePath).toLowerCase();
  const mimeType = extension === ".png"
    ? "image/png"
    : extension === ".jpg" || extension === ".jpeg"
      ? "image/jpeg"
      : extension === ".webp"
        ? "image/webp"
        : bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
          ? "image/png"
          : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
            ? "image/jpeg"
            : bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP"
              ? "image/webp"
              : null;
  if (!mimeType) return null;
  return `data:${mimeType};base64,${bytes.toString("base64")}`;
}

function safeOfficialReference(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return /^[a-z0-9][a-z0-9._-]*$/i.test(normalized) && normalized.length <= 160
    ? normalized
    : null;
}

/** Extract only the documented official reference field from a registration response. */
export function extractPhEtravelRegistrationReference(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const direct = safeOfficialReference(record.reference_number ?? record.referenceNumber);
  if (direct) return direct;
  for (const key of ["data", "registration", "result"] as const) {
    const nested = extractPhEtravelRegistrationReference(record[key]);
    if (nested) return nested;
  }
  return null;
}

export function extractPhEtravelRegistrationId(portalUrl: string): string | null {
  try {
    const url = new URL(portalUrl);
    const id = url.searchParams.get("id")?.trim();
    return id && /^[a-z0-9-]{6,160}$/i.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function isPhEtravelRemotePolicyBlockMessage(message: string): boolean {
  return /bright\s*data|proxy_error|classified\s+as\s+government|residential.*policy/i.test(message) &&
    /access denied|blocked|policy|government|proxy_error/i.test(message);
}

export function sanitizePhEtravelLog(value: string): string {
  return value
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[redacted-email]")
    .replace(/\b(otp|one[-\s]?time[-\s]?(?:password|code)|mpin|token|cookie|cf-turnstile-response|captcha)=\S+/gi, "$1=[redacted]")
    .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, "[redacted-auth-header]")
    .replace(/ph_etravel_(?:screenshot|html_snapshot|official_qr_captured)\s+\S+/g, (match) =>
      match.replace(/\s+\S+$/, " [local-artifact-redacted]"),
    )
    .replace(/\/(?:var\/folders|tmp|private\/var|Users)\/[^\s"'<>]+/g, "[local-path-redacted]");
}

export function sanitizePhEtravelLogs(logs: string[]): string[] {
  return logs.map(sanitizePhEtravelLog);
}

export function isPhEtravelReviewStopError(error: unknown): error is PhEtravelPortalError {
  return error instanceof PhEtravelPortalError && error.code === "ph_etravel_stopped_before_submit";
}

async function saveScreenshot(page: Page, name: string, logs: string[]): Promise<string> {
  reportRunProgress(name);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "viza-ph-etravel-"));
  const filePath = path.join(dir, `${name}-${Date.now()}.png`);
  await page.screenshot({ path: filePath, fullPage: true });
  logs.push(`ph_etravel_screenshot ${filePath}`);
  return filePath;
}

async function readOfficialRegistration(page: Page, registrationId: string): Promise<unknown | null> {
  return page.evaluate(async (id) => {
    const response = await fetch(`/api/v2/traveller/registrations/${encodeURIComponent(id)}`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return null;
    return response.json().catch(() => null);
  }, registrationId).catch(() => null);
}

async function saveReferenceQr(page: Page, referenceNumber: string, logs: string[]): Promise<string | null> {
  const candidates = page.locator(
    "[class*='qr' i] svg, [class*='qr' i] canvas, [class*='qr' i] img, " +
    "svg[height][width], canvas, img[alt*='qr' i], img[src*='qr' i]",
  );
  const count = await candidates.count().catch(() => 0);
  for (let index = 0; index < count; index += 1) {
    const candidate = candidates.nth(index);
    if (!await candidate.isVisible().catch(() => false)) continue;
    const box = await candidate.boundingBox().catch(() => null);
    if (!box || box.width < 120 || box.height < 120) continue;
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "viza-ph-etravel-qr-"));
    const filePath = path.join(directory, `reference-${Date.now()}.png`);
    await candidate.screenshot({ path: filePath });
    logs.push(`ph_etravel_official_qr_captured reference=${referenceNumber} ${filePath}`);
    return filePath;
  }
  return null;
}

/**
 * The official reference of the submitted dashboard record for this trip:
 * each Travel History card reads "Reference Number <ref> Flight Details
 * ARRIVAL VIA AIR <mm/dd/yyyy>". Null unless exactly one record matches.
 */
export function findPhEtravelDashboardReference(
  dashboardText: string,
  travelType: "ARRIVAL" | "DEPARTURE",
  travelDate: string,
): string | null {
  const [year, month, day] = travelDate.slice(0, 10).split("-");
  if (!year || !month || !day) return null;
  const shownDate = `${month}/${day}/${year}`;
  const matches = dashboardText
    .split(/for immigration clearance/i)
    .slice(1)
    .flatMap((record) => {
      const reference = safeOfficialReference(record.match(/reference number\s+(\S+)/i)?.[1] ?? null);
      const flight = record.match(/(arrival|departure)\s+via\s+(?:air|sea)\s+(\d{2}\/\d{2}\/\d{4})/i);
      if (!reference || !flight) return [];
      return (flight[1] as string).toUpperCase() === travelType && flight[2] === shownDate ? [reference] : [];
    });
  return matches.length === 1 ? (matches[0] as string) : null;
}

type PhEtravelAuthoritativeResult = {
  portalText: string;
  portalUrl: string;
  qrCodes: string[];
  authoritativeRead: PhEtravelAuthoritativeRegistrationRead;
  qrRender: PhEtravelDerivedQrRenderMetadata;
};

/**
 * When the post-submit route exposes no registration id or reference, read
 * the submitted record for this trip from the official dashboard and open
 * its own QR code. Success still needs the reference shown on the QR page
 * and a captured QR, exactly as on the direct path.
 */
async function recoverPhEtravelResultFromDashboard(
  page: Page,
  payload: PhEtravelPortalPayload,
  logs: string[],
  screenshots: string[],
): Promise<PhEtravelAuthoritativeResult | null> {
  const isDeparture = payload.travelType === "DEPARTURE";
  const travelDate = isDeparture ? payload.departureDate : payload.arrivalDate;
  await page.goto(PH_ETRAVEL_OFFICIAL_PORTAL_URL, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => undefined);
  await page.getByText(/travel history/i).first().waitFor({ state: "visible", timeout: 30_000 }).catch(() => undefined);
  await dismissDutyFreeAdvertisement(page, logs).catch(() => false);
  const reference = findPhEtravelDashboardReference(
    await bodyText(page),
    isDeparture ? "DEPARTURE" : "ARRIVAL",
    travelDate ?? "",
  );
  logs.push(`ph_etravel_dashboard_result_read reference=${reference ? "present" : "missing"}`);
  if (!reference) return null;

  const record = page.locator("div")
    .filter({ hasText: reference })
    .filter({ has: page.getByText(/^\s*qr\s*code\s*$/i) })
    .last();
  const qrLink = record.getByText(/^\s*qr\s*code\s*$/i).first();
  const popup = page.context().waitForEvent("page", { timeout: 8_000 }).catch(() => null);
  await qrLink.click({ force: true, timeout: 10_000 }).catch(() => undefined);
  const target = (await popup) ?? page;
  await target.waitForLoadState("domcontentloaded", { timeout: 30_000 }).catch(() => undefined);
  await target.waitForFunction(
    (value) => (document.body?.innerText ?? "").includes(value),
    reference,
    { timeout: 30_000 },
  ).catch(() => undefined);
  await target.waitForTimeout(2_000);
  const portalText = await bodyText(target);
  if (!portalText.includes(reference)) return null;
  const qrPath = await saveReferenceQr(target, reference, logs);
  screenshots.push(await saveScreenshot(target, "official-result-dashboard", logs));
  if (!qrPath) return null;
  return {
    portalText,
    portalUrl: target.url(),
    qrCodes: [qrPath],
    authoritativeRead: {
      source: "official_registration_result_read",
      postSubmitRead: true,
      referenceNumber: reference,
      stableReference: true,
    },
    qrRender: {
      renderer: "official_client_reference_qr",
      renderedForReference: reference,
      rendered: true,
      referenceValueValidated: true,
    },
  };
}

async function capturePhEtravelAuthoritativeResult(
  page: Page,
  payload: PhEtravelPortalPayload,
  logs: string[],
  screenshots: string[],
): Promise<PhEtravelAuthoritativeResult> {
  await page.waitForTimeout(2_000);
  let registrationId = extractPhEtravelRegistrationId(page.url());
  if (!registrationId) {
    await page.waitForURL(/\/(?:preparing-qr-code|qr-code|registration-slips|wizard\/)/i, {
      timeout: 20_000,
    }).catch(() => undefined);
    registrationId = extractPhEtravelRegistrationId(page.url());
  }
  if (!registrationId) {
    const recovered = await recoverPhEtravelResultFromDashboard(page, payload, logs, screenshots);
    if (recovered) return recovered;
    throw new PhEtravelPortalError(
      "Philippines eTravel final POST completed without an observable registration identifier for safe result recovery.",
      {
        code: "ph_etravel_final_post_ambiguous_recovery_required",
        screenshotPaths: screenshots,
        portalSummary: "ph_etravel_registration_id_missing_after_submit",
      },
    );
  }

  let registration: unknown | null = null;
  let referenceNumber: string | null = null;
  for (let attempt = 1; attempt <= 8; attempt += 1) {
    registration = await readOfficialRegistration(page, registrationId);
    referenceNumber = extractPhEtravelRegistrationReference(registration);
    logs.push(`ph_etravel_authoritative_result_read attempt=${attempt} reference=${referenceNumber ? "present" : "missing"}`);
    if (referenceNumber) break;
    await page.waitForTimeout(Math.min(1_000 * attempt, 4_000));
  }
  if (!referenceNumber) {
    const recovered = await recoverPhEtravelResultFromDashboard(page, payload, logs, screenshots);
    if (recovered) return recovered;
    throw new PhEtravelPortalError(
      "Philippines eTravel did not expose a stable official reference after final submission.",
      {
        code: "ph_etravel_authoritative_result_read_required",
        screenshotPaths: screenshots,
        portalSummary: "ph_etravel_authoritative_reference_missing",
      },
    );
  }

  const qrUrl = new URL("/qr-code", page.url());
  qrUrl.searchParams.set("id", registrationId);
  await page.goto(qrUrl.toString(), { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForFunction(
    (reference) => (document.body?.innerText ?? "").includes(reference),
    referenceNumber,
    { timeout: 30_000 },
  ).catch(() => undefined);
  await page.waitForTimeout(2_000);
  const portalText = await bodyText(page);
  const referenceVisible = portalText.includes(referenceNumber);
  const qrPath = referenceVisible ? await saveReferenceQr(page, referenceNumber, logs) : null;
  screenshots.push(await saveScreenshot(page, "official-result", logs));
  if (!referenceVisible || !qrPath) {
    throw new PhEtravelPortalError(
      "Philippines eTravel official reference was read, but the matching QR render could not be validated.",
      {
        code: "ph_etravel_authoritative_result_read_required",
        screenshotPaths: screenshots,
        portalSummary: referenceVisible
          ? "ph_etravel_reference_qr_render_missing"
          : "ph_etravel_reference_value_not_visible_on_qr_route",
      },
    );
  }

  return {
    portalText,
    portalUrl: page.url(),
    qrCodes: [qrPath],
    authoritativeRead: {
      source: "official_registration_result_read",
      postSubmitRead: true,
      referenceNumber,
      stableReference: true,
    },
    qrRender: {
      renderer: "official_client_reference_qr",
      renderedForReference: referenceNumber,
      rendered: true,
      referenceValueValidated: true,
    },
  };
}

async function dismissDutyFreeAdvertisement(page: Page, logs: string[]): Promise<boolean> {
  const adPattern = /mabuhay|duty\s*free\s*philippines|shop\.dutyfree\.gov\.ph|entitled\s+to\s+shop/i;
  const hasAdvertisement = async (): Promise<boolean> => {
    const adImageVisible = await page.locator("img[alt*='Duty Free' i], img[src*='dutyfree' i], img[alt*='Love PH Advertisement' i]")
      .first()
      .isVisible()
      .catch(() => false);
    if (adImageVisible) return true;
    return page.locator("body").innerText()
      .then((text) => adPattern.test(text))
      .catch(() => false);
  };
  if (!await hasAdvertisement()) return false;

  await page.keyboard.press("Escape").catch(() => undefined);
  const closeControls = [
    page.getByRole("button", { name: /^(?:close|dismiss|skip)(?:\s*\(\d+s\))?$/i }),
    page.locator("button, [role='button']").filter({ hasText: /^\s*(?:close|dismiss|skip)(?:\s*\(\d+s\))?\s*$/i }),
    page.locator("[aria-label*='close' i], [title*='close' i], button.close, [data-dismiss='modal']"),
  ];
  for (const controls of closeControls) {
    const count = await controls.count().catch(() => 0);
    for (let index = 0; index < count; index += 1) {
      const control = controls.nth(index);
      if (!await control.isVisible().catch(() => false)) continue;
      await control.click({ force: true, timeout: 3_000 }).catch(() => undefined);
      await page.waitForTimeout(500);
      if (!await hasAdvertisement()) {
        logs.push("ph_etravel_duty_free_ad_closed");
        return true;
      }
    }
  }

  const hidden = await page.evaluate((patternSource) => {
    const pattern = new RegExp(patternSource, "i");
    const candidates = Array.from(document.querySelectorAll<HTMLElement>("[role='dialog'], [aria-modal='true'], .modal, .popup, [class*='modal'], [class*='popup']"));
    let removed = false;
    const adImages = Array.from(document.querySelectorAll<HTMLImageElement>(
      "img[alt*='Duty Free' i], img[src*='dutyfree' i], img[alt*='Love PH Advertisement' i]",
    ));
    for (const image of adImages) {
      const dialog = image.closest<HTMLElement>("[role='dialog'], [aria-modal='true']");
      if (!dialog) continue;
      dialog.style.setProperty("display", "none", "important");
      dialog.setAttribute("aria-hidden", "true");
      removed = true;
    }
    for (const candidate of candidates) {
      if (!pattern.test(candidate.innerText || "")) continue;
      candidate.style.setProperty("display", "none", "important");
      candidate.setAttribute("aria-hidden", "true");
      removed = true;
    }
    if (removed) {
      for (const backdrop of Array.from(document.querySelectorAll<HTMLElement>(".modal-backdrop, [class*='backdrop'], [class*='overlay']"))) {
        if (getComputedStyle(backdrop).position === "fixed") {
          backdrop.style.setProperty("display", "none", "important");
        }
      }
      document.documentElement.style.removeProperty("overflow");
      document.body.style.removeProperty("overflow");
      for (const button of Array.from(document.querySelectorAll<HTMLButtonElement>("button"))) {
        if (/^close\s*\(\d+s\)/i.test(button.innerText.trim())) {
          button.style.setProperty("display", "none", "important");
        }
      }
    }
    return removed;
  }, adPattern.source).catch(() => false);
  if (hidden) {
    logs.push("ph_etravel_duty_free_ad_hidden");
  } else {
    logs.push("ph_etravel_duty_free_ad_not_dismissed");
  }
  return hidden;
}

async function saveHtmlSnapshot(page: Page, name: string, logs: string[]): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "viza-ph-etravel-html-"));
  const filePath = path.join(dir, `${name}-${Date.now()}.html`);
  fs.writeFileSync(filePath, await page.content(), "utf8");
  logs.push(`ph_etravel_html_snapshot ${filePath}`);
  return filePath;
}

async function bodyText(page: Page): Promise<string> {
  return page.locator("body").innerText({ timeout: 10_000 }).catch(() => "");
}

/**
 * The public eTravel landing now renders the same Travel Registration chooser
 * as the signed-in dashboard, so its text alone cannot tell the two apart.
 * A visible "Sign in" control without a visible "Logout" means the session is
 * gone and nothing on the page can be submitted.
 */
async function isPhEtravelSignedOutPage(page: Page): Promise<boolean> {
  const visible = (pattern: RegExp) =>
    page.locator("a, button, [role='button'], [role='menuitem']")
      .filter({ hasText: pattern })
      .first()
      .isVisible()
      .catch(() => false);
  const [signIn, logout] = await Promise.all([visible(/^\s*sign\s*in\s*$/i), visible(/^\s*log\s*out\s*$/i)]);
  return signIn && !logout;
}

async function firstSuccessful<T>(promises: Array<Promise<T>>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let pending = promises.length;
    const errors: unknown[] = [];
    for (const promise of promises) {
      promise.then(resolve).catch((error: unknown) => {
        errors.push(error);
        pending -= 1;
        if (pending === 0) {
          const firstError = errors[0];
          reject(firstError instanceof Error ? firstError : new Error(String(firstError)));
        }
      });
    }
  });
}

function splitFullName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { firstName: parts[0] ?? fullName.trim(), lastName: "" };
  return {
    firstName: parts.slice(0, -1).join(" "),
    lastName: parts[parts.length - 1],
  };
}

function formatUsDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  if (!year || !month || !day) return isoDate;
  return `${month}/${day}/${year}`;
}

// Chinese SARs and Taiwan come before the China rule: their stored names
// ("Hong Kong SAR China") would otherwise select mainland China.
const PH_ETRAVEL_REGION_OPTIONS: ReadonlyArray<{ match: RegExp; text: string; option: RegExp }> = [
  { match: /^(?:hk|hkg)$|hong\s*kong|香港/i, text: "Hong Kong", option: /hong\s*kong/i },
  { match: /^(?:mo|mac)$|maca[ou]|澳门/i, text: "Maca", option: /maca[ou]/i },
  { match: /^(?:tw|twn)$|taiwan|台湾/i, text: "Taiwan", option: /taiwan/i },
];

function phEtravelRegionOption(value: string): { text: string; option: RegExp } | undefined {
  const normalized = value.trim();
  return PH_ETRAVEL_REGION_OPTIONS.find((region) => region.match.test(normalized));
}

function countryOptionPattern(value: string): RegExp {
  const normalized = value.trim();
  const region = phEtravelRegionOption(normalized);
  if (region) return region.option;
  if (/china|chinese|cn|chn/i.test(normalized)) return /china|chinese/i;
  if (/singapore|sg|sgp/i.test(normalized)) return /singapore/i;
  return new RegExp(phEtravelCountryOptionText(normalized).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
}

let englishRegionNames: Intl.DisplayNames | null = null;

export function phEtravelCountryOptionText(value: string): string {
  const normalized = value.trim();
  const region = phEtravelRegionOption(normalized);
  if (region) return region.text;
  if (/china|chinese|cn|chn/i.test(normalized)) return "China";
  if (/singapore|sg|sgp/i.test(normalized)) return "Singapore";
  // eGovPH lists countries by English name; a bare alpha-2 code matches nothing.
  if (/^[a-z]{2}$/i.test(normalized)) {
    englishRegionNames ??= new Intl.DisplayNames(["en"], { type: "region" });
    const name = englishRegionNames.of(normalized.toUpperCase());
    if (name && name.toUpperCase() !== normalized.toUpperCase()) return name;
  }
  return normalized;
}

export type PhEtravelResidenceInputKind = "street" | "addressLine2" | "locality" | "postal";

export interface PhEtravelResidenceInput {
  index: number;
  /** Visible label, placeholder, aria-label and name, joined. Page metadata only. */
  descriptor: string;
  name: string;
  required: boolean;
  filled: boolean;
  combobox: boolean;
}

/** Which applicant value a free-text eGovPH residence input takes. */
export function classifyPhEtravelResidenceInput(
  input: Pick<PhEtravelResidenceInput, "descriptor" | "name" | "combobox">,
): PhEtravelResidenceInputKind | null {
  if (input.combobox || /_code$/i.test(input.name)) return null;
  const descriptor = input.descriptor;
  if (/e-?mail|mobile|phone|contact\s*number/i.test(descriptor)) return null;
  if (/zip|postal|post\s*code/i.test(descriptor)) return "postal";
  if (/address\s*line\s*2|address2/i.test(descriptor)) return "addressLine2";
  if (/house|bldg|street|address\s*line\s*1|address1/i.test(descriptor)) return "street";
  if (/city|state|province|district|municipality|region|town|locality/i.test(descriptor)) return "locality";
  if (/address/i.test(descriptor)) return "street";
  return null;
}

/**
 * The district/city part of a one-line foreign address ("Flat 3, 8 Hoi Ting
 * Road, Yau Ma Tei" → "Yau Ma Tei"): the last comma part once bare postal
 * codes and the country name are dropped. A single remaining part is the
 * street itself, so the country's display name is used instead — which is
 * also what the place is called for Hong Kong, Macao or Singapore.
 */
export function phEtravelForeignResidenceLocality(
  fullAddress: string | null | undefined,
  countryOfResidence: string,
): string {
  const country = phEtravelCountryOptionText(countryOfResidence);
  const countryPattern = countryOptionPattern(countryOfResidence);
  const parts = (fullAddress ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part && !/^\d{3,10}$/.test(part) && !countryPattern.test(part));
  return parts.length > 1 ? parts.at(-1) ?? country : country;
}

/** Bare postal code from a one-line address ("…, 018956"), if it has one. */
export function phEtravelResidencePostalCode(fullAddress: string | null | undefined): string | null {
  const part = (fullAddress ?? "").split(",").map((item) => item.trim()).find((item) => /^\d{3,10}$/.test(item));
  return part ?? null;
}

/** Human-readable names of required residence inputs that are still empty. */
export function phEtravelUnfilledResidenceFields(inputs: readonly PhEtravelResidenceInput[]): string[] {
  return inputs
    .filter((input) => input.required && !input.filled)
    .map((input) => input.descriptor.split(" | ")[0]?.replace(/\s*\*\s*$/, "").trim() || input.name || "unnamed field");
}

function sexOptionPattern(value: string): RegExp {
  if (/^m|male/i.test(value)) return /^male$/i;
  if (/^f|female/i.test(value)) return /^female$/i;
  return new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
}

/**
 * The visible eGovPH option for an occupation answer. Answers store the
 * official code (`OCC007`); a raw code matches no option, and the profile
 * form then keeps its first option (Agriculture).
 */
export function phEtravelOccupationOptionText(value: string): string {
  const normalized = value.trim();
  const byCode = PH_ETRAVEL_OCCUPATION_LABELS[normalized.toUpperCase()];
  if (byCode) return byCode;
  if (/software|engineer|developer|programmer|\bit\b|technology/i.test(normalized)) {
    return PH_ETRAVEL_OCCUPATION_LABELS.OCC001;
  }
  if (/student|minor/i.test(normalized)) return PH_ETRAVEL_OCCUPATION_LABELS.OCC007;
  return normalized;
}

function occupationOptionPattern(value: string): RegExp {
  const text = phEtravelOccupationOptionText(value);
  return new RegExp(`^\\s*${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i");
}

async function clickFirstAvailable(page: Page, locators: Array<ReturnType<Page["locator"]>>): Promise<boolean> {
  for (const locator of locators) {
    const target = locator.first();
    if (await target.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await target.click({ timeout: 10_000, force: true });
      return true;
    }
  }
  return false;
}

async function clickFirstEnabledAvailable(
  page: Page,
  locators: Array<ReturnType<Page["locator"]>>,
  timeoutMs = 240_000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const locator of locators) {
      const target = locator.first();
      if (
        await target.isVisible({ timeout: 1_000 }).catch(() => false) &&
        await target.isEnabled({ timeout: 1_000 }).catch(() => false)
      ) {
        await target.click({ timeout: 10_000, force: true });
        return true;
      }
    }
    await page.waitForTimeout(2_000);
  }
  return false;
}

async function installTurnstileCapture(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const win = window as typeof window & {
      __vizaTurnstileHooked?: boolean;
      __vizaTurnstile?: Record<string, unknown>;
      __vizaTurnstileCallback?: (token: string) => void;
      turnstile?: { render?: (container: unknown, options?: Record<string, unknown>) => unknown };
    };
    const hook = () => {
      if (!win.turnstile?.render || win.__vizaTurnstileHooked) return;
      const originalRender = win.turnstile.render.bind(win.turnstile);
      win.turnstile.render = (container: unknown, options: Record<string, unknown> = {}) => {
        win.__vizaTurnstile = {
          sitekey: options.sitekey,
          action: options.action,
          cData: options.cData ?? options.cdata,
          chlPageData: options.chlPageData ?? options.pagedata,
        };
        if (typeof options.callback === "function") {
          win.__vizaTurnstileCallback = options.callback as (token: string) => void;
        }
        return originalRender(container, options);
      };
      win.__vizaTurnstileHooked = true;
    };
    hook();
    const timer = window.setInterval(() => {
      hook();
      if (win.__vizaTurnstileHooked) window.clearInterval(timer);
    }, 50);
  });
}

async function solveTurnstileWithBrowserApi(page: Page, logs: string[]): Promise<boolean> {
  const hasResponseField = await page
    .locator("input[name='cf-turnstile-response'], textarea[name='cf-turnstile-response']")
    .first()
    .count()
    .catch(() => 0);
  if (hasResponseField === 0) return false;

  const client = await page.context().newCDPSession(page);
  try {
    const sendCustom = client.send as unknown as (
      method: string,
      params?: Record<string, unknown>,
    ) => Promise<unknown>;
    await sendCustom("Captcha.setAutoSolve", { autoSolve: true }).catch(() => undefined);
    const result = await sendCustom("Captcha.solve", { detectTimeout: 30_000 }).catch(async () =>
      sendCustom("Captcha.waitForSolve", {}),
    );
    const status = typeof result === "object" && result && "status" in result
      ? String((result as { status?: unknown }).status ?? "unknown")
      : "unknown";
    logs.push(`ph_etravel_browser_api_captcha_solve status=${status}`);
    await page.waitForTimeout(2_000);
    return /solve_finished|finished|success|solved/i.test(status) && !/failed|invalid/i.test(status);
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    logs.push(`ph_etravel_browser_api_captcha_solve_failed ${message}`);
    return false;
  } finally {
    await client.detach().catch(() => undefined);
  }
}

async function solveTurnstileIfPresent(page: Page, logs: string[], nativeCloudflareUnblock = false): Promise<boolean> {
  const hiddenResponse = page.locator("input[name='cf-turnstile-response'], textarea[name='cf-turnstile-response']").first();
  const hasResponseField = await hiddenResponse.count().catch(() => 0);
  const hasChallengeSurface = hasResponseField > 0 || await page
    .locator("iframe[src*='challenges.cloudflare.com'], .cf-turnstile, [data-sitekey]")
    .first()
    .count()
    .then((count) => count > 0)
    .catch(() => false);
  if (!hasChallengeSurface) return false;

  if (nativeCloudflareUnblock) {
    const solvedByBrowserApi = await solveTurnstileWithBrowserApi(page, logs);
    if (solvedByBrowserApi) {
      const tokenReady = await page.waitForFunction(() => {
        const field = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(
          "input[name='cf-turnstile-response'], textarea[name='cf-turnstile-response']",
        );
        return Boolean(field?.value?.trim());
      }, null, { timeout: 10_000 }).then(() => true).catch(() => false);
      logs.push(`ph_etravel_browser_api_captcha_token_ready=${tokenReady}`);
      return tokenReady;
    }
  }

  const captured = await page.waitForFunction(() => {
    const win = window as typeof window & { __vizaTurnstile?: Record<string, unknown> };
    return win.__vizaTurnstile?.sitekey ? win.__vizaTurnstile : null;
  }, null, { timeout: 15_000 }).then((handle) => handle.jsonValue()).catch(() => null);
  let siteKey = typeof captured === "object" && captured && "sitekey" in captured
    ? String((captured as { sitekey?: unknown }).sitekey ?? "")
    : "";
  if (!siteKey) {
    siteKey = await page.evaluate(async () => {
      const explicit = document.querySelector<HTMLElement>("[data-sitekey]")?.dataset.sitekey;
      if (explicit) return explicit;
      for (const frame of Array.from(document.querySelectorAll<HTMLIFrameElement>("iframe[src*='challenges.cloudflare.com']"))) {
        const match = frame.src.match(/0x[a-zA-Z0-9_-]{10,}/);
        if (match?.[0]) return match[0];
      }
      const sameOriginScripts = Array.from(document.scripts)
        .map((script) => script.src)
        .filter((source) => source.startsWith(location.origin) && /signin|auth/i.test(source));
      for (const source of sameOriginScripts) {
        const text = await fetch(source).then((response) => response.text()).catch(() => "");
        const match = text.match(/0x[a-zA-Z0-9_-]{10,}/);
        if (match?.[0]) return match[0];
      }
      return "";
    }).catch(() => "");
    if (siteKey) logs.push("ph_etravel_turnstile_sitekey_discovered");
  }
  if (!siteKey) return false;

  const userAgent = await page.evaluate(() => navigator.userAgent).catch(() => undefined);
  const capturedOptions = typeof captured === "object" && captured
    ? captured as { action?: unknown; cData?: unknown; chlPageData?: unknown }
    : {};
  const solved = await solveCaptcha({
    type: "turnstile",
    siteKey,
    pageUrl: page.url(),
    action: typeof capturedOptions.action === "string" ? capturedOptions.action : undefined,
    cdata: typeof capturedOptions.cData === "string" ? capturedOptions.cData : undefined,
    pageData: typeof capturedOptions.chlPageData === "string" ? capturedOptions.chlPageData : undefined,
    userAgent,
    timeoutMs: Number(process.env.PH_ETRAVEL_TURNSTILE_TIMEOUT_MS ?? "180000"),
  });

  await page.evaluate((captchaToken) => {
    const fields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      "input[name='cf-turnstile-response'], textarea[name='cf-turnstile-response'], input[name='captcha'], textarea[name='captcha']",
    );
    for (const field of Array.from(fields)) {
      field.value = captchaToken;
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("change", { bubbles: true }));
    }
    const win = window as typeof window & { __vizaTurnstileCallback?: (token: string) => void };
    win.__vizaTurnstileCallback?.(captchaToken);
  }, solved.text);
  logs.push(`ph_etravel_turnstile_solved solveId=${solved.solveId ? "[redacted]" : "unknown"}`);
  await page.waitForTimeout(1_000);
  return true;
}

async function clickTurnstileProtectedContinue(
  page: Page,
  logs: string[],
  nativeCloudflareUnblock: boolean,
  locators: Array<ReturnType<Page["locator"]>>,
  options: {
    responseUrlPattern?: RegExp;
    prepareRetry?: () => Promise<void>;
  } = {},
): Promise<{ pageText: string; responseStatus?: number; responseSummary?: string }> {
  let lastText = await bodyText(page);
  let lastResponseStatus: number | undefined;
  let lastResponseSummary: string | undefined;
  const maxAttempts = phEtravelTurnstileAttemptLimit(
    process.env.PH_ETRAVEL_TURNSTILE_MAX_ATTEMPTS,
  );
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const hasChallenge = await page
      .locator("input[name='cf-turnstile-response'], textarea[name='cf-turnstile-response'], iframe[src*='challenges.cloudflare.com'], .cf-turnstile, [data-sitekey]")
      .first()
      .count()
      .catch(() => 0);
    if (hasChallenge > 0) {
      const solved = await solveTurnstileIfPresent(page, logs, nativeCloudflareUnblock);
      logs.push(`ph_etravel_turnstile_before_continue attempt=${attempt} solved=${solved}`);
      if (!solved) {
        const officialContinueEnabled = await Promise.all(locators.map(async (locator) => {
          const target = locator.first();
          return await target.isVisible({ timeout: 1_000 }).catch(() => false) &&
            await target.isEnabled({ timeout: 1_000 }).catch(() => false);
        })).then((states) => states.some(Boolean));
        if (!officialContinueEnabled) {
          lastText = await bodyText(page);
          continue;
        }
        logs.push(`ph_etravel_turnstile_native_success attempt=${attempt}`);
      }
    }
    const responsePromise = options.responseUrlPattern
      ? page.waitForResponse((response) =>
        options.responseUrlPattern!.test(response.url()) && response.request().method() === "POST",
      { timeout: 30_000 }).catch(() => null)
      : Promise.resolve(null);
    const clicked = await clickFirstAvailable(page, locators);
    logs.push(`ph_etravel_continue_click attempt=${attempt} clicked=${clicked}`);
    const response = clicked ? await responsePromise : null;
    if (response) {
      lastResponseStatus = response.status();
      const responseBody = await response.text().catch(() => "");
      try {
        const payload = JSON.parse(responseBody) as { error?: unknown; message?: unknown };
        lastResponseSummary = String(payload.error ?? payload.message ?? "").slice(0, 240) || undefined;
      } catch {
        lastResponseSummary = responseBody.trim().slice(0, 240) || undefined;
      }
      logs.push(
        `ph_etravel_continue_response attempt=${attempt} status=${lastResponseStatus}` +
        (lastResponseSummary ? ` summary=${lastResponseSummary}` : ""),
      );
      if (isPhEtravelRegistrationResponseRejected(lastResponseStatus)) {
        lastText = await bodyText(page);
        if (attempt < maxAttempts) {
          logs.push(`ph_etravel_continue_response_retry attempt=${attempt}`);
          await page.reload({ waitUntil: "domcontentloaded", timeout: 45_000 }).catch(() => undefined);
          await page.waitForTimeout(2_000);
          await options.prepareRetry?.();
          continue;
        }
        return { pageText: lastText, responseStatus: lastResponseStatus, responseSummary: lastResponseSummary };
      }
    }
    await page.waitForLoadState("domcontentloaded", { timeout: 30_000 }).catch(() => undefined);
    await page.waitForTimeout(2_000);
    lastText = await bodyText(page);
    if (
      options.responseUrlPattern &&
      response === null &&
      shouldRetryMissingPhEtravelResponse(lastText) &&
      attempt < maxAttempts
    ) {
      // eTravel renders Turnstile only after the first Continue click. In that
      // state no registration POST is sent. Let Browserbase/2Captcha finish,
      // refill the controlled email input, and click again with the token.
      const solved = await solveTurnstileIfPresent(page, logs, nativeCloudflareUnblock);
      logs.push(`ph_etravel_continue_response_missing_retry attempt=${attempt} solved=${solved}`);
      await options.prepareRetry?.();
      continue;
    }
    if (!/verification failed|troubleshooting|cloudflare|turnstile|验证失败|故障排除/i.test(lastText)) {
      return { pageText: lastText, responseStatus: lastResponseStatus, responseSummary: lastResponseSummary };
    }
    logs.push(`ph_etravel_turnstile_continue_failed attempt=${attempt}`);
    await page.reload({ waitUntil: "domcontentloaded", timeout: 45_000 }).catch(() => undefined);
    await page.waitForTimeout(2_000);
    lastText = await bodyText(page);
  }
  return { pageText: lastText, responseStatus: lastResponseStatus, responseSummary: lastResponseSummary };
}

export function phEtravelTurnstileAttemptLimit(value?: string): number {
  const parsed = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(parsed)) return 5;
  return Math.min(5, Math.max(1, parsed));
}

export function isPhEtravelRegistrationResponseRejected(status: number): boolean {
  return status >= 400;
}

export function shouldRetryMissingPhEtravelResponse(pageText: string): boolean {
  const stillOnEmailGate = /create an account|enter email address|sign in to etravel/i.test(pageText);
  const advanced = /enter one[-\s]?time[-\s]?(?:password|code)|\botp\b|resend email code|create (?:your )?password/i.test(pageText);
  return stillOnEmailGate && !advanced;
}

export const PH_ETRAVEL_EXISTING_ACCOUNT_NOTICE_GRACE_MS = 90_000;

async function fillFirstVisibleInput(page: Page, selectors: string[], value: string): Promise<boolean> {
  for (const selector of selectors) {
    const inputs = page.locator(selector);
    const count = await inputs.count().catch(() => 0);
    for (let index = 0; index < count; index += 1) {
      const input = inputs.nth(index);
      if (await input.isVisible({ timeout: 1_000 }).catch(() => false)) {
        await input.fill(value, { timeout: 15_000 });
        return true;
      }
    }
  }
  return false;
}

async function fillLastVisibleInput(page: Page, selector: string, value: string): Promise<boolean> {
  const inputs = page.locator(selector);
  const count = await inputs.count().catch(() => 0);
  for (let index = count - 1; index >= 0; index -= 1) {
    const input = inputs.nth(index);
    if (await input.isVisible({ timeout: 1_000 }).catch(() => false)) {
      await input.fill(value, { timeout: 15_000 });
      return true;
    }
  }
  return false;
}

async function fillVisibleByPlaceholder(page: Page, pattern: RegExp, value: string): Promise<boolean> {
  const inputs = page.locator("input, textarea");
  const count = await inputs.count().catch(() => 0);
  for (let index = 0; index < count; index += 1) {
    const input = inputs.nth(index);
    if (!await input.isVisible({ timeout: 500 }).catch(() => false)) continue;
    const placeholder = await input.getAttribute("placeholder").catch(() => null);
    if (!placeholder || !pattern.test(placeholder)) continue;
    await input.fill(value, { timeout: 15_000 });
    return true;
  }
  return false;
}

async function fillVisibleTextField(page: Page, label: string, value: string): Promise<boolean> {
  const labelPattern = new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  const byLabel = page.getByLabel(labelPattern).first();
  if (await byLabel.isVisible({ timeout: 1_000 }).catch(() => false)) {
    await byLabel.fill(value, { timeout: 15_000 });
    return true;
  }

  if (await fillVisibleByPlaceholder(page, labelPattern, value)) return true;

  const byFollowingLabel = page
    .locator(`xpath=//*[self::label or self::div or self::span or self::p][contains(normalize-space(.), '${label}')]/following::input[not(@type='hidden')][1]`)
    .first();
  if (await byFollowingLabel.isVisible({ timeout: 1_000 }).catch(() => false)) {
    await byFollowingLabel.fill(value, { timeout: 15_000 });
    return true;
  }

  return false;
}

/**
 * True when the phone widget holds exactly the applicant's dial code and
 * number. Digits only; a value with a different prefix (63 instead of 65)
 * is not committed.
 */
const PH_ETRAVEL_DIAL_CODE_REGIONS: Record<string, string> = {
  "1": "US", "7": "RU", "33": "FR", "34": "ES", "39": "IT", "44": "GB", "49": "DE",
  "60": "MY", "61": "AU", "62": "ID", "63": "PH", "64": "NZ", "65": "SG", "66": "TH",
  "81": "JP", "82": "KR", "84": "VN", "86": "CN", "91": "IN", "852": "HK", "853": "MO",
  "886": "TW", "971": "AE",
};

const PH_ETRAVEL_PROFILE_SAVE_LOG_FIELDS = [
  "nationality_country_code",
  "country_of_birth_code",
  "passport_issued_country_code",
  "occupation_code",
  "mobile_number",
] as const;

/** The profile fields the repair changes, as sent in the eGov PUT body. */
export function phEtravelProfileSaveSummary(body: unknown): Record<string, string | null> {
  const record = body && typeof body === "object" ? body as Record<string, unknown> : {};
  return Object.fromEntries(PH_ETRAVEL_PROFILE_SAVE_LOG_FIELDS.map((field) => {
    const value = record[field];
    return [field, typeof value === "string" || typeof value === "number" ? String(value) : null];
  }));
}

/** A short, single-line error message from an eGov API error body. */
export function phEtravelResponseMessage(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const record = body as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof record.message === "string") parts.push(record.message);
  if (record.errors && typeof record.errors === "object") {
    for (const [field, value] of Object.entries(record.errors as Record<string, unknown>)) {
      const text = Array.isArray(value) ? value.filter((item) => typeof item === "string").join(" ") : String(value);
      parts.push(`${field}: ${text}`);
    }
  }
  return parts.join("; ").replace(/\s+/g, " ").trim().slice(0, 300);
}

/** ISO region for a dial code, for the phone widget's country <select>. */
export function phEtravelDialCodeRegion(countryCode: string): string | null {
  return PH_ETRAVEL_DIAL_CODE_REGIONS[countryCode.replace(/[^\d]/g, "")] ?? null;
}

export function isPhEtravelMobileValueCommitted(digits: string, countryCode: string, nationalNumber: string): boolean {
  if (!nationalNumber) return false;
  return countryCode ? digits === `${countryCode}${nationalNumber}` : digits.endsWith(nationalNumber);
}

/**
 * eGov profile phone widget (react-phone-input-2, starts on PH): open the flag
 * dropdown, pick the region by ISO code, confirm the flag changed, then type
 * the full international number with the keyboard so the widget formats it.
 */
async function fillReactTelInput(
  page: Page,
  region: string,
  fullInternationalNumber: string,
  expectedDigits: string,
  log: (line: string) => void,
): Promise<boolean> {
  const container = page.locator(".react-tel-input").first();
  if (!await container.isVisible({ timeout: 1_000 }).catch(() => false)) return false;
  const iso = region.toLowerCase();
  const flagClass = async () =>
    (await container.locator(".selected-flag .flag").first().getAttribute("class").catch(() => null)) ?? "";
  log(`ph_etravel_phone_widget react-tel-input flag_before="${await flagClass()}"`);

  if (!(await flagClass()).split(/\s+/).includes(iso)) {
    // The floating "Mobile Number" label overlaps the flag button, so a mouse
    // click lands on the label. Dispatch the click on the flag element itself
    // (React handles it through event delegation).
    await container.locator(".selected-flag").first().dispatchEvent("click").catch(() => undefined);
    const listOpened = await container.locator(".country-list").first()
      .waitFor({ state: "attached", timeout: 5_000 }).then(() => true).catch(() => false);
    const item = container.locator(`.country-list li.country[data-country-code="${iso}"]`).first();
    const listed = listOpened &&
      await item.waitFor({ state: "attached", timeout: 3_000 }).then(() => true).catch(() => false);
    if (listed) {
      await item.scrollIntoViewIfNeeded({ timeout: 3_000 }).catch(() => undefined);
      await item.dispatchEvent("click").catch(() => undefined);
      await page.waitForTimeout(500);
    }
    log(`ph_etravel_phone_widget list_opened=${listOpened} list_item=${listed} flag_after="${await flagClass()}"`);
  }
  if (!(await flagClass()).split(/\s+/).includes(iso)) return false;

  const input = container.locator("input[type='tel'], input.form-control").first();
  await input.click({ timeout: 5_000 }).catch(() => undefined);
  await page.keyboard.press("ControlOrMeta+A").catch(() => undefined);
  await page.keyboard.press("Backspace").catch(() => undefined);
  await page.keyboard.type(fullInternationalNumber, { delay: 40 }).catch(() => undefined);
  await page.waitForTimeout(500);
  const digits = (await input.inputValue().catch(() => "")).replace(/[^\d]/g, "");
  const flagOk = (await flagClass()).split(/\s+/).includes(iso);
  log(`ph_etravel_phone_widget typed_digits_ok=${digits === expectedDigits} flag_ok=${flagOk}`);
  return digits === expectedDigits && flagOk;
}

async function fillMobileNumberField(
  page: Page,
  mobileCountryCode: string,
  mobileNumber: string,
  log: (line: string) => void = () => undefined,
): Promise<boolean> {
  const normalized = mobileNumber.replace(/[^\d]/g, "");
  const countryCode = mobileCountryCode.replace(/[^\d]/g, "");
  const fullInternationalNumber = `${countryCode ? `+${countryCode}` : ""}${normalized}`;
  const numberForSelectedCountry = countryCode ? normalized : fullInternationalNumber;
  if (!normalized) return false;

  // The phone widget starts on PH (+63) and keeps that prefix when a full
  // "+65…" number is typed, which saves +63 65…. Pick the dial code first,
  // then type the national number.
  let countrySelected = !countryCode;
  const region = phEtravelDialCodeRegion(countryCode);
  if (countryCode && region && await page.locator(".react-tel-input").count().catch(() => 0)) {
    // The eGov profile form's widget. Never fall back to typing into a PH
    // widget: that saves +63 followed by the foreign number.
    return fillReactTelInput(page, region, fullInternationalNumber, `${countryCode}${normalized}`, log);
  }
  // react-phone-number-input layouts keep a native country <select>.
  const countrySelect = page.locator("select.PhoneInputCountrySelect, .PhoneInputCountry select").first();
  if (countryCode && region && await countrySelect.count().catch(() => 0)) {
    countrySelected = await countrySelect
      .selectOption(region, { force: true, timeout: 5_000 })
      .then((values) => values.includes(region))
      .catch(() => false);
    await page.waitForTimeout(500);
  }

  const telInputs = page.locator("input[type='tel']");
  const telCount = await telInputs.count().catch(() => 0);
  for (let index = 0; index < telCount; index += 1) {
    const telInput = telInputs.nth(index);
    if (!await telInput.isVisible({ timeout: 500 }).catch(() => false)) continue;
    // Full "+65…" first: react-phone-input-2 keeps the chosen country when the
    // value starts with its dial code, but a bare "86…" can be re-guessed as +86.
    for (const typed of countrySelected ? [fullInternationalNumber, numberForSelectedCountry] : [fullInternationalNumber]) {
      await telInput.fill(typed, { timeout: 10_000 }).catch(() => undefined);
      await telInput.dispatchEvent("input").catch(() => undefined);
      await telInput.dispatchEvent("change").catch(() => undefined);
      await page.waitForTimeout(500);
      const digits = (await telInput.inputValue().catch(() => "")).replace(/[^\d]/g, "");
      if (isPhEtravelMobileValueCommitted(digits, countryCode, normalized)) return true;
    }
    // A visible phone input that keeps the wrong prefix must not fall through
    // to the looser fallbacks below.
    return false;
  }

  const directFilled = await page.evaluate(({ fullValue }) => {
    const textNodes = Array.from(document.querySelectorAll("label, div, span, p"))
      .filter((node) => /mobile number/i.test(node.textContent ?? ""));
    const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    for (const node of textNodes) {
      let scope: Element | null = node;
      for (let depth = 0; depth < 5 && scope; depth += 1) {
        const targets = Array.from(scope.querySelectorAll<HTMLInputElement>("input[type='tel'], input:not([type='hidden'])"))
          .filter((input) => !input.disabled && input.type !== "hidden");
        for (const target of targets.reverse()) {
          target.focus();
          setValue?.call(target, fullValue);
          if (target.value !== fullValue) target.value = fullValue;
          target.dispatchEvent(new InputEvent("input", { bubbles: true, data: target.value, inputType: "insertText" }));
          target.dispatchEvent(new Event("change", { bubbles: true }));
          target.blur();
          if (target.value === fullValue) return true;
        }
        scope = scope.parentElement;
      }
    }
    return false;
  }, { fullValue: numberForSelectedCountry }).catch(() => false);
  if (directFilled) {
    await page.waitForTimeout(500);
    return true;
  }

  const mobileLabel = page.getByText(/mobile number/i).last();
  if (await mobileLabel.isVisible({ timeout: 1_000 }).catch(() => false)) {
    const box = await page.evaluate(() => {
      const nodes = Array.from(document.querySelectorAll("label, div, span, p"))
        .filter((node) => /mobile number/i.test(node.textContent ?? ""));
      for (const node of nodes) {
        let scope: Element | null = node;
        for (let depth = 0; depth < 6 && scope; depth += 1) {
          const rect = scope.getBoundingClientRect();
          if (rect.width > 220 && rect.height > 45) {
            return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
          }
          scope = scope.parentElement;
        }
      }
      return null;
    }).catch(() => null);
    if (box && countryCode === "86") {
      await page.mouse.click(box.x + 42, box.y + box.height * 0.62);
      await page.waitForTimeout(500);
      await page.keyboard.type("China", { delay: 30 }).catch(() => undefined);
      await page.waitForTimeout(500);
      await clickFirstAvailable(page, [
        page.getByText(/^China$/i),
        page.locator("[role='option'], li, button, div, p").filter({ hasText: /^China$/i }),
      ]);
      await page.waitForTimeout(500);
      await page.mouse.click(box.x + box.width * 0.62, box.y + box.height * 0.62);
    } else {
      await mobileLabel.click({ timeout: 10_000, force: true });
    }
    await page.keyboard.press("Control+A").catch(() => undefined);
    await page.keyboard.type(numberForSelectedCountry, { delay: 30 });
    await page.waitForTimeout(300);
    return true;
  }
  return false;
}

async function uploadEgovProfilePhoto(
  page: Page,
  photoPath: string | undefined,
  logs: string[],
): Promise<boolean> {
  if (!photoPath || !fs.existsSync(photoPath)) return false;
  const extension = path.extname(photoPath).toLowerCase();
  const filePayload = {
    name: path.basename(photoPath),
    mimeType: extension === ".png" ? "image/png" : "image/jpeg",
    buffer: fs.readFileSync(photoPath),
  };
  const browserFilePayload = {
    name: filePayload.name,
    mimeType: filePayload.mimeType,
    base64: filePayload.buffer.toString("base64"),
  };
  const uploadDirectlyAndInjectUrl = async (): Promise<boolean> => {
    const formData = new FormData();
    formData.append(
      "file",
      new Blob([new Uint8Array(filePayload.buffer)], { type: filePayload.mimeType }),
      filePayload.name,
    );
    const uploadResponse = await fetch(
      process.env.PH_ETRAVEL_EGOV_UPLOAD_URL?.trim() || "https://egov-upload-ws.e.gov.ph/ext/etravel/upload",
      {
        method: "POST",
        headers: {
          "X-Api-Key": process.env.PH_ETRAVEL_EGOV_UPLOAD_API_KEY?.trim() || "3fcc23fb808f43b4b474f478c62e035d",
        },
        body: formData,
      },
    ).catch(() => null);
    if (!uploadResponse) {
      logs.push("ph_etravel_egov_profile_photo_direct_upload_unreachable");
      return false;
    }

    logs.push(`ph_etravel_egov_profile_photo_direct_upload_response status=${uploadResponse.status}`);
    const responseBody = await uploadResponse.json().catch(() => null) as {
      data?: { url?: unknown };
    } | null;
    const uploadedUrl = typeof responseBody?.data?.url === "string" ? responseBody.data.url.trim() : "";
    if (!uploadResponse.ok || !uploadedUrl) return false;

    const injected = await page.evaluate((photoUrl) => {
      type ReactFiberNode = {
        memoizedProps?: {
          environment?: unknown;
          project?: unknown;
          onChange?: unknown;
        };
        return?: ReactFiberNode | null;
      };
      const roots = Array.from(document.querySelectorAll(
        ".egov-upload-widget, input[type='file'], [class*='upload' i]",
      ));
      for (const root of roots) {
        const fiberKey = Object.keys(root).find((key) => key.startsWith("__reactFiber$"));
        let fiber = fiberKey
          ? (root as unknown as Record<string, ReactFiberNode>)[fiberKey]
          : null;
        for (let depth = 0; fiber && depth < 30; depth += 1, fiber = fiber.return ?? null) {
          const props = fiber.memoizedProps;
          if (
            props?.environment === "PRODUCTION" &&
            props.project === "etravel" &&
            typeof props.onChange === "function"
          ) {
            (props.onChange as (event: { target: { value: { url: string } } }) => void)({
              target: { value: { url: photoUrl } },
            });
            return true;
          }
        }
      }
      return false;
    }, uploadedUrl).catch(() => false);
    if (!injected) {
      logs.push("ph_etravel_egov_profile_photo_url_injection_failed");
      return false;
    }

    await page.waitForTimeout(1_000);
    logs.push("ph_etravel_egov_profile_photo_url_injected");
    return true;
  };

  // Browserbase can preserve the filename while losing the native File body
  // across remote CDP. Use the same public eGov upload endpoint as the official
  // widget, then notify the widget with the returned URL so Formik receives the
  // exact value it would get after a successful local-browser upload.
  if (await uploadDirectlyAndInjectUrl()) {
    logs.push("ph_etravel_egov_profile_photo_uploaded");
    return true;
  }

  const trySetInputFiles = async (): Promise<boolean> => {
    const inputs = page.locator("input[type='file']");
    const count = await inputs.count().catch(() => 0);
    for (let index = 0; index < count; index += 1) {
      const input = inputs.nth(index);
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        await input.setInputFiles([], { timeout: 5_000 }).catch(() => undefined);
        const uploadResponsePromise = page.waitForResponse(
          (response) => /egov-upload-ws\.e\.gov\.ph\/.*\/upload/i.test(response.url()),
          { timeout: 30_000 },
        ).catch(() => null);
        if (attempt === 1) {
          await input.setInputFiles(filePayload, { timeout: 15_000 }).catch(() => undefined);
        } else {
          // Browserbase transports Playwright file payloads over a remote CDP
          // connection. Some sessions preserve the filename but lose the native
          // File body, which the eGov upload service rejects with HTTP 422. Build
          // the File inside the remote page so the official widget receives the
          // same browser-native object as a user-selected local file.
          await input.evaluate((element, payload) => {
            const binary = window.atob(payload.base64);
            const bytes = new Uint8Array(binary.length);
            for (let offset = 0; offset < binary.length; offset += 1) {
              bytes[offset] = binary.charCodeAt(offset);
            }
            const file = new File([bytes], payload.name, { type: payload.mimeType });
            const transfer = new DataTransfer();
            transfer.items.add(file);
            (element as HTMLInputElement).files = transfer.files;
            element.dispatchEvent(new Event("input", { bubbles: true }));
            element.dispatchEvent(new Event("change", { bubbles: true }));
          }, browserFilePayload).catch(() => undefined);
        }
        const uploadResponse = await uploadResponsePromise;
        await page.waitForTimeout(5_000);
        if (uploadResponse) {
          logs.push(`ph_etravel_egov_profile_photo_upload_response attempt=${attempt} status=${uploadResponse.status()}`);
          if (uploadResponse.ok()) return true;
          // A selected filename only proves that the browser control changed.
          // The official upload response remains the source of truth.
          continue;
        }
        const uploadError = await page
          .getByText(/error uploading file|network error|upload failed/i)
          .first()
          .isVisible({ timeout: 500 })
          .catch(() => false);
        if (uploadError) {
          logs.push(`ph_etravel_egov_profile_photo_upload_retry attempt=${attempt}`);
          continue;
        }
        const selectedFileName = await input.evaluate((element) =>
          (element as HTMLInputElement).files?.[0]?.name ?? "",
        ).catch(() => "");
        const uploadedState = await page
          .locator("[class*='preview' i], [class*='file_status_uploaded' i], img[src^='blob:']")
          .count()
          .catch(() => 0);
        if (selectedFileName || uploadedState > 0) return true;
      }
    }
    return false;
  };

  if (await trySetInputFiles()) {
    logs.push("ph_etravel_egov_profile_photo_uploaded");
    return true;
  }

  await clickFirstAvailable(page, [
    page.getByText(/take a photo|upload a file|click to select|select/i).first(),
    page.locator("button, div, label").filter({ hasText: /take a photo|upload a file|click to select|select/i }).first(),
  ]);
  await page.waitForTimeout(1_500);
  if (!await trySetInputFiles()) return false;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const clicked = await clickFirstAvailable(page, [
      page.getByRole("button", { name: /done|add|upload|select|choose|confirm|save/i }),
      page.locator("button").filter({ hasText: /done|add|upload|select|choose|confirm|save/i }),
    ]);
    if (!clicked) break;
    await page.waitForTimeout(1_500);
  }

  logs.push("ph_etravel_egov_profile_photo_uploaded");
  return true;
}

async function chooseReactSelectByHiddenName(
  page: Page,
  hiddenName: string,
  typedText: string,
  expectedValue: RegExp,
): Promise<boolean> {
  const opened = await page.evaluate((name) => {
    const hidden = document.querySelector<HTMLInputElement>(`input[type="hidden"][name="${name}"]`);
    const root = hidden?.parentElement;
    const input = root?.querySelector<HTMLInputElement>("input[role='combobox']");
    input?.focus();
    input?.click();
    return Boolean(input);
  }, hiddenName).catch(() => false);
  if (!opened) return false;

  await page.keyboard.press("Control+A").catch(() => undefined);
  await page.keyboard.type(typedText, { delay: 30 });
  await page.waitForTimeout(700);
  await clickFirstAvailable(page, [
    page.getByRole("option", { name: new RegExp(`^${typedText}$`, "i") }),
    page.getByText(new RegExp(`^${typedText}$`, "i")),
    page.locator("[role='option'], div, p").filter({ hasText: new RegExp(`^${typedText}$`, "i") }),
  ]);
  await page.keyboard.press("Enter").catch(() => undefined);
  await page.waitForTimeout(700);

  const value = await page.locator(`input[type="hidden"][name="${hiddenName}"]`).first().inputValue().catch(() => "");
  if (expectedValue.test(value)) return true;

  const visibleText = await bodyText(page);
  const selectedTextPattern = new RegExp(`\\b${typedText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
  return selectedTextPattern.test(visibleText);
}

export function isPhEtravelComboboxSelectionCommitted(value: string): boolean {
  // eGovPH renders a label such as "Singapore" but persists an official code
  // such as "SG" in the named input after the matching option is clicked.
  // Treat that non-empty committed value as the authoritative selection.
  return value.trim().length > 0;
}

async function chooseHeadlessComboboxByInputName(
  page: Page,
  inputName: string,
  typedText: string,
  expectedText: RegExp,
): Promise<boolean> {
  const input = page.locator(`input[name="${inputName}"]`).first();
  if (!await input.isVisible({ timeout: 2_000 }).catch(() => false)) return false;
  await input.click({ timeout: 10_000, force: true });
  await input.fill(typedText, { timeout: 10_000 });
  await page.waitForTimeout(700);
  const exactText = new RegExp(
    `^\\s*${typedText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`,
    "i",
  );
  const matchingOption = page
    .getByRole("option")
    .filter({ hasText: expectedText })
    .first();
  const optionLoaded = await matchingOption
    .waitFor({ state: "visible", timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  if (!optionLoaded) return false;
  const clicked = await clickFirstAvailable(page, [
    page.getByRole("option", { name: exactText }),
    page.getByRole("option", { name: expectedText }),
    matchingOption,
    page.locator("[role='option'], li, [data-slot='select-item']").filter({ hasText: exactText }),
    page.locator("[role='option'], li, [data-slot='select-item']").filter({ hasText: expectedText }),
  ]);
  if (!clicked) return false;
  await page.waitForTimeout(700);
  const value = await input.inputValue().catch(() => "");
  return isPhEtravelComboboxSelectionCommitted(value);
}

async function chooseDropdownOption(
  page: Page,
  triggerText: RegExp,
  optionText: RegExp,
  typedText?: string,
): Promise<boolean> {
  const nativeSelect = page.locator("select").filter({ hasText: triggerText }).first();
  if (await nativeSelect.isVisible({ timeout: 1_000 }).catch(() => false)) {
    const optionValue = await nativeSelect.evaluate((select, pattern) => {
      const regex = new RegExp(pattern.source, pattern.flags);
      const option = Array.from((select as HTMLSelectElement).options).find((candidate) =>
        regex.test(candidate.label) || regex.test(candidate.textContent ?? ""),
      );
      return option?.value ?? null;
    }, { source: optionText.source, flags: optionText.flags }).catch(() => null);
    if (optionValue) {
      const selected = await nativeSelect.selectOption(optionValue, { timeout: 5_000 }).catch(() => null);
      if (selected) return true;
    }
  }

  let typedIntoCombobox = false;
  if (typedText) {
    const namedCombobox = page.getByRole("combobox", { name: triggerText }).first();
    if (await namedCombobox.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await namedCombobox.click({ timeout: 10_000, force: true });
      await namedCombobox.fill(typedText, { timeout: 10_000 });
      typedIntoCombobox = true;
      await page.waitForTimeout(700);
    }
  }
  if (!typedIntoCombobox) {
    const trigger = page.locator("button, [role='button'], [role='combobox'], div, input").filter({ hasText: triggerText }).last();
    if (await trigger.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await trigger.click({ timeout: 10_000, force: true });
    } else {
      const label = page.getByText(triggerText).last();
      if (!await label.isVisible({ timeout: 2_000 }).catch(() => false)) return false;
      await label.click({ timeout: 10_000, force: true });
    }
    await page.waitForTimeout(500);
    if (typedText) {
      await page.keyboard.press("Control+A").catch(() => undefined);
      await page.keyboard.type(typedText, { delay: 30 }).catch(() => undefined);
      await page.waitForTimeout(700);
    }
  }
  const exactTypedText = typedText
    ? new RegExp(`^${typedText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i")
    : null;
  const clicked = await clickFirstAvailable(page, [
    exactTypedText ? page.getByText(exactTypedText) : page.locator("__never__"),
    page.getByRole("option", { name: optionText }),
    page.locator(".ant-select-item-option, .select__option, [data-slot='select-item'], [role='option'], li").filter({ hasText: optionText }),
    typedText ? page.getByText(new RegExp(`^${typedText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i")) : page.locator("__never__"),
  ]);
  if (clicked) {
    await page.waitForTimeout(700);
    return true;
  }

  if (!typedText) return false;
  await page.keyboard.press("Enter").catch(() => undefined);
  await page.waitForTimeout(700);
  return true;
}

/** Visible free-text inputs on the eGovPH residence step (page metadata, no values). */
async function readEgovResidenceInputs(page: Page): Promise<PhEtravelResidenceInput[]> {
  return page.evaluate(() => {
    const textOf = (element: Element | null | undefined): string =>
      (element?.textContent ?? "").replace(/\s+/g, " ").trim();
    const labelFor = (control: HTMLInputElement | HTMLTextAreaElement): string => {
      const explicit = control.id ? document.querySelector(`label[for="${CSS.escape(control.id)}"]`) : null;
      if (textOf(explicit)) return textOf(explicit);
      if (textOf(control.closest("label"))) return textOf(control.closest("label"));
      const labelledBy = control.getAttribute("aria-labelledby");
      if (labelledBy && textOf(document.getElementById(labelledBy))) return textOf(document.getElementById(labelledBy));
      let container = control.parentElement;
      for (let depth = 0; container && depth < 3; depth += 1, container = container.parentElement) {
        const label = container.querySelector("label");
        if (textOf(label)) return textOf(label);
      }
      return "";
    };
    const skippedTypes = new Set(["hidden", "radio", "checkbox", "file", "submit", "button", "search", "image", "reset"]);
    const controls = Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea"));
    return controls.flatMap((control, index) => {
      if (control instanceof HTMLInputElement && skippedTypes.has(control.type)) return [];
      if (control.disabled || control.getClientRects().length === 0) return [];
      const style = getComputedStyle(control);
      if (style.display === "none" || style.visibility === "hidden") return [];
      const label = labelFor(control);
      return [{
        index,
        descriptor: [label, control.placeholder, control.getAttribute("aria-label") ?? "", control.name]
          .filter(Boolean)
          .join(" | "),
        name: control.name,
        required: control.required || control.getAttribute("aria-required") === "true" || /\*\s*$/.test(label),
        filled: control.value.trim().length > 0,
        combobox: control.readOnly
          || control.getAttribute("role") === "combobox"
          || control.hasAttribute("aria-haspopup")
          || control.hasAttribute("aria-autocomplete"),
      }];
    });
  }).catch(() => []);
}

/**
 * Foreign residence has no PH province/city/barangay cascade; fill whatever
 * free-text inputs eGovPH shows from the one-line home address.
 */
async function fillForeignResidenceInputs(
  page: Page,
  payload: PhEtravelPortalPayload,
  streetAddress: string,
  logs: string[],
): Promise<void> {
  const fullAddress = payload.residenceFullAddress || payload.residenceAddress;
  const locality = phEtravelForeignResidenceLocality(fullAddress, payload.countryOfResidence);
  const values: Record<PhEtravelResidenceInputKind, string | null> = {
    street: fullAddress || streetAddress,
    addressLine2: payload.residenceAddressLine2 || locality,
    locality,
    postal: phEtravelResidencePostalCode(fullAddress),
  };
  const filled: string[] = [];
  for (const input of await readEgovResidenceInputs(page)) {
    if (input.filled) continue;
    const kind = classifyPhEtravelResidenceInput(input);
    const value = kind ? values[kind] : null;
    if (!kind || !value) continue;
    const ok = await page
      .locator("input, textarea")
      .nth(input.index)
      .fill(value, { timeout: 10_000 })
      .then(() => true)
      .catch(() => false);
    if (ok) filled.push(`${kind}:${input.name || "unnamed"}`);
  }
  logs.push(`ph_etravel_egov_foreign_residence_inputs_filled ${JSON.stringify(filled)}`);
}

async function completeEgovPermanentResidenceOnboarding(
  page: Page,
  payload: PhEtravelPortalPayload,
  logs: string[],
  screenshots: string[],
): Promise<string> {
  let text = await bodyText(page);
  if (/profile is complete|onboarding summary/i.test(text)) {
    await page.waitForFunction(
      () => /dashboard|new travel declaration|travel history/i.test(document.body?.innerText ?? ""),
      undefined,
      { timeout: 30_000 },
    ).catch(() => undefined);
    return bodyText(page);
  }
  if (!/permanent country of residence|address information|no\.?\/bldg/i.test(text)) {
    return text;
  }

  logs.push("ph_etravel_egov_onboarding_residence_detected");
  const countryText = phEtravelCountryOptionText(payload.countryOfResidence);
  const isPhilippineResidence = /^(?:ph|philippines)$/i.test(payload.countryOfResidence.trim());
  let choseCountry = false;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    choseCountry = await chooseHeadlessComboboxByInputName(
      page,
      "country_code",
      countryText,
      countryOptionPattern(payload.countryOfResidence),
    );
    await page.waitForTimeout(1_200);
    const provinceStillVisible = await page
      .locator('input[name="province_code"]')
      .first()
      .isVisible({ timeout: 1_000 })
      .catch(() => false);
    if (choseCountry && (isPhilippineResidence || !provinceStillVisible)) break;
    choseCountry = false;
  }
  const address = payload.residenceAddress || payload.countryOfResidence;
  const addressParts = (payload.residenceAddressLine2 || address)
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !/^\d{4,10}$/.test(part))
    .filter((part) => !countryOptionPattern(payload.countryOfResidence).test(part));
  const province = addressParts.at(-1) || payload.residenceAddressLine1 || address;
  const city = addressParts.at(-2) || addressParts.at(-1) || address;
  const barangay = addressParts[0] || city;
  const choseProvince = !isPhilippineResidence || await chooseHeadlessComboboxByInputName(
    page,
    "province_code",
    province,
    new RegExp(province.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"),
  );
  if (isPhilippineResidence) await page.waitForTimeout(1_200);
  const choseCity = !isPhilippineResidence || await chooseHeadlessComboboxByInputName(
    page,
    "municipality_code",
    city,
    new RegExp(city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"),
  );
  if (isPhilippineResidence) await page.waitForTimeout(1_200);
  const choseBarangay = !isPhilippineResidence || await chooseHeadlessComboboxByInputName(
    page,
    "barangay_code",
    barangay,
    new RegExp(barangay.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"),
  ) || await fillVisibleTextField(page, "Barangay", barangay);
  const streetAddress = isPhilippineResidence
    ? payload.residenceAddressLine1 || address
    : payload.residenceAddressLine2 || payload.residenceAddressLine1 || address;
  const streetInput = page.locator('input[name="street"]').first();
  const filledAddress = await streetInput
    .fill(streetAddress, { timeout: 10_000 })
    .then(() => true)
    .catch(() => false)
    || await fillVisibleByPlaceholder(page, /house|no\.?\/bldg|street|address line 1|city\/state\/province/i, streetAddress)
    || await fillVisibleTextField(page, "House No./Bldg./Street", streetAddress);
  if (payload.residenceAddressLine2) {
    await fillVisibleByPlaceholder(page, /address line 2/i, payload.residenceAddressLine2);
  }
  if (!isPhilippineResidence) {
    await fillForeignResidenceInputs(page, payload, streetAddress, logs);
  }
  const selectedResidenceValues = await page.evaluate(() => Object.fromEntries(
    ["country_code", "province_code", "municipality_code", "barangay_code", "street"]
      .map((name) => [
        name,
        document.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.value ?? "",
      ]),
  )).catch(() => ({}));
  logs.push(`ph_etravel_egov_residence_values ${JSON.stringify(selectedResidenceValues)}`);

  // Stop before Next: a click with empty required inputs only yields the
  // portal's generic "fill out all required fields" banner.
  const unfilledFields = [...new Set([
    ...(choseCountry ? [] : ["Permanent Country of Residence"]),
    ...(choseProvince ? [] : ["Province"]),
    ...(choseCity ? [] : ["City/Municipality"]),
    ...(choseBarangay ? [] : ["Barangay"]),
    ...(filledAddress ? [] : ["House No./Bldg./Street"]),
    ...phEtravelUnfilledResidenceFields(await readEgovResidenceInputs(page)),
  ])];
  if (unfilledFields.length > 0) {
    logs.push(`ph_etravel_egov_residence_precheck_incomplete ${JSON.stringify({ unfilledFields })}`);
    screenshots.push(await saveScreenshot(page, "egov-residence-unfilled", logs));
    throw new PhEtravelPortalError(
      `Official eGovPH permanent-residence onboarding stopped before Next; required field not filled: ${unfilledFields.join(", ")}.`,
      {
        code: "ph_etravel_egov_residence_required_fields_remaining",
        screenshotPaths: screenshots,
        portalSummary: text.slice(0, 700),
      },
    );
  }

  const clickedContinue = await clickFirstEnabledAvailable(page, [
    page.getByRole("button", { name: /continue|next|submit|save|update/i }),
    page.locator("button").filter({ hasText: /continue|next|submit|save|update/i }),
  ], 60_000);
  if (!clickedContinue) {
    screenshots.push(await saveScreenshot(page, "egov-residence-continue-disabled", logs));
    throw new PhEtravelPortalError(
      "Official eGovPH permanent-residence onboarding did not enable continue after address information was filled.",
      {
        code: "ph_etravel_egov_residence_continue_disabled",
        screenshotPaths: screenshots,
        portalSummary: text.slice(0, 700),
      },
    );
  }

  await page.waitForLoadState("domcontentloaded", { timeout: 30_000 }).catch(() => undefined);
  await page.waitForTimeout(2_000);
  text = await bodyText(page);
  if (/onboarding summary|kindly double check/i.test(text)) {
    let leftOnboardingSummary = false;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const submitted = await clickFirstEnabledAvailable(page, [
        page.getByRole("button", { name: /^submit$/i }),
        page.locator("button").filter({ hasText: /^submit$/i }),
        page.getByRole("button", { name: /continue|next|save/i }),
      ], 60_000);
      logs.push(`ph_etravel_egov_onboarding_summary_submit attempt=${attempt} clicked=${submitted}`);
      if (!submitted) continue;
      await page.waitForLoadState("domcontentloaded", { timeout: 30_000 }).catch(() => undefined);
      leftOnboardingSummary = await page.waitForFunction(
        () => {
          const current = document.body?.innerText ?? "";
          return /dashboard|new travel declaration|travel history/i.test(current)
            && !/onboarding summary|kindly double check/i.test(current);
        },
        undefined,
        { timeout: 30_000 },
      ).then(() => true).catch(() => false);
      text = await bodyText(page);
      if (leftOnboardingSummary) break;
      await page.waitForTimeout(2_000);
    }
    if (!leftOnboardingSummary) {
      screenshots.push(await saveScreenshot(page, "egov-onboarding-summary-still-open", logs));
      await saveHtmlSnapshot(page, "egov-onboarding-summary-still-open", logs);
      throw new PhEtravelPortalError(
        "Official eGovPH onboarding summary did not advance to the dashboard after Submit.",
        {
          code: "ph_etravel_egov_onboarding_summary_not_completed",
          screenshotPaths: screenshots,
          portalSummary: text.slice(0, 700),
        },
      );
    }
    logs.push("ph_etravel_egov_onboarding_summary_submitted");
    logs.push("ph_etravel_egov_onboarding_residence_submitted");
    return text;
  }
  if (/permanent country of residence|please make sure to fill out all required fields/i.test(text)) {
    screenshots.push(await saveScreenshot(page, "egov-residence-still-required", logs));
    await saveHtmlSnapshot(page, "egov-residence-still-required", logs);
    throw new PhEtravelPortalError(
      "Official eGovPH onboarding still shows required permanent-residence fields after automation clicked Next.",
      {
        code: "ph_etravel_egov_residence_required_fields_remaining",
        screenshotPaths: screenshots,
        portalSummary: text.slice(0, 700),
      },
    );
  }

  logs.push("ph_etravel_egov_onboarding_residence_submitted");
  return text;
}

async function fillMpinInputs(page: Page, mpin: string): Promise<boolean> {
  const digits = mpin.trim().split("");
  const inputs = page.locator("input:not([type='hidden'])");
  const count = await inputs.count().catch(() => 0);
  const visibleIndexes: number[] = [];
  for (let index = 0; index < count; index += 1) {
    if (await inputs.nth(index).isVisible({ timeout: 500 }).catch(() => false)) {
      visibleIndexes.push(index);
    }
  }
  if (visibleIndexes.length >= digits.length * 2) {
    for (let offset = 0; offset < digits.length * 2; offset += 1) {
      await inputs.nth(visibleIndexes[offset]).fill(digits[offset % digits.length], { timeout: 10_000 });
    }
    return true;
  }
  return fillOtpInputs(page, mpin);
}

async function fillOtpInputs(page: Page, otp: string): Promise<boolean> {
  const digits = otp.trim().split("");
  const inputs = page.locator("input:not([type='hidden'])");
  const count = await inputs.count().catch(() => 0);
  const visibleIndexes: number[] = [];
  for (let index = 0; index < count; index += 1) {
    if (await inputs.nth(index).isVisible({ timeout: 500 }).catch(() => false)) {
      visibleIndexes.push(index);
    }
  }
  if (visibleIndexes.length >= digits.length) {
    const otpIndexes = visibleIndexes.slice(-digits.length);
    await inputs.nth(otpIndexes[0]).click({ timeout: 10_000 });
    await page.keyboard.type(otp.trim(), { delay: 40 });
    await page.waitForTimeout(300);
    for (let index = 0; index < digits.length; index += 1) {
      const value = await inputs.nth(otpIndexes[index]).inputValue({ timeout: 1_000 }).catch(() => "");
      if (value !== digits[index]) {
        await inputs.nth(otpIndexes[index]).fill(digits[index], { timeout: 10_000 });
      }
    }
    return true;
  }
  return fillLastVisibleInput(page, "input:not([type='hidden'])", otp);
}

async function fillMpinPrompt(
  page: Page,
  options: PhEtravelRunnerOptions,
  logs: string[],
  screenshots: string[],
): Promise<string> {
  const mpin = options.officialAccountMpin?.trim();
  if (!mpin || !/^\d{6}$/.test(mpin)) {
    screenshots.push(await saveScreenshot(page, "official-mpin-required", logs));
    throw new PhEtravelPortalError(
      "Official Philippines eTravel/eGovPH account requires a 6-digit MPIN before automation can continue.",
      {
        code: "ph_etravel_official_mpin_required",
        screenshotPaths: screenshots,
        portalSummary: (await bodyText(page)).slice(0, 700),
      },
    );
  }

  const text = await bodyText(page);
  if (/create|set|confirm|re[-\s]?enter/i.test(text)) {
    await fillMpinInputs(page, mpin);
  } else {
    await fillOtpInputs(page, mpin);
  }
  await clickFirstAvailable(page, [
    page.getByRole("button", { name: /next|continue|submit|confirm/i }),
    page.locator("button").filter({ hasText: /next|continue|submit|confirm/i }),
  ]);
  logs.push("ph_etravel_egov_mpin_submitted");
  await page.waitForLoadState("domcontentloaded", { timeout: 30_000 }).catch(() => undefined);
  await page.waitForTimeout(3_000);
  const afterMpinText = await bodyText(page);
  if (isPhEtravelMpinRejectedText(afterMpinText)) {
    screenshots.push(await saveScreenshot(page, "official-mpin-invalid", logs));
    throw new PhEtravelPortalError(
      "The saved 6-digit eGovPH MPIN was rejected by the official Philippines eTravel portal.",
      {
        code: "ph_etravel_official_mpin_invalid",
        screenshotPaths: screenshots,
        portalSummary: afterMpinText.slice(0, 700),
      },
    );
  }
  return afterMpinText;
}

export function isPhEtravelMpinRejectedText(value: string): boolean {
  return (
    /invalid\s+(?:credentials|mpin|passcode)/i.test(value) ||
    /incorrect\s+(?:mpin|passcode)/i.test(value)
  );
}

/**
 * Re-save the eGov profile through the dashboard's Edit link. Declarations
 * copy their personal details from the profile, so a profile saved with
 * the form's defaults is only fixed here, not in the declaration wizard.
 */
async function repairEgovProfilePersonalInformation(
  page: Page,
  payload: PhEtravelPortalPayload,
  options: PhEtravelRunnerOptions,
  logs: string[],
  screenshots: string[],
): Promise<void> {
  await page.goto(PH_ETRAVEL_OFFICIAL_PORTAL_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForFunction(
    () => /new travel declaration|travel history/i.test(document.body?.innerText ?? ""),
    undefined,
    { timeout: 30_000 },
  ).catch(() => undefined);
  const openedEdit = await clickFirstAvailable(page, [
    page.getByRole("link", { name: /^\s*edit\s*$/i }),
    page.getByRole("button", { name: /^\s*edit\s*$/i }),
    page.getByText(/^\s*edit\s*$/i),
  ]);
  // Edit opens a read-only "Account Settings" page; the form itself is
  // behind the pencil icon in the Personal Information section header.
  const profileFormSelector =
    'input[name="country_of_birth_code"], input[name="passport_issued_country_code"], input[name="occupation_code"], input[name="nationality_country_code"]';
  if (openedEdit) {
    await page.waitForFunction(
      () => /account settings|personal information/i.test(document.body?.innerText ?? ""),
      undefined,
      { timeout: 30_000 },
    ).catch(() => undefined);
    const heading = page.getByText(/^\s*personal information\s*$/i).first();
    const headerRow = heading.locator("xpath=ancestor::*[.//*[local-name()='svg']][1]");
    await clickFirstAvailable(page, [
      headerRow.locator("button, a, [role='button']"),
      headerRow.locator("svg"),
    ]);
  }
  const editLoaded = openedEdit && await page.locator(profileFormSelector).first()
    .waitFor({ state: "visible", timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  if (!editLoaded) {
    screenshots.push(await saveScreenshot(page, "egov-profile-edit-unavailable", logs));
    throw new PhEtravelPortalError(
      "Official eGovPH profile Edit page did not open, so the profile details could not be corrected.",
      {
        code: "ph_etravel_profile_repair_unavailable",
        screenshotPaths: screenshots,
        portalSummary: (await bodyText(page)).slice(0, 700),
      },
    );
  }
  logs.push("ph_etravel_profile_repair_started");
  screenshots.push(await saveScreenshot(page, "egov-profile-edit", logs));
  await completeEgovPersonalInformationOnboarding(page, payload, options, logs, screenshots, profileFormSelector);

  // Re-open the read-only Account Settings from a fresh page load and confirm
  // the corrected values are what eGov now stores.
  await page.goto(PH_ETRAVEL_OFFICIAL_PORTAL_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForFunction(
    () => /new travel declaration|travel history/i.test(document.body?.innerText ?? ""),
    undefined,
    { timeout: 30_000 },
  ).catch(() => undefined);
  await clickFirstAvailable(page, [
    page.getByRole("link", { name: /^\s*edit\s*$/i }),
    page.getByRole("button", { name: /^\s*edit\s*$/i }),
    page.getByText(/^\s*edit\s*$/i),
  ]);
  await page.waitForFunction(
    () => /passport issuing authority/i.test(document.body?.innerText ?? ""),
    undefined,
    { timeout: 30_000 },
  ).catch(() => undefined);
  const settingsText = await bodyText(page);
  const stillWrong = phEtravelSummaryMismatches(
    settingsText,
    phEtravelSummaryExpectations(payload, {}).filter((expectation) =>
      expectation.label === "Passport Issuing Authority" || expectation.label === "Mobile Number"),
  ).map((mismatch) => mismatch.label);
  screenshots.push(await saveScreenshot(page, "egov-profile-after-repair", logs));
  if (stillWrong.length > 0) {
    throw new PhEtravelPortalError(
      `Official eGovPH profile still shows the old ${stillWrong.join(", ")} after the update.`,
      {
        code: "ph_etravel_profile_repair_not_persisted",
        screenshotPaths: screenshots,
        portalSummary: settingsText.slice(0, 700),
      },
    );
  }
  await page.goto(PH_ETRAVEL_OFFICIAL_PORTAL_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForTimeout(2_000);
  logs.push("ph_etravel_profile_repair_saved");
}

async function completeEgovPersonalInformationOnboarding(
  page: Page,
  payload: PhEtravelPortalPayload,
  options: PhEtravelRunnerOptions,
  logs: string[],
  screenshots: string[],
  profileEditFormSelector?: string,
): Promise<string> {
  let text = await bodyText(page);
  if (/profile is complete|onboarding summary/i.test(text)) {
    await page.waitForFunction(
      () => /dashboard|new travel declaration|travel history/i.test(document.body?.innerText ?? ""),
      undefined,
      { timeout: 30_000 },
    ).catch(() => undefined);
    return bodyText(page);
  }
  if (
    /permanent country of residence|address information|no\.?\/bldg/i.test(text) &&
    !/country of birth|passport issuing authority/i.test(text)
  ) {
    return completeEgovPermanentResidenceOnboarding(page, payload, logs, screenshots);
  }
  if (!/onboarding|personal information|foreign passport holder|first name|citizenship/i.test(text)) {
    return text;
  }

  logs.push("ph_etravel_egov_onboarding_personal_information_detected");
  const uploadedPhoto = await uploadEgovProfilePhoto(page, options.profilePhotoPath, logs);
  const passportHolderPattern = payload.arrivalBranch?.passportHolderType === "FILIPINO" || payload.passportHolderType === "FILIPINO"
    ? /philippine passport holder|filipino/i
    : /foreign passport holder/i;
  const passportHolderRadio = page.getByRole("radio", { name: passportHolderPattern }).first();
  if (await passportHolderRadio.isVisible({ timeout: 1_000 }).catch(() => false)) {
    await passportHolderRadio.check({ force: true }).catch(() => undefined);
  }
  const selectedPassportHolder = await passportHolderRadio.isChecked().catch(() => false) || await clickFirstAvailable(page, [
    page.locator("label").filter({ hasText: passportHolderPattern }),
    page.locator("button, div").filter({ hasText: passportHolderPattern }),
  ]);
  logs.push(`ph_etravel_egov_passport_holder_selected=${selectedPassportHolder}`);

  const name = splitFullName(payload.fullName);
  const filled = {
    firstName: await fillVisibleTextField(page, "First Name", name.firstName),
    lastName: await fillVisibleTextField(page, "Last Name", name.lastName || name.firstName),
    birthDate: await fillVisibleTextField(page, "Birth Date", formatUsDate(payload.dateOfBirth)),
    mobile: await fillMobileNumberField(
      page,
      payload.mobileCountryCode,
      payload.mobileNumber,
      (line) => logs.push(line),
    ),
    passportNumber: await fillVisibleTextField(page, "Passport Number", payload.passportNumber),
    passportIssueDate: await fillVisibleTextField(page, "Passport Issued Date", formatUsDate(payload.passportIssueDate)),
  };
  await page.keyboard.press("Escape").catch(() => undefined);
  await page.waitForTimeout(300);
  const sexText = /^m|male/i.test(payload.sex) ? "MALE" : /^f|female/i.test(payload.sex) ? "FEMALE" : payload.sex.toUpperCase();
  const choseSex = await chooseReactSelectByHiddenName(page, "gender", sexText, sexOptionPattern(payload.sex));
  const citizenshipText = /china|chinese|cn|chn/i.test(payload.nationality) ? "Chinese" : payload.nationality;
  const choseCitizenship = await chooseHeadlessComboboxByInputName(
    page,
    "nationality_country_code",
    citizenshipText,
    countryOptionPattern(payload.nationality),
  );
  // These are headless comboboxes named like Citizenship's. The generic
  // dropdown fallback stays for older layouts. Type the visible option text:
  // answers store codes (CN, OCC007) that match no option.
  const countryOfBirthText = phEtravelCountryOptionText(payload.countryOfBirth);
  const choseCountryOfBirth = await chooseHeadlessComboboxByInputName(
    page,
    "country_of_birth_code",
    countryOfBirthText,
    countryOptionPattern(payload.countryOfBirth),
  ) || await chooseDropdownOption(
    page,
    /country of birth/i,
    countryOptionPattern(payload.countryOfBirth),
    countryOfBirthText,
  );
  const issuingAuthorityText = phEtravelCountryOptionText(payload.passportIssuingAuthority);
  const chosePassportIssuingAuthority = await chooseHeadlessComboboxByInputName(
    page,
    "passport_issued_country_code",
    issuingAuthorityText,
    countryOptionPattern(payload.passportIssuingAuthority),
  ) || await chooseDropdownOption(
    page,
    /passport issuing authority/i,
    countryOptionPattern(payload.passportIssuingAuthority),
    issuingAuthorityText,
  );
  const occupationText = phEtravelOccupationOptionText(payload.occupation);
  const choseOccupation = await chooseHeadlessComboboxByInputName(
    page,
    "occupation_code",
    occupationText,
    occupationOptionPattern(payload.occupation),
  ) || await chooseDropdownOption(
    page,
    /occupation/i,
    occupationOptionPattern(payload.occupation),
    occupationText,
  );
  await page.keyboard.press("Escape").catch(() => undefined);
  await page.waitForTimeout(500);

  if (
    !filled.firstName ||
    !filled.lastName ||
    !filled.birthDate ||
    !filled.mobile ||
    !filled.passportNumber ||
    !filled.passportIssueDate ||
    (payload.passportHolderType === "FILIPINO" && !uploadedPhoto) ||
    !selectedPassportHolder ||
    !choseSex ||
    !choseCitizenship ||
    !choseCountryOfBirth ||
    !chosePassportIssuingAuthority ||
    !choseOccupation
  ) {
    logs.push(`ph_etravel_egov_onboarding_precheck_incomplete ${JSON.stringify({
      ...filled,
      choseSex,
      choseCitizenship,
      choseCountryOfBirth,
      chosePassportIssuingAuthority,
      choseOccupation,
      uploadedPhoto,
      selectedPassportHolder,
    })}`);
    // Continuing would save the form's defaults (Philippines, the first
    // occupation, +63) into the applicant's eGov profile, and every
    // declaration copies its personal details from that profile.
    screenshots.push(await saveScreenshot(page, "egov-onboarding-precheck-incomplete", logs));
    throw new PhEtravelPortalError(
      "Official eGovPH profile form could not be filled with the applicant's answers; stopped before saving defaults.",
      {
        code: "ph_etravel_egov_onboarding_precheck_incomplete",
        screenshotPaths: screenshots,
        portalSummary: (await bodyText(page)).slice(0, 700),
      },
    );
  }

  // In edit mode, watch the profile save request so a rejected or missing
  // save is reported instead of being mistaken for success.
  const profileSave = profileEditFormSelector
    ? page.waitForResponse(
        (response) => response.request().method() === "PUT" &&
          /\/api\/v\d+\/traveller\/profile\b/i.test(response.url()),
        { timeout: 45_000 },
      ).catch(() => null)
    : null;
  const clickedContinue = await clickFirstEnabledAvailable(page, [
    page.getByRole("button", { name: /continue|next|submit|save|update/i }),
    page.locator("button").filter({ hasText: /continue|next|submit|save|update/i }),
  ], 60_000);
  if (!clickedContinue) {
    screenshots.push(await saveScreenshot(page, "egov-onboarding-continue-disabled", logs));
    throw new PhEtravelPortalError(
      "Official eGovPH onboarding page did not enable continue after personal information was filled.",
      {
        code: "ph_etravel_egov_onboarding_continue_disabled",
        screenshotPaths: screenshots,
        portalSummary: (await bodyText(page)).slice(0, 700),
      },
    );
  }

  if (profileEditFormSelector) {
    // Account Settings edit: saving closes the form and shows the read-only
    // details again. A form that stays open was not saved.
    const closed = await page.locator(profileEditFormSelector).first()
      .waitFor({ state: "hidden", timeout: 30_000 })
      .then(() => true)
      .catch(() => false);
    if (!closed) {
      screenshots.push(await saveScreenshot(page, "egov-profile-edit-not-saved", logs));
      throw new PhEtravelPortalError(
        "Official eGovPH profile edit form stayed open after Save; the profile was not updated.",
        {
          code: "ph_etravel_profile_repair_not_saved",
          screenshotPaths: screenshots,
          portalSummary: (await bodyText(page)).slice(0, 700),
        },
      );
    }
    const response = await profileSave;
    const sent = phEtravelProfileSaveSummary(response?.request().postDataJSON?.() ?? null);
    logs.push(`ph_etravel_profile_put status=${response?.status() ?? "none"} sent=${JSON.stringify(sent)}`);
    if (!response || !response.ok()) {
      const message = response
        ? await response.json()
          .then((body: unknown) => phEtravelResponseMessage(body))
          .catch(() => "")
        : "";
      screenshots.push(await saveScreenshot(page, "egov-profile-edit-rejected", logs));
      throw new PhEtravelPortalError(
        response
          ? `Official eGovPH rejected the profile update (HTTP ${response.status()})${message ? `: ${message}` : ""}.`
          : "Official eGovPH did not send a profile update after Submit; the profile was not updated.",
        {
          code: "ph_etravel_profile_repair_rejected",
          screenshotPaths: screenshots,
          portalSummary: (await bodyText(page)).slice(0, 700),
        },
      );
    }
    screenshots.push(await saveScreenshot(page, "egov-profile-edit-saved", logs));
    return bodyText(page);
  }

  await page.waitForLoadState("domcontentloaded", { timeout: 30_000 }).catch(() => undefined);
  await page.waitForTimeout(3_000);
  text = await bodyText(page);
  if (/permanent country of residence|address information|no\.?\/bldg/i.test(text)) {
    text = await completeEgovPermanentResidenceOnboarding(page, payload, logs, screenshots);
  }
  if (
    !/profile is complete|begin creating your etravel transactions/i.test(text) &&
    /personal information|required|fill out all required fields/i.test(text) &&
    /onboarding|personal information/i.test(text)
  ) {
    screenshots.push(await saveScreenshot(page, "egov-onboarding-still-required", logs));
    await saveHtmlSnapshot(page, "egov-onboarding-still-required", logs);
    throw new PhEtravelPortalError(
      "Official eGovPH onboarding still shows required personal-information fields after automation clicked Next.",
      {
        code: "ph_etravel_egov_onboarding_required_fields_remaining",
        screenshotPaths: screenshots,
        portalSummary: text.slice(0, 700),
      },
    );
  }
  if (/mpin|6[-\s]?digit passcode|enter your passcode|create.*passcode|set.*passcode/i.test(text)) {
    text = await fillMpinPrompt(page, options, logs, screenshots);
  }
  logs.push("ph_etravel_egov_onboarding_personal_information_submitted");
  return text;
}

async function reachAuthenticatedPhEtravelSession(
  page: Page,
  payload: PhEtravelPortalPayload,
  options: PhEtravelRunnerOptions,
  logs: string[],
  screenshots: string[],
  nativeCloudflareUnblock = false,
): Promise<void> {
  const initialText = await bodyText(page);
  const signedInAlready = /dashboard|new travel declaration|etravel registration|personal information/i.test(initialText);
  if (signedInAlready && !/enter email address|password|create an account/i.test(initialText)) {
    await completeEgovPersonalInformationOnboarding(page, payload, options, logs, screenshots);
    logs.push("ph_etravel_existing_session_detected");
    return;
  }

  let clickedSignIn = false;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    clickedSignIn = await clickFirstAvailable(page, [
      page.getByRole("button", { name: /click here to sign in/i }),
      page.getByRole("link", { name: /^sign in$/i }),
      page.locator("button, a").filter({ hasText: /sign in/i }),
    ]);
    if (!clickedSignIn) break;
    logs.push(`ph_etravel_signin_entry_clicked attempt=${attempt}`);
    await page.waitForLoadState("domcontentloaded", { timeout: 30_000 }).catch(() => undefined);
    const transitioned = await page.waitForFunction(() => {
      const current = document.body?.innerText ?? "";
      const loginReady = /enter email address|password|create an account|sign in to etravel/i.test(current);
      const authenticatedReady = /dashboard|new travel declaration|etravel registration|personal information/i.test(current);
      return (loginReady || authenticatedReady) && !/^loading/i.test(current.trim());
    }, undefined, { timeout: 20_000 }).then(() => true).catch(() => false);
    if (transitioned) break;
    logs.push(`ph_etravel_signin_entry_transition_pending attempt=${attempt}`);
    await page.waitForTimeout(2_000);
  }

  const loginText = await bodyText(page);
  if (!/enter email address|password|create an account|sign in to etravel/i.test(loginText)) {
    if (/dashboard|new travel declaration|etravel registration|personal information/i.test(loginText)) {
      await completeEgovPersonalInformationOnboarding(page, payload, options, logs, screenshots);
      logs.push("ph_etravel_login_not_required_after_signin_click");
      return;
    }
    screenshots.push(await saveScreenshot(page, "official-signin-transition-pending", logs));
    throw new PhEtravelPortalError(
      "Official Philippines eTravel sign-in page did not finish loading after the sign-in entry was clicked.",
      {
        code: "ph_etravel_signin_transition_failed",
        screenshotPaths: screenshots,
        portalSummary: loginText.slice(0, 700),
      },
    );
  }

  const email = options.officialAccountEmail?.trim() || process.env.PH_ETRAVEL_ACCOUNT_EMAIL?.trim();
  const password = options.officialAccountPassword?.trim() || process.env.PH_ETRAVEL_ACCOUNT_PASSWORD?.trim();
  if (!email || !password) {
    screenshots.push(await saveScreenshot(page, "official-account-required", logs));
    throw new PhEtravelPortalError(
      "Official Philippines eTravel now requires an eTravel/eGovPH account before the arrival-card form can be opened.",
      {
        code: "ph_etravel_official_account_required",
        screenshotPaths: screenshots,
        portalSummary: loginText.slice(0, 700),
      },
    );
  }

  const fillLoginCredentials = async (): Promise<void> => {
    await page.locator("input[type='email'], input[name*='email' i], input[placeholder*='Email' i]").first().fill(email, { timeout: 15_000 });
    await page.locator("input[type='password'], input[name*='password' i], input[placeholder*='Password' i]").first().fill(password, { timeout: 15_000 });
  };
  await fillLoginCredentials();
  const loginAttempt = await clickTurnstileProtectedContinue(page, logs, nativeCloudflareUnblock, [
    page.getByRole("button", { name: /sign in to etravel|sign in|login/i }),
    page.locator("button").filter({ hasText: /sign in|login/i }),
    page.locator("form button[type='submit'], button[type='submit']").first(),
  ], {
    responseUrlPattern: /\/authenticate(?:[/?]|$)/i,
    prepareRetry: fillLoginCredentials,
  });
  logs.push(
    `ph_etravel_login_response status=${loginAttempt.responseStatus ?? "missing"}` +
    (loginAttempt.responseSummary ? ` summary=${loginAttempt.responseSummary}` : ""),
  );
  if (loginAttempt.responseStatus === undefined) {
    screenshots.push(await saveScreenshot(page, "official-login-request-missing", logs));
    throw new PhEtravelPortalError(
      "Official Philippines eTravel did not accept the login request after Cloudflare verification.",
      {
        code: "ph_etravel_official_login_request_missing",
        screenshotPaths: screenshots,
        portalSummary: loginAttempt.pageText.slice(0, 700),
      },
    );
  }
  if (isPhEtravelRegistrationResponseRejected(loginAttempt.responseStatus)) {
    screenshots.push(await saveScreenshot(page, "official-login-rejected", logs));
    throw new PhEtravelPortalError(
      "Official Philippines eTravel rejected the account login request.",
      {
        code: "ph_etravel_official_login_rejected",
        screenshotPaths: screenshots,
        portalSummary: (loginAttempt.responseSummary || loginAttempt.pageText).slice(0, 700),
      },
    );
  }
  await page.waitForFunction(() => {
    const text = document.body?.innerText ?? "";
    const stillOnLogin = /enter email address|create an account|sign in to etravel/i.test(text);
    return !stillOnLogin && !/^loading/i.test(text.trim());
  }, undefined, { timeout: 45_000 }).catch(() => undefined);
  await page.waitForTimeout(2_000);

  let afterLoginText = await bodyText(page);
  if (/mobile number|use email/i.test(afterLoginText)) {
    afterLoginText = await completeEgovEmailVerification(page, options, email, logs, screenshots);
  }
  if (/important account security notice/i.test(afterLoginText)) {
    await clickFirstAvailable(page, [
      page.getByRole("button", { name: /next|continue/i }),
      page.locator("button").filter({ hasText: /next|continue/i }),
    ]);
    logs.push("ph_etravel_egov_security_notice_acknowledged");
    await page.waitForLoadState("domcontentloaded", { timeout: 30_000 }).catch(() => undefined);
    await page.waitForTimeout(3_000);
    afterLoginText = await bodyText(page);
  }
  if (/mpin|6[-\s]?digit passcode|enter your passcode/i.test(afterLoginText)) {
    afterLoginText = await fillMpinPrompt(page, options, logs, screenshots);
  }
  afterLoginText = await completeEgovPersonalInformationOnboarding(page, payload, options, logs, screenshots);
  if (/invalid|incorrect|otp|one-time|enter code|captcha|turnstile|verification failed/i.test(afterLoginText)) {
    screenshots.push(await saveScreenshot(page, "official-login-blocked", logs));
    throw new PhEtravelPortalError(
      "Official Philippines eTravel account login needs additional verification before automation can continue.",
      {
        code: "ph_etravel_official_login_verification_required",
        screenshotPaths: screenshots,
        portalSummary: afterLoginText.slice(0, 700),
      },
    );
  }
  logs.push("ph_etravel_official_account_login_attempted");
}

async function completeEgovEmailVerification(
  page: Page,
  options: PhEtravelRunnerOptions,
  accountEmail: string,
  logs: string[],
  screenshots: string[],
): Promise<string> {
  const applicantId = options.applicantId?.trim();
  if (!applicantId) {
    return bodyText(page);
  }
  const clickedUseEmail = await clickFirstAvailable(page, [
    page.getByText(/use email/i),
    page.getByRole("button", { name: /use email/i }),
    page.locator("button, a").filter({ hasText: /use email/i }),
  ]);
  if (!clickedUseEmail) return bodyText(page);

  const since = new Date().toISOString();
  await page.waitForTimeout(1_000);
  await fillFirstVisibleInput(page, [
    "input[type='email']",
    "input[name*='email' i]",
    "input[placeholder*='Email' i]",
  ], accountEmail);
  await fillLastVisibleInput(page, "input:not([type='hidden'])", accountEmail);
  await clickFirstAvailable(page, [
    page.getByRole("button", { name: /next|continue|send|submit/i }),
    page.locator("button").filter({ hasText: /next|continue|send|submit/i }),
  ]);
  await page.waitForTimeout(2_000);

  let text = await bodyText(page);
  if (/otp|code|verification|one[-\s]?time/i.test(text)) {
    const mailbox = options.mailbox ?? createPhEtravelMailboxProvider(applicantId);
    const timeoutMs = options.emailVerificationTimeoutMs
      ?? Number(process.env.PH_ETRAVEL_EMAIL_VERIFICATION_TIMEOUT_MS ?? "180000");
    const otp = await mailbox.waitForOtp({ timeoutMs, since });
    await fillOtpInputs(page, otp);
    const clickedOtpContinue = await clickFirstEnabledAvailable(page, [
      page.getByRole("button", { name: /verify|continue|next|submit/i }),
      page.locator("button").filter({ hasText: /verify|continue|next|submit/i }),
    ]);
    if (!clickedOtpContinue) {
      screenshots.push(await saveScreenshot(page, "egov-email-otp-continue-disabled", logs));
      throw new PhEtravelPortalError(
        "Official Philippines eGovPH email OTP page did not enable the continue button before timeout.",
        {
          code: "ph_etravel_otp_continue_disabled",
          screenshotPaths: screenshots,
          portalSummary: (await bodyText(page)).slice(0, 700),
        },
      );
    }
    logs.push("ph_etravel_egov_email_otp_consumed");
    await page.waitForLoadState("domcontentloaded", { timeout: 30_000 }).catch(() => undefined);
    await page.waitForTimeout(3_000);
    text = await bodyText(page);
  }

  if (/mobile number|sms|app|captcha|turnstile|verification failed/i.test(text)) {
    screenshots.push(await saveScreenshot(page, "egov-email-verification-blocked", logs));
  }
  return text;
}

async function maybeCreatePhEtravelAccount(
  page: Page,
  payload: PhEtravelPortalPayload,
  options: PhEtravelRunnerOptions,
  logs: string[],
  screenshots: string[],
  nativeCloudflareUnblock = false,
): Promise<boolean> {
  const accountEmail = options.officialAccountEmail?.trim();
  const applicantId = options.applicantId?.trim();
  if (!accountEmail || (!applicantId && !options.mailbox)) return false;

  if (!/create an account/i.test(await bodyText(page))) {
    await clickFirstAvailable(page, [
      page.getByRole("button", { name: /click here to sign in/i }),
      page.getByRole("link", { name: /^sign in$/i }),
      page.locator("button, a").filter({ hasText: /sign in/i }),
    ]);
    await page.waitForLoadState("domcontentloaded", { timeout: 30_000 }).catch(() => undefined);
    await page.waitForTimeout(1_500);
  }

  const mailbox = options.mailbox ?? createPhEtravelMailboxProvider(applicantId as string);
  let since = new Date().toISOString();
  const clickedCreate = await clickFirstAvailable(page, [
    page.getByText(/create an account/i),
    page.getByRole("link", { name: /create an account/i }),
    page.locator("button, a").filter({ hasText: /create an account/i }),
  ]);
  if (!clickedCreate) return false;

  await page.waitForLoadState("domcontentloaded", { timeout: 30_000 }).catch(() => undefined);
  await page.waitForTimeout(1_500);
  await fillFirstVisibleInput(page, [
    "input[type='email']",
    "input[name*='email' i]",
    "input[placeholder*='Email' i]",
    "input:not([type='hidden'])",
  ], accountEmail);
  let currentText: string;
  const registrationAttempt = await clickTurnstileProtectedContinue(page, logs, nativeCloudflareUnblock, [
      page.getByRole("button", { name: /continue|next|submit|send/i }),
      page.locator("button").filter({ hasText: /continue|next|submit|send/i }),
    ], {
      responseUrlPattern: /\/api\/v2\/traveller\/email_sign_in(?:\?|$)/,
      prepareRetry: async () => {
        await fillFirstVisibleInput(page, [
          "input[type='email']",
          "input[name*='email' i]",
          "input[placeholder*='Email' i]",
          "input:not([type='hidden'])",
        ], accountEmail);
      },
    });
  currentText = registrationAttempt.pageText;
  const registrationChallengeVisible = await page
    .locator("input[name='cf-turnstile-response'], textarea[name='cf-turnstile-response'], iframe[src*='challenges.cloudflare.com'], .cf-turnstile, [data-sitekey]")
    .first()
    .count()
    .then((count) => count > 0)
    .catch(() => false);
  const registrationContinue = page.getByRole("button", { name: /continue|next|submit|send/i }).first();
  const registrationContinueEnabled = await registrationContinue.isVisible({ timeout: 1_000 }).catch(() => false) &&
    await registrationContinue.isEnabled({ timeout: 1_000 }).catch(() => false);
  const registrationAdvancedToOtp = /enter one[-\s]?time[-\s]?(?:password|code)|\botp\b|resend email code/i.test(currentText);
  if (registrationChallengeVisible && !registrationContinueEnabled && !registrationAdvancedToOtp) {
    screenshots.push(await saveScreenshot(page, "registration-turnstile-failed", logs));
    throw new PhEtravelPortalError(
      "Official Philippines eTravel registration Turnstile could not be solved by the configured browser channel.",
      {
        code: "ph_etravel_registration_turnstile_blocked",
        screenshotPaths: screenshots,
        portalSummary: currentText.slice(0, 700),
      },
    );
  }
  if (
    registrationAttempt.responseStatus !== undefined &&
    isPhEtravelRegistrationResponseRejected(registrationAttempt.responseStatus)
  ) {
    screenshots.push(await saveScreenshot(page, "registration-request-rejected", logs));
    throw new PhEtravelPortalError(
      `Official Philippines eTravel registration request was rejected with HTTP ${registrationAttempt.responseStatus}.`,
      {
        code: "ph_etravel_registration_request_rejected",
        screenshotPaths: screenshots,
        portalSummary: registrationAttempt.responseSummary ?? currentText.slice(0, 700),
      },
    );
  }
  if (
    registrationAttempt.responseStatus === undefined &&
    shouldRetryMissingPhEtravelResponse(currentText)
  ) {
    screenshots.push(await saveScreenshot(page, "registration-request-missing", logs));
    throw new PhEtravelPortalError(
      "Official Philippines eTravel did not send the registration request after Cloudflare verification.",
      {
        code: "ph_etravel_registration_request_missing",
        screenshotPaths: screenshots,
        portalSummary: currentText.slice(0, 700),
      },
    );
  }
  if (/enter one[-\s]?time[-\s]?password|resend email code/i.test(currentText)) {
    const resendButton = page.getByRole("button", { name: /resend email code/i }).first();
    if (
      await resendButton.isVisible({ timeout: 1_000 }).catch(() => false) &&
      await resendButton.isEnabled({ timeout: 1_000 }).catch(() => false)
    ) {
      since = new Date().toISOString();
      await resendButton.click({ timeout: 10_000 });
      logs.push("ph_etravel_registration_otp_resend_clicked");
      await page.waitForTimeout(1_000);
      currentText = await bodyText(page);
    }
  }
  if (/already\s+(?:registered|exists)|account\s+already/i.test(currentText)) {
    logs.push("ph_etravel_alias_account_already_exists");
    return false;
  }
  if (/verification failed|troubleshooting|cloudflare|turnstile|验证失败|故障排除/i.test(currentText)) {
    screenshots.push(await saveScreenshot(page, "registration-turnstile-failed", logs));
    throw new PhEtravelPortalError(
      "Official Philippines eTravel registration Turnstile could not be solved by the configured Browser API.",
      {
        code: "ph_etravel_registration_turnstile_blocked",
        screenshotPaths: screenshots,
        portalSummary: currentText.slice(0, 700),
      },
    );
  }

  const timeoutMs = options.emailVerificationTimeoutMs
    ?? Number(process.env.PH_ETRAVEL_EMAIL_VERIFICATION_TIMEOUT_MS ?? "180000");
  const waitForExistingAccountNotice = () => mailbox
    .waitForExistingAccountNotice({ timeoutMs, since })
    .then(async () => {
      // eGovPH can send a generic registration-attempt notice before sending
      // the actionable OTP for the same successful request. Give the OTP/link
      // pollers time to win before treating that notice as terminal evidence
      // that the account already exists.
      await new Promise((resolve) => setTimeout(resolve, PH_ETRAVEL_EXISTING_ACCOUNT_NOTICE_GRACE_MS));
      return { kind: "existing" as const };
    });
  if (/otp|code|verification|one[-\s]?time/i.test(currentText)) {
    type EmailVerificationResult =
      | { kind: "otp"; otp: string }
      | { kind: "url"; url: URL }
      | { kind: "existing" };
    const emailVerification = await firstSuccessful<EmailVerificationResult>([
      mailbox.waitForOtp({ timeoutMs, since }).then((otp) => ({ kind: "otp" as const, otp })),
      mailbox.waitForVerificationLink({ timeoutMs, since }).then((url) => ({ kind: "url" as const, url })),
      waitForExistingAccountNotice(),
    ]);
    if (emailVerification.kind === "existing") {
      logs.push("ph_etravel_alias_account_already_exists_email");
      const temporaryPassword = await mailbox.waitForTemporaryPassword({
        timeoutMs: Math.min(timeoutMs, 30_000),
        // A prior registration request may have completed just before a worker
        // restart. Recover the still-unconsumed official temporary password
        // instead of retrying the generated password that eTravel discarded.
        since: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
      }).catch(() => null);
      if (temporaryPassword) {
        options.officialAccountPassword = temporaryPassword;
        await options.onOfficialAccountPassword?.(temporaryPassword);
        logs.push("ph_etravel_official_temporary_password_recovered");
      }
      return false;
    }
    if (emailVerification.kind === "url") {
      await page.goto(emailVerification.url.toString(), { waitUntil: "domcontentloaded", timeout: 45_000 });
      logs.push("ph_etravel_email_verification_link_opened");
    } else {
      await fillOtpInputs(page, emailVerification.otp);
      await solveTurnstileIfPresent(page, logs, nativeCloudflareUnblock);
      const clickedOtpContinue = await clickFirstEnabledAvailable(page, [
        page.getByRole("button", { name: /verify|continue|next|submit/i }),
        page.locator("button").filter({ hasText: /verify|continue|next|submit/i }),
      ]);
      if (!clickedOtpContinue) {
        screenshots.push(await saveScreenshot(page, "registration-email-otp-continue-disabled", logs));
        throw new PhEtravelPortalError(
          "Official Philippines eTravel registration OTP page did not enable the continue button before timeout.",
          {
            code: "ph_etravel_registration_otp_continue_disabled",
            screenshotPaths: screenshots,
            portalSummary: (await bodyText(page)).slice(0, 700),
          },
        );
      }
      logs.push("ph_etravel_email_otp_consumed");
    }
    await page.waitForLoadState("domcontentloaded", { timeout: 30_000 }).catch(() => undefined);
    await page.waitForTimeout(2_000);
    currentText = await bodyText(page);
  } else if (!/password|set password|create password/i.test(currentText)) {
    // The current eTravel registration page may keep the email-entry screen
    // visible while it sends either a numeric code or a verification link.
    // Wait for both official delivery shapes instead of assuming a link.
    type EmailVerificationResult =
      | { kind: "otp"; otp: string }
      | { kind: "url"; url: URL }
      | { kind: "existing" };
    const emailVerification = await firstSuccessful<EmailVerificationResult>([
      mailbox.waitForOtp({ timeoutMs, since }).then((otp) => ({ kind: "otp" as const, otp })),
      mailbox.waitForVerificationLink({ timeoutMs, since }).then((url) => ({ kind: "url" as const, url })),
      waitForExistingAccountNotice(),
    ]);
    if (emailVerification.kind === "existing") {
      logs.push("ph_etravel_alias_account_already_exists_email");
      const temporaryPassword = await mailbox.waitForTemporaryPassword({
        timeoutMs: Math.min(timeoutMs, 30_000),
        since: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
      }).catch(() => null);
      if (temporaryPassword) {
        options.officialAccountPassword = temporaryPassword;
        await options.onOfficialAccountPassword?.(temporaryPassword);
        logs.push("ph_etravel_official_temporary_password_recovered");
      }
      return false;
    }
    if (emailVerification.kind === "url") {
      await page.goto(emailVerification.url.toString(), { waitUntil: "domcontentloaded", timeout: 45_000 });
      logs.push("ph_etravel_email_verification_link_opened");
    } else {
      await fillOtpInputs(page, emailVerification.otp);
      const clickedOtpContinue = await clickFirstEnabledAvailable(page, [
        page.getByRole("button", { name: /verify|continue|next|submit/i }),
        page.locator("button").filter({ hasText: /verify|continue|next|submit/i }),
      ]);
      if (!clickedOtpContinue) {
        screenshots.push(await saveScreenshot(page, "registration-email-otp-continue-disabled", logs));
        throw new PhEtravelPortalError(
          "Official Philippines eTravel registration OTP page did not enable the continue button before timeout.",
          {
            code: "ph_etravel_registration_otp_continue_disabled",
            screenshotPaths: screenshots,
            portalSummary: (await bodyText(page)).slice(0, 700),
          },
        );
      }
      logs.push("ph_etravel_email_otp_consumed");
    }
    await page.waitForLoadState("domcontentloaded", { timeout: 30_000 }).catch(() => undefined);
    await page.waitForTimeout(2_000);
    currentText = await bodyText(page);
  }

  if (!/password|set password|create password/i.test(currentText)) {
    // OTP verification is an SPA transition. Browserbase can report the click
    // and load-state completion before the create-password route has rendered.
    // Wait for a concrete post-OTP state so registration is not mistaken for a
    // completed authenticated session and redirected back through Sign In.
    await page.waitForFunction(() => {
      const text = document.body?.innerText ?? "";
      return /create your password|password confirmation|mpin|personal information|new travel declaration|travel history/i.test(text)
        || !/verify-email/i.test(window.location.pathname);
    }, undefined, { timeout: 30_000 }).catch(() => undefined);
    await page.waitForTimeout(1_000);
    currentText = await bodyText(page);
  }

  if (/password|set password|create password/i.test(currentText)) {
    const password = options.officialAccountPassword?.trim() || process.env.PH_ETRAVEL_ACCOUNT_PASSWORD?.trim() || payload.passportNumber;
    const passwordInput = page.locator("input[name='password'], input[type='password']").first();
    const confirmPassword = page
      .locator("input[name='password_confirmation'], input[type='password']")
      .filter({ visible: true })
      .last();
    const fillPasswordInputs = async (): Promise<void> => {
      await passwordInput.fill(password, { timeout: 15_000 });
      await confirmPassword.fill(password, { timeout: 15_000 });
      await confirmPassword.blur().catch(() => undefined);
      const valuesMatch =
        await passwordInput.inputValue({ timeout: 5_000 }).catch(() => "") === password &&
        await confirmPassword.inputValue({ timeout: 5_000 }).catch(() => "") === password;
      if (!valuesMatch) {
        throw new PhEtravelPortalError(
          "Official eTravel password fields did not retain the generated password.",
          {
            code: "ph_etravel_registration_password_fill_failed",
            screenshotPaths: screenshots,
            portalSummary: (await bodyText(page)).slice(0, 700),
          },
        );
      }
    };
    await fillPasswordInputs();
    const passwordResponsePromise = page.waitForResponse(
      (response) =>
        /\/api\/v2\/traveller\/create_password(?:\?|$)/i.test(response.url()) &&
        response.request().method() === "POST",
      { timeout: 30_000 },
    ).catch(() => null);
    const clickedPasswordContinue = await clickFirstEnabledAvailable(page, [
      page.getByRole("button", { name: /continue|next|submit|create|register/i }),
      page.locator("button").filter({ hasText: /continue|next|submit|create|register/i }),
    ], 60_000);
    if (!clickedPasswordContinue) {
      screenshots.push(await saveScreenshot(page, "registration-password-continue-disabled", logs));
      throw new PhEtravelPortalError(
        "Official eTravel password page did not enable Continue after both password fields were filled.",
        {
          code: "ph_etravel_registration_password_continue_disabled",
          screenshotPaths: screenshots,
          portalSummary: (await bodyText(page)).slice(0, 700),
        },
      );
    }
    let passwordResponse = await passwordResponsePromise;
    if (!passwordResponse && /create your password|password confirmation/i.test(await bodyText(page))) {
      // Formik occasionally accepts the synthetic button click without
      // invoking its submit handler. Refill the controlled inputs and trigger
      // the form's native requestSubmit path while still observing the API.
      await fillPasswordInputs();
      const fallbackResponsePromise = page.waitForResponse(
        (response) =>
          /\/api\/v2\/traveller\/create_password(?:\?|$)/i.test(response.url()) &&
          response.request().method() === "POST",
        { timeout: 30_000 },
      ).catch(() => null);
      await page.locator("form").first().evaluate((form: HTMLFormElement) => form.requestSubmit());
      passwordResponse = await fallbackResponsePromise;
      logs.push(`ph_etravel_password_native_submit response=${passwordResponse?.status() ?? "missing"}`);
    }
    if (!passwordResponse) {
      screenshots.push(await saveScreenshot(page, "registration-password-request-missing", logs));
      throw new PhEtravelPortalError(
        "Official eTravel did not send the create-password request after both password fields were verified.",
        {
          code: "ph_etravel_registration_password_request_missing",
          screenshotPaths: screenshots,
          portalSummary: (await bodyText(page)).slice(0, 700),
        },
      );
    }
    logs.push(`ph_etravel_password_response status=${passwordResponse.status()}`);
    if (passwordResponse.status() >= 400) {
      const responseSummary = (await passwordResponse.text().catch(() => "")).slice(0, 500);
      screenshots.push(await saveScreenshot(page, "registration-password-rejected", logs));
      throw new PhEtravelPortalError(
        `Official eTravel rejected the create-password request with HTTP ${passwordResponse.status()}.`,
        {
          code: "ph_etravel_registration_password_rejected",
          screenshotPaths: screenshots,
          portalSummary: responseSummary || (await bodyText(page)).slice(0, 700),
        },
      );
    }
    logs.push("ph_etravel_alias_account_password_submitted");
    await page.waitForLoadState("domcontentloaded", { timeout: 30_000 }).catch(() => undefined);
    await page.waitForFunction(
      () => !/create your password|password confirmation/i.test(document.body?.innerText ?? ""),
      undefined,
      { timeout: 30_000 },
    ).catch(() => undefined);
    await page.waitForTimeout(2_000);
    currentText = await bodyText(page);
    if (/create your password|password confirmation/i.test(currentText)) {
      screenshots.push(await saveScreenshot(page, "registration-password-still-visible", logs));
      throw new PhEtravelPortalError(
        "Official eTravel remained on the password page after Continue was clicked.",
        {
          code: "ph_etravel_registration_password_not_accepted",
          screenshotPaths: screenshots,
          portalSummary: currentText.slice(0, 700),
        },
      );
    }
  }

  if (/mpin|6[-\s]?digit passcode|enter your passcode/i.test(currentText)) {
    currentText = await fillMpinPrompt(page, options, logs, screenshots);
  }
  currentText = await completeEgovPersonalInformationOnboarding(page, payload, options, logs, screenshots);

  // A rendered Turnstile widget includes its own legal/help text even after a
  // successful challenge. Treat only explicit challenge failures (checked
  // above) and actual non-email verification gates as registration blockers.
  if (/sms verification|sms code|authenticator code|verification failed|troubleshooting/i.test(currentText)) {
    screenshots.push(await saveScreenshot(page, "official-registration-blocked", logs));
    throw new PhEtravelPortalError(
      "Official Philippines eTravel account registration needs a non-email verification step before automation can continue.",
      {
        code: "ph_etravel_official_registration_verification_required",
        screenshotPaths: screenshots,
        portalSummary: currentText.slice(0, 700),
      },
    );
  }

  logs.push("ph_etravel_alias_account_registration_attempted");
  return true;
}

export async function runPhEtravelPortalSubmission(
  payload: PhEtravelPortalPayload,
  options: PhEtravelRunnerOptions = {},
): Promise<PhEtravelPortalSubmissionResult> {
  return runPhEtravelPortalSubmissionWithBrowser(payload, options, false);
}

async function runPhEtravelPortalSubmissionWithBrowser(
  payload: PhEtravelPortalPayload,
  options: PhEtravelRunnerOptions,
  forceLocal: boolean,
): Promise<PhEtravelPortalSubmissionResult> {
  const logs: string[] = [`ph_etravel_start application=${payload.applicationId}`];
  const screenshots: string[] = [];
  const browserSession = await createArrivalCardBrowserSession({
    prefix: "PH_ETRAVEL",
    headless: options.headless,
    forceLocal: options.forceLocalBrowser ? true : forceLocal,
  });
  const page = browserSession.page;
  logs.push(`ph_etravel_browser_provider=${browserSession.provider}`);
  logs.push(...browserSession.diagnostics);

  try {
    await installTurnstileCapture(page);
    await page.goto(PH_ETRAVEL_OFFICIAL_PORTAL_URL, { waitUntil: "domcontentloaded", timeout: 90_000 }).catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      const code = /access denied|blocked|policy|proxy_error|forbidden/i.test(message)
        ? "ph_etravel_official_portal_blocked"
        : "ph_etravel_official_portal_navigation_failed";
      throw new PhEtravelPortalError("Official Philippines eTravel portal could not be reached by the runner.", {
        code,
        screenshotPaths: screenshots,
        portalSummary: message.slice(0, 700),
      });
    });
    await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch((error) => {
      logs.push(`ph_etravel_networkidle_timeout ${error instanceof Error ? error.message : String(error)}`);
    });
    await page.waitForTimeout(1_500);
    screenshots.push(await saveScreenshot(page, "landing", logs));

    const landingText = await bodyText(page);
    if (/access denied|blocked|forbidden|cloudflare|captcha|turnstile/i.test(landingText)) {
      throw new PhEtravelPortalError(
        "Official Philippines eTravel portal blocked access before the form could be opened.",
        {
          code: "ph_etravel_official_portal_blocked",
          screenshotPaths: screenshots,
          portalSummary: landingText.slice(0, 700),
        },
      );
    }

    try {
      let handledRegistration = false;
      if (options.forceAccountRegistration) {
        const created = await maybeCreatePhEtravelAccount(
          page,
          payload,
          options,
          logs,
          screenshots,
          browserSession.nativeCloudflareUnblock,
        );
        if (created) {
          const afterRegistrationText = await bodyText(page);
          if (/new travel declaration|travel history|logout/i.test(afterRegistrationText)) {
            logs.push("ph_etravel_registration_authenticated_session_retained");
          } else {
            await reachAuthenticatedPhEtravelSession(
              page,
              payload,
              options,
              logs,
              screenshots,
              browserSession.nativeCloudflareUnblock,
            );
          }
          handledRegistration = true;
        }
      }
      if (!handledRegistration) {
        await reachAuthenticatedPhEtravelSession(
          page,
          payload,
          options,
          logs,
          screenshots,
          browserSession.nativeCloudflareUnblock,
        );
      }
    } catch (error) {
      if (error instanceof PhEtravelPortalError && error.code === "ph_etravel_official_account_required") {
        const created = await maybeCreatePhEtravelAccount(
          page,
          payload,
          options,
          logs,
          screenshots,
          browserSession.nativeCloudflareUnblock,
        );
        if (!created) throw error;
      } else {
        throw error;
      }
    }
    let authenticatedText = await bodyText(page);
    if (isPhEtravelPublicLandingText(authenticatedText) || await isPhEtravelSignedOutPage(page)) {
      logs.push("ph_etravel_post_auth_landing_detected_retrying_login");
      await reachAuthenticatedPhEtravelSession(
        page,
        payload,
        options,
        logs,
        screenshots,
        browserSession.nativeCloudflareUnblock,
      );
      authenticatedText = await bodyText(page);
    }
    if (isPhEtravelPublicLandingText(authenticatedText)) {
      throw new PhEtravelPortalError(
        "Official Philippines eTravel session returned to the public landing page after authentication.",
        {
          code: "ph_etravel_form_authentication_required",
          screenshotPaths: screenshots,
          portalSummary: authenticatedText.slice(0, 700),
        },
      );
    }
    screenshots.push(await saveScreenshot(page, "after-auth", logs));
    const fillOptions: Parameters<typeof fillPhEtravelOfficialDeclaration>[2] = {
        // Safe by default. Only an explicit caller option such as the smoke
        // runner's --submit flag or the live queue's operator gate may turn
        // off the Review stop.
        stopBeforeSubmit: options.stopBeforeSubmit ?? true,
        signatureImageDataUrl: phEtravelSignatureImageDataUrl(payload.customs.customsSignatureFile),
        onStep: async (name) => {
          screenshots.push(await saveScreenshot(page, name, logs));
        },
        beforeSubmit: async () => {
          screenshots.push(await saveScreenshot(page, "before-final-submit", logs));
          const challenge = await page
            .locator("input[name='cf-turnstile-response'], textarea[name='cf-turnstile-response'], iframe[src*='challenges.cloudflare.com'], .cf-turnstile, [data-sitekey]")
            .first()
            .count()
            .catch(() => 0);
          if (challenge > 0) {
            const solved = await solveTurnstileIfPresent(
              page,
              logs,
              browserSession.nativeCloudflareUnblock,
            );
            if (!solved) {
              throw new PhEtravelFormFillError(
                "Official eTravel final Review requires a Turnstile token before submission.",
                "ph_etravel_registration_turnstile_blocked",
                "ph_etravel_final_review_turnstile_unsolved",
              );
            }
          }
        },
    };
    let formResult;
    try {
      try {
        formResult = await fillPhEtravelOfficialDeclaration(page, payload, fillOptions);
      } catch (error) {
        // The summary showed personal details that differ from the answers.
        // They come from the eGov profile (saved with the form's defaults by
        // an older onboarding), so fix the profile once and refill. Nothing
        // was submitted: the mismatch check runs before Submit.
        if (error instanceof PhEtravelFormFillError && error.code === "ph_etravel_profile_mismatch") {
          logs.push(`ph_etravel_profile_mismatch_repairing fields=${error.portalSummary}`);
          screenshots.push(await saveScreenshot(page, "summary-profile-mismatch", logs).catch(() => ""));
          await repairEgovProfilePersonalInformation(page, payload, options, logs, screenshots);
          formResult = await fillPhEtravelOfficialDeclaration(page, payload, fillOptions);
        } else {
          // The session can drop right after eGov onboarding and land on the
          // public chooser, whose Continue stays disabled; that surfaces as
          // selector drift. Sign in again once and refill from the dashboard.
          // Nothing can be submitted while signed out, so this cannot duplicate.
          if (
            !(error instanceof PhEtravelFormFillError) ||
            error.code !== "ph_etravel_selector_drift" ||
            !await isPhEtravelSignedOutPage(page)
          ) {
            throw error;
          }
          logs.push("ph_etravel_form_signed_out_retrying_login");
          screenshots.push(await saveScreenshot(page, "form-signed-out", logs).catch(() => ""));
          await reachAuthenticatedPhEtravelSession(
            page,
            payload,
            options,
            logs,
            screenshots,
            browserSession.nativeCloudflareUnblock,
          );
          formResult = await fillPhEtravelOfficialDeclaration(page, payload, fillOptions);
        }
      }
    } catch (error) {
      if (error instanceof PhEtravelFormFillError) {
        screenshots.push(await saveScreenshot(page, "form-fill-error", logs).catch(() => ""));
        await saveHtmlSnapshot(page, "form-fill-error", logs).catch(() => "");
        throw new PhEtravelPortalError(error.message, {
          code: error.code,
          screenshotPaths: screenshots.filter(Boolean),
          portalSummary: error.portalSummary,
        });
      }
      throw error;
    }

    if (formResult.alreadySubmitted) {
      logs.push(
        `ph_etravel_already_submitted_declaration declaration_mismatches=${(formResult.declarationMismatches ?? []).join("|") || "none"}`,
      );
    }
    if (formResult.reachedReview && !formResult.submitted) {
      throw new PhEtravelPortalError(
        "Philippines eTravel form was filled and reached Review; final submit was intentionally not clicked.",
        {
          code: "ph_etravel_stopped_before_submit",
          screenshotPaths: screenshots,
          portalSummary: formResult.portalText.slice(0, 700),
          filledFields: formResult.filledFields,
          reachedReview: true,
        },
      );
    }
    if (!formResult.submitted) {
      throw new PhEtravelPortalError(
        "Philippines eTravel stopped without an official final-submit attempt.",
        {
          code: "ph_etravel_stopped_before_submit",
          screenshotPaths: screenshots,
          portalSummary: formResult.portalText.slice(0, 700),
        },
      );
    }

    // The final POST itself is never sufficient success evidence. Re-read the
    // authenticated official registration, then capture the QR rendered from
    // that exact stable reference before returning submitted=true.
    const evidence = await capturePhEtravelAuthoritativeResult(page, payload, logs, screenshots);
    return buildPhEtravelSuccessFromPortalText(
      payload,
      evidence.portalText,
      evidence.portalUrl,
      screenshots,
      evidence.qrCodes,
      [],
      logs,
      undefined,
      {
        authoritativeRead: evidence.authoritativeRead,
        qrRender: evidence.qrRender,
      },
    );
  } catch (error) {
    if (
      !forceLocal &&
      browserSession.provider === "remote-browser-api" &&
      error instanceof PhEtravelPortalError &&
      error.code === "ph_etravel_official_portal_blocked" &&
      process.env.PH_ETRAVEL_REQUIRE_BROWSER_API?.trim() === "false" &&
      isPhEtravelRemotePolicyBlockMessage(error.portalSummary ?? error.message)
    ) {
      logs.push("ph_etravel_remote_policy_blocked_fallback_to_local");
      return runPhEtravelPortalSubmissionWithBrowser(payload, options, true);
    }
    if (!(error instanceof PhEtravelPortalError)) {
      screenshots.push(await saveScreenshot(page, "unexpected-error", logs).catch(() => ""));
      const message = error instanceof Error ? error.message : String(error);
      throw new PhEtravelPortalError(message, {
        code: "ph_etravel_unexpected_portal_error",
        screenshotPaths: screenshots.filter(Boolean),
        portalSummary: (await bodyText(page)).slice(0, 700),
        logs: sanitizePhEtravelLogs(logs),
      });
    }
    error.logs = sanitizePhEtravelLogs(logs);
    throw error;
  } finally {
    await browserSession.close();
  }
}

export function buildPhEtravelSuccessFromPortalText(
  payload: PhEtravelPortalPayload,
  portalText: string,
  portalUrl: string,
  screenshots: string[],
  qrCodes: string[],
  pdfs: string[],
  logs: string[],
  officialAccountPassword?: string,
  resultEvidence?: {
    authoritativeRead?: PhEtravelAuthoritativeRegistrationRead | null;
    qrRender?: PhEtravelDerivedQrRenderMetadata | null;
  },
): PhEtravelPortalSubmissionResult {
  const resultGate = gatePhEtravelAuthoritativeResult({
    authoritativeRead: resultEvidence?.authoritativeRead ?? undefined,
    qrRender: resultEvidence?.qrRender ?? undefined,
  });
  if (resultGate.status !== "recoverable_submitted_candidate") {
    throw new PhEtravelPortalError(
      "Philippines eTravel final result needs an authoritative registration read and a reference-derived QR render.",
      {
        code: resultGate.code,
        screenshotPaths: screenshots,
        portalSummary: resultGate.code,
      },
    );
  }
  return {
    submitted: true,
    confirmationNumber: null,
    referenceNumber: resultGate.officialReference,
    ...(officialAccountPassword ? { officialAccountPassword } : {}),
    portalUrl,
    portalResponseSummary: "Philippines eTravel authoritative registration result was read and its reference-derived QR render was validated.",
    screenshots,
    qrCodes,
    pdfs,
    authoritativeRead: resultEvidence?.authoritativeRead ?? undefined,
    qrRender: resultEvidence?.qrRender ?? undefined,
    logs: safePhEtravelDiagnosticLogs(["ph_etravel_submitted", ...logs]),
  };
}
