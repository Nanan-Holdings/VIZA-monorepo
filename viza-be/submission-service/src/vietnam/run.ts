/**
 * Vietnam e-Visa autofill runner.
 *
 * Drives the evisa.gov.vn application form from the landing page through
 * the post-modal Vue SPA, fills every field present in
 * `VN_FIELD_MAPPINGS`, then HALTS before the Pay/Submit button by default.
 * A fixed-card pilot may continue through payment only when explicitly enabled
 * by runtime secrets and the page is already at the payment checkpoint.
 */

import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import {
  browserbaseEnabled,
  connectBrowserbaseCloudBrowser,
  getBrowserbaseLiveViewUrl,
  releaseBrowserbaseCloudSession,
} from "../browserbase-session";
import {
  OFFICIAL_HANDOFF_MIN_WINDOW_SECONDS,
  OFFICIAL_HANDOFF_SESSION_TIMEOUT_SECONDS,
  officialHandoffExpiresAt,
  type OfficialHandoffSession,
} from "../official-handoff";
import fs from "node:fs";
import path from "node:path";
import { chooseVietnamApplyEntry } from "./apply-entry";
import {
  DEFAULT_VIETNAM_CAPTCHA_ATTEMPTS,
  DEFAULT_VIETNAM_CAPTCHA_TIMEOUT_MS,
  DEFAULT_VIETNAM_CAPTCHA_TOTAL_BUDGET_MS,
  isVietnamCaptchaFailureRetryable,
  refreshVietnamCaptchaChallenge,
  reportAcceptedVietnamCaptcha,
  reportRejectedVietnamCaptcha,
  solveVietnamImageCaptcha,
  solveVietnamReviewCaptchaWithRetry,
  submitVietnamCaptchaAnswer,
  type VietnamCaptchaSolveOutcome,
} from "./captcha";
import {
  fillVietnamConditionalRepeatGroups,
  validateVietnamConditionalAnswers,
} from "./conditional-fields";
import {
  dedupeVietnamUploadAnswers,
  getVnPortalOptionText,
  VN_FIELD_MAPPINGS,
  VN_REGISTRATION_CODE_SELECTOR,
  VN_STOP_BUTTON_PATTERNS,
  type VnFieldFallbackRecord,
  type VnFieldType,
} from "./field-mappings";
import {
  commitVietnamOfficialExpenseSelectModel,
  fillDate,
  fillText,
  fillVietnamFieldWithTimeoutRetry,
  pickRadio,
  withVietnamFieldDeadline,
  pickSelect,
  tickCheckbox,
  toDdMmYyyy,
} from "./fillers";
import {
  loadVietnamFixedCardFromEnv,
  payVietnamPortalWithFixedCard,
  redactVietnamFixedCard,
  verifyVietnamOfficialFeeText,
  type RedactedVietnamFixedCard,
  type VietnamFixedCard,
} from "./fixed-card-payment";
import {
  chooseVietnamReviewAction,
  classifyVietnamPortalSnapshot,
  isAutoAcknowledgeableVietnamPortalState,
  readVietnamPortalSnapshot,
  shouldTryVietnamFallbackLanding,
  waitForVietnamPortalCheckpoint,
  type VietnamReviewActionCandidate,
  type VietnamPortalSnapshot,
  type VietnamPortalStateId,
} from "./portal-state";
import type { VietnamProgressStage } from "./progress";
import {
  installVietnamPublicApiProxy,
  isVietnamPublicUploadRequest,
} from "./public-api-proxy";
import {
  buildVietnamBrowserAttempts,
  computeVietnamPortalRetryDelayMs,
  DEFAULT_VIETNAM_PORTAL_ATTEMPTS,
  DEFAULT_VIETNAM_PORTAL_RETRY_BACKOFF_MS,
  DEFAULT_VIETNAM_PORTAL_RETRY_MAX_BACKOFF_MS,
  finalizeVietnamResultAfterRetries,
  isRetryableVietnamResult,
  MAX_VIETNAM_PORTAL_ATTEMPTS,
  type VietnamBrowserChannel,
} from "./retry-policy";
import { readVietnamValidationErrors, type VietnamPortalValidationError } from "./validation-errors";
import {
  RunnerJobOwnershipLostError,
  type RunnerExecutionContext,
} from "../queue/execution-context.js";
import { clickOwned, runOwnedAction } from "../queue/portal-safety.js";

function isRunnerOwnershipLoss(error: unknown): boolean {
  return error instanceof RunnerJobOwnershipLostError ||
    (typeof error === "object" && error !== null &&
      "code" in error &&
      (error as { code?: unknown }).code === "runner_job_ownership_lost");
}

export interface FillVietnamInput {
  /** Flat answers keyed by VN_E_VISA seed field_name. */
  answers: Record<string, string>;
}

export interface VietnamApplicationPageFillResult {
  filled: number;
  skipped: number;
  validationErrors: VietnamPortalValidationError[];
}

export function getVietnamRunStallTimeoutMs(
  rawValue: string | undefined = process.env.VN_RUN_STALL_TIMEOUT_MS,
): number {
  if (rawValue === "0") return 0;
  // Above the 8-minute CAPTCHA total budget (captcha.ts), which emits no
  // progress while it solves; field fills are bounded separately (150s each).
  if (!rawValue) return 600_000;
  const parsed = Number.parseInt(rawValue, 10);
  if (!Number.isFinite(parsed)) return 600_000;
  return Math.max(60_000, Math.min(parsed, 1_800_000));
}

/** A field failure caused by a slow/unresponsive remote browser, not a portal rejection. */
export function isVietnamSlowSessionValidationError(error: { message?: string }): boolean {
  return /Timeout \d+ms exceeded|did not finish within \d+s|has been closed|Target closed/i
    .test(error.message ?? "");
}

export interface VietnamApplicationPageFillOptions {
  /** Repair an existing draft without rewriting immutable, already-populated fields. */
  repairExisting?: boolean;
  /** Called after every field attempt (success or failure) so a watchdog can see progress. */
  onFieldSettled?: () => void;
}

/**
 * Refill an already-open official Vietnam application page from the same
 * canonical answer map used for a new application. This is used by the
 * payment-resume flow when an old official draft has expired dates or missing
 * upload previews. It does not click Next, submit the application, or enter
 * payment data.
 */
