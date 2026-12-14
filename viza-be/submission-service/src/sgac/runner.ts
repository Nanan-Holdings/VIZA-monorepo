import { reportRunProgress } from "../run-progress.js";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pipeline } from "node:stream/promises";
import { type Browser, type BrowserContext, type Page, type Response } from "@playwright/test";
import { createArrivalCardBrowserSession } from "../arrival-card-browser";
import {
  connectBrowserbaseCloudBrowser,
  getBrowserbaseLiveViewUrl,
  releaseBrowserbaseCloudSession,
} from "../browserbase-session";
import { OFFICIAL_HANDOFF_SESSION_GRACE_SECONDS, type OfficialHandoffSession } from "../official-handoff";
import type { SgacLongTermPassPortalPayload, SgacPortalPayload } from "./normalize";
import { fillSgacFormToReview, SgacFormFieldError } from "./portal-form";
import {
  RunnerJobOwnershipLostError,
  type RunnerExecutionContext,
} from "../queue/execution-context.js";
import { launchAbortableResource } from "../queue/portal-safety.js";

/**
 * VIZA never submits the SG Arrival Card for the applicant. Both runners fill
 * the official form up to ICA's Review page and stop there: the declaration
 * checkbox, the security verification and Submit are the applicant's.
 */

export const SGAC_OFFICIAL_PORTAL_URL = "https://eservices.ica.gov.sg/sgarrivalcard/fvipa";
export const SGAC_LONG_TERM_PASS_OFFICIAL_PORTAL_URL = "https://eservices.ica.gov.sg/sgarrivalcard/ltp";

export class SgacPortalError extends Error {
  readonly code: string;
  readonly screenshotPaths: string[];
  readonly portalSummary?: string;
  /** False when the applicant's answers must change; retrying cannot help. */
  readonly retryable: boolean;

  constructor(
    message: string,
    options: { code?: string; screenshotPaths?: string[]; portalSummary?: string; retryable?: boolean } = {},
  ) {
    super(message);
    this.name = "SgacPortalError";
    this.code = options.code ?? "sgac_portal_error";
    this.screenshotPaths = options.screenshotPaths ?? [];
    this.portalSummary = options.portalSummary;
    this.retryable = options.retryable ?? true;
  }
}

export interface RunSgacPortalOptions {
  headless?: boolean;
  artifactDir?: string;
  timeoutMs?: number;
  /** Queue ownership cancellation checkpoint. */
  executionContext?: RunnerExecutionContext;
  /**
   * Fill inside a keepAlive Browserbase session (SG proxy, Browserbase CAPTCHA
   * solving off) and, on Review, return it as `applicantHandoff` instead of
   * releasing it. The caller must register that session for the applicant or
   * release it. Every other exit releases the session here.
   */
  applicantHandoff?: boolean;
}

export interface SgacPortalRunResult {
  /** Always false: VIZA stops on ICA's Review page and never submits. */
  submitted: false;
  status: "stopped_before_submit";
  confirmationNumber: null;
  referenceNumber: null;
  portalResponseSummary: string;
  portalUrl: string;
  screenshots: string[];
  pdfs: string[];
  logs: string[];
  /**
   * Set only in applicant-handoff mode when the kept-alive session is ready.
   * `liveViewUrl` is a bearer link: never log, persist in a result, or print it.
   */
  applicantHandoff?: OfficialHandoffSession;
}

interface Handles {
  browser: Browser;
  context: BrowserContext;
  page: Page;
  /** Set for a keepAlive Browserbase session (applicant-handoff mode). */
  browserbaseSessionId?: string;
  createdAtMs?: number;
}

async function screenshot(page: Page, artifactDir: string, name: string): Promise<string> {
  reportRunProgress(name);
  fs.mkdirSync(artifactDir, { recursive: true });
  const file = path.join(artifactDir, `${name}-${Date.now()}.png`);
  await page.screenshot({ path: file, fullPage: true });
  return file;
}

function looksLikeNonEmptyPdf(filePath: string): boolean {
  if (!fs.existsSync(filePath)) return false;
  const buffer = fs.readFileSync(filePath);
  if (buffer.length < 10_000) return false;
  const head = buffer.subarray(0, 16).toString("latin1");
  if (!head.startsWith("%PDF-")) return false;
  const text = buffer.toString("latin1");
  return /\/Type\s*\/Page\b/.test(text) || /\/Pages\b/.test(text);
}

async function closeFeedbackPopupIfPresent(page: Page, logs: string[]): Promise<void> {
  const popup = page.locator(".modal-content, .modal-dialog, [role='dialog']").filter({
    hasText: /Rate your experience with this transaction/i,
  }).last();
  if (!(await popup.isVisible({ timeout: 2_000 }).catch(() => false))) return;
  await popup.locator("button, [role='button']").filter({ hasText: /^×$|^x$/i }).last().click({ timeout: 5_000 }).catch(async () => {
    await page.keyboard.press("Escape").catch(() => undefined);
  });
  logs.push("sgac_feedback_popup_closed_before_pdf_download");
}

/** Saves ICA's confirmation PDF once the applicant has submitted (handoff inspector). */
export async function captureConfirmationPdf(
  page: Page,
  artifactDir: string,
  logs: string[],
): Promise<string | null> {
  fs.mkdirSync(artifactDir, { recursive: true });
  await closeFeedbackPopupIfPresent(page, logs);

  let officialPdfResponse: Promise<Buffer | null> | null = null;
  const responseListener = (response: Response): void => {
    if (officialPdfResponse) return;
    const headers = response.headers();
    const contentType = headers["content-type"] ?? "";
    const contentDisposition = headers["content-disposition"] ?? "";
    if (
      /application\/pdf/i.test(contentType) ||
      /\.pdf(?:$|[?&#])/i.test(response.url()) ||
      /filename[^;]*\.pdf/i.test(contentDisposition)
    ) {
      officialPdfResponse = response.body().catch(() => null);
    }
  };
  page.on("response", responseListener);

  try {
    const downloadButton = page.getByRole("button", { name: /Download PDF/i }).last();
    const downloadLink = page.getByRole("link", { name: /Download PDF/i }).last();
    const downloadControl = await downloadButton.isVisible({ timeout: 5_000 }).catch(() => false)
      ? downloadButton
      : downloadLink;
    if (await downloadControl.isVisible({ timeout: 5_000 }).catch(() => false)) {
      try {
        const [download] = await Promise.all([
          page.waitForEvent("download", { timeout: 20_000 }),
          downloadControl.click({ timeout: 10_000 }),
        ]);
        const suggested = path.basename(
          download.suggestedFilename() || `sgac-confirmation-official-${Date.now()}.pdf`,
        );
        const filename = suggested.toLowerCase().endsWith(".pdf")
          ? suggested
          : `sgac-confirmation-official-${Date.now()}.pdf`;
        const filePath = path.join(artifactDir, filename);
        try {
          const stream = await download.createReadStream();
          if (!stream) throw new Error("official PDF download stream was unavailable");
          await pipeline(stream, fs.createWriteStream(filePath));
        } catch (streamError) {
          logs.push(`sgac_confirmation_pdf_stream_failed ${streamError instanceof Error ? streamError.message : String(streamError)}`);
          await download.saveAs(filePath);
        }
        if (looksLikeNonEmptyPdf(filePath)) {
          logs.push("sgac_confirmation_pdf_downloaded official=true");
          return filePath;
        }
        logs.push("sgac_confirmation_pdf_download_rejected invalid_pdf");
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logs.push(`sgac_confirmation_pdf_download_failed ${message}`);
      }
    }

    const responseBytes = officialPdfResponse ? await officialPdfResponse : null;
    if (responseBytes) {
      const responsePath = path.join(artifactDir, `sgac-confirmation-official-${Date.now()}.pdf`);
      fs.writeFileSync(responsePath, responseBytes);
      if (looksLikeNonEmptyPdf(responsePath)) {
        logs.push("sgac_confirmation_pdf_downloaded official=true source=response");
        return responsePath;
      }
      fs.rmSync(responsePath, { force: true });
      logs.push("sgac_confirmation_pdf_response_rejected invalid_pdf");
    }

    const renderedPath = path.join(artifactDir, `sgac-confirmation-page-${Date.now()}.pdf`);
    try {
      await page.pdf({ path: renderedPath, format: "A4", printBackground: true });
      if (looksLikeNonEmptyPdf(renderedPath)) {
        logs.push("sgac_confirmation_pdf_rendered official_page=true");
        return renderedPath;
      }
      fs.rmSync(renderedPath, { force: true });
      logs.push("sgac_confirmation_page_pdf_rejected invalid_pdf");
    } catch (error) {
      logs.push(`sgac_confirmation_page_pdf_failed ${error instanceof Error ? error.message : String(error)}`);
    }

    logs.push("sgac_confirmation_pdf_not_captured official_download_unavailable");
    return null;
  } finally {
    page.off("response", responseListener);
  }
}

async function visibleBodySummary(page: Page, limit = 1600): Promise<string> {
  const body = await page.locator("body").innerText({ timeout: 5000 }).catch(() => "");
  return body.replace(/\s+/g, " ").trim().slice(0, limit);
}

async function clickVisibleRoleButton(page: Page, name: RegExp): Promise<void> {
  const button = page.getByRole("button", { name }).last();
  await button.click({ timeout: 20_000 });
}

export function isConfirmationBody(body: string): boolean {
  if (/Security Verification|Enter text here|Try another text/i.test(body)) return false;
  return /Submission\s*(?:is\s*)?(?:Successful|Completed)|Successfully\s*submitted|DE\s*(?:No\.?|Number)|Disembarkation\/Embarkation\s*\(DE\)\s*Number|Acknowledgement\s*(?:No\.?|Number)|Reference\s*(?:No\.?|Number)/i.test(body);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function collectVisiblePortalErrors(page: Page): Promise<string> {
  const errors = page.locator(".error, .invalid-feedback, .text-danger, .alert-danger, .mat-error, [role='alert']");
  const errorText: string[] = [];
  const count = await errors.count().catch(() => 0);
  for (let i = 0; i < count; i += 1) {
    const item = errors.nth(i);
    if (await item.isVisible().catch(() => false)) {
      errorText.push(await item.innerText().catch(() => ""));
    }
  }
  return errorText.map((item) => item.trim()).filter(Boolean).join(" | ");
}

async function waitForReviewStep(page: Page, artifactDir: string): Promise<void> {
  await Promise.race([
    page.waitForSelector("#hdc_Submission_Declaration", { state: "visible", timeout: 45_000 }).catch(() => undefined),
    page.waitForFunction(
      () => /Review/i.test(document.body.innerText) && /Declaration|Submit|Previous/i.test(document.body.innerText),
      null,
      { timeout: 45_000 },
    ).catch(() => undefined),
  ]);

  const visibleErrors = await collectVisiblePortalErrors(page);
  const body = await visibleBodySummary(page, 2500);
  if (visibleErrors || /There are missing or erroneous field\(s\)|Please fill in the field above/i.test(body)) {
    const shot = await screenshot(page, artifactDir, "sgac-trip-portal-error");
    throw new SgacPortalError(
      `ICA SGAC portal validation error at trip: ${visibleErrors || body}`,
      {
        code: "sgac_portal_validation_error",
        screenshotPaths: [shot],
        portalSummary: body,
      },
    );
  }

  const declaration = page.locator("#hdc_Submission_Declaration");
  if (await declaration.isVisible().catch(() => false)) return;
  if (/Review/i.test(body)) return;

  const shot = await screenshot(page, artifactDir, "sgac-review-not-reached");
  throw new SgacPortalError("ICA SGAC Review page was not reached after completing Trip Information.", {
    code: "sgac_review_not_reached",
    screenshotPaths: [shot],
    portalSummary: body,
  });
}

/**
 * SG Arrival Card handoff timing (owner decision 2026-12-05). The applicant
 * gets exactly 15 minutes on ICA's Review page to tick the declaration, pass
 * the security verification and submit; never less (no handoff then) and
 * never more. Filling takes about a minute, so the fill budget is short and
 * the Browserbase session (which counts from creation) stays small.
 */
export const SGAC_HANDOFF_TTL_SECONDS = 15 * 60;
export const SGAC_HANDOFF_FILL_BUDGET_SECONDS = 10 * 60;
export const SGAC_HANDOFF_SESSION_TIMEOUT_SECONDS =
  SGAC_HANDOFF_FILL_BUDGET_SECONDS + SGAC_HANDOFF_TTL_SECONDS + OFFICIAL_HANDOFF_SESSION_GRACE_SECONDS;

/** Keeps the Browserbase session alive past this run so the applicant can take it over. */
async function launchForApplicantHandoff(): Promise<Handles> {
  const createdAtMs = Date.now();
  const cloud = await connectBrowserbaseCloudBrowser({
    prefix: "SGAC",
    keepAlive: true,
    timeoutSeconds: SGAC_HANDOFF_SESSION_TIMEOUT_SECONDS,
    // ICA's security verification on Review is the applicant's to complete.
    solveCaptchas: false,
  });
  try {
    await cloud.page.setViewportSize({ width: 1365, height: 950 });
    cloud.page.setDefaultTimeout(30_000);
  } catch (error) {
    await cloud.browser.close().catch(() => undefined);
    await releaseBrowserbaseCloudSession(cloud.sessionId);
    throw error;
  }
  return { browser: cloud.browser, context: cloud.context, page: cloud.page, browserbaseSessionId: cloud.sessionId, createdAtMs };
}

/**
 * Turns a kept-alive session that reached Review into an applicant handoff,
 * or explains in `note` why not (the caller then releases the session).
 * Never returns or logs the live-view URL anywhere but `handoff`.
 */
export async function prepareSgacApplicantHandoff(input: {
  sessionId: string;
  createdAtMs: number;
  nowMs?: number;
  getLiveViewUrl?: (sessionId: string) => Promise<string>;
}): Promise<{ handoff: OfficialHandoffSession | null; note: string }> {
  const nowMs = input.nowMs ?? Date.now();
  // The session must still have the full 15 minutes plus the grace period left.
  const sessionDeadlineMs =
    input.createdAtMs + (SGAC_HANDOFF_SESSION_TIMEOUT_SECONDS - OFFICIAL_HANDOFF_SESSION_GRACE_SECONDS) * 1_000;
  const expiresAt = new Date(nowMs + SGAC_HANDOFF_TTL_SECONDS * 1_000);
  if (expiresAt.getTime() > sessionDeadlineMs) {
    return { handoff: null, note: "sgac_applicant_handoff_window_too_short" };
  }
  try {
    const liveViewUrl = await (input.getLiveViewUrl ?? getBrowserbaseLiveViewUrl)(input.sessionId);
    return {
      handoff: { sessionId: input.sessionId, liveViewUrl, expiresAt: expiresAt.toISOString(), readyAt: "official_final_review" },
      note: "sgac_applicant_handoff_prepared readyAt=official_final_review",
    };
  } catch {
    return { handoff: null, note: "sgac_applicant_handoff_live_view_failed" };
  }
}

async function launch(headless: boolean, attempt: number | undefined): Promise<Handles> {
  const session = await createArrivalCardBrowserSession({ prefix: "SGAC", headless, attempt });
  try {
    await session.page.setViewportSize({ width: 1365, height: 950 });
    session.page.setDefaultTimeout(30_000);
    return { browser: session.browser, context: session.context, page: session.page };
  } catch (error) {
    await session.close().catch(() => undefined);
    throw error;
  }
}

export function extractReferenceNumbers(body: string): { confirmationNumber: string | null; referenceNumber: string | null } {
  const confirmation =
    /(?:DE\s*(?:No\.?|Number)|Disembarkation\/Embarkation\s*\(DE\)\s*Number|Submission\s*(?:No\.?|Number)|Confirmation\s*(?:No\.?|Number))\s*[:：]?\s*([A-Z0-9-]{6,})/i.exec(body)?.[1] ??
    null;
  const reference =
    /(?:Reference\s*(?:No\.?|Number)|Acknowledgement\s*(?:No\.?|Number))\s*[:：]?\s*([A-Z0-9-]{6,})/i.exec(body)?.[1] ??
    confirmation;
  return { confirmationNumber: confirmation, referenceNumber: reference };
}

async function fillLongTermPassTravellerStep(
  page: Page,
  payload: SgacLongTermPassPortalPayload,
): Promise<void> {
  const finInput = page.locator("#nricFin_ehcGroup_0");
  await finInput.waitFor({ state: "visible", timeout: 40_000 });
  await page.getByRole("button", { name: new RegExp(escapeRegex(payload.arrivalDate)) }).first().click({ timeout: 20_000 });
  await finInput.fill(payload.fin);
  await page.locator("#residentName_0").fill(payload.fullName);
  await page.locator("#dob_ehcGroup_0").fill(payload.dateOfBirth);
  await page.locator("#email_0").fill(payload.email);
  await page.locator(`#ehcGroup_sq8_${payload.hasHealthSymptoms ? "Y" : "N"}_0`).click();
  await page.waitForTimeout(400);
  const travelQuestion = payload.hasHealthSymptoms ? "sq10" : "sq9";
  await page.locator(`#ehcGroup_${travelQuestion}_${payload.hasRelevantTravelHistory ? "Y" : "N"}_0`).click();
  await clickVisibleRoleButton(page, /^Next$/i);
}

function stoppedAtReview(page: Page, summary: string, screenshots: string[], logs: string[]): SgacPortalRunResult {
  return {
    submitted: false,
    status: "stopped_before_submit",
    confirmationNumber: null,
    referenceNumber: null,
    portalUrl: page.url(),
    portalResponseSummary: summary,
    screenshots,
    pdfs: [],
    logs,
  };
}

async function withSgacBrowser(
  options: RunSgacPortalOptions,
  artifactDir: string,
  work: (page: Page, screenshots: string[], logs: string[]) => Promise<SgacPortalRunResult>,
): Promise<SgacPortalRunResult> {
  options.executionContext?.assertOwned();
  const screenshots: string[] = [];
  const logs: string[] = [];
  const headless = options.headless ?? process.env.SGAC_PLAYWRIGHT_HEADLESS !== "false";
  const handoffMode = options.applicantHandoff === true;
  const handles = await launchAbortableResource(
    options.executionContext?.signal,
    () => (handoffMode ? launchForApplicantHandoff() : launch(headless, options.executionContext?.attempt)),
    async (resource) => closeHandles(resource, false),
  );
  let keepSessionForApplicant = false;
  const abortListener = (): void => {
    void handles.browser.close().catch(() => undefined);
  };
  try {
    options.executionContext?.signal.addEventListener("abort", abortListener, { once: true });
    options.executionContext?.assertOwned();
    const result = await work(handles.page, screenshots, logs);
    if (!handoffMode || !handles.browserbaseSessionId) return result;
    options.executionContext?.assertOwned();
    const prepared = await prepareSgacApplicantHandoff({
      sessionId: handles.browserbaseSessionId,
      createdAtMs: handles.createdAtMs ?? Date.now(),
    });
    logs.push(prepared.note);
    if (!prepared.handoff) return result;
    keepSessionForApplicant = true;
    return { ...result, applicantHandoff: prepared.handoff };
  } catch (err) {
    const isAbortError = err instanceof Error && err.name === "AbortError";
    if (err instanceof RunnerJobOwnershipLostError || isAbortError || options.executionContext?.signal.aborted) {
      const abortReason = options.executionContext?.signal.reason;
      throw abortReason instanceof Error ? abortReason : err;
    }
    const extraScreenshot = await screenshot(handles.page, artifactDir, "sgac-error").catch(() => null);
    const shots = [...screenshots, ...(extraScreenshot ? [extraScreenshot] : [])];
    const message = err instanceof Error ? err.message : String(err);
    if (err instanceof SgacPortalError) {
      throw new SgacPortalError(message, {
        code: err.code,
        screenshotPaths: [...err.screenshotPaths, ...shots],
        portalSummary: err.portalSummary,
        retryable: err.retryable,
      });
    }
    if (err instanceof SgacFormFieldError) {
      // The portal refused an answer: the applicant must change it, a retry cannot help.
      throw new SgacPortalError(message, {
        code: err.code,
        screenshotPaths: shots,
        portalSummary: await visibleBodySummary(handles.page).catch(() => undefined),
        retryable: false,
      });
    }
    throw new SgacPortalError(message, {
      code: "sgac_portal_runner_error",
      screenshotPaths: shots,
      portalSummary: await visibleBodySummary(handles.page).catch(() => undefined),
    });
  } finally {
    options.executionContext?.signal.removeEventListener("abort", abortListener);
    await closeHandles(handles, keepSessionForApplicant);
  }
}

/**
 * Local browsers close. A keepAlive Browserbase browser is only disconnected
 * (closing its context would close the applicant's page) and the cloud session
 * is released unless it was handed to the applicant.
 */
async function closeHandles(handles: Handles, keepSessionForApplicant: boolean): Promise<void> {
  if (!handles.browserbaseSessionId) {
    await handles.context.close().catch(() => undefined);
    await handles.browser.close().catch(() => undefined);
    return;
  }
  await handles.browser.close().catch(() => undefined);
  if (!keepSessionForApplicant) await releaseBrowserbaseCloudSession(handles.browserbaseSessionId);
}

/**
 * Long-Term Pass holders use ICA's separate resident route. Fills it up to
 * Review and stops. Note: these selectors predate ICA's Nov 2026 redesign of
 * the visitor form and have not been re-verified against the live LTP form.
 */
export async function runSgacLongTermPassPortalSubmission(
  payload: SgacLongTermPassPortalPayload,
  options: RunSgacPortalOptions = {},
): Promise<SgacPortalRunResult> {
  const artifactDir =
    options.artifactDir ?? fs.mkdtempSync(path.join(os.tmpdir(), `viza-sgac-ltp-${payload.applicationId}-`));
  return withSgacBrowser(options, artifactDir, async (page, screenshots, logs) => {
    await page.goto(SGAC_LONG_TERM_PASS_OFFICIAL_PORTAL_URL, {
      waitUntil: "domcontentloaded",
      timeout: options.timeoutMs ?? 60_000,
    });
    await fillLongTermPassTravellerStep(page, payload);
    await waitForReviewStep(page, artifactDir);
    screenshots.push(await screenshot(page, artifactDir, "sgac-ltp-review"));
    return stoppedAtReview(
      page,
      "ICA Long-Term Pass holder SG Arrival Card reached the Review page; the applicant submits it.",
      screenshots,
      logs,
    );
  });
}

/** Fills ICA's visitor SG Arrival Card up to Review and stops (never submits). */
export async function runSgacPortalSubmission(
  payload: SgacPortalPayload,
  options: RunSgacPortalOptions = {},
): Promise<SgacPortalRunResult> {
  const artifactDir =
    options.artifactDir ?? fs.mkdtempSync(path.join(os.tmpdir(), `viza-sgac-${payload.applicationId}-`));
  return withSgacBrowser(options, artifactDir, async (page, screenshots, logs) => {
    await fillSgacFormToReview(page, payload, {
      url: SGAC_OFFICIAL_PORTAL_URL,
      timeoutMs: options.timeoutMs,
      onStep: async (step) => {
        options.executionContext?.assertOwned();
        logs.push(`sgac_step_filled ${step}`);
        screenshots.push(await screenshot(page, artifactDir, `sgac-${step}`));
      },
    });
    return stoppedAtReview(
      page,
      "ICA SG Arrival Card reached the Review page; the applicant ticks the declaration and submits it.",
      screenshots,
      logs,
    );
  });
}