export async function fillVietnamOfficialApplicationPage(
  page: Page,
  rawAnswers: Record<string, string>,
  options: VietnamApplicationPageFillOptions = {},
): Promise<VietnamApplicationPageFillResult> {
  const answers = dedupeVietnamUploadAnswers(rawAnswers);
  const validationErrors: VietnamPortalValidationError[] = validateVietnamConditionalAnswers(answers)
    .map((error) => ({
      label: error.fieldName,
      domId: VN_FIELD_MAPPINGS[error.fieldName]?.domId,
      message: error.message,
    }));
  if (validationErrors.length > 0) {
    return { filled: 0, skipped: 0, validationErrors };
  }

  let filled = 0;
  let skipped = 0;
  for (const [fieldName, mapping] of Object.entries(VN_FIELD_MAPPINGS)) {
    const value = answers[fieldName];
    if (!value) {
      skipped += 1;
      continue;
    }
    try {
      if (
        options.repairExisting &&
        fieldName === "re_enter_email_address" &&
        (await page.locator(`#${cssEscape(mapping.domId)}`).count().catch(() => 0)) === 0
      ) {
        skipped += 1;
        console.log("[vn] official draft has no separate confirmation-email control; preserved primary email");
        continue;
      }
      if (
        options.repairExisting &&
        mapping.type !== "upload" &&
        await isSatisfiedDisabledVietnamControl(page, mapping.domId)
      ) {
        skipped += 1;
        console.log(`[vn] preserved populated immutable field ${fieldName}`);
        continue;
      }
      console.log(`[vn] filling field ${fieldName} (${mapping.type})`);
      if (mapping.type === "upload") {
        await withVietnamFieldDeadline(fieldName, () =>
          fillByType(page, fieldName, mapping.type, mapping.domId, value));
      } else {
        await fillVietnamFieldWithTimeoutRetry(page, fieldName, () =>
          withVietnamFieldDeadline(fieldName, () =>
            fillByType(page, fieldName, mapping.type, mapping.domId, value)));
      }
      if (fieldName === "intended_province_city") {
        await waitForDependentAntSelectToHydrate(page, VN_FIELD_MAPPINGS.intended_ward_commune.domId);
      }
      filled += await fillVietnamConditionalRepeatGroups(page, answers, fieldName);
      filled += 1;
      console.log(`[vn] filled field ${fieldName}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      validationErrors.push({
        label: fieldName,
        domId: mapping.domId,
        message: `Official Vietnam e-Visa portal rejected this value: ${message}`,
      });
      console.warn(`[vn] fill failed for ${fieldName} (${mapping.domId}); no fallback used: ${message}`);
      skipped += 1;
    } finally {
      options.onFieldSettled?.();
    }
  }

  if (options.repairExisting) {
    // Date inputs on the live detail page can keep a stale child-component
    // value and replay it after unrelated controls blur. Recommit all dates to
    // the active official Pinia form immediately before the final validation.
    for (const [fieldName, mapping] of Object.entries(VN_FIELD_MAPPINGS)) {
      const value = answers[fieldName];
      if (!value || mapping.type !== "date") continue;
      const visibleInput = page.locator(`#${cssEscape(mapping.domId)}:visible`).first();
      const input = (await visibleInput.count().catch(() => 0)) > 0
        ? visibleInput
        : page.locator(`#${cssEscape(mapping.domId)}`).first();
      if ((await input.count().catch(() => 0)) === 0) continue;
      await fillDate(page, mapping.domId, toPortalDateForField(fieldName, value));
    }
    await page.waitForTimeout(1_500);
    for (const [fieldName, mapping] of Object.entries(VN_FIELD_MAPPINGS)) {
      const value = answers[fieldName];
      if (!value || mapping.type !== "date") continue;
      const visibleInput = page.locator(`#${cssEscape(mapping.domId)}:visible`).first();
      const input = (await visibleInput.count().catch(() => 0)) > 0
        ? visibleInput
        : page.locator(`#${cssEscape(mapping.domId)}`).first();
      if ((await input.count().catch(() => 0)) === 0) continue;
      const current = await input.inputValue().catch(() => "");
      if (current.trim() === toPortalDateForField(fieldName, value)) continue;
      validationErrors.push({
        label: fieldName,
        domId: mapping.domId,
        message: "Official Vietnam e-Visa portal did not persist the repaired date value.",
      });
    }
  }

  await repairMissingVietnamUploadPreviews(page, answers, validationErrors);

  return { filled, skipped, validationErrors };
}

export async function isSatisfiedDisabledVietnamControl(
  page: Page,
  domId: string,
): Promise<boolean> {
  return page
    .locator(`#${cssEscape(domId)}`)
    .first()
    .evaluate((element) => {
      const control = element as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
      const disabled =
        control.disabled ||
        element.getAttribute("aria-disabled") === "true" ||
        element.closest(".ant-input-disabled, .ant-select-disabled") !== null;
      if (!disabled) return false;
      const value = "value" in control ? String(control.value ?? "").trim() : "";
      const rendered = (element.getAttribute("title") ?? element.textContent ?? "").trim();
      return Boolean(value || rendered);
    })
    .catch(() => false);
}

export interface FillVietnamOptions {
  headless?: boolean;
  runId?: string;
  officialBaseUrl?: string;
  officialFallbackBaseUrl?: string;
  /** Per-step advance timeout (ms). Default 60s. */
  stepTimeoutMs?: number;
  /** Optional Playwright trace path for smoke diagnostics. */
  tracePath?: string;
  /** Optional final screenshot path for smoke diagnostics. */
  finalScreenshotPath?: string;
  /** Smoke/recon mode: return after the first reliable official checkpoint. */
  stopAtFirstCheckpoint?: boolean;
  /** Queue/UI progress callback for long official-portal runs. */
  onProgress?: (stage: VietnamProgressStage) => void | Promise<void>;
  /**
   * Abort one portal attempt when it makes no progress (no stage and no field
   * settled) for this long. Defaults to VN_RUN_STALL_TIMEOUT_MS or 10 minutes;
   * 0 disables. A stalled attempt closes its browser and returns a retryable
   * failure instead of hanging while a timer keeps the queue lease alive.
   */
  stallTimeoutMs?: number;
  /** Full browser-session retries for intermittent official-portal failures. */
  maxPortalAttempts?: number;
  retryBackoffMs?: number;
  retryMaxBackoffMs?: number;
  browserChannels?: string;
  /** Internal/current Playwright browser channel. Undefined uses bundled Chromium. */
  browserChannel?: VietnamBrowserChannel;
  portalAttempt?: number;
  /** True only after VIZA has a user/admin authorized official-fee intent for this application. */
  allowFixedCardPayment?: boolean;
  /** One-time card captured from the local submission-service card-session endpoint. */
  fixedCard?: VietnamFixedCard | null;
  /** Queue ownership cancellation and irreversible-action checkpoint. */
  executionContext?: RunnerExecutionContext;
  /** Lazily resolves a managed card only after the official payment page is visible. */
  takeFixedCard?: () => Promise<VietnamFixedCard | null>;
  /** Durable managed-intent amount expected on the visible official page. */
  expectedPaymentAmountCents?: number | null;
  expectedPaymentCurrency?: string | null;
  /**
   * Product policy (2026-11): the applicant submits and pays on the official
   * site. Fill the form in a keepAlive Browserbase session, stop on the
   * official review CAPTCHA (the official submit step) without solving it,
   * and return the session for the applicant.
   */
  applicantHandoff?: boolean;
}

export type FillVietnamResult =
  | {
      status: "awaiting_applicant_official_submit";
      runId?: string;
      checkpoint: VietnamPortalStateId;
      url: string;
      /** Live-view URL is a bearer link: never persist it in results or logs. */
      applicantHandoff: OfficialHandoffSession;
      fieldsFilled: number;
      fieldsSkipped: number;
      diagnostics?: VietnamDiagnostics;
    }
  | {
      status: "scaffolded_pending_walk";
      runId?: string;
      reason: string;
      errorCode?:
        | "form_validation_failed"
        | "document_upload_failed"
        | "review_action_not_found"
        | "review_action_disabled"
        | "review_transition_failed"
        | "registration_code_not_found";
      checkpoint?: VietnamPortalStateId;
      url?: string;
      diagnostics?: VietnamDiagnostics;
    }
  | {
      status: "action_required";
      runId?: string;
      actionType:
        | "note_modal_required"
        | "captcha_required"
        | "upload_required"
        | "payment_required"
        | "official_fee_payment_review_required"
        | "final_submit_required"
        | "layout_changed"
        | "official_portal_error"
        | "needs_manual_verification";
      checkpoint: VietnamPortalStateId;
      instruction: string;
      url: string;
      registrationCode?: string | null;
      diagnostics?: VietnamDiagnostics;
    }
  | {
      status: "submitted_pending_pay";
      runId?: string;
      registrationCode: string;
      submittedAtIso: string;
      fieldsFilled: number;
      fieldsSkipped: number;
      fieldFallbacks: VnFieldFallbackRecord[];
    }
  | {
      status: "submitted_paid";
      runId?: string;
      registrationCode: string | null;
      submittedAtIso: string;
      paymentReceiptReference: string;
      redactedCard: RedactedVietnamFixedCard;
      fieldsFilled: number;
      fieldsSkipped: number;
      fieldFallbacks: VnFieldFallbackRecord[];
    }
  | {
      status: "failed";
      runId?: string;
      failedStep: string;
      error: Record<string, unknown> | null;
      url: string;
      checkpoint?: VietnamPortalStateId;
      diagnostics?: VietnamDiagnostics;
    };

export interface VietnamDiagnostics {
  consoleErrors: string[];
  failedRequests: string[];
  fieldFallbacks?: VnFieldFallbackRecord[];
  captchaSolves?: VietnamCaptchaSolveOutcome[];
  validationErrors?: VietnamPortalValidationError[];
  lastSnapshot?: VietnamPortalSnapshot;
  tracePath?: string;
  finalScreenshotPath?: string;
  browserChannel?: string;
  portalAttempt?: number;
  proxiedPublicRequestCount?: number;
  publicProxyFailures?: string[];
  reviewBlockers?: VietnamReviewBlockerDiagnostics;
}

const VN_LANDING_URL = process.env.VN_OFFICIAL_BASE_URL ?? "https://evisa.gov.vn/";
const VN_FALLBACK_LANDING_URL =
  process.env.VN_OFFICIAL_FALLBACK_BASE_URL ?? "https://thithucdientu.gov.vn/";
const FORM_ROUTE_FRAGMENT = "/e-visa/foreigners";

export async function fillVietnamApplication(
  input: FillVietnamInput,
  options: FillVietnamOptions = {},
): Promise<FillVietnamResult> {
  options.executionContext?.assertOwned();
  if (!options.stopAtFirstCheckpoint) {
    const preflightErrors: VietnamPortalValidationError[] = [
      ...validateVietnamPortalValidityRange(input.answers),
      ...validateVietnamConditionalAnswers(input.answers).map((error) => ({
        label: error.fieldName,
        domId: VN_FIELD_MAPPINGS[error.fieldName]?.domId,
        message: error.message,
      })),
    ];
    if (preflightErrors.length > 0) {
      return {
        status: "scaffolded_pending_walk",
        runId: options.runId,
        errorCode: "form_validation_failed",
        reason: `Official Vietnam e-Visa portal fill blocked submission: ${preflightErrors
          .map((error) => `${error.label || error.domId || "field"}: ${error.message}`)
          .join("; ")}`,
        url: options.officialBaseUrl ?? VN_LANDING_URL,
        diagnostics: {
          consoleErrors: [],
          failedRequests: [],
          validationErrors: preflightErrors,
        },
      };
    }
  }

  if (options.portalAttempt) {
    return fillVietnamApplicationOnce(input, options);
  }

  const maxAttempts = Math.min(
    options.maxPortalAttempts ??
      readPositiveInt(process.env.VN_PORTAL_MAX_ATTEMPTS, DEFAULT_VIETNAM_PORTAL_ATTEMPTS),
    MAX_VIETNAM_PORTAL_ATTEMPTS,
  );
  const retryBackoffMs = options.retryBackoffMs ?? readPositiveInt(
    process.env.VN_PORTAL_RETRY_BACKOFF_MS,
    DEFAULT_VIETNAM_PORTAL_RETRY_BACKOFF_MS,
  );
  const retryMaxBackoffMs = options.retryMaxBackoffMs ?? readPositiveInt(
    process.env.VN_PORTAL_RETRY_MAX_BACKOFF_MS,
    DEFAULT_VIETNAM_PORTAL_RETRY_MAX_BACKOFF_MS,
  );
  const channels = options.browserChannel
    ? [options.browserChannel]
    : buildVietnamBrowserAttempts(
        options.browserChannels ?? process.env.VN_BROWSER_CHANNELS ?? "bundled,msedge,chrome",
        maxAttempts,
      );
  let lastResult: FillVietnamResult | null = null;

  for (let index = 0; index < channels.length; index++) {
    const attempt = index + 1;
    const browserChannel = channels[index];
    const result = await fillVietnamApplicationOnce(input, {
      ...options,
      browserChannel,
      portalAttempt: attempt,
      tracePath: suffixArtifactPath(options.tracePath, attempt),
      finalScreenshotPath: suffixArtifactPath(options.finalScreenshotPath, attempt),
    });
    lastResult = result;
    options.executionContext?.assertOwned();
    if (!isRetryableVietnamResult(result)) return result;
    if (attempt >= channels.length) {
      return finalizeVietnamResultAfterRetries(result, attempt);
    }

    options.executionContext?.assertOwned();
    await options.onProgress?.(`portal_retry:${attempt + 1}`);
    await sleep(
      computeVietnamPortalRetryDelayMs({
        completedAttempts: attempt,
        baseDelayMs: retryBackoffMs,
        maxDelayMs: retryMaxBackoffMs,
      }),
      options.executionContext?.signal,
    );
    options.executionContext?.assertOwned();
  }

  return lastResult ?? {
    status: "failed",
    runId: options.runId,
    failedStep: "browser_launching",
    error: { message: "No Vietnam browser attempts were configured." },
    url: options.officialBaseUrl ?? VN_LANDING_URL,
  };
}

async function fillVietnamApplicationOnce(
  input: FillVietnamInput,
  options: FillVietnamOptions = {},
): Promise<FillVietnamResult> {
  const runId = options.runId;
  const headless = options.headless ?? true;
  const stepTimeoutMs = options.stepTimeoutMs ?? 60_000;
  const officialBaseUrl = options.officialBaseUrl ?? VN_LANDING_URL;
  const officialFallbackBaseUrl = options.officialFallbackBaseUrl ?? VN_FALLBACK_LANDING_URL;
  let page: Page | null = null;
  let browser: Browser | null = null;
  let context: BrowserContext | null = null;
  let traceStarted = false;
  let keepBrowserOpenForHumanPayment = false;
  let browserbaseSessionId: string | null = null;
  let sessionCreatedAtMs = 0;
  let handedOffToApplicant = false;
  const consoleErrors: string[] = [];
  const failedRequests: string[] = [];
  const fieldFallbacks: VnFieldFallbackRecord[] = [];
  const captchaSolves: VietnamCaptchaSolveOutcome[] = [];
  let validationErrors: VietnamPortalValidationError[] = [];
  let proxiedPublicRequestCount = 0;
  const publicProxyFailures: string[] = [];
  let mainRequestFailed = false;
  let lastSnapshot: VietnamPortalSnapshot | undefined;
  let reviewBlockers: VietnamReviewBlockerDiagnostics | undefined;
  let fixedCardPromise: Promise<VietnamFixedCard | null> | null = null;
  const abortListener = (): void => {
    void context?.close().catch(() => undefined);
    void browser?.close().catch(() => undefined);
  };
  options.executionContext?.signal.addEventListener("abort", abortListener, { once: true });

  // Progress watchdog: the queue heartbeat only proves this process is alive,
  // not that the official page is moving. On 2026-11-21 a dead CDP link froze
  // a run at an upload for 40+ minutes while the heartbeat kept its lease.
  const stallTimeoutMs = options.stallTimeoutMs ?? getVietnamRunStallTimeoutMs();
  let lastProgressAt = Date.now();
  let stalledMessage: string | null = null;
  const markProgress = (): void => {
    lastProgressAt = Date.now();
  };
  const stallTimer = stallTimeoutMs > 0
    ? setInterval(() => {
        if (stalledMessage || handedOffToApplicant) return;
        if (Date.now() - lastProgressAt < stallTimeoutMs) return;
        stalledMessage =
          `Vietnam run made no progress for ${Math.round(stallTimeoutMs / 1000)}s ` +
          "(stall timeout); closed the remote browser so the job can be retried";
        console.warn(`[vn] Run ${options.runId ?? "(unknown)"} ${stalledMessage}`);
        abortListener();
      }, Math.min(15_000, stallTimeoutMs))
    : undefined;
  stallTimer?.unref?.();
  const stalledResult = (): FillVietnamResult => ({
    status: "failed",
    runId: options.runId,
    failedStep: "stalled",
    error: { message: stalledMessage ?? "Vietnam run stalled (timeout)", code: "vietnam_run_stalled" },
    url: VN_LANDING_URL,
    diagnostics: diagnostics(),
  });

  const diagnostics = (): VietnamDiagnostics => ({
    consoleErrors: consoleErrors.slice(-20),
    failedRequests: failedRequests.slice(-30),
    fieldFallbacks: fieldFallbacks.slice(),
    captchaSolves: captchaSolves.slice(),
    validationErrors: validationErrors.slice(),
    lastSnapshot,
    ...(options.tracePath ? { tracePath: options.tracePath } : {}),
    ...(options.finalScreenshotPath ? { finalScreenshotPath: options.finalScreenshotPath } : {}),
    browserChannel: options.browserChannel ?? "bundled",
    portalAttempt: options.portalAttempt ?? 1,
    proxiedPublicRequestCount,
    publicProxyFailures: publicProxyFailures.slice(-10),
    reviewBlockers,
  });
  const emitProgress = async (stage: VietnamProgressStage): Promise<void> => {
    markProgress();
    await options.onProgress?.(stage);
  };
  const resolveFixedCard = async (): Promise<VietnamFixedCard | null> => {
    if (!options.allowFixedCardPayment) return null;
    fixedCardPromise ??= options.fixedCard
      ? Promise.resolve(options.fixedCard)
      : options.takeFixedCard
        ? options.takeFixedCard()
        : Promise.resolve(loadVietnamFixedCardFromEnv());
    return fixedCardPromise;
  };
  const verifyVisibleOfficialFee = async (): Promise<string | null> => {
    const bodyText = await page?.locator("body").innerText({ timeout: 5_000 }).catch(() => "") ?? "";
    const verification = verifyVietnamOfficialFeeText({
      bodyText,
      expectedAmountCents: options.expectedPaymentAmountCents,
      expectedCurrency: options.expectedPaymentCurrency,
    });
    return verification.verified ? null : verification.reason;
  };

  try {
    await emitProgress("browser_launching");
    if (options.applicantHandoff) {
      // The applicant later opens this exact session, so it must outlive the
      // worker's CDP connection and cover fill + applicant window + grace.
      sessionCreatedAtMs = Date.now();
      const cloud = await connectBrowserbaseCloudBrowser({
        prefix: "VN",
        keepAlive: true,
        timeoutSeconds: OFFICIAL_HANDOFF_SESSION_TIMEOUT_SECONDS,
      });
      browserbaseSessionId = cloud.sessionId;
      browser = cloud.browser;
      context = cloud.context;
      page = cloud.page;
    } else if (browserbaseEnabled("VN")) {
      const cloud = await connectBrowserbaseCloudBrowser({ prefix: "VN" });
      browser = cloud.browser;
      context = cloud.context;
      page = cloud.page;
    } else {
      browser = await chromium.launch({
        headless,
        ...(options.browserChannel ? { channel: options.browserChannel } : {}),
      });
      context = await browser.newContext({
        acceptDownloads: false,
        // The official captcha API currently serves a certificate chain that
        // container Chromium cannot validate, even though the main e-Visa SPA
        // is valid. Keep this opt-in and scoped to the Vietnam context so Fly
        // can load the official captcha image instead of leaving a broken img.
        ignoreHTTPSErrors: process.env.VN_IGNORE_HTTPS_ERRORS === "true",
      });
      page = await context.newPage();
    }
    options.executionContext?.assertOwned();
    if (process.env.VN_PUBLIC_API_PROXY_ENABLED !== "false") {
      await installVietnamPublicApiProxy(context, {
        onSuccess: () => {
          proxiedPublicRequestCount++;
        },
        onFailure: (url, reason) => {
          publicProxyFailures.push(`${url} - ${reason}`);
        },
      });
    }
    await emitProgress("browser_ready");
    page.on("console", (message) => {
      if (message.type() === "error") {
        consoleErrors.push(message.text());
      }
    });
    page.on("requestfailed", (request) => {
      const failureText = request.failure()?.errorText ?? "request failed";
      failedRequests.push(`${request.method()} ${request.url()} - ${failureText}`);
      if (request.isNavigationRequest()) {
        mainRequestFailed = true;
      }
    });
    if (options.tracePath) {
      fs.mkdirSync(path.dirname(options.tracePath), { recursive: true });
      await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
      traceStarted = true;
      await emitProgress("trace_started");
    }

    // ── Landing → reliable official checkpoint ────────────────────────
    const bootstrap = await reachVietnamFormCheckpoint(page, {
      officialBaseUrl,
      officialFallbackBaseUrl,
      stepTimeoutMs,
      failedRequestCount: () => failedRequests.length,
      mainRequestFailed: () => mainRequestFailed,
      setMainRequestFailed: (value) => {
        mainRequestFailed = value;
      },
      onSnapshot: (snapshot) => {
        lastSnapshot = snapshot;
      },
      onStage: emitProgress,
      onCaptchaSolved: (outcome) => {
        captchaSolves.push(outcome);
      },
      executionContext: options.executionContext,
    });

    if (bootstrap.kind === "action_required") {
      return {
        status: "action_required",
        runId,
        actionType: bootstrap.actionType,
        checkpoint: bootstrap.checkpoint,
        instruction: bootstrap.instruction,
        url: page.url(),
        diagnostics: diagnostics(),
      };
    }

    if (bootstrap.kind === "failed") {
      return {
        status: "failed",
        runId,
        failedStep: bootstrap.checkpoint,
        error: {
          code: bootstrap.errorCode,
          message: bootstrap.reason,
          consoleErrors: diagnostics().consoleErrors,
          failedRequests: diagnostics().failedRequests,
        },
        url: page.url(),
        checkpoint: bootstrap.checkpoint,
        diagnostics: diagnostics(),
      };
    }

    if (options.stopAtFirstCheckpoint) {
      return {
        status: "scaffolded_pending_walk",
        runId,
        reason: `Official Vietnam e-Visa checkpoint reached: ${bootstrap.checkpoint}. Smoke stopped before filling applicant data.`,
        checkpoint: bootstrap.checkpoint,
        url: page.url(),
        diagnostics: diagnostics(),
      };
    }

    // ── Fill every mapped field that we have an answer for ─────────────
    await emitProgress("application_form_visible");
    await emitProgress("filling_fields");
    const pageFill = await fillVietnamOfficialApplicationPage(page, input.answers, {
      onFieldSettled: markProgress,
    });
    const { filled, skipped } = pageFill;
    validationErrors.push(...pageFill.validationErrors);

    if (stalledMessage) return stalledResult();
    if (validationErrors.length > 0 && validationErrors.every(isVietnamSlowSessionValidationError)) {
      // Every failure was the remote browser being slow or unresponsive, not
      // the portal rejecting a value: return a retryable failure so the
      // runner retries in a fresh browser session instead of stopping the job.
      return {
        status: "failed",
        runId,
        failedStep: "filling_fields",
        error: {
          message: `Vietnam form fill hit a timeout on a slow remote session: ${validationErrors
            .map((error) => error.label || error.domId || "field")
            .join(", ")}`,
          code: "vietnam_slow_session",
        },
        url: page.url(),
        diagnostics: diagnostics(),
      };
    }

    if (validationErrors.length > 0) {
      const documentUploadFailed = validationErrors.some(
        (error) => VN_FIELD_MAPPINGS[error.label]?.type === "upload",
      );
      return {
        status: "scaffolded_pending_walk",
        runId,
        errorCode: documentUploadFailed ? "document_upload_failed" : "form_validation_failed",
        reason: `Official Vietnam e-Visa portal fill blocked submission: ${validationErrors
          .map((error) => `${error.label || error.domId || "field"}: ${error.message}`)
          .join("; ")}`,
        checkpoint: "application_form_visible",
        url: page.url(),
        diagnostics: diagnostics(),
      };
    }

    // ── Stop-at-pay sentinel + capture registration code ──────────────
    // Click the form's primary "Save" / "Next" button to advance to the
    // pre-pay review screen. Never click anything matching VN_STOP_BUTTON_PATTERNS.
    await emitProgress("advancing_to_review");
    const reviewAdvance = await advanceVietnamToReview(page, stepTimeoutMs, options.executionContext);
    reviewBlockers = reviewAdvance.blockers;
    lastSnapshot = await readVietnamPortalSnapshot(page, failedRequests.length, mainRequestFailed);
    let reviewState = classifyVietnamPortalSnapshot(lastSnapshot);
    if (options.applicantHandoff && reviewAdvance.advanced && !isVietnamApplicantHandoffState(reviewState)) {
      // After Next the SPA briefly unmounts the form while the review route
      // loads its assets; that shell classifies as apply_now_visible. Wait for
      // the real review checkpoint instead of judging the shell (2026-12-02
      // production run failed as registration_code_not_found on the shell).
      const settleDeadline = Date.now() + VIETNAM_REVIEW_SETTLE_TIMEOUT_MS;
      while (Date.now() < settleDeadline && !isVietnamApplicantHandoffState(reviewState)) {
        options.executionContext?.assertOwned();
        await page.waitForTimeout(1_000);
        lastSnapshot = await readVietnamPortalSnapshot(page, failedRequests.length, mainRequestFailed);
        reviewState = classifyVietnamPortalSnapshot(lastSnapshot);
      }
    }
    if (options.applicantHandoff && isVietnamApplicantHandoffState(reviewState)) {
      // The review CAPTCHA + Next is the official submit. Leave it, and every
      // later payment step, to the applicant in this same session.
      options.executionContext?.assertOwned();
      const expiresAt = officialHandoffExpiresAt(sessionCreatedAtMs);
      const unavailable = (message: string): FillVietnamResult => ({
        status: "failed",
        runId,
        failedStep: reviewState,
        error: { code: "official_applicant_handoff_unavailable", message },
        url: page?.url() ?? VN_LANDING_URL,
        checkpoint: reviewState,
        diagnostics: diagnostics(),
      });
      if (!browserbaseSessionId) {
        return unavailable("The Vietnam applicant handoff needs a Browserbase session.");
      }
      if (expiresAt.getTime() - Date.now() < OFFICIAL_HANDOFF_MIN_WINDOW_SECONDS * 1_000) {
        return unavailable("Filling took too long to leave the applicant enough time on the official site.");
      }
      let liveViewUrl: string;
      try {
        liveViewUrl = await getBrowserbaseLiveViewUrl(browserbaseSessionId);
      } catch (error) {
        return unavailable(
          `Browserbase live view was unavailable: ${error instanceof Error ? error.message : String(error)}`.slice(0, 180),
        );
      }
      await emitProgress("applicant_handoff_ready");
      handedOffToApplicant = true;
      return {
        status: "awaiting_applicant_official_submit",
        runId,
        checkpoint: reviewState,
        url: page.url(),
        applicantHandoff: {
          sessionId: browserbaseSessionId,
          liveViewUrl,
          expiresAt: expiresAt.toISOString(),
          readyAt: reviewState === "payment_page_visible" || reviewState === "registration_code_visible"
            ? "official_payment_pending"
            : "official_final_review",
        },
        fieldsFilled: filled,
        fieldsSkipped: skipped,
        diagnostics: diagnostics(),
      };
    }
    let stateAfterCaptcha = reviewState;
    let lastReviewCaptchaReason = "The official portal rejected the automatic CAPTCHA answer.";
    if (stateAfterCaptcha === "captcha_visible" && !options.applicantHandoff) {
      const maxReviewCaptchaAttempts = readPositiveInt(
        process.env.VN_REVIEW_CAPTCHA_MAX_ATTEMPTS,
        DEFAULT_VIETNAM_CAPTCHA_ATTEMPTS,
      );
      const reviewCaptchaDeadline =
        Date.now() + readPositiveInt(
          process.env.VN_CAPTCHA_TOTAL_BUDGET_MS,
          DEFAULT_VIETNAM_CAPTCHA_TOTAL_BUDGET_MS,
        );
      for (
        let attempt = 1;
        attempt <= maxReviewCaptchaAttempts &&
          stateAfterCaptcha === "captcha_visible" &&
          Date.now() < reviewCaptchaDeadline;
        attempt++
      ) {
        const postSolveReserveMs = 30_000;
        if (reviewCaptchaDeadline - Date.now() <= postSolveReserveMs) {
          lastReviewCaptchaReason =
            "The Vietnam CAPTCHA solve budget ended with its verification reserve intact.";
          break;
        }
        console.log(`[vn] Review CAPTCHA attempt ${attempt}/${maxReviewCaptchaAttempts}.`);
        if (attempt > 1) {
          const refreshBudgetMs = remainingVietnamCaptchaBudgetMs(
            reviewCaptchaDeadline,
            Math.min(stepTimeoutMs, 18_000),
          );
          const refreshed = await withTimeout(
            refreshVietnamCaptchaChallenge(page, Math.min(refreshBudgetMs, 15_000)),
            refreshBudgetMs,
            false,
          );
          console.log(
            `[vn] Review CAPTCHA refresh before attempt ${attempt}: ${refreshed ? "confirmed" : "not_observed"}.`,
          );
          if (!refreshed) {
            lastReviewCaptchaReason =
              "The official CAPTCHA refresh could not be confirmed; VIZA did not resubmit the stale challenge.";
            break;
          }
          if (Date.now() >= reviewCaptchaDeadline) break;
          await page.waitForTimeout(1_000);
        }
        await emitProgress("captcha_solving");
        const captchaOutcome = await solveVietnamReviewCaptchaWithRetry(
          page,
          Math.max(
            1_000,
            Math.min(
              Math.max(stepTimeoutMs, DEFAULT_VIETNAM_CAPTCHA_TIMEOUT_MS),
              reviewCaptchaDeadline - Date.now() - postSolveReserveMs,
            ),
          ),
        );
        captchaSolves.push(captchaOutcome);
        logVietnamCaptchaOutcome("Review", attempt, captchaOutcome);
        if (!captchaOutcome.solved) {
          lastReviewCaptchaReason = captchaOutcome.reason ?? "unknown CAPTCHA error";
          if (Date.now() >= reviewCaptchaDeadline) break;
          const recoverySnapshot = await withTimeout(
            readVietnamPortalSnapshot(
              page,
              failedRequests.length,
              mainRequestFailed,
            ).catch(() => null),
            remainingVietnamCaptchaBudgetMs(reviewCaptchaDeadline, 8_000),
            null,
          );
          if (recoverySnapshot) {
            lastSnapshot = recoverySnapshot;
            stateAfterCaptcha = classifyVietnamPortalSnapshot(recoverySnapshot);
            if (stateAfterCaptcha !== "captcha_visible") {
              break;
            }
          }
          if (!isVietnamCaptchaFailureRetryable(captchaOutcome.reason)) break;
          continue;
        }
        await emitProgress("captcha_submitted");
        options.executionContext?.assertOwned();
        const captchaSubmitted = await withTimeout(
          submitVietnamCaptchaAnswer(
            page,
            remainingVietnamCaptchaBudgetMs(reviewCaptchaDeadline, Math.min(stepTimeoutMs, 10_000)),
          ),
          remainingVietnamCaptchaBudgetMs(reviewCaptchaDeadline, Math.min(stepTimeoutMs, 55_000)),
          false,
        );
        const postCaptchaInstruction = captchaSubmitted
          ? await withTimeout(
              acknowledgeVietnamPostCaptchaInstructionModal(page),
              remainingVietnamCaptchaBudgetMs(reviewCaptchaDeadline, Math.max(stepTimeoutMs, 45_000)),
              "not_visible" as const,
            )
          : "not_visible";
        if (postCaptchaInstruction === "acknowledged") {
          console.log("[vn] Acknowledged the official post-CAPTCHA declaration instructions.");
          await page.waitForTimeout(1_000);
        } else if (postCaptchaInstruction === "failed") {
          lastReviewCaptchaReason =
            "The official CAPTCHA was accepted, but its declaration instructions could not be acknowledged safely.";
        }
        const codeAfterCaptcha = await withTimeout(
          captureRegistrationCode(page),
          remainingVietnamCaptchaBudgetMs(reviewCaptchaDeadline, 8_000),
          null,
        );
        if (codeAfterCaptcha) {
          console.log(`[vn] Run ${runId} captured registration code after review CAPTCHA.`);
          const confirmed = await withTimeout(
            confirmDeclarationCompletedNotice(page, stepTimeoutMs, options.executionContext),
            Math.min(stepTimeoutMs, 30_000),
            false,
          );
          if (confirmed) {
            await page.waitForTimeout(1_000);
          }
        } else {
          const confirmed = await withTimeout(
            confirmDeclarationCompletedNotice(page, stepTimeoutMs, options.executionContext),
            Math.min(stepTimeoutMs, 10_000),
            false,
          );
          if (confirmed) {
            await page.waitForTimeout(1_000);
          }
        }
        lastSnapshot = await readVietnamPortalSnapshot(page, failedRequests.length, mainRequestFailed);
        stateAfterCaptcha = classifyVietnamPortalSnapshot(lastSnapshot);
        if (
          captchaSubmitted &&
          postCaptchaInstruction !== "failed" &&
          stateAfterCaptcha === "captcha_visible"
        ) {
          lastReviewCaptchaReason = "The official portal rejected the automatic CAPTCHA answer.";
          await reportRejectedVietnamCaptcha(captchaOutcome);
        } else if (postCaptchaInstruction === "failed") {
          break;
        } else if (!captchaSubmitted && stateAfterCaptcha === "captcha_visible") {
          lastReviewCaptchaReason = "VIZA could not activate the official CAPTCHA verification control.";
        } else if (
          captchaSubmitted &&
          !["portal_error", "network_blocked", "layout_changed", "white_screen"].includes(stateAfterCaptcha)
        ) {
          await reportAcceptedVietnamCaptcha(captchaOutcome);
        }
      }
      if (stateAfterCaptcha === "captcha_visible" && Date.now() >= reviewCaptchaDeadline) {
        lastReviewCaptchaReason = `${lastReviewCaptchaReason} Total CAPTCHA time budget was exhausted.`;
      }
    }
    let registrationCode = await withTimeout(captureRegistrationCode(page), 15_000, null);
    if (registrationCode) {
      const confirmed = await withTimeout(
        confirmDeclarationCompletedNotice(page, stepTimeoutMs, options.executionContext),
        Math.min(stepTimeoutMs, 30_000),
        false,
      );
      if (confirmed) {
        lastSnapshot = await readVietnamPortalSnapshot(page, failedRequests.length, mainRequestFailed);
        stateAfterCaptcha = classifyVietnamPortalSnapshot(lastSnapshot);
      }
    }
    if (
      registrationCode &&
      options.allowFixedCardPayment &&
      stateAfterCaptcha !== "payment_page_visible"
    ) {
      stateAfterCaptcha = await continueVietnamSameSessionToPayment(
        page,
        stepTimeoutMs,
        options.executionContext?.assertOwned,
      );
    }
    if (stateAfterCaptcha === "captcha_visible" && !registrationCode) {
      return {
        status: "failed",
        runId,
        failedStep: "captcha_visible",
        error: {
          code: "captcha_automatic_failed",
          message: `Automatic Vietnam CAPTCHA processing exhausted its retry budget: ${lastReviewCaptchaReason}`,
        },
        checkpoint: "captcha_visible",
        url: page.url(),
        diagnostics: diagnostics(),
      };
    }
    if (stateAfterCaptcha === "application_form_visible") {
      validationErrors = await readVietnamValidationErrors(page);
      if (validationErrors.length > 0) {
        return {
          status: "scaffolded_pending_walk",
          runId,
          errorCode: "form_validation_failed",
          reason: `Official Vietnam e-Visa portal validation blocked submission: ${validationErrors
            .map((error) => `${error.label || error.domId || "field"}: ${error.message}`)
            .join("; ")}`,
          checkpoint: stateAfterCaptcha,
          url: page.url(),
          diagnostics: diagnostics(),
        };
      }
      if (!reviewAdvance.advanced) {
        const reviewErrorCode = reviewAdvance.failureReason === "disabled"
          ? "review_action_disabled"
          : reviewAdvance.failureReason === "not_found"
            ? "review_action_not_found"
            : "review_transition_failed";
        return {
          status: "scaffolded_pending_walk",
          runId,
          errorCode: reviewErrorCode,
          reason:
            reviewAdvance.failureReason === "disabled"
              ? "Official Vietnam e-Visa review action remained disabled after all required fields and document uploads were checked."
              : reviewAdvance.failureReason === "not_found"
                ? "Official Vietnam e-Visa review action was not present after form filling."
                : `Official Vietnam e-Visa portal did not advance after VIZA clicked the ${reviewAdvance.clickedLabel ?? "review"} action. ` +
                  "The application remains saved, and VIZA stopped without repeating the action to avoid a duplicate official submission.",
          checkpoint: stateAfterCaptcha,
          url: page.url(),
          diagnostics: diagnostics(),
        };
      }
    }
    if (stateAfterCaptcha === "upload_passport_visible" || stateAfterCaptcha === "upload_portrait_visible") {
      return {
        status: "action_required",
        runId,
        actionType: "upload_required",
        checkpoint: stateAfterCaptcha,
        instruction:
          "The official Vietnam e-Visa portal is asking for a passport or portrait upload. Upload the required file manually on the official page, then continue from VIZA.",
        url: page.url(),
        diagnostics: diagnostics(),
      };
    }
    if (stateAfterCaptcha === "payment_page_visible") {
      await emitProgress("payment_required");
      const feeVerificationFailure = await verifyVisibleOfficialFee();
      if (feeVerificationFailure) {
        return {
          status: "action_required",
          runId,
          actionType: "official_fee_payment_review_required",
          checkpoint: "payment_page_visible",
          instruction:
            `VIZA paused before acquiring a payment card because the visible official fee could not be verified (${feeVerificationFailure}). Staff review is required; do not pay the portal directly.`,
          url: page.url(),
          registrationCode: registrationCode ?? null,
          diagnostics: diagnostics(),
        };
      }
      const fixedCard = await resolveFixedCard();
      if (fixedCard) {
        options.executionContext?.assertOwned();
        await emitProgress("payment_handoff");
        const payment = await payVietnamPortalWithFixedCard({
          page,
          card: fixedCard,
          executionContext: options.executionContext,
          contactEmail: input.answers.email_address ?? input.answers.email ?? null,
          onBankAuthenticationRequired: () => emitProgress("bank_authentication_waiting"),
        });
        if (payment.status === "paid" && payment.receiptReference) {
          return {
            status: "submitted_paid",
            runId,
            registrationCode: registrationCode ?? null,
            submittedAtIso: new Date().toISOString(),
            paymentReceiptReference: payment.receiptReference,
            redactedCard: payment.redactedCard ?? redactVietnamFixedCard(fixedCard),
            fieldsFilled: filled,
            fieldsSkipped: skipped,
            fieldFallbacks,
          };
        }
        keepBrowserOpenForHumanPayment = !headless && payment.status === "needs_human";
        return {
          status: "action_required",
          runId,
          actionType: "payment_required",
          checkpoint: "payment_page_visible",
          instruction:
            `VIZA could not confirm the managed Vietnam official-fee payment: ${payment.reason ?? payment.status}. Staff review is required; do not pay the portal directly.`,
          url: page.url(),
          registrationCode: registrationCode ?? null,
          diagnostics: diagnostics(),
        };
      }
      if (!options.allowFixedCardPayment) {
        return {
          status: "action_required",
          runId,
          actionType: "payment_required",
          checkpoint: "payment_page_visible",
          instruction:
            "VIZA paused because this application has no executable managed official-fee intent and allocation. Staff review is required; do not pay the portal directly.",
          url: page.url(),
          registrationCode: registrationCode ?? null,
          diagnostics: diagnostics(),
        };
      }
      return {
        status: "action_required",
        runId,
        actionType: "payment_required",
        checkpoint: "payment_page_visible",
        instruction:
          "VIZA could not acquire a managed payment card for the verified official fee. Staff review is required; do not pay the portal directly.",
        url: page.url(),
        registrationCode: registrationCode ?? null,
        diagnostics: diagnostics(),
      };
    }
    if (stateAfterCaptcha === "final_submit_visible") {
      return {
        status: "action_required",
        runId,
        actionType: "final_submit_required",
        checkpoint: "final_submit_visible",
        instruction:
          "The official Vietnam e-Visa portal is at final confirmation. VIZA paused the automated run for staff review and will not ask the applicant to submit or pay directly.",
        url: page.url(),
        diagnostics: diagnostics(),
      };
    }

    registrationCode = registrationCode ?? await withTimeout(captureRegistrationCode(page), 15_000, null);
    if (!registrationCode) {
      return {
        status: "scaffolded_pending_walk",
        runId,
        errorCode: "registration_code_not_found",
        reason:
          "Form filled but registration code element not found on review screen — " +
          "selector tweak required (see VN_REGISTRATION_CODE_SELECTOR).",
        checkpoint: stateAfterCaptcha,
        url: page.url(),
        diagnostics: diagnostics(),
      };
    }

    const finalSnapshot = await readVietnamPortalSnapshot(page).catch(() => null);
    const finalState = finalSnapshot ? classifyVietnamPortalSnapshot(finalSnapshot) : stateAfterCaptcha;
    if (finalState === "payment_page_visible") {
      await emitProgress("payment_required");
      const feeVerificationFailure = await verifyVisibleOfficialFee();
      if (feeVerificationFailure) {
        return {
          status: "action_required",
          runId,
          actionType: "official_fee_payment_review_required",
          checkpoint: "payment_page_visible",
          instruction:
            `VIZA paused before acquiring a payment card because the visible official fee could not be verified (${feeVerificationFailure}). Staff review is required; do not pay the portal directly.`,
          url: page.url(),
          registrationCode,
          diagnostics: diagnostics(),
        };
      }
      const fixedCard = await resolveFixedCard();
      if (fixedCard) {
        options.executionContext?.assertOwned();
        await emitProgress("payment_handoff");
        const payment = await payVietnamPortalWithFixedCard({
          page,
          card: fixedCard,
          executionContext: options.executionContext,
          contactEmail: input.answers.email_address ?? input.answers.email ?? null,
          onBankAuthenticationRequired: () => emitProgress("bank_authentication_waiting"),
        });
        if (payment.status === "paid" && payment.receiptReference) {
          return {
            status: "submitted_paid",
            runId,
            registrationCode,
            submittedAtIso: new Date().toISOString(),
            paymentReceiptReference: payment.receiptReference,
            redactedCard: payment.redactedCard ?? redactVietnamFixedCard(fixedCard),
            fieldsFilled: filled,
            fieldsSkipped: skipped,
            fieldFallbacks,
          };
        }
        keepBrowserOpenForHumanPayment = !headless && payment.status === "needs_human";
        return {
          status: "action_required",
          runId,
          actionType: "payment_required",
          checkpoint: "payment_page_visible",
          instruction:
            `VIZA could not confirm the managed Vietnam official-fee payment: ${payment.reason ?? payment.status}. Staff review is required; do not pay the portal directly.`,
          url: page.url(),
          registrationCode: registrationCode ?? null,
          diagnostics: diagnostics(),
        };
      }
    }

    return {
      status: "submitted_pending_pay",
      runId,
      registrationCode,
      submittedAtIso: new Date().toISOString(),
      fieldsFilled: filled,
      fieldsSkipped: skipped,
      fieldFallbacks,
    };
  } catch (err) {
    // Applicant cancellation (raised from onProgress) must stop the whole run,
    // not become a retryable portal failure.
    if (err instanceof Error && err.name === "ApplicantCancelledError") throw err;
    if (stalledMessage) return stalledResult();
    const isAbortError = err instanceof Error && err.name === "AbortError";
    if (isRunnerOwnershipLoss(err) || isAbortError || options.executionContext?.signal.aborted) {
      const abortReason = options.executionContext?.signal.reason;
      throw abortReason instanceof Error ? abortReason : err;
    }
    return {
      status: "failed",
      runId,
      failedStep: page?.url() ?? "bootstrap",
      error: serializeError(err),
      url: page?.url() ?? VN_LANDING_URL,
      diagnostics: diagnostics(),
    };
  } finally {
    if (stallTimer) clearInterval(stallTimer);
    options.executionContext?.signal.removeEventListener("abort", abortListener);
    if (options.finalScreenshotPath && page && !stalledMessage) {
      try {
        fs.mkdirSync(path.dirname(options.finalScreenshotPath), { recursive: true });
        await page.screenshot({ path: options.finalScreenshotPath, fullPage: true });
      } catch {
        /* best-effort diagnostics */
      }
    }
    if (traceStarted && context && options.tracePath) {
      try {
        await context.tracing.stop({ path: options.tracePath });
      } catch {
        /* best-effort diagnostics */
      }
    }
    if (handedOffToApplicant) {
      // Only disconnect this worker's CDP client. Closing the context would
      // close the applicant's official page inside the keepAlive session.
      try {
        if (browser) await browser.close();
      } catch {
        /* best-effort */
      }
    } else if (keepBrowserOpenForHumanPayment) {
      console.warn(
        `[vn] Run ${runId ?? "(unknown)"} left the official payment browser open for 3DS/OTP/bank-app confirmation.`,
      );
    } else {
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
    }
    // A keepAlive session survives the CDP disconnect; release it unless the
    // applicant now owns it.
    if (browserbaseSessionId && !handedOffToApplicant) {
      await releaseBrowserbaseCloudSession(browserbaseSessionId);
    }
  }
}

/**
 * Official checkpoints at which the Vietnam run hands the session to the
 * applicant: the review CAPTCHA / final confirmation (nothing submitted yet),
 * or, if the portal skipped the CAPTCHA, the registration-code / payment page.
 */
/** How long a handoff run waits for the review checkpoint after Next before giving up. */
export const VIETNAM_REVIEW_SETTLE_TIMEOUT_MS = 60_000;

export function isVietnamApplicantHandoffState(state: VietnamPortalStateId): boolean {
  return (
    state === "captcha_visible" ||
    state === "final_submit_visible" ||
    state === "registration_code_visible" ||
    state === "payment_page_visible"
  );
}

type VietnamBootstrapResult =
  | { kind: "ready"; checkpoint: VietnamPortalStateId }
  | {
      kind: "action_required";
      actionType:
        | "note_modal_required"
        | "captcha_required"
        | "upload_required"
        | "payment_required"
        | "final_submit_required"
        | "layout_changed"
        | "official_portal_error"
        | "needs_manual_verification";
      checkpoint: VietnamPortalStateId;
      instruction: string;
    }
  | {
      kind: "failed";
      checkpoint: VietnamPortalStateId;
      errorCode: string;
      reason: string;
    };

interface VietnamBootstrapOptions {
  officialBaseUrl: string;
  officialFallbackBaseUrl: string;
  stepTimeoutMs: number;
  failedRequestCount: () => number;
  mainRequestFailed: () => boolean;
  setMainRequestFailed: (value: boolean) => void;
  onSnapshot: (snapshot: VietnamPortalSnapshot) => void;
  onStage: (stage: VietnamProgressStage) => void | Promise<void>;
  onCaptchaSolved: (outcome: VietnamCaptchaSolveOutcome) => void;
  executionContext?: RunnerExecutionContext;
}

async function reachVietnamFormCheckpoint(
  page: Page,
  options: VietnamBootstrapOptions,
): Promise<VietnamBootstrapResult> {
  const bases = Array.from(new Set([options.officialBaseUrl, options.officialFallbackBaseUrl].filter(Boolean)));
  let lastState: VietnamPortalStateId = "layout_changed";
  let attemptedFallback = false;
  let attemptedFormReload = false;
  let attemptedFormFallback = false;

  const readState = async (): Promise<VietnamPortalStateId> => {
    const snapshot = await readVietnamPortalSnapshot(
      page,
      options.failedRequestCount(),
      options.mainRequestFailed(),
    );
    options.onSnapshot(snapshot);
    const state = classifyVietnamPortalSnapshot(snapshot);
    lastState = state;
    return state;
  };

  const openBase = async (baseUrl: string): Promise<VietnamPortalStateId> => {
    await options.onStage("opening_landing");
    options.setMainRequestFailed(false);
    await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: options.stepTimeoutMs }).catch(() => undefined);
    const checkpoint = await waitForVietnamPortalCheckpoint(page, "any", {
      timeoutMs: Math.min(options.stepTimeoutMs, 30_000),
      failedRequestCount: options.failedRequestCount,
      mainRequestFailed: options.mainRequestFailed,
      onSnapshot: options.onSnapshot,
    });
    lastState = checkpoint.state;
    await options.onStage(`official_checkpoint:${checkpoint.state}`);
    return checkpoint.state;
  };

  let state = await openBase(bases[0] ?? VN_LANDING_URL);
  if (state === "white_screen" || state === "network_blocked") {
    options.setMainRequestFailed(false);
    await page.reload({ waitUntil: "domcontentloaded", timeout: Math.min(options.stepTimeoutMs, 45_000) }).catch(() => undefined);
    state = await readState();
  }
  if (shouldTryVietnamFallbackLanding(state) && bases.length > 1) {
    attemptedFallback = true;
    state = await openBase(bases[1]);
  }

  for (let step = 0; step < 8; step++) {
    if (state === "application_form_visible") {
      return { kind: "ready", checkpoint: state };
    }

    if (
      !attemptedFormReload &&
      page.url().includes(FORM_ROUTE_FRAGMENT) &&
      (state === "apply_now_visible" || state === "landing_page_loaded" || state === "layout_changed")
    ) {
      attemptedFormReload = true;
      await page.reload({ waitUntil: "domcontentloaded", timeout: Math.min(options.stepTimeoutMs, 45_000) }).catch(() => undefined);
      const checkpoint = await waitForVietnamPortalCheckpoint(
        page,
        [
          "form_ready",
          "note_modal_required",
          "captcha_required",
          "upload_required",
          "payment_required",
          "final_submit_required",
          "official_portal_error",
          "layout_changed",
        ],
        {
          timeoutMs: Math.min(options.stepTimeoutMs, 45_000),
          failedRequestCount: options.failedRequestCount,
          mainRequestFailed: options.mainRequestFailed,
          onSnapshot: options.onSnapshot,
        },
      );
      state = checkpoint.state;
      await options.onStage(`official_checkpoint:${state}`);
      continue;
    }

    if (
      !attemptedFormFallback &&
      bases.length > 1 &&
      page.url().includes(FORM_ROUTE_FRAGMENT) &&
      (state === "apply_now_visible" || state === "landing_page_loaded" || state === "layout_changed")
    ) {
      attemptedFormFallback = true;
      const fallbackFormUrl = new URL(FORM_ROUTE_FRAGMENT, bases[1]).toString();
      state = await openBase(fallbackFormUrl);
      continue;
    }

    if (isAutoAcknowledgeableVietnamPortalState(state)) {
      await options.onStage("acknowledging_note");
      const acknowledged = await acknowledgeVietnamNoteModal(page);
      if (!acknowledged) {
        return {
          kind: "action_required",
          actionType: "note_modal_required",
          checkpoint: state,
          instruction:
            "The official Vietnam e-Visa page is showing a NOTE declaration dialog, but VIZA could not find a safe acknowledgement control.",
        };
      }
      const checkpoint = await waitForVietnamPortalCheckpoint(
        page,
        [
          "form_ready",
          "captcha_required",
          "upload_required",
          "payment_required",
          "final_submit_required",
          "official_portal_error",
          "layout_changed",
        ],
        {
          timeoutMs: Math.min(options.stepTimeoutMs, 30_000),
          failedRequestCount: options.failedRequestCount,
          mainRequestFailed: options.mainRequestFailed,
          onSnapshot: options.onSnapshot,
        },
      );
      state = checkpoint.state;
      await options.onStage(`official_checkpoint:${state}`);
      continue;
    }

    if (state === "captcha_visible") {
      const maxCaptchaAttempts = readPositiveInt(
        process.env.VN_CAPTCHA_MAX_ATTEMPTS,
        DEFAULT_VIETNAM_CAPTCHA_ATTEMPTS,
      );
      const captchaDeadline =
        Date.now() + readPositiveInt(
          process.env.VN_CAPTCHA_TOTAL_BUDGET_MS,
          DEFAULT_VIETNAM_CAPTCHA_TOTAL_BUDGET_MS,
        );
      let lastCaptchaReason = "The official portal rejected the automatic CAPTCHA answer.";
      for (
        let attempt = 1;
        attempt <= maxCaptchaAttempts && state === "captcha_visible" && Date.now() < captchaDeadline;
        attempt++
      ) {
        console.log(`[vn] Portal CAPTCHA attempt ${attempt}/${maxCaptchaAttempts}.`);
        if (attempt > 1) {
          const refreshBudgetMs = remainingVietnamCaptchaBudgetMs(
            captchaDeadline,
            Math.min(options.stepTimeoutMs, 12_000),
          );
          const refreshed = await withTimeout(
            refreshVietnamCaptchaChallenge(page, Math.min(refreshBudgetMs, 8_000)).catch(() => false),
            refreshBudgetMs,
            false,
          );
          console.log(
            `[vn] Portal CAPTCHA refresh before attempt ${attempt}: ${refreshed ? "confirmed" : "not_observed"}.`,
          );
          if (!refreshed) {
            lastCaptchaReason =
              "The official CAPTCHA refresh could not be confirmed; VIZA did not resubmit the stale challenge.";
            break;
          }
          if (Date.now() >= captchaDeadline) break;
          await page.waitForTimeout(750);
        }
        await options.onStage("captcha_solving");
        const outcome = await solveVietnamImageCaptcha(
          page,
          remainingVietnamCaptchaBudgetMs(
            captchaDeadline,
            Math.max(options.stepTimeoutMs, DEFAULT_VIETNAM_CAPTCHA_TIMEOUT_MS),
          ),
        );
        options.onCaptchaSolved(outcome);
        logVietnamCaptchaOutcome("Portal", attempt, outcome);
        if (!outcome.solved) {
          lastCaptchaReason = outcome.reason ?? "unknown CAPTCHA error";
          if (!isVietnamCaptchaFailureRetryable(outcome.reason)) break;
          continue;
        }

        await options.onStage("captcha_submitted");
        options.executionContext?.assertOwned();
        const submitted = await submitVietnamCaptchaAnswer(
          page,
          remainingVietnamCaptchaBudgetMs(captchaDeadline, Math.min(options.stepTimeoutMs, 10_000)),
        );
        const checkpoint = await waitForVietnamPortalCheckpoint(
          page,
          [
            "form_ready",
            "note_modal_required",
            "captcha_required",
            "upload_required",
            "payment_required",
            "final_submit_required",
            "official_portal_error",
            "layout_changed",
          ],
          {
            timeoutMs: remainingVietnamCaptchaBudgetMs(
              captchaDeadline,
              Math.min(options.stepTimeoutMs, 30_000),
            ),
            failedRequestCount: options.failedRequestCount,
            mainRequestFailed: options.mainRequestFailed,
            onSnapshot: options.onSnapshot,
          },
        );
        state = checkpoint.state;
        await options.onStage(`official_checkpoint:${state}`);
        if (state === "captcha_visible") {
          lastCaptchaReason = submitted
            ? "The official portal rejected the automatic CAPTCHA answer."
            : "VIZA could not activate the official CAPTCHA verification control.";
          await reportRejectedVietnamCaptcha(outcome);
        } else if (
          submitted &&
          !["portal_error", "network_blocked", "layout_changed", "white_screen"].includes(state)
        ) {
          await reportAcceptedVietnamCaptcha(outcome);
        }
      }

      if (state === "captcha_visible" && Date.now() >= captchaDeadline) {
        lastCaptchaReason = `${lastCaptchaReason} Total CAPTCHA time budget was exhausted.`;
      }

      if (state === "captcha_visible") {
        return {
          kind: "failed",
          checkpoint: state,
          errorCode: "captcha_automatic_failed",
          reason: `Automatic Vietnam CAPTCHA processing exhausted its retry budget: ${lastCaptchaReason}`,
        };
      }
      continue;
    }

    if (state === "upload_passport_visible" || state === "upload_portrait_visible") {
      return {
        kind: "action_required",
        actionType: "upload_required",
        checkpoint: state,
        instruction:
          "The official Vietnam e-Visa page is asking for a passport or portrait upload. Upload the required file manually on the official page, then continue from VIZA.",
      };
    }

    if (state === "payment_page_visible" || state === "registration_code_visible") {
      return {
        kind: "action_required",
        actionType: "payment_required",
        checkpoint: state,
        instruction:
          "The official Vietnam e-Visa portal reached a payment/reference checkpoint. VIZA stopped before Pay/Submit.",
      };
    }

    if (state === "final_submit_visible") {
      return {
        kind: "action_required",
        actionType: "final_submit_required",
        checkpoint: state,
        instruction:
          "The official Vietnam e-Visa portal reached a final submission confirmation. VIZA stopped before the irreversible submit action.",
      };
    }

    if (state === "white_screen" || state === "network_blocked") {
      if (!attemptedFallback && bases.length > 1) {
        attemptedFallback = true;
        state = await openBase(bases[1]);
        continue;
      }
      return {
        kind: "failed",
        checkpoint: state,
        errorCode: state === "white_screen" ? "official_portal_white_screen" : "official_portal_network_blocked",
        reason:
          state === "white_screen"
            ? "The official Vietnam e-Visa portal rendered a white screen after reload and fallback attempts."
            : "The official Vietnam e-Visa portal navigation or critical resources were blocked after fallback attempts.",
      };
    }

    if (state === "portal_error") {
      return {
        kind: "failed",
        checkpoint: state,
        errorCode: "official_portal_error",
        reason: "The official Vietnam e-Visa portal returned an error or maintenance page.",
      };
    }

    if (
      state === "landing_page_loaded" ||
      state === "apply_now_visible" ||
      state === "language_switch_visible"
    ) {
      const declarationVisible = await isVietnamDeclarationInstructionPage(page);
      if (declarationVisible) {
        await options.onStage("acknowledging_note");
        const acknowledged = await acknowledgeVietnamNoteModal(page);
        if (!acknowledged) {
          return {
            kind: "action_required",
            actionType: "note_modal_required",
            checkpoint: "note_modal_visible",
            instruction:
              "The official Vietnam e-Visa declaration page is visible, but VIZA could not find a safe acknowledgement control.",
          };
        }
        const checkpoint = await waitForVietnamPortalCheckpoint(
          page,
          [
            "form_ready",
            "captcha_required",
            "upload_required",
            "payment_required",
            "final_submit_required",
            "official_portal_error",
            "layout_changed",
          ],
          {
            timeoutMs: Math.min(options.stepTimeoutMs, 45_000),
            failedRequestCount: options.failedRequestCount,
            mainRequestFailed: options.mainRequestFailed,
            onSnapshot: options.onSnapshot,
          },
        );
        state = checkpoint.state;
        await options.onStage(`official_checkpoint:${state}`);
        continue;
      }
      const clicked = await clickVietnamApplyEntry(page);
      if (!clicked) {
        return {
          kind: "action_required",
          actionType: "needs_manual_verification",
          checkpoint: state,
          instruction:
            "The official Vietnam e-Visa landing page loaded, but the worker could not find a reliable Apply link. Continue manually on the official page or retry after selectors are updated.",
        };
      }
      await page
        .waitForURL(new RegExp(FORM_ROUTE_FRAGMENT.replace(/\//g, "\\/")), { timeout: 15_000 })
        .catch(() => undefined);
      const checkpoint = await waitForVietnamPortalCheckpoint(
        page,
        [
          "form_ready",
          "note_modal_required",
          "captcha_required",
          "upload_required",
          "payment_required",
          "final_submit_required",
          "official_portal_error",
          "layout_changed",
        ],
        {
          timeoutMs: Math.min(options.stepTimeoutMs, 30_000),
          failedRequestCount: options.failedRequestCount,
          mainRequestFailed: options.mainRequestFailed,
          onSnapshot: options.onSnapshot,
        },
      );
      state = checkpoint.state;
      await options.onStage(`official_checkpoint:${state}`);
      continue;
    }

    return {
      kind: "action_required",
      actionType: "layout_changed",
      checkpoint: state,
      instruction:
        "The official Vietnam e-Visa portal layout changed. VIZA stopped before filling so the worker can be updated safely.",
    };
  }

  return {
    kind: "action_required",
    actionType: "layout_changed",
    checkpoint: lastState,
    instruction:
      "The official Vietnam e-Visa portal did not reach the form after multiple safe navigation attempts.",
  };
}

async function isVietnamDeclarationInstructionPage(page: Page): Promise<boolean> {
  return page
    .evaluate(() => {
      const text = (document.body?.innerText ?? "").replace(/\s+/g, " ").toLowerCase();
      const hasDeclaration =
        (text.includes("declaration instructions") &&
        (text.includes("confirm compliance with vietnamese laws") ||
          text.includes("confirmation of reading carefully instructions") ||
          text.includes("note declaration instructions"))) ||
        text.includes("hướng dẫn khai báo") ||
        text.includes("xác nhận đã đọc kỹ") ||
        text.includes("xác nhận tuân thủ pháp luật");
      const hasNext = Array.from(document.querySelectorAll<HTMLElement>("button, [role='button']"))
        .some((element) => /^(next|tiếp tục)$/i.test((element.innerText || element.textContent || "").trim()));
      return hasDeclaration && hasNext;
    })
    .catch(() => false);
}

async function clickVietnamApplyEntry(page: Page): Promise<boolean> {
  const candidates = await page
    .evaluate(() => {
      const visible = (element: Element): boolean => {
        const style = window.getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return (
          style.visibility !== "hidden" &&
          style.display !== "none" &&
          style.opacity !== "0" &&
          rect.width > 0 &&
          rect.height > 0
        );
      };
      const links = Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]"));
      const buttons = Array.from(
        document.querySelectorAll<HTMLElement>("button, [role='button']"),
      );
      return {
        buttons: buttons.map((element, index) => ({
          index,
          text: (element.innerText || element.textContent || "").replace(/\s+/g, " ").trim(),
          visible: visible(element),
        })),
        links: links.map((anchor) => ({
          href: anchor.href || anchor.getAttribute("href") || "",
        })),
      };
    })
    .catch(() => null);
  if (!candidates) return false;

  const choice = chooseVietnamApplyEntry(candidates);
  if (!choice) return false;
  if (choice.kind === "button") {
    await page
      .locator("button, [role='button']")
      .nth(choice.index)
      .click({ timeout: 10_000 });
    return true;
  }
  await page.goto(choice.href, { waitUntil: "domcontentloaded", timeout: 30_000 });
  return true;
}

function isForbiddenVietnamAutoCheckboxText(text: string): boolean {
  return /agree\s+to\s+create\s+account\s+by\s+email|create\s+account\s+by\s+email/i.test(text);
}

async function readCheckboxContextText(input: Locator): Promise<string> {
  return input
    .evaluate((element) => {
      const scopes = [
        element.closest("label"),
        element.closest(".ant-checkbox-wrapper"),
        element.closest(".ant-form-item"),
        element.parentElement,
        element.parentElement?.parentElement,
        element.parentElement?.parentElement?.parentElement,
      ].filter((scope): scope is Element => Boolean(scope));
      const scopeText = scopes
        .map((scope) => (scope.textContent ?? "").replace(/\s+/g, " ").trim())
        .filter((text) => text.length > 0 && text.length <= 1_000)
        .sort((left, right) => left.length - right.length)[0] ?? "";
      return [
        element.getAttribute("aria-label"),
        element.getAttribute("name"),
        element.getAttribute("id"),
        scopeText,
      ]
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
    })
    .catch(() => "");
}

export async function acknowledgeVietnamNoteModal(page: Page): Promise<boolean> {
  await page
    .evaluate(() => {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" as ScrollBehavior });
      for (const element of Array.from(document.querySelectorAll<HTMLElement>("div, main, section, article"))) {
        if (element.scrollHeight > element.clientHeight + 100) {
          element.scrollTop = element.scrollHeight;
        }
      }
    })
    .catch(() => undefined);
  await page.waitForTimeout(300);

  // The declaration controls hydrate after the surrounding NOTE copy. Wait
  // for the visible wrappers instead of treating that brief gap as a manual
  // checkpoint. Ant Design also keeps the native inputs hidden, so the wrapper
  // is the reliable visible/actionable surface.
  const firstVisibleWrapper = page.locator(".ant-checkbox-wrapper").first();
  const wrapperHydrated = await firstVisibleWrapper
    .waitFor({ state: "visible", timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  if (!wrapperHydrated) {
    await page
      .locator("input[type='checkbox']")
      .first()
      .waitFor({ state: "visible", timeout: 2_000 })
      .catch(() => undefined);
  }

  const wrappers = page.locator(".ant-checkbox-wrapper:visible");
  const wrapperCount = await wrappers.count();
  let declarationCount = 0;
  let allChecked = true;

  if (wrapperCount >= 2) {
    for (let index = 0; index < wrapperCount; index++) {
      const wrapper = wrappers.nth(index);
      const checkbox = wrapper.locator("input[type='checkbox']").first();
      const contextText = [
        await wrapper.innerText().catch(() => ""),
        (await checkbox.count()) > 0 ? await readCheckboxContextText(checkbox) : "",
      ].join(" ");
      if (isForbiddenVietnamAutoCheckboxText(contextText)) continue;
      declarationCount++;

      const isChecked = async (): Promise<boolean> =>
        (await checkbox.count()) > 0
          ? checkbox.isChecked().catch(() => false)
          : wrapper.locator(".ant-checkbox-checked").count().then((count) => count > 0);
      if (!(await isChecked())) {
        const checkedNative =
          (await checkbox.count()) > 0 &&
          (await checkbox.check({ force: true }).then(() => true).catch(() => false));
        if (!checkedNative || !(await isChecked())) {
          // A few Ant builds reject Playwright's actionability check for the
          // zero-sized native input. Native click still emits the click/input/
          // change sequence consumed by Vue, and stays scoped to this exact
          // declaration control.
          await checkbox
            .evaluate((element) => (element as HTMLInputElement).click())
            .catch(() => undefined);
        }
        if (!(await isChecked())) {
          await wrapper.click({ force: true }).catch(() => undefined);
        }
      }
      if (!(await isChecked())) allChecked = false;
    }
  } else {
    const checkboxInputs = page.locator("input[type='checkbox']:visible");
    const checkedStates = await checkboxInputs
      .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).checked))
      .catch(() => [] as boolean[]);
    for (let index = 0; index < checkedStates.length; index++) {
      const checkbox = checkboxInputs.nth(index);
      const contextText = await readCheckboxContextText(checkbox);
      if (isForbiddenVietnamAutoCheckboxText(contextText)) continue;
      declarationCount++;
      if (!checkedStates[index]) {
        await checkbox.check({ force: true }).catch(() => undefined);
      }
      if (!(await checkbox.isChecked().catch(() => false))) allChecked = false;
    }
  }
  allChecked = declarationCount >= 2 && allChecked;
  if (!allChecked) return false;

  const clicked = await page
    .getByRole("button", {
      name: /^(next|ok|confirm|accept|agree|continue|tiếp tục|đồng ý|xác nhận)$/i,
    })
    .filter({ visible: true })
    .last()
    .click({ timeout: 10_000 })
    .then(() => true)
    .catch(() => false);

  if (!clicked) return false;
  await page.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => undefined);
  await page.waitForTimeout(2_000);
  return true;
}

export async function acknowledgeVietnamPostCaptchaInstructionModal(
  page: Page,
  timeoutMs = 45_000,
): Promise<"not_visible" | "acknowledged" | "failed"> {
  // On the live review page, a correct CAPTCHA does not transition directly
  // to the registration-code result. It first opens a Vue declaration modal
  // over the still-mounted review form. The underlying CAPTCHA therefore
  // remains visible and must not be interpreted as a rejected answer.
  const deadline = Date.now() + Math.max(0, timeoutMs);
  let hasDeclarationModal = false;
  do {
    const modals = page
      .locator(
        ".is-big.modal.v-modal, .modal.v-modal, .ant-modal-wrap, .ant-modal, [role='dialog']",
      )
      .filter({ visible: true });
    const modalCount = Math.min(await modals.count().catch(() => 0), 20);
    for (let modalIndex = modalCount - 1; modalIndex >= 0; modalIndex -= 1) {
      const modal = modals.nth(modalIndex);
      const declarations = modal.locator("input[type='checkbox']:not([disabled])");
      if ((await declarations.count().catch(() => 0)) < 2) continue;
      const actions = modal.locator("button, [role='button']").filter({ visible: true });
      const actionCount = Math.min(await actions.count().catch(() => 0), 20);
      for (let actionIndex = 0; actionIndex < actionCount; actionIndex += 1) {
        // The official modal intentionally renders its Next button disabled
        // until both declaration checkboxes are selected. Its disabled state
        // is evidence of the modal, not a reason to miss the checkpoint.
        const label = (await actions.nth(actionIndex).innerText().catch(() => ""))
          .replace(/\s+/g, " ")
          .trim();
        if (/^(next|ok|confirm|accept|agree|continue|tiếp tục|đồng ý|xác nhận)$/i.test(label)) {
          hasDeclarationModal = true;
          break;
        }
      }
      if (hasDeclarationModal) break;
    }
    if (hasDeclarationModal || Date.now() >= deadline) break;
    await page.waitForTimeout(Math.min(500, Math.max(0, deadline - Date.now())));
  } while (Date.now() < deadline);

  if (!hasDeclarationModal) return "not_visible";
  return (await acknowledgeVietnamNoteModal(page)) ? "acknowledged" : "failed";
}

async function fillByType(
  page: Page,
  fieldName: string,
  type: VnFieldType,
  domId: string,
  rawValue: string,
): Promise<void> {
  const portalOptionText = getVnPortalOptionText(fieldName, rawValue);
  switch (type) {
    case "text":
    case "textarea":
      await fillText(page, domId, rawValue);
      return;
    case "select":
    case "country":
      await pickSelect(page, domId, portalOptionText);
      if (["bought_travel_insurance", "expense_coverage", "expense_payment_method"].includes(fieldName)) {
        const committed = await commitVietnamOfficialExpenseSelectModel(page, domId, rawValue);
        if (!committed) {
          throw new Error(`Official expense select model not confirmed for ${domId}`);
        }
      }
      return;
    case "radio":
      await pickRadio(page, domId, portalOptionText);
      return;
    case "date":
      await fillDate(page, domId, toPortalDateForField(fieldName, rawValue));
      return;
    case "checkbox":
      await tickCheckbox(page, domId, rawValue);
      return;
    case "upload":
      await uploadVietnamFile(page, domId, rawValue, fieldName);
      return;
    default:
      return;
  }
}

async function waitForDependentAntSelectToHydrate(
  page: Page,
  domId: string,
  timeoutMs = 7_500,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const optionCount = await page
      .evaluate(async (id) => {
        const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
        const input = document.querySelector<HTMLInputElement>(`#${CSS.escape(id)}`);
        const select = input?.closest<HTMLElement>(".ant-select");
        const selector = select?.querySelector<HTMLElement>(".ant-select-selector") ?? select;
        if (!input || !select || !selector) return 0;
        selector.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
        selector.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0 }));
        selector.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
        input.focus();
        input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown", code: "ArrowDown" }));
        await sleep(300);
        const optionTexts = Array.from(document.querySelectorAll<HTMLElement>(".ant-select-dropdown"))
          .filter((dropdown) => {
            const style = window.getComputedStyle(dropdown);
            return (
              style.display !== "none" &&
              style.visibility !== "hidden" &&
              !dropdown.classList.contains("ant-select-dropdown-hidden")
            );
          })
          .flatMap((dropdown) =>
            Array.from(dropdown.querySelectorAll<HTMLElement>(".ant-select-item-option"))
              .map((option) => (option.innerText || option.textContent || "").trim())
              .filter(Boolean),
          );
        input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape", code: "Escape" }));
        return optionTexts.length;
      }, domId)
      .catch(() => 0);
    if (optionCount > 0) return;
    await page.waitForTimeout(500);
  }
}

export function toPortalDateForField(_fieldName: string, rawValue: string): string {
  return toDdMmYyyy(rawValue);
}

export function validateVietnamPortalValidityRange(
  answers: Record<string, string>,
  now = new Date(),
): VietnamPortalValidationError[] {
  const rawFrom = answers.visa_valid_from?.trim();
  const rawTo = answers.visa_valid_to?.trim();
  if (!rawFrom || !rawTo) return [];

  const portalFrom = parseDdMmYyyy(toPortalDateForField("visa_valid_from", rawFrom));
  const portalTo = parseDdMmYyyy(toPortalDateForField("visa_valid_to", rawTo));
  if (!portalFrom || !portalTo) return [];

  const errors: VietnamPortalValidationError[] = [];
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (portalFrom < today) {
    errors.push({
      label: "Grant e-Visa valid from",
      domId: VN_FIELD_MAPPINGS.visa_valid_from.domId,
      message: "Grant e-Visa valid from cannot be earlier than today",
    });
  }
  if (portalFrom >= portalTo) {
    errors.push({
      label: "Grant e-Visa valid from",
      domId: VN_FIELD_MAPPINGS.visa_valid_from.domId,
      message: "Grant e-Visa valid from must be before Grant e-Visa valid to",
    });
    errors.push({
      label: "Grant e-Visa valid to",
      domId: VN_FIELD_MAPPINGS.visa_valid_to.domId,
      message: "Grant e-Visa valid to must be after Grant e-Visa valid from",
    });
  }
  return errors;
}

function parseDdMmYyyy(value: string): Date | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const parsed = new Date(year, month - 1, day);
  if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== day) {
    return null;
  }
  return parsed;
}

export async function uploadVietnamFile(
  page: Page,
  domId: string,
  rawPath: string,
  fieldName: string,
): Promise<void> {
  const localPath = path.resolve(rawPath);
  if (!fs.existsSync(localPath)) {
    throw new Error(`Vietnam upload file not found for ${domId}: ${localPath}`);
  }
  const uploadPath = await prepareVietnamUploadFile(page, localPath, fieldName);
  const uploadIndex = fieldName === "portrait_photo" ? 0 : 1;
  const labelPattern =
    fieldName === "portrait_photo"
      ? /portrait photography/i
      : /passport data page image/i;
  const byLabel = page
    .locator(".ant-form-item")
    .filter({ hasText: labelPattern })
    .locator('input[type="file"]')
    .first();
  const byId = page.locator(`#${cssEscape(domId)}[type="file"]`).first();
  const fileInput =
    (await byLabel.count().catch(() => 0)) > 0
      ? byLabel
      : (await byId.count().catch(() => 0)) > 0
        ? byId
        : page.locator('input[type="file"]').nth(uploadIndex);
  const expectedUploadFilename = path.basename(uploadPath);
  const uploadBuffer = fs.readFileSync(uploadPath);
  const officialUploadResponse = page.waitForResponse(
    (response) => {
      if (!isVietnamPublicUploadRequest(response.request().method(), response.url())) return false;
      const multipartBody = response.request().postDataBuffer();
      // Remote CDP transports can omit request bodies. The listener starts
      // immediately before this exact file input is changed, so a body-less
      // official upload response is still eligible for server-side validation.
      return multipartBody === null || vietnamMultipartContainsFilename(multipartBody, expectedUploadFilename);
    },
    { timeout: 30_000 },
  );
  // Pass an explicit FilePayload instead of a filesystem path. The official
  // API validates both the multipart filename and the part Content-Type, so do
  // not rely on remote Chromium inferring MIME from a temporary path.
  await fileInput.setInputFiles(
    {
      name: expectedUploadFilename,
      mimeType: "image/jpeg",
      buffer: uploadBuffer,
    },
    { timeout: 20_000 },
  );
  const keptDeclaredInformation = fieldName === "passport_copy"
    ? await keepDeclaredVietnamPassportInformation(page, 6_000)
    : false;
  const response = await officialUploadResponse.catch(() => null);
  if (!response) {
    const previewAccepted = await waitForVietnamUploadPreview(page, domId, uploadIndex, labelPattern);
    if (previewAccepted || keptDeclaredInformation) return;
    throw new Error("official_document_upload_response_missing");
  }
  if (!response.ok()) {
    throw new Error(`official_document_upload_rejected_http_${response.status()}`);
  }
  const responseBody = await response.text().catch(() => "");
  const responseContentType = response.headers()["content-type"] ?? "";
  const responseAccepted = isVietnamUploadResponseAccepted(
    response.status(),
    responseContentType,
    responseBody,
  );
  if (responseAccepted === false) {
    const diagnostic = summarizeVietnamUploadResponse(responseBody);
    console.warn(
      `[vn] official upload rejected field=${fieldName} code=${diagnostic.code} message=${diagnostic.message}`,
    );
    throw new Error("official_document_upload_rejected_payload");
  }
  if (responseAccepted === true) {
    if (fieldName === "passport_copy" && !keptDeclaredInformation) {
      await keepDeclaredVietnamPassportInformation(page, 4_000);
    }
    return;
  }
  const previewAccepted = await waitForVietnamUploadPreview(page, domId, uploadIndex, labelPattern);
  // The live portal currently removes/replaces Ant Upload's preview node after
  // the API request succeeds. Treat the official JSON response as the primary
  // acknowledgement and the rendered preview as an additional confirmation.
  // We still fail closed for an empty/ambiguous 2xx response and never accept
  // merely because the local file input contains a File object.
  if (!previewAccepted) {
    throw new Error("official_document_upload_preview_missing");
  }
}

/**
 * The official portal may ask whether a replacement passport image should
 * overwrite already-declared personal data. Draft repair must preserve the
 * applicant's reviewed answers, so only the explicit "keep" action is safe.
 */
export async function keepDeclaredVietnamPassportInformation(
  page: Page,
  timeoutMs = 4_000,
): Promise<boolean> {
  const modalText = /passport data page image is changed|passport image (?:has )?changed|ảnh trang nhân thân hộ chiếu.*thay đổi|护照资料页图像.*(?:已更改|发生变化)|パスポート.*画像.*変更/i;
  const keepLabel = /^(?:keep(?: declared)? information|keep existing information|giữ(?: nguyên)? thông tin|保留(?:原有|已申报)?信息|申告済みの情報を保持|情報を保持)$/i;
  const deadline = Date.now() + Math.max(0, timeoutMs);
  do {
    const modal = page
      .locator(".ant-modal-wrap:visible, [role='dialog']:visible")
      .filter({ hasText: modalText })
      .first();
    if (await modal.isVisible({ timeout: 250 }).catch(() => false)) {
      const keepButton = modal.getByRole("button", { name: keepLabel }).first();
      if (!(await keepButton.isVisible({ timeout: 1_000 }).catch(() => false))) {
        throw new Error("official_passport_change_keep_action_not_found");
      }
      await keepButton.click({ timeout: 5_000 });
      await modal.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => undefined);
      if (await modal.isVisible().catch(() => false)) {
        throw new Error("official_passport_change_modal_did_not_close");
      }
      console.log("[vn] preserved declared information after passport image replacement");
      return true;
    }
    if (Date.now() >= deadline) break;
    await page.waitForTimeout(200);
  } while (Date.now() < deadline);
  return false;
}

export function vietnamMultipartContainsFilename(
  body: Buffer | null,
  expectedFilename: string,
): boolean {
  if (!body || !expectedFilename) return false;
  const multipartHeaders = body.subarray(0, Math.min(body.length, 16_384)).toString("latin1");
  const quotedFilenames = Array.from(
    multipartHeaders.matchAll(/filename="([^"]+)"/gi),
    (match) => match[1],
  );
  return quotedFilenames.some((filename) => path.basename(filename) === expectedFilename);
}

function summarizeVietnamUploadResponse(rawBody: string): { code: string; message: string } {
  try {
    const payload = JSON.parse(rawBody) as Record<string, unknown>;
    const code = String(payload.code ?? payload.status ?? "unknown")
      .replace(/[^a-z0-9_-]/gi, "")
      .slice(0, 24) || "unknown";
    const message = String(payload.message ?? payload.error ?? "rejected")
      .replace(/[\r\n\t]+/g, " ")
      .replace(/https?:\/\/\S+/gi, "[url]")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 160) || "rejected";
    return { code, message };
  } catch {
    return { code: "unknown", message: "unparseable_response" };
  }
}

export function isVietnamUploadResponseAccepted(
  status: number,
  contentType: string,
  rawBody: string,
): boolean | null {
  if (status < 200 || status >= 300) return false;
  if (status === 204) return true;
  const body = rawBody.trim();
  if (!body || !/application\/json/i.test(contentType)) return null;

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return null;
  }
  if (payload === null || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const normalizedStatus = String(record.status ?? "").trim().toLowerCase();
  const normalizedMessage = String(record.message ?? "").trim().toLowerCase();
  const normalizedCode = String(record.code ?? "").trim().toLowerCase();
  const explicitFailure =
    record.success === false ||
    Boolean(record.error) ||
    /(?:fail|error|invalid|reject)/.test(normalizedStatus) ||
    /(?:fail|error|invalid|reject)/.test(normalizedMessage) ||
    (/^\d+$/.test(normalizedCode) && Number(normalizedCode) >= 400);
  if (explicitFailure) return false;

  const explicitSuccess =
    record.success === true ||
    record.status === true ||
    /^(?:success|ok|done|completed)$/.test(normalizedStatus) ||
    /^(?:success|ok|uploaded|upload successful)$/.test(normalizedMessage) ||
    /^(?:0|200|success|ok)$/.test(normalizedCode);
  if (explicitSuccess) return true;

  const data = record.data;
  if (typeof data === "string" && data.trim()) return true;
  if (data && typeof data === "object" && Object.keys(data as Record<string, unknown>).length > 0) {
    return true;
  }
  return null;
}

async function prepareVietnamUploadFile(page: Page, localPath: string, fieldName: string): Promise<string> {
  const maxBytes = 1_900_000;
  const stat = fs.statSync(localPath);
  const source = fs.readFileSync(localPath);
  const detectedType = detectVietnamUploadImageType(source);
  if (!detectedType) {
    throw new Error("official_document_upload_unsupported_file_type");
  }

  const sourceBase64 = source.toString("base64");
  const mimeType =
    detectedType === "png"
      ? "image/png"
      : detectedType === "webp"
        ? "image/webp"
        : "image/jpeg";
  await page.evaluate("window.__name = window.__name || ((fn) => fn)");
  const compressed = await page.evaluate(
    async ({ sourceBase64, mimeType, maxBytes, fieldName }) => {
      const loadImage = (src: string) =>
        new Promise<HTMLImageElement>((resolve, reject) => {
          const image = new Image();
          image.onload = () => resolve(image);
          image.onerror = () => reject(new Error("image_decode_failed"));
          image.src = src;
        });
      const image = await loadImage(`data:${mimeType};base64,${sourceBase64}`);
      const maxDimension = fieldName === "portrait_photo" ? 900 : 1800;
      const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("canvas_context_unavailable");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.86, 0.78, 0.7, 0.62, 0.54, 0.46]) {
        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        const base64 = dataUrl.split(",", 2)[1] ?? "";
        const bytes = Math.floor((base64.length * 3) / 4);
        if (bytes <= maxBytes || quality === 0.46) {
          return { base64, bytes, width: canvas.width, height: canvas.height, quality };
        }
      }
      throw new Error("image_compression_failed");
    },
    { sourceBase64, mimeType, maxBytes, fieldName },
  );
  const outputPath = path.join(
    path.dirname(localPath),
    `${fieldName}-vietnam-upload.jpg`,
  );
  fs.writeFileSync(outputPath, Buffer.from(compressed.base64, "base64"));
  console.log(
    `[vn] compressed ${fieldName} upload ${path.basename(localPath)} ${stat.size}B -> ${path.basename(outputPath)} ${compressed.bytes}B (${compressed.width}x${compressed.height}, q=${compressed.quality})`,
  );
  return outputPath;
}

function detectVietnamUploadImageType(buffer: Buffer): "jpeg" | "png" | "webp" | null {
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return "jpeg";
  }
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return "png";
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

async function waitForVietnamUploadPreview(
  page: Page,
  domId: string,
  uploadIndex: number,
  labelPattern: RegExp,
  timeoutMs = 8_000,
): Promise<boolean> {
  const accepted = await page
    .waitForFunction(
      ({ domId, uploadIndex, labelSource, labelFlags }) => {
        const labelRegex = new RegExp(labelSource, labelFlags);
        const labeledInput =
          Array.from(document.querySelectorAll<HTMLElement>(".ant-form-item"))
            .find((item) => labelRegex.test(item.textContent ?? ""))
            ?.querySelector<HTMLInputElement>('input[type="file"]') ?? null;
        const input =
          labeledInput ??
          document.querySelector<HTMLInputElement>(`#${CSS.escape(domId)}[type="file"]`) ??
          Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]'))[uploadIndex] ??
          null;
        const formItem = input?.closest(".ant-form-item") ?? input?.closest(".ant-upload-wrapper") ?? input?.parentElement;
        const text = (formItem?.textContent ?? "").replace(/\s+/g, " ");
        const hasError = /please enter|not be empty|required/i.test(text);
        const images = Array.from(
          formItem?.querySelectorAll<HTMLImageElement>(
            "img[src^='blob:'], img[src^='data:'], img[src^='http']",
          ) ?? [],
        );
        const hasDecodedImage = images.some((image) => image.complete && image.naturalWidth > 0 && image.naturalHeight > 0);
        const hasPreview = hasDecodedImage || Boolean(formItem?.querySelector(".ant-upload-list-item-done"));
        return hasPreview && !hasError;
      },
      {
        domId,
        uploadIndex,
        labelSource: labelPattern.source,
        labelFlags: labelPattern.flags,
      },
      { timeout: timeoutMs },
    )
    .then(() => true)
    .catch(() => false);
  if (!accepted) {
    await page.waitForTimeout(1_000);
  }
  return accepted;
}

export async function repairMissingVietnamUploadPreviews(
  page: Page,
  answers: Record<string, string>,
  validationErrors: VietnamPortalValidationError[],
): Promise<void> {
  const uploads = [
    {
      fieldName: "portrait_photo",
      domId: VN_FIELD_MAPPINGS.portrait_photo.domId,
      uploadIndex: 0,
      labelPattern: /portrait photography/i,
    },
    {
      fieldName: "passport_copy",
      domId: VN_FIELD_MAPPINGS.passport_copy.domId,
      uploadIndex: 1,
      labelPattern: /passport data page image/i,
    },
  ] as const;

  for (let pass = 1; pass <= 2; pass += 1) {
    const missing: Array<(typeof uploads)[number]> = [];
    for (const upload of uploads) {
      if (!answers[upload.fieldName]) continue;
      const ready = await waitForVietnamUploadPreview(
        page,
        upload.domId,
        upload.uploadIndex,
        upload.labelPattern,
        2_000,
      );
      if (!ready) missing.push(upload);
    }
    if (missing.length === 0) return;
    if (pass === 2) {
      for (const upload of missing) {
        validationErrors.push({
          label: upload.fieldName,
          domId: upload.domId,
          message: "Official Vietnam e-Visa portal did not retain a decoded upload preview.",
        });
      }
      return;
    }
    for (const upload of missing) {
      console.warn(`[vn] official ${upload.fieldName} preview was missing or broken; retrying that upload once`);
      try {
        await uploadVietnamFile(page, upload.domId, answers[upload.fieldName], upload.fieldName);
      } catch (error) {
        validationErrors.push({
          label: upload.fieldName,
          domId: upload.domId,
          message: `Official Vietnam e-Visa portal rejected the upload retry: ${
            error instanceof Error ? error.message : String(error)
          }`,
        });
      }
    }
  }
}

function cssEscape(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`);
}

interface VietnamReviewAdvanceResult {
  advanced: boolean;
  clickedLabel: string | null;
  failureReason: "disabled" | "not_found" | "no_transition" | null;
  blockers?: VietnamReviewBlockerDiagnostics;
}

const VN_REVIEW_ACTION_SELECTOR =
  "button, a, [role='button'], input[type='button'], input[type='submit']";

const VN_APPLICATION_DECLARATION_ID = "basic_ttcdCqTcCamDoan";
const VN_APPLICATION_DECLARATION_TEXT =
  /i hereby declare|i declare|temporary residence|tôi\s+(?:xin\s+)?(?:cam\s+đoan|xác\s+nhận|đồng\s+ý)|cam\s*(?:đoan|kết)/i;
const VN_FINAL_COMMITMENT_TEXT =
  /i hereby declare that the above statements are true|fully responsible before the vietnamese laws|tôi\s+(?:xin\s+)?cam\s+đoan[^.]{0,240}(?:thông tin|nội dung)[^.]{0,240}(?:đúng|chính xác)/i;

export interface VietnamReviewBlockerDiagnostics {
  requiredUnfilled: string[];
  invalidControls: string[];
  validationMessages: Array<{ label: string; message: string; domId?: string }>;
  declaration: {
    found: boolean;
    checked: boolean;
    identifier: string | null;
  };
  finalCommitment: {
    found: boolean;
    checked: boolean;
    identifier: string | null;
  };
}

async function readVietnamReviewBlockerDiagnostics(
  page: Page,
): Promise<VietnamReviewBlockerDiagnostics> {
  const domDiagnostics = await page
    .evaluate(({ declarationId, declarationPattern, finalCommitmentPattern }) => {
      const pattern = new RegExp(declarationPattern, "i");
      const commitmentPattern = new RegExp(finalCommitmentPattern, "i");
      const helpers = {
        identifier(element: Element) {
          return (
            element.getAttribute("id") ||
            element.getAttribute("name") ||
            element.getAttribute("aria-label") ||
            element.getAttribute("placeholder") ||
            element.tagName.toLowerCase()
          ).replace(/\s+/g, " ").trim().slice(0, 120);
        },
        visible(element: Element) {
          const style = window.getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
        },
        checkboxScope(element: Element) {
          const scopes = [
            element.closest("label"),
            element.closest(".ant-checkbox-wrapper"),
            element.closest(".ant-form-item"),
            element.parentElement,
            element.parentElement?.parentElement,
            element.parentElement?.parentElement?.parentElement,
          ].filter((scope): scope is Element => Boolean(scope));
          return scopes
            .filter((scope) => this.visible(scope))
            .map((scope) => ({
              scope,
              text: (scope.textContent ?? "").replace(/\s+/g, " ").trim(),
            }))
            .filter((entry) => entry.text.length > 0 && entry.text.length <= 1_000)
            .sort((left, right) => left.text.length - right.text.length)[0] ?? null;
        },
      };
      const requiredUnfilled = Array.from(
        document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
          "input[required], textarea[required], select[required], [aria-required='true']",
        ),
      )
        .filter((control) => {
          if (!helpers.visible(control) || control.disabled) return false;
          if (control instanceof HTMLInputElement && control.type === "checkbox") return !control.checked;
          if (control instanceof HTMLInputElement && control.type === "radio") {
            const name = control.name;
            return name
              ? !document.querySelector<HTMLInputElement>(`input[type='radio'][name='${CSS.escape(name)}']:checked`)
              : !control.checked;
          }
          return !(control as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value?.trim();
        })
        .map((element) => helpers.identifier(element))
        .filter(Boolean)
        .slice(0, 20);
      const invalidControls = Array.from(
        document.querySelectorAll<HTMLElement>("[aria-invalid='true'], .ant-form-item-has-error input, .ant-form-item-has-error textarea, .ant-form-item-has-error select"),
      )
        .map((element) => helpers.identifier(element))
        .filter(Boolean)
        .slice(0, 20);
      const declarationCandidates = Array.from(
        document.querySelectorAll<HTMLElement>(
          `#${CSS.escape(declarationId)}, input[type='checkbox'], [role='checkbox']`,
        ),
      );
      const declaration = declarationCandidates.find((element) => {
        if (element.id === declarationId) return true;
        const scoped = helpers.checkboxScope(element);
        const scope = scoped?.scope ?? element;
        const text = [
          element.getAttribute("aria-label"),
          element.getAttribute("name"),
          element.getAttribute("id"),
          scoped?.text ?? scope.textContent,
        ].filter(Boolean).join(" ");
        return helpers.visible(scope) && pattern.test(text);
      });
      const declarationInput = declaration instanceof HTMLInputElement
        ? declaration
        : declaration?.querySelector<HTMLInputElement>('input[type="checkbox"]');
      const declarationScope = declaration?.closest("label, .ant-checkbox-wrapper") ?? declaration;
      const declarationChecked = Boolean(
        declarationInput?.checked ||
        declaration?.getAttribute("aria-checked") === "true" ||
        declarationScope?.getAttribute("aria-checked") === "true" ||
        declarationScope?.querySelector(".ant-checkbox-checked"),
      );
      const finalCommitment = declarationCandidates.find((element) => {
        const scoped = helpers.checkboxScope(element);
        const scope = scoped?.scope ?? element;
        const text = [
          element.getAttribute("aria-label"),
          element.getAttribute("name"),
          element.getAttribute("id"),
          scoped?.text ?? scope.textContent,
        ].filter(Boolean).join(" ");
        return helpers.visible(scope) && commitmentPattern.test(text);
      });
      const finalCommitmentInput = finalCommitment instanceof HTMLInputElement
        ? finalCommitment
        : finalCommitment?.querySelector<HTMLInputElement>('input[type="checkbox"]');
      const finalCommitmentScope = finalCommitment?.closest("label, .ant-checkbox-wrapper") ?? finalCommitment;
      const finalCommitmentChecked = Boolean(
        finalCommitmentInput?.checked ||
        finalCommitment?.getAttribute("aria-checked") === "true" ||
        finalCommitmentScope?.getAttribute("aria-checked") === "true" ||
        finalCommitmentScope?.querySelector(".ant-checkbox-checked"),
      );
      return {
        requiredUnfilled: Array.from(new Set(requiredUnfilled)),
        invalidControls: Array.from(new Set(invalidControls)),
        declaration: {
          found: Boolean(declaration),
          checked: declarationChecked,
          identifier: declaration ? helpers.identifier(declaration) : null,
        },
        finalCommitment: {
          found: Boolean(finalCommitment),
          checked: finalCommitmentChecked,
          identifier: finalCommitment ? helpers.identifier(finalCommitment) : null,
        },
      };
    }, {
      declarationId: VN_APPLICATION_DECLARATION_ID,
      declarationPattern: VN_APPLICATION_DECLARATION_TEXT.source,
      finalCommitmentPattern: VN_FINAL_COMMITMENT_TEXT.source,
    })
    .catch((error) => {
      console.warn(
        `[vn] Unable to inspect review blockers: ${error instanceof Error ? error.message : String(error)}`,
      );
      return {
        requiredUnfilled: [] as string[],
        invalidControls: [] as string[],
        declaration: { found: false, checked: false, identifier: null as string | null },
        finalCommitment: { found: false, checked: false, identifier: null as string | null },
      };
    });
  const validationMessages = await readVietnamValidationErrors(page).catch(() => []);
  return {
    ...domDiagnostics,
    validationMessages: validationMessages.slice(0, 20),
  };
}

export async function ensureVietnamApplicationDeclarationChecked(page: Page): Promise<boolean> {
  const exactInput = page.locator(`#${cssEscape(VN_APPLICATION_DECLARATION_ID)}`).first();
  const exactCount = await exactInput.count().catch(() => 0);
  if (exactCount > 0) {
    const contextText = await readCheckboxContextText(exactInput);
    if (!isForbiddenVietnamAutoCheckboxText(contextText)) {
      await exactInput.scrollIntoViewIfNeeded({ timeout: 5_000 }).catch(() => undefined);
      await exactInput.check({ force: true, timeout: 5_000 }).catch(async () => {
        const wrapper = exactInput.locator("xpath=ancestor-or-self::label[1] | ancestor-or-self::*[contains(concat(' ', normalize-space(@class), ' '), ' ant-checkbox-wrapper ')][1]");
        await wrapper.first().click({ force: true, timeout: 5_000 }).catch(() => undefined);
      });
      const checked = await exactInput.isChecked().catch(() => false);
      if (checked) return true;
    }
  }

  const candidates = page.locator("input[type='checkbox'], [role='checkbox']");
  const count = await candidates.count().catch(() => 0);
  for (let index = 0; index < count; index += 1) {
    const candidate = candidates.nth(index);
    const contextText = await readCheckboxContextText(candidate);
    if (
      isForbiddenVietnamAutoCheckboxText(contextText) ||
      !VN_APPLICATION_DECLARATION_TEXT.test(contextText)
    ) {
      continue;
    }
    const isNativeCheckbox = await candidate
      .evaluate((element) => element instanceof HTMLInputElement && element.type === "checkbox")
      .catch(() => false);
    if (isNativeCheckbox) {
      await candidate.check({ force: true, timeout: 5_000 }).catch(() => undefined);
      if (await candidate.isChecked().catch(() => false)) return true;
      continue;
    }
    if (await candidate.getAttribute("aria-checked") === "true") return true;
    await candidate.click({ force: true, timeout: 5_000 }).catch(() => undefined);
    if (await candidate.getAttribute("aria-checked") === "true") return true;
  }
  return false;
}

export async function ensureVietnamFinalCommitmentChecked(page: Page): Promise<boolean> {
  const candidates = page.locator("input[type='checkbox'], [role='checkbox']");
  const count = await candidates.count().catch(() => 0);
  for (let index = 0; index < count; index += 1) {
    const candidate = candidates.nth(index);
    const isNativeCheckbox = await candidate
      .evaluate((element) => element instanceof HTMLInputElement && element.type === "checkbox")
      .catch(() => false);
    const checkbox = isNativeCheckbox
      ? candidate
      : candidate.locator("input[type='checkbox']").first();
    if ((await checkbox.count().catch(() => 0)) === 0) continue;
    if (await checkbox.getAttribute("id") === VN_APPLICATION_DECLARATION_ID) continue;
    const contextText = await readCheckboxContextText(checkbox);
    if (
      isForbiddenVietnamAutoCheckboxText(contextText) ||
      !VN_FINAL_COMMITMENT_TEXT.test(contextText)
    ) {
      continue;
    }

    await candidate.scrollIntoViewIfNeeded({ timeout: 5_000 }).catch(() => undefined);
    if (await checkbox.isChecked().catch(() => false)) return true;
    await checkbox.check({ force: true, timeout: 5_000 }).catch(() => undefined);
    if (await checkbox.isChecked().catch(() => false)) return true;
    await candidate.click({ force: true, timeout: 5_000 }).catch(() => undefined);
    if (await checkbox.isChecked().catch(() => false)) return true;
  }
  return false;
}

export async function collectVietnamReviewActionCandidates(
  page: Page,
): Promise<VietnamReviewActionCandidate[]> {
  const rawCandidates = await page.locator(VN_REVIEW_ACTION_SELECTOR).evaluateAll((elements) => {
    const rows: Array<VietnamReviewActionCandidate & { visible: boolean }> = [];
    for (let domIndex = 0; domIndex < elements.length; domIndex++) {
      const element = elements[domIndex] as HTMLElement;
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      const value = element instanceof HTMLInputElement ? element.value : "";
      const label = (
        element.innerText ||
        element.textContent ||
        value ||
        element.getAttribute("aria-label") ||
        element.getAttribute("title") ||
        ""
      ).replace(/\s+/g, " ").trim();
      const disabled =
        ("disabled" in element && Boolean((element as HTMLButtonElement | HTMLInputElement).disabled)) ||
        element.getAttribute("aria-disabled") === "true" ||
        element.classList.contains("ant-btn-disabled");
      rows.push({
        domIndex,
        label,
        isPrimary: /(?:^|\s)ant-btn-primary(?:\s|$)/.test(element.className),
        type: element.getAttribute("type") || "button",
        top: rect.top,
        tagName: element.tagName.toLowerCase(),
        disabled,
        visible:
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          rect.width > 0 &&
          rect.height > 0,
      });
    }
    return rows;
  });
  return rawCandidates
    .filter((candidate) => candidate.visible && candidate.label)
    .filter(
      (candidate) =>
        !VN_STOP_BUTTON_PATTERNS.some((pattern) => pattern.test(candidate.label)),
    )
    .map(({ visible: _visible, ...candidate }) => candidate);
}

export async function advanceVietnamToReview(
  page: Page,
  timeoutMs: number,
  executionContext?: RunnerExecutionContext,
): Promise<VietnamReviewAdvanceResult> {
  // Click the primary form action (typically "Save" / "Tiếp tục") but only if
  // its label does NOT match one of the stop patterns. If the dominant
  // action is already a Pay/Submit button, leave the page where it is —
  // the registration-code capture either succeeds or returns null.
  const declarationChecked = await ensureVietnamApplicationDeclarationChecked(page);
  if (!declarationChecked) {
    console.warn("[vn] The required application declaration could not be verified as checked.");
  }
  const finalCommitmentChecked = await ensureVietnamFinalCommitmentChecked(page);
  if (!finalCommitmentChecked) {
    console.warn("[vn] The final Vietnam e-Visa commitment could not be verified as checked.");
  }

  const enableDeadline = Date.now() + Math.min(timeoutMs, 5_000);
  let candidates = await collectVietnamReviewActionCandidates(page);
  let selected = chooseVietnamReviewAction(candidates);
  while (!selected && Date.now() < enableDeadline) {
    await page.waitForTimeout(250);
    candidates = await collectVietnamReviewActionCandidates(page);
    selected = chooseVietnamReviewAction(candidates);
  }
  if (!selected) {
    const disabledCandidate = chooseVietnamReviewAction(
      candidates
        .filter((candidate) => candidate.disabled)
        .map((candidate) => ({ ...candidate, disabled: false })),
    );
    const actions = candidates.slice(-12).map((candidate) => ({
      label: candidate.label,
      tagName: candidate.tagName,
      disabled: Boolean(candidate.disabled),
    }));
    const blockers = await readVietnamReviewBlockerDiagnostics(page);
    console.warn(
      `[vn] No enabled safe review action was available after filling the application form: ${JSON.stringify({ actions, blockers })}`,
    );
    return {
      advanced: false,
      clickedLabel: null,
      failureReason: disabledCandidate ? "disabled" : "not_found",
      blockers,
    };
  }

  console.log(`[vn] Clicking review action: ${selected.label}.`);
  const initialUrl = page.url();
  const button = page.locator(VN_REVIEW_ACTION_SELECTOR).nth(selected.domIndex);
  await button.scrollIntoViewIfNeeded({ timeout: Math.min(timeoutMs, 10_000) });
  await clickOwned(button, executionContext, { timeout: Math.min(timeoutMs, 15_000) });

  const deadline = Date.now() + Math.min(timeoutMs, 30_000);
  while (Date.now() < deadline) {
    await page.waitForTimeout(500);
    const snapshot = await readVietnamPortalSnapshot(page).catch(() => null);
    if (!snapshot) continue;
    const transitionState = classifyVietnamPortalSnapshot(snapshot);
    if (
      snapshot.url !== initialUrl ||
      [
        "captcha_visible",
        "registration_code_visible",
        "payment_page_visible",
        "final_submit_visible",
      ].includes(transitionState)
    ) {
      return { advanced: true, clickedLabel: selected.label, failureReason: null };
    }
    // The Vue SPA briefly removes the form while the review route mounts. The
    // remaining navigation still contains an /e-visa/foreigners link, which
    // looks like apply_now_visible. Do not treat that transient shell as a
    // successful review transition; wait for an explicit review checkpoint.
    const errors = await readVietnamValidationErrors(page).catch(() => []);
    if (errors.length > 0) break;
  }

  console.warn(`[vn] Review action ${selected.label} did not produce an observable portal transition.`);
  return { advanced: false, clickedLabel: selected.label, failureReason: "no_transition" };
}

async function captureRegistrationCode(page: Page): Promise<string | null> {
  // Try the explicit selector first; fall back to body-text regexes for
  // "Mã hồ sơ" / "Registration code" / "Electronic document code" patterns.
  const visibleCode = await page
    .evaluate(() => {
      const texts = [
        document.body?.innerText ?? "",
        ...Array.from(document.querySelectorAll<HTMLElement>(".ant-modal, .ant-modal-root, .ant-modal-content, [role='dialog'], .notice"))
          .map((element) => element.innerText || element.textContent || ""),
      ];
      for (const text of texts) {
        const electronic = text.match(/\bE\d{6}[A-Z0-9]{8,}\b/i);
        if (electronic) return electronic[0].toUpperCase();
        const labeled = text.match(/(?:mã hồ sơ|registration\s*code|electronic\s+document\s+code)[:\s]+([A-Z0-9]{8,})/i);
        if (labeled) return labeled[1].toUpperCase();
      }
      return null;
    })
    .catch(() => null);
  if (visibleCode) return visibleCode;

  const explicit = await page
    .locator(VN_REGISTRATION_CODE_SELECTOR)
    .first()
    .textContent()
    .catch(() => null);
  if (explicit) {
    const m = explicit.match(/[A-Z0-9]{8,}/);
    if (m) return m[0];
  }
  const body = await page.textContent("body").catch(() => null);
  if (body) {
    const m = body.match(/(?:mã hồ sơ|registration\s*code|electronic\s+document\s+code)[:\s]+([A-Z0-9]{8,})/i);
    if (m) return m[1];
    const electronicCode = body.match(/\bE\d{6}[A-Z0-9]{8,}\b/i);
    if (electronicCode) return electronicCode[0].toUpperCase();
  }
  return null;
}

async function confirmDeclarationCompletedNotice(
  page: Page,
  timeoutMs: number,
  executionContext?: RunnerExecutionContext,
): Promise<boolean> {
  const hasNotice = await page
    .locator("text=/DECLARATION COMPLETED|ADDITIONAL COMPLETED|Electronic document code/i")
    .first()
    .isVisible({ timeout: 3_000 })
    .catch(() => false);
  if (!hasNotice) return false;
  const clicked = await clickOwned(
    page.getByRole("button", { name: /^confirm$/i }).filter({ visible: true }).last(),
    executionContext,
    { timeout: 10_000 },
  )
    .then(() => true)
    .catch(async (error) => {
      if (isRunnerOwnershipLoss(error)) throw error;
      return runOwnedAction(executionContext, () => page
        .evaluate(() => {
          const visible = (element: Element | null): element is HTMLElement => {
            if (!element) return false;
            const style = window.getComputedStyle(element);
            const rect = element.getBoundingClientRect();
            return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
          };
          const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
            .filter(visible)
            .filter((button) => /^confirm$/i.test((button.innerText || button.textContent || "").trim()));
          const button = buttons[buttons.length - 1];
          if (!button) return false;
          button.scrollIntoView({ block: "center" });
          button.click();
          return true;
        }))
        .catch((fallbackError) => {
          if (isRunnerOwnershipLoss(fallbackError)) throw fallbackError;
          return false;
        });
    });
  if (!clicked) return false;
  await page
    .waitForFunction(
      () => {
        const body = document.body?.innerText ?? "";
        return /payment|pay|phí|thanh toán|registration code|electronic document code|additional completed/i.test(body);
      },
      { timeout: Math.min(timeoutMs, 20_000) },
    )
    .catch(() => undefined);
  await page.waitForTimeout(2_000);
  return true;
}

async function continueVietnamSameSessionToPayment(
  page: Page,
  timeoutMs: number,
  assertOwned?: () => void,
): Promise<VietnamPortalStateId> {
  const deadline = Date.now() + Math.min(timeoutMs, 90_000);
  let lastState: VietnamPortalStateId = "registration_code_visible";
  while (Date.now() < deadline) {
    const snapshot = await readVietnamPortalSnapshot(page);
    lastState = classifyVietnamPortalSnapshot(snapshot);
    if (lastState === "payment_page_visible") return lastState;
    if (lastState === "final_submit_visible") {
      assertOwned?.();
      const clicked = await clickVietnamVisibleButton(page, [
        "Payment",
        "Pay",
        "Confirm",
        "Submit",
        "Next",
        "Continue",
      ]);
      if (!clicked) return lastState;
      await page.waitForLoadState("networkidle", { timeout: Math.min(timeoutMs, 45_000) }).catch(() => undefined);
      await page.waitForTimeout(1_500);
      continue;
    }
    assertOwned?.();
    const clicked = await clickVietnamVisibleButton(page, [
      "Payment",
      "Pay",
      "Confirm",
      "Next",
      "Continue",
      "OK",
    ]);
    if (!clicked) return lastState;
    await page.waitForLoadState("networkidle", { timeout: Math.min(timeoutMs, 45_000) }).catch(() => undefined);
    await page.waitForTimeout(1_500);
  }
  return lastState;
}

async function clickVietnamVisibleButton(page: Page, labels: string[]): Promise<boolean> {
  return page
    .evaluate((buttonLabels) => {
      const visible = (element: Element | null): element is HTMLElement => {
        if (!element) return false;
        const style = window.getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
      };
      const normalizedLabels = buttonLabels.map((label) => label.toLowerCase());
      const candidates = Array.from(document.querySelectorAll<HTMLElement>("button, [role='button'], a"))
        .filter(visible)
        .filter((element) => {
          const text = (element.innerText || element.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
          if (!text) return false;
          return normalizedLabels.some((label) => text === label || text.includes(label));
        })
        .filter((element) => {
          if (element instanceof HTMLButtonElement && element.disabled) return false;
          if (element.getAttribute("aria-disabled") === "true") return false;
          return !/\bdisabled\b/i.test(element.className.toString());
        });
      const target = candidates[candidates.length - 1];
      if (!target) return false;
      target.scrollIntoView({ block: "center" });
      target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
      target.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0 }));
      target.click();
      return true;
    }, labels)
    .catch(() => false);
}

function serializeError(err: unknown): Record<string, unknown> {
  if (err instanceof Error) {
    return { name: err.name, message: err.message, stack: err.stack };
  }
  return { value: String(err) };
}

function readPositiveInt(rawValue: string | undefined, fallback: number): number {
  if (!rawValue) return fallback;
  const parsed = Number.parseInt(rawValue, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function remainingVietnamCaptchaBudgetMs(deadlineMs: number, capMs: number): number {
  return Math.max(1, Math.min(capMs, deadlineMs - Date.now()));
}

function logVietnamCaptchaOutcome(
  scope: "Review" | "Portal",
  attempt: number,
  outcome: VietnamCaptchaSolveOutcome,
): void {
  if (outcome.solved) {
    console.log(
      `[vn] ${scope} CAPTCHA attempt ${attempt} produced an accepted-shape answer ` +
      `(length=${outcome.telemetry?.answerLength ?? "unknown"}, ` +
      `durationMs=${outcome.telemetry?.durationMs ?? "unknown"}, ` +
      `source=${outcome.telemetry?.sourceWidth ?? "unknown"}x${outcome.telemetry?.sourceHeight ?? "unknown"}, ` +
      `capture=${outcome.telemetry?.captureWidth ?? "unknown"}x${outcome.telemetry?.captureHeight ?? "unknown"}).`,
    );
    return;
  }
  const reason = String(outcome.reason ?? "unknown CAPTCHA error")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  console.warn(`[vn] ${scope} CAPTCHA attempt ${attempt} had no usable answer: ${reason}`);
}

function suffixArtifactPath(filePath: string | undefined, attempt: number): string | undefined {
  if (!filePath) return undefined;
  const extension = path.extname(filePath);
  const base = extension ? filePath.slice(0, -extension.length) : filePath;
  return `${base}-attempt-${attempt}${extension}`;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    let timer: NodeJS.Timeout | undefined;
    const onAbort = (): void => {
      if (timer) clearTimeout(timer);
      resolve();
    };
    timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  let timeout: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timeout = setTimeout(() => resolve(fallback), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}
