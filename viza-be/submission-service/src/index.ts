import "dotenv/config";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { randomBytes } from "crypto";
import { chromium } from "@playwright/test";
import { supabase } from "./supabase";
import { backfillDs160SecurityAnswers, DS160_SECURITY_ANSWER_FIELD, ensureDs160SecurityAnswer, rememberDs160SecurityAnswer } from "./ceac/security-answer";
import { sendFailureAlert } from "./alert";
import {
  personalInfoMappings,
  passportMappings,
  travelInfoMappings,
  documentUploadMappings,
  EVISA_PORTAL_URL,
  NEXT_BUTTON_SELECTOR,
  CONFIRMATION_NUMBER_SELECTOR,
  FormFieldMapping,
} from "./form-mappings";
import {
  DS160_PORTAL_URL,
  DS160_NEXT_SELECTOR,
  DS160_SAVE_SELECTOR,
  DS160_MAPPING_GROUPS,
} from "./ds160-form-mappings";
import { buildDs160AnswerMap, deriveDS160Answers } from "./ds160-derive-answers";
import {
  assertDs160RequiredAnswers,
  Ds160DuplicatePurposeError,
  Ds160ImmediateRelativeRelationshipError,
  Ds160PlaceholderAnswersError,
  Ds160RequiredAnswersError,
  Ds160UsContactRelationshipError,
} from "./ceac/field-contract";
import { assertDs160PreparerAnswers } from "./ceac/signature-fields";
import {
  startCeacSession,
  createRecoveryTracker,
  recordBootstrapCheckpoint,
  preserveRecoveryOnFailure,
  buildFailureResult,
  serializeError,
  isGateError,
  isManualActionRequiredError,
  orchestrateFill,
  isSuccessResult,
  isSubmittedResult,
  handleConfirmApplicationPage,
  fillRetrieveApplicationForm,
  retrievalUrlFor,
  mergeUsProofStoragePaths,
  waitForDs160ConfirmationPage,
  prepareEnglishDs160ConfirmationCapture,
  Ds160EnglishConfirmationError,
  detectPage,
  captureApplicationId,
  resolveDs160PhotoDocument,
  DS160_PHOTO_DOCUMENT_TYPES,
  DS160_REUSABLE_PROFILE_PHOTO_STATUSES,
  buildPhotoFileFromDownloadedDocument,
  createDs160FinalSubmissionGuard,
  type ConfirmApplicationCheckpoint,
  type ConfirmApplicationResult,
  type FinalSubmissionRpcClient,
  resolveCeacStartLocationCode,
  Ds160ProofConsularPostRequiredError,
  resolveDs160ProofStartLocationCode,
} from "./ceac";
import type { CapturedDs160ResumeCheckpoint } from "./ceac/captured-resume";
import { classifyDs160RetryFailure, loadDs160RetryPlan } from "./ceac/submission-retry";
import { isDs160OfficialEmailJob, processDs160OfficialEmailJob } from "./ds160-proof-email";
import { assertDs160PhotoFile, Ds160PhotoPreflightError } from "./ceac/photo-preflight";
import {
  assertRecoveredDs160Application,
  rewindRecoveredDs160ApplicationToPersonalInformation1,
} from "./ceac/recovered-application";
import { withDs160RecoveryFailure } from "./ceac/recovery-failure";
import { writeSubmissionResult, markSubmissionFailed, setSubmissionStatus } from "./result-writer";
import {
  applyVietnamAnswerAliases,
  buildCountrySubmissionApplication,
  getCountrySubmissionProvider,
  runDryRunSubmission,
} from "./country-submissions";
import type { SubmissionPayload } from "./country-submissions/types";
import { drainAndRun } from "./queue/worker";
import { runnerJobHandler } from "./queue/handler";
import { runUkHalt } from "./queue/halt-runners";
import { NeedsHumanError } from "./queue/types";
import { validateEnv } from "./config/validate-env";
import { startHealthServer } from "./health-server";
import { IdleExitController } from "./idle-exit-controller.js";
import {
  acquireRunnerSlotWithRetry,
  RunnerSlotLease,
  type RunnerMachineKind,
} from "./runner-slot-lease.js";
import { decryptSecret, encryptSecret } from "./secret-cipher";
import { applicantVault } from "./applicant-vault";
import type {
  FrSubmissionResult,
  GenericEvisaSubmissionResult,
  GenericSubmissionResult,
  UkSubmissionResult,
  UsSubmissionResult,
  VnSubmissionResult,
  SgArrivalCardSubmissionResult,
  DigitalArrivalCardSubmissionResult,
} from "./submission-result";
import {
  fillFranceVisasApplication,
  registerFvAccount,
  normalizeFvAnswers,
  buildAnswerMap,
  isGateError as isFvGateError,
  NormalizationError,
  type NormalizeInput,
} from "./france-visas";
import {
  FranceAnswersInvalidError,
  FranceAccountRequiredError,
  findFranceAnswerIssues,
  franceAnswerIssuesMessageZh,
  type FranceAnswerIssue,
} from "./france-visas/fallbacks";
import {
  ensureApplicantInboxAlias,
  ensureApplicationInboxAlias,
  generateApplicantInboxAlias,
} from "./inbox/alias";
import { assertInboxAliasDomainRoutable, inbox } from "./inbox/wait-for-message";
import { extractFranceVisasLoginCode } from "./france-visas/sign-in";
import { hasAliasEmailForwardingConsent } from "./inbox/forwarding-consent.js";
import { createSupabaseMailboxProvider } from "./france-visas/mailbox-provider";
import {
  startUkSession,
  orchestrateUkFill,
  isUkGateError,
  serializeUkError,
  resumeUkApplication,
} from "./uk";
import { fillVietnamApplication, type FillVietnamResult } from "./vietnam";
import { applyVietnamOfficialLookupEmail } from "./vietnam/official-email";
import {
  activateVietnamStatusTracking,
  enqueueDueVietnamStatusChecks,
  enqueueVietnamEmailTriggeredChecks,
  processQueuedVietnamStatusChecks,
} from "./vietnam/status-tracking";
import { resumeVietnamOfficialPayment } from "./vietnam/payment-resume";
import {
  consumeVietnamCardSession,
  hasVietnamCardSessions,
  vietnamCardSessionsEnabled,
} from "./vietnam/card-session.js";
import {
  consumeIndonesiaCardSession,
  discardIndonesiaCardSession,
  hasIndonesiaCardSessions,
  indonesiaCardSessionsEnabled,
} from "./indonesia/card-session.js";
import {
  normalizeVietnamProgressStage,
  shouldPersistVietnamProgressStage,
  type VietnamProgressStage,
} from "./vietnam/progress";
import { nextVietnamQueueAttemptCount } from "./vietnam/retry-policy";
import {
  fillVisitor600Application,
  NationalityIneligibleError,
  MfaRequiredError,
  type AnswerMap as AuAnswerMap,
} from "./au-visitor";
import { generateTotp } from "./au-visitor/totp";
import { launchStealthBrowser } from "./ceac/stealth-browser";
import { uploadArtifact } from "./artifact-storage";
import { persistDs160InputSnapshot, persistDs160RunEvidence } from "./ceac/audit-artifacts";
import { createDs160AuditStore } from "./ceac/audit-storage";
import { createDs160AuditStorageTransport } from "./ceac/audit-storage-transport";
import {
  persistDs160SubmittedArtifacts,
  type Ds160ProofArtifactStatus,
  type Ds160ProofLocalPaths,
  type Ds160ProofStoragePaths,
} from "./ds160-submitted-artifacts";
import {
  SubmissionQueueItem,
  ApplicantProfile,
  Application,
  ApplicationDocument,
  FvAccount,
  UkAccount,
  AuAccount,
  VisaApplicationAnswer,
} from "./types";
import {
  readSubmissionQueueConcurrency,
  runSubmissionQueueBatch,
} from "./queue-scheduler";
import {
  claimBatchLimitForConcurrency,
  claimPendingIndonesiaQueueItems,
  claimPendingSubmissionQueueItems,
  claimPendingVietnamCloudQueueItems,
  finishDs160Attempt,
  releaseDs160SubmittedLeaseWithRetry,
  releaseDs160RetryLease,
  startSubmissionQueueLeaseHeartbeat,
  SubmissionQueueOwnershipLostError,
  type SubmissionQueueLeaseHeartbeat,
} from "./submission-queue-claim";
import type { AuSubmissionResult } from "./submission-result";
import {
  loadDs160SubmissionConfig,
  validateDs160LiveStart,
  type Ds160SubmissionConfig,
} from "./ds160-live-config";
import {
  loadFranceSubmissionConfig,
  validateFranceLiveStart,
  type FranceSubmissionConfig,
} from "./france-live-config";
import {
  loadUkSubmissionConfig,
  validateUkLiveStart,
  type UkSubmissionConfig,
} from "./uk-live-config";
import {
  createUSAppointmentRunnerRepository,
  loadUSAppointmentRunnerConfig,
  pollUSAppointmentAssistedJobs,
  processUSAppointmentJob,
  createPlaywrightUSVisaSchedulingPortalClient,
  validateUSAppointmentRunnerStart,
} from "./us-appointment";
import { USAppointmentDispatcher, type USAppointmentWakeResult } from "./us-appointment/dispatch";
import { SupabaseUSAppointmentClaims } from "./us-appointment/claim-repository";
import {
  normalizeSgacPortalPayload,
  runSgacPortalSubmission,
  SGAC_OFFICIAL_PORTAL_URL,
  SgacPortalError,
  SgacPortalValidationError,
} from "./sgac";
import { evaluateSgacSubmissionWindow } from "./sgac/date-window";
import { emptySgacPayloadSummary, sgacPayloadSummary, type SgacPayloadSummary } from "./sgac/payload-summary";
import {
  MDAC_OFFICIAL_PORTAL_URL,
  MdacPortalValidationError,
  normalizeMdacPortalPayload,
} from "./mdac/normalize";
import { MdacPortalError, runMdacPortalSubmission } from "./mdac/runner";
import {
  TDAC_OFFICIAL_PORTAL_URL,
  TdacPortalValidationError,
  normalizeTdacPortalPayload,
} from "./tdac/normalize";
import { TdacPortalError, runTdacPortalSubmission } from "./tdac/runner";
import {
  PH_ETRAVEL_OFFICIAL_PORTAL_URL,
  PhEtravelPortalValidationError,
  normalizePhEtravelPortalPayload,
} from "./ph-etravel/normalize";
import { evaluatePhEtravelSubmissionWindow } from "./ph-etravel/date-window";
import { PhEtravelPortalError, runPhEtravelPortalSubmission } from "./ph-etravel/runner";
import { hasOfficialArrivalCardSuccess } from "./arrival-card-success-guard";
import {
  loadManagedOfficialFeeExecutionContext,
  type ManagedOfficialFeeExecutionContext,
} from "./official-fee/execution-context.js";
import { createManagedPaymentHooks } from "./official-fee/managed-payment-hooks.js";
import { recordOfficialFeeReview } from "./official-fee/accounting.js";
import type { ManagedPaymentCard, ManagedPaymentHooks } from "./runners/managed-payment-boundary.js";
import {
  VN_PREARRIVAL_OFFICIAL_PORTAL_URL,
  VnPrearrivalPortalValidationError,
  normalizeVnPrearrivalPortalPayload,
  routeVnPrearrivalEmailAnswers,
} from "./vn-prearrival/normalize";
import { evaluateVietnamPrearrivalSubmissionWindow } from "./vn-prearrival/date-window";
import { VnPrearrivalPortalError, runVietnamPrearrivalPortalSubmission } from "./vn-prearrival/runner";
import {
  choosePhEtravelAccountPlan,
  loadPhEtravelAccount,
  phEtravelAccountEmailFromManagedAlias,
  upsertPhEtravelAccount,
} from "./ph-etravel/account";
import { createPhEtravelMailboxProvider } from "./ph-etravel/mailbox-provider";
import {
  INDONESIA_B1_EVOA_PORTAL_URL,
  INDONESIA_C1_PORTAL_URL,
  runIndonesiaLiveSubmission,
} from "./indonesia";
import {
  generateIndonesiaPortalPassword,
  IndonesiaAliasPreflightError,
  prepareIndonesiaCanonicalAliasAccount,
} from "./indonesia/account-alias.js";
import {
  missingIndonesiaRequiredDocumentPaths,
  selectIndonesiaSubmissionDocuments,
} from "./indonesia/document-reuse.js";
import { hasActiveKoreaKvacOfficialSessions } from "./korea-kvac/live-session.js";
import { releaseBrowserbaseCloudSession } from "./browserbase-session.js";
import {
  openOfficialApplicantHandoff,
  runOfficialHandoffWatchTick,
  type LeasedOfficialHandoff,
  type OfficialReceiptEvidence,
} from "./official-handoff/index.js";
import { indonesiaHandoffInspector } from "./indonesia/handoff.js";
import { taiwanHandoffInspector } from "./tw/handoff.js";
import { sgacHandoffInspector } from "./sgac/handoff.js";
import { vietnamHandoffInspector } from "./vietnam/handoff.js";
import { withRunProgress } from "./run-progress.js";
import {
  hasCountryRunnerWork,
  hasIndonesiaWorkerWork,
  hasLegacyWorkerWork,
} from "./work-availability.js";

const MAX_ATTEMPTS = 3;
type Ds160ReviewFailureCode = "DS160_REVIEW_UNVERIFIED" | "DS160_REVIEW_MISMATCH";

function getDs160ReviewFailureCode(error: unknown): Ds160ReviewFailureCode | null {
  if (!error || typeof error !== "object") return null;
  const direct = error as { code?: unknown; error?: unknown };
  const nested = direct.error && typeof direct.error === "object"
    ? direct.error as { code?: unknown }
    : null;
  const code = typeof direct.code === "string"
    ? direct.code
    : typeof nested?.code === "string" ? nested.code : null;
  return code === "DS160_REVIEW_UNVERIFIED" || code === "DS160_REVIEW_MISMATCH"
    ? code
    : null;
}

function ds160ReviewFailureMessage(code: Ds160ReviewFailureCode): string {
  return code === "DS160_REVIEW_UNVERIFIED"
    ? "The official DS-160 Review page could not verify all mapped fields before signing. Review evidence was preserved and automatic retry is disabled until the review is corrected."
    : "The official DS-160 Review page found mapped field differences before signing. Review evidence was preserved and automatic retry is disabled until the review is corrected.";
}

function buildDs160ReviewBlockedPayload(
  base: Record<string, unknown>,
  result: {
    applicationId?: unknown;
    lastCheckpoint?: unknown;
    datArtifact?: unknown;
    failureScreenshot?: unknown;
  },
  code: Ds160ReviewFailureCode,
): Record<string, unknown> {
  const message = ds160ReviewFailureMessage(code);
  return {
    ...base,
    status: "action_required",
    reason: message,
    error: {
      name: "OfficialReviewVerificationError",
      code,
      message,
    },
    ...(result.applicationId ? { applicationId: result.applicationId } : {}),
    ...(result.lastCheckpoint ? { lastCheckpoint: result.lastCheckpoint } : {}),
    ...(result.datArtifact ? { datArtifact: result.datArtifact } : {}),
    ...(result.failureScreenshot ? { failureScreenshot: result.failureScreenshot } : {}),
    reviewVerification: {
      status: code === "DS160_REVIEW_UNVERIFIED" ? "unverified" : "failed",
      evidencePreserved: true,
      finalSubmission: "not_started",
    },
  };
}

const SUBMISSION_QUEUE_WORKER_ID =
  process.env.SUBMISSION_SERVICE_WORKER_ID?.trim() || `submission-service-${process.pid}`;
const parsedSubmissionQueueLeaseSeconds = Number.parseInt(
  process.env.SUBMISSION_SERVICE_QUEUE_LEASE_SECONDS ?? "900",
  10,
);
const SUBMISSION_QUEUE_LEASE_SECONDS = Number.isFinite(parsedSubmissionQueueLeaseSeconds)
  ? Math.max(60, parsedSubmissionQueueLeaseSeconds)
  : 900;
const STALE_QUEUE_TIMEOUT_MS = Number.parseInt(
  process.env.VIZA_SUBMISSION_QUEUE_STALE_MS ?? String(10 * 60 * 1000),
  10,
);
const VN_LIVE_PROCESSING_TIMEOUT_MS = Math.max(
  STALE_QUEUE_TIMEOUT_MS,
  Number.parseInt(
    process.env.VN_LIVE_PROCESSING_TIMEOUT_MS ?? String(45 * 60 * 1000),
    10,
  ),
);
const DS160_LIVE_PROCESSING_TIMEOUT_MS = Math.max(
  STALE_QUEUE_TIMEOUT_MS,
  (Number.parseInt(process.env.DS160_LIVE_MAX_DURATION_SECONDS ?? "1800", 10) + 300) * 1000,
);
const STALE_QUEUE_MAINTENANCE_INTERVAL_MS = Math.max(
  60_000,
  Number.parseInt(
    process.env.VIZA_SUBMISSION_QUEUE_STALE_MAINTENANCE_INTERVAL_MS ?? String(30 * 60 * 1000),
    10,
  ),
);
const STALE_QUEUE_MAINTENANCE_BATCH_SIZE = Math.max(
  1,
  Math.min(
    500,
    Number.parseInt(process.env.VIZA_SUBMISSION_QUEUE_STALE_MAINTENANCE_BATCH_SIZE ?? "100", 10),
  ),
);
const STALE_QUEUE_STATUSES: SubmissionQueueItem["status"][] = [
  "pending",
  "processing",
  "ds160_prefill_pending",
  "ds160_prefill_processing",
  "ds160_live_assisted_pending",
  "ds160_live_assisted_processing",
  "ds160_proof_pending",
  "ds160_proof_processing",
  "fv_prefill_pending",
  "fv_prefill_processing",
  "france_live_assisted_pending",
  "france_live_processing",
  "uk_prefill_pending",
  "uk_prefill_processing",
  "uk_live_assisted_pending",
  "uk_live_processing",
  "vn_dry_run_pending",
  "vn_dry_run_processing",
  "vn_live_assisted_pending",
  "vn_live_assisted_processing",
  "vn_payment_pending",
  "vn_payment_processing",
  "vn_prearrival_dry_run_pending",
  "vn_prearrival_dry_run_processing",
  "vn_prearrival_live_assisted_scheduled",
  "vn_prearrival_live_assisted_pending",
  "vn_prearrival_live_assisted_processing",
  "sgac_dry_run_pending",
  "sgac_dry_run_processing",
  "sgac_live_assisted_pending",
  "sgac_live_assisted_processing",
  "mdac_dry_run_pending",
  "mdac_dry_run_processing",
  "mdac_live_assisted_pending",
  "mdac_live_assisted_processing",
  "tdac_dry_run_pending",
  "tdac_dry_run_processing",
  "tdac_live_assisted_scheduled",
  "tdac_live_assisted_pending",
  "tdac_live_assisted_processing",
  "id_c1_live_assisted_pending",
  "id_c1_live_assisted_processing",
  "id_c1_payment_processing",
  "id_b1_evoa_live_assisted_pending",
  "id_b1_evoa_live_assisted_processing",
  "id_b1_evoa_payment_processing",
  "phetravel_dry_run_pending",
  "phetravel_dry_run_processing",
  "phetravel_live_assisted_scheduled",
  "phetravel_live_assisted_pending",
  "phetravel_live_assisted_processing",
  "vn_prefill_pending",
  "vn_prefill_processing",
  "au_prefill_pending",
  "au_prefill_processing",
];

function parseProviderList(raw: string): Set<string> {
  return new Set(
    raw
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
}

function parseProviderAllowlist(): Set<string> {
  return parseProviderList(
    process.env.SUBMISSION_SERVICE_PROVIDER_ALLOWLIST?.trim() ||
      process.env.VIZA_SUBMISSION_PROVIDER_ALLOWLIST?.trim() ||
      "",
  );
}

const SUBMISSION_PROVIDER_ALLOWLIST = parseProviderAllowlist();
// Providers served by a dedicated worker elsewhere (DS-160 runs in US East).
const SUBMISSION_PROVIDER_DENYLIST = parseProviderList(
  process.env.SUBMISSION_SERVICE_PROVIDER_DENYLIST?.trim() ?? "",
);
const VN_STATUS_CHECKS_ENABLED = readBooleanEnv(
  "SUBMISSION_SERVICE_VN_STATUS_CHECKS_ENABLED",
  true,
);
const TARGET_FAILED_RETRY_ENABLED = /^(1|true|yes|on)$/i.test(
  process.env.SUBMISSION_SERVICE_TARGET_RETRY_FAILED ?? "",
);
const LEGACY_US_APPOINTMENT_POLL_ENABLED = readBooleanEnv(
  "SUBMISSION_SERVICE_LEGACY_US_APPOINTMENT_POLL_ENABLED",
  true,
);
const RUNNER_JOB_CONSUMER_ENABLED = readBooleanEnv(
  "SUBMISSION_SERVICE_RUNNER_JOB_CONSUMER_ENABLED",
  true,
);
// Queue polling is opt-in so a developer workstation cannot accidentally
// compete with the production Fly worker for applicant submissions.
const LEGACY_SUBMISSION_QUEUE_ENABLED = readBooleanEnv(
  "SUBMISSION_SERVICE_LEGACY_QUEUE_ENABLED",
  false,
);
const VN_CLOUD_QUEUE_ENABLED = readBooleanEnv(
  "VN_CLOUD_QUEUE_ENABLED",
  false,
);
const INDONESIA_QUEUE_ENABLED = readBooleanEnv(
  "SUBMISSION_SERVICE_INDONESIA_QUEUE_ENABLED",
  false,
);
const RUNNER_JOB_COUNTRY = process.env.RUNNER_JOB_COUNTRY?.trim().toLowerCase() || undefined;
const RUNNER_MACHINE_KIND = (
  process.env.RUNNER_MACHINE_KIND?.trim().toLowerCase() || ""
) as RunnerMachineKind | "";

function isSubmissionDryRunMode(): boolean {
  return process.env.VIZA_SUBMISSION_DRY_RUN === "1";
}

function isDryRunQueueItem(item: SubmissionQueueItem): boolean {
  return (
    item.mode === "dry_run" ||
    item.status.startsWith("vn_dry_run_") ||
    item.status.startsWith("sgac_dry_run_") ||
    item.status.startsWith("mdac_dry_run_") ||
    item.status.startsWith("tdac_dry_run_") ||
    item.status.startsWith("phetravel_dry_run_") ||
    item.status.startsWith("vn_prearrival_dry_run_")
  );
}

/** Portal prefill/live handlers below — must not be swallowed by the global dry-run gate. */
function hasDedicatedPortalQueueHandler(item: SubmissionQueueItem): boolean {
  return (
    isUkJob(item) ||
    isAuJob(item) ||
    isFvJob(item) ||
    isDs160Job(item) ||
    isDs160ProofJob(item) ||
    isVnJob(item) ||
    isSgacJob(item) ||
    isMdacJob(item) ||
    isTdacJob(item) ||
    isPhEtravelJob(item)
  );
}

function isLiveAssistedQueueItem(item: SubmissionQueueItem): boolean {
  return (
    item.mode === "live_assisted" ||
    item.status.startsWith("ds160_live_assisted_") ||
    item.status.startsWith("ds160_proof_") ||
    item.status.startsWith("france_live_") ||
    item.status.startsWith("uk_live_") ||
    item.status.startsWith("vn_cloud_live_") ||
    item.status.startsWith("vn_live_assisted_") ||
    item.status.startsWith("vn_prearrival_live_assisted_") ||
    item.status.startsWith("sgac_live_assisted_") ||
    item.status.startsWith("mdac_live_assisted_") ||
    item.status.startsWith("tdac_live_assisted_") ||
    item.status.startsWith("id_c1_payment_") ||
    item.status.startsWith("id_c1_live_assisted_") ||
    item.status.startsWith("id_b1_evoa_payment_") ||
    item.status.startsWith("id_b1_evoa_live_assisted_") ||
    item.status.startsWith("phetravel_live_assisted_") ||
    item.provider === "france_visas_live" ||
    item.provider === "uk_standard_visitor_live" ||
    item.provider === "vietnam_evisa_live" ||
    item.provider === "vietnam_prearrival_live" ||
    item.provider === "sg_arrival_card_live" ||
    item.provider === "malaysia_mdac_live" ||
    item.provider === "thailand_tdac_live" ||
    item.provider === "indonesia_c1_live" ||
    item.provider === "indonesia_b1_evoa_live" ||
    item.provider === "philippines_etravel_live" ||
    item.provider === "ceac_proof"
  );
}

function isUkLiveAssistedQueueItem(item: SubmissionQueueItem): boolean {
  return (
    item.mode === "live_assisted" ||
    item.status === "uk_live_assisted_pending" ||
    item.status.startsWith("uk_live_") ||
    item.provider === "uk_standard_visitor_live"
  );
}

function isDs160LiveAssistedQueueItem(item: SubmissionQueueItem): boolean {
  return item.mode === "live_assisted" || item.status === "ds160_live_assisted_pending";
}

function isLegacyRealSubmitEnabled(): boolean {
  return process.env.VIZA_ALLOW_LEGACY_REAL_SUBMIT === "1";
}

function redactIdentifier(value: string | null | undefined): string {
  if (!value) return "(none)";
  if (value.length <= 8) return "<redacted>";
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

function createRunId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// ─── Supabase data loaders ───────────────────────────────────────────────────

async function fetchPendingItems(input: {
  concurrency: number;
  targetJobId?: string | null;
}): Promise<SubmissionQueueItem[]> {
  const claimLimit = input.targetJobId ? 1 : claimBatchLimitForConcurrency(input.concurrency);
  const indonesiaItems = INDONESIA_QUEUE_ENABLED
    ? await claimPendingIndonesiaQueueItems(supabase, {
        workerId: SUBMISSION_QUEUE_WORKER_ID,
        limit: claimLimit,
        leaseSeconds: SUBMISSION_QUEUE_LEASE_SECONDS,
        targetJobId: input.targetJobId ?? null,
        maxAttempts: MAX_ATTEMPTS,
      })
    : [];
  if (input.targetJobId && indonesiaItems.length > 0) {
    return indonesiaItems;
  }
  const remainingAfterIndonesia = Math.max(0, claimLimit - indonesiaItems.length);
  const cloudVietnamItems = VN_CLOUD_QUEUE_ENABLED && remainingAfterIndonesia > 0
    ? await claimPendingVietnamCloudQueueItems(supabase, {
        workerId: SUBMISSION_QUEUE_WORKER_ID,
        limit: remainingAfterIndonesia,
        leaseSeconds: SUBMISSION_QUEUE_LEASE_SECONDS,
        targetJobId: input.targetJobId ?? null,
        maxAttempts: MAX_ATTEMPTS,
      })
    : [];
  if (input.targetJobId && cloudVietnamItems.length > 0) {
    return cloudVietnamItems;
  }

  const claimedDedicatedItems = [...indonesiaItems, ...cloudVietnamItems];
  if (!LEGACY_SUBMISSION_QUEUE_ENABLED || claimedDedicatedItems.length >= claimLimit) {
    return claimedDedicatedItems
      .slice(0, claimLimit)
      .sort((left, right) => queuePriority(left) - queuePriority(right));
  }

  const items = await claimPendingSubmissionQueueItems(supabase, {
    workerId: SUBMISSION_QUEUE_WORKER_ID,
    limit: claimLimit - claimedDedicatedItems.length,
    leaseSeconds: SUBMISSION_QUEUE_LEASE_SECONDS,
    targetJobId: input.targetJobId ?? null,
    maxAttempts: MAX_ATTEMPTS,
    providerAllowlist: Array.from(SUBMISSION_PROVIDER_ALLOWLIST),
    providerDenylist: Array.from(SUBMISSION_PROVIDER_DENYLIST),
    allowFailed: Boolean(input.targetJobId && TARGET_FAILED_RETRY_ENABLED),
  });
  const mergedItems = [...claimedDedicatedItems, ...items].filter(
    (item, index, all) => all.findIndex((candidate) => candidate.id === item.id) === index,
  );
  return mergedItems
    .slice(0, claimLimit)
    .sort((left, right) => queuePriority(left) - queuePriority(right));
}

function queuePriority(item: SubmissionQueueItem): number {
  if (item.status === "sgac_live_assisted_scheduled") return 0;
  if (item.status === "sgac_live_assisted_pending") return 0;
  if (item.status === "mdac_live_assisted_scheduled") return 0;
  if (item.status === "mdac_live_assisted_pending") return 0;
  if (item.status === "tdac_live_assisted_scheduled") return 0;
  if (item.status === "tdac_live_assisted_pending") return 0;
  if (item.status === "id_c1_live_assisted_pending") return 0;
  if (item.status === "id_b1_evoa_live_assisted_pending") return 0;
  if (item.status === "phetravel_live_assisted_scheduled") return 0;
  if (item.status === "phetravel_live_assisted_pending") return 0;
  if (item.status === "vn_prearrival_live_assisted_scheduled") return 0;
  if (item.status === "vn_prearrival_live_assisted_pending") return 0;
  if (item.status === "sgac_dry_run_pending") return 1;
  if (item.status === "mdac_dry_run_pending") return 1;
  if (item.status === "tdac_dry_run_pending") return 1;
  if (item.status === "phetravel_dry_run_pending") return 1;
  if (item.status === "vn_prearrival_dry_run_pending") return 1;
  if (item.status === "vn_cloud_live_pending") return 2;
  if (item.status === "vn_live_assisted_pending") return 2;
  if (item.status === "uk_live_assisted_pending") return 2;
  if (item.status === "vn_dry_run_pending") return 3;
  return 10;
}

function isDs160Job(item: SubmissionQueueItem): boolean {
  return item.status === "ds160_prefill_pending" || item.status === "ds160_live_assisted_pending";
}

function isDs160ProofJob(item: SubmissionQueueItem): boolean {
  return item.status === "ds160_proof_pending" || item.provider === "ceac_proof";
}

function isFvJob(item: SubmissionQueueItem): boolean {
  return (
    item.status === "fv_prefill_pending" ||
    item.status === "france_live_assisted_pending" ||
    item.provider === "france_visas_live"
  );
}

function isUkJob(item: SubmissionQueueItem): boolean {
  return (
    item.status === "uk_prefill_pending" ||
    item.status === "uk_live_assisted_pending" ||
    item.status.startsWith("uk_prefill_") ||
    item.status.startsWith("uk_live_") ||
    item.provider === "uk_standard_visitor" ||
    item.provider === "uk_standard_visitor_live"
  );
}

function isVnJob(item: SubmissionQueueItem): boolean {
  return (
    item.status === "vn_prefill_pending" ||
    item.status === "vn_cloud_live_pending" ||
    item.status === "vn_live_assisted_pending" ||
    item.status === "vn_payment_pending"
  );
}

function isSgacJob(item: SubmissionQueueItem): boolean {
  return item.status === "sgac_live_assisted_pending" || item.status === "sgac_live_assisted_scheduled";
}

function isMdacJob(item: SubmissionQueueItem): boolean {
  return (
    item.status === "mdac_live_assisted_pending" ||
    item.status === "mdac_live_assisted_scheduled" ||
    item.provider === "malaysia_mdac_live"
  );
}

function isTdacJob(item: SubmissionQueueItem): boolean {
  return (
    item.status === "tdac_live_assisted_pending" ||
    item.status === "tdac_live_assisted_scheduled" ||
    item.provider === "thailand_tdac_live"
  );
}

function isPhEtravelJob(item: SubmissionQueueItem): boolean {
  return (
    item.status === "phetravel_live_assisted_pending" ||
    item.status === "phetravel_live_assisted_scheduled" ||
    item.provider === "philippines_etravel_live"
  );
}

function isVietnamPrearrivalJob(item: SubmissionQueueItem): boolean {
  return (
    item.status === "vn_prearrival_live_assisted_pending" ||
    item.status === "vn_prearrival_live_assisted_scheduled" ||
    item.provider === "vietnam_prearrival_live"
  );
}

function isIndonesiaJob(item: SubmissionQueueItem): boolean {
  return (
    item.status === "id_c1_live_assisted_pending" ||
    item.status === "id_b1_evoa_live_assisted_pending" ||
    item.provider === "indonesia_c1_live" ||
    item.provider === "indonesia_b1_evoa_live"
  );
}

function isAuJob(item: SubmissionQueueItem): boolean {
  return item.status === "au_prefill_pending";
}

const VIETNAM_COUNTRY_ALIASES = new Set(["VN", "VIETNAM", "VIET_NAM"]);
const VIETNAM_EVISA_TYPES = new Set([
  "VN_E_VISA",
  "VIETNAM_E_VISA",
  "E_VISA_TOURISM",
  "EVISA_TOURISM",
  "TOURIST_E_VISA",
  "TOURIST_EVISA",
]);
const VIETNAM_PREARRIVAL_TYPES = new Set(["VN_PREARRIVAL_DECLARATION"]);

const SINGAPORE_COUNTRY_ALIASES = new Set(["SG", "SINGAPORE"]);
const SG_ARRIVAL_CARD_TYPES = new Set(["SG_ARRIVAL_CARD"]);
const MALAYSIA_COUNTRY_ALIASES = new Set(["MY", "MALAYSIA"]);
const MY_MDAC_TYPES = new Set(["MY_MDAC_ARRIVAL_CARD"]);
const THAILAND_COUNTRY_ALIASES = new Set(["TH", "THAILAND"]);
const TH_TDAC_TYPES = new Set(["TH_TDAC_ARRIVAL_CARD"]);
const PHILIPPINES_COUNTRY_ALIASES = new Set(["PH", "PHILIPPINES"]);
const PH_ETRAVEL_TYPES = new Set(["PH_ETRAVEL_ARRIVAL_CARD", "PH_ETRAVEL_DEPARTURE_CARD"]);

type QueueRoutingApplication = Pick<Application, "id" | "country" | "visa_type">;

function normalizeQueueRoutingValue(value: string | null | undefined): string {
  return (value ?? "").trim().toUpperCase().replace(/[\s/-]+/g, "_");
}

function isVietnamApplicationMetadata(application: QueueRoutingApplication | null): boolean {
  if (!application) return false;
  return (
    VIETNAM_COUNTRY_ALIASES.has(normalizeQueueRoutingValue(application.country)) &&
    VIETNAM_EVISA_TYPES.has(normalizeQueueRoutingValue(application.visa_type))
  );
}

function isSgArrivalCardApplicationMetadata(application: QueueRoutingApplication | null): boolean {
  if (!application) return false;
  return (
    SINGAPORE_COUNTRY_ALIASES.has(normalizeQueueRoutingValue(application.country)) &&
    SG_ARRIVAL_CARD_TYPES.has(normalizeQueueRoutingValue(application.visa_type))
  );
}

function isMalaysiaMdacApplicationMetadata(application: QueueRoutingApplication | null): boolean {
  if (!application) return false;
  return (
    MALAYSIA_COUNTRY_ALIASES.has(normalizeQueueRoutingValue(application.country)) &&
    MY_MDAC_TYPES.has(normalizeQueueRoutingValue(application.visa_type))
  );
}

function isThailandTdacApplicationMetadata(application: QueueRoutingApplication | null): boolean {
  if (!application) return false;
  return (
    THAILAND_COUNTRY_ALIASES.has(normalizeQueueRoutingValue(application.country)) &&
    TH_TDAC_TYPES.has(normalizeQueueRoutingValue(application.visa_type))
  );
}

function isPhilippinesEtravelApplicationMetadata(application: QueueRoutingApplication | null): boolean {
  if (!application) return false;
  return (
    PHILIPPINES_COUNTRY_ALIASES.has(normalizeQueueRoutingValue(application.country)) &&
    PH_ETRAVEL_TYPES.has(normalizeQueueRoutingValue(application.visa_type))
  );
}

function isVietnamPrearrivalApplicationMetadata(application: QueueRoutingApplication | null): boolean {
  if (!application) return false;
  return (
    VIETNAM_COUNTRY_ALIASES.has(normalizeQueueRoutingValue(application.country)) &&
    VIETNAM_PREARRIVAL_TYPES.has(normalizeQueueRoutingValue(application.visa_type))
  );
}

function isSgArrivalCardQueueItem(
  item: SubmissionQueueItem,
  application: QueueRoutingApplication | null = null,
): boolean {
  return (
    item.status.startsWith("sgac_") ||
    item.provider === "sg_arrival_card_dry_run" ||
    item.provider === "sg_arrival_card_live" ||
    isSgArrivalCardApplicationMetadata(application)
  );
}

function isMdacQueueItem(
  item: SubmissionQueueItem,
  application: QueueRoutingApplication | null = null,
): boolean {
  return (
    item.status.startsWith("mdac_") ||
    item.provider === "malaysia_mdac_dry_run" ||
    item.provider === "malaysia_mdac_live" ||
    isMalaysiaMdacApplicationMetadata(application)
  );
}

function isTdacQueueItem(
  item: SubmissionQueueItem,
  application: QueueRoutingApplication | null = null,
): boolean {
  return (
    item.status.startsWith("tdac_") ||
    item.provider === "thailand_tdac_dry_run" ||
    item.provider === "thailand_tdac_live" ||
    isThailandTdacApplicationMetadata(application)
  );
}

function isVietnamQueueMetadata(item: SubmissionQueueItem, application: QueueRoutingApplication | null): boolean {
  return (
    (item.status.startsWith("vn_") && !item.status.startsWith("vn_prearrival_")) ||
    item.provider === "vietnam_evisa_live" ||
    item.provider === "vietnam_evisa_dry_run" ||
    isVietnamApplicationMetadata(application)
  );
}

async function loadQueueRoutingApplication(applicationId: string): Promise<QueueRoutingApplication | null> {
  const { data, error } = await supabase
    .from("applications")
    .select("id, country, visa_type")
    .eq("id", applicationId)
    .maybeSingle();
  if (error) {
    console.warn(`[queue] Could not load application routing metadata for ${applicationId}: ${error.message}`);
    return null;
  }
  return (data ?? null) as QueueRoutingApplication | null;
}

async function normalizeVietnamQueueItem(item: SubmissionQueueItem): Promise<SubmissionQueueItem> {
  const application = await loadQueueRoutingApplication(item.application_id);
  if (!isVietnamQueueMetadata(item, application)) return item;
  if (item.status.startsWith("vn_payment_")) return item;

  const liveRequested = isLiveAssistedQueueItem(item);
  const cloudOnly = item.status.startsWith("vn_cloud_live_");
  const expectedStatus: SubmissionQueueItem["status"] = cloudOnly
    ? "vn_cloud_live_pending"
    : liveRequested
      ? "vn_live_assisted_pending"
      : "vn_dry_run_pending";
  const expectedProvider = liveRequested ? "vietnam_evisa_live" : "vietnam_evisa_dry_run";
  const expectedMode = liveRequested ? "live_assisted" : "dry_run";

  if (item.status === expectedStatus && item.provider === expectedProvider && item.mode === expectedMode) {
    return item;
  }

  const now = new Date().toISOString();
  const { error } = await supabase
    .from("submission_queue")
    .update({
      status: expectedStatus,
      mode: expectedMode,
      provider: expectedProvider,
      current_stage: "queued",
      heartbeat_at: now,
      updated_at: now,
    })
    .eq("id", item.id);
  if (error) {
    console.error(`[vn] Failed to normalize legacy queue ${redactIdentifier(item.id)}: ${error.message}`);
    return item;
  }

  console.warn(
    `[vn] Normalized legacy Vietnam queue ${redactIdentifier(item.id)} from status=${item.status} mode=${item.mode ?? "(null)"} provider=${item.provider ?? "(null)"} to ${expectedStatus}`,
  );
  return {
    ...item,
    status: expectedStatus,
    mode: expectedMode,
    provider: expectedProvider,
    heartbeat_at: now,
    updated_at: now,
  };
}

function isPhEtravelQueueItem(
  item: SubmissionQueueItem,
  application: QueueRoutingApplication | null = null,
): boolean {
  return (
    item.status.startsWith("phetravel_") ||
    item.provider === "philippines_etravel_dry_run" ||
    item.provider === "philippines_etravel_live" ||
    isPhilippinesEtravelApplicationMetadata(application)
  );
}

function isVietnamPrearrivalQueueItem(
  item: SubmissionQueueItem,
  application: QueueRoutingApplication | null = null,
): boolean {
  return (
    item.status.startsWith("vn_prearrival_") ||
    item.provider === "vietnam_prearrival_dry_run" ||
    item.provider === "vietnam_prearrival_live" ||
    isVietnamPrearrivalApplicationMetadata(application)
  );
}

async function normalizeSgacQueueItem(item: SubmissionQueueItem): Promise<SubmissionQueueItem> {
  const application = await loadQueueRoutingApplication(item.application_id);
  if (!isSgArrivalCardQueueItem(item, application)) return item;
  if (item.status === "sgac_live_assisted_scheduled") return item;

  const liveRequested = isLiveAssistedQueueItem(item);
  const expectedStatus: SubmissionQueueItem["status"] = liveRequested
    ? "sgac_live_assisted_pending"
    : "sgac_dry_run_pending";
  const expectedProvider = liveRequested ? "sg_arrival_card_live" : "sg_arrival_card_dry_run";
  const expectedMode = liveRequested ? "live_assisted" : "dry_run";

  if (item.status === expectedStatus && item.provider === expectedProvider && item.mode === expectedMode) {
    return item;
  }

  const now = new Date().toISOString();
  const { error } = await supabase
    .from("submission_queue")
    .update({
      status: expectedStatus,
      mode: expectedMode,
      provider: expectedProvider,
      current_stage: "queued",
      heartbeat_at: now,
      updated_at: now,
    })
    .eq("id", item.id);
  if (error) {
    console.error(`[sgac] Failed to normalize queue ${redactIdentifier(item.id)}: ${error.message}`);
    return item;
  }

  console.warn(
    `[sgac] Normalized queue ${redactIdentifier(item.id)} from status=${item.status} mode=${item.mode ?? "(null)"} provider=${item.provider ?? "(null)"} to ${expectedStatus}`,
  );
  return {
    ...item,
    status: expectedStatus,
    mode: expectedMode,
    provider: expectedProvider,
    heartbeat_at: now,
    updated_at: now,
  };
}

async function normalizeDigitalArrivalCardQueueItem(item: SubmissionQueueItem): Promise<SubmissionQueueItem> {
  if (
    TARGET_FAILED_RETRY_ENABLED
    && process.env.SUBMISSION_SERVICE_TARGET_JOB_ID?.trim() === item.id
  ) {
    return item;
  }

  const application = await loadQueueRoutingApplication(item.application_id);
  const isMdac = isMdacQueueItem(item, application);
  const isTdac = isTdacQueueItem(item, application);
  const isPhEtravel = isPhEtravelQueueItem(item, application);
  const isVnPrearrival = isVietnamPrearrivalQueueItem(item, application);
  if (!isMdac && !isTdac && !isPhEtravel && !isVnPrearrival) return item;
  if (isMdac && item.status === "mdac_live_assisted_scheduled") return item;
  if (isTdac && item.status === "tdac_live_assisted_scheduled") return item;
  if (isPhEtravel && item.status === "phetravel_live_assisted_scheduled") return item;
  if (isVnPrearrival && item.status === "vn_prearrival_live_assisted_scheduled") return item;

  const liveRequested = isLiveAssistedQueueItem(item);
  const expectedStatus: SubmissionQueueItem["status"] = isMdac
    ? liveRequested
      ? "mdac_live_assisted_pending"
      : "mdac_dry_run_pending"
    : isTdac
      ? liveRequested
        ? "tdac_live_assisted_pending"
        : "tdac_dry_run_pending"
      : isPhEtravel
        ? liveRequested
          ? "phetravel_live_assisted_pending"
          : "phetravel_dry_run_pending"
        : liveRequested
          ? "vn_prearrival_live_assisted_pending"
          : "vn_prearrival_dry_run_pending";
  const expectedProvider = isMdac
    ? liveRequested
      ? "malaysia_mdac_live"
      : "malaysia_mdac_dry_run"
    : isTdac
      ? liveRequested
        ? "thailand_tdac_live"
        : "thailand_tdac_dry_run"
      : isPhEtravel
        ? liveRequested
          ? "philippines_etravel_live"
          : "philippines_etravel_dry_run"
        : liveRequested
          ? "vietnam_prearrival_live"
          : "vietnam_prearrival_dry_run";
  const expectedMode = liveRequested ? "live_assisted" : "dry_run";

  if (item.status === expectedStatus && item.provider === expectedProvider && item.mode === expectedMode) {
    return item;
  }

  const now = new Date().toISOString();
  const { error } = await supabase
    .from("submission_queue")
    .update({
      status: expectedStatus,
      mode: expectedMode,
      provider: expectedProvider,
      current_stage: "queued",
      heartbeat_at: now,
      updated_at: now,
    })
    .eq("id", item.id);
  if (error) {
    console.error(`[arrival-card] Failed to normalize queue ${redactIdentifier(item.id)}: ${error.message}`);
    return item;
  }

  return {
    ...item,
    status: expectedStatus,
    mode: expectedMode,
    provider: expectedProvider,
    heartbeat_at: now,
    updated_at: now,
  };
}

async function markProcessing(queueId: string): Promise<void> {
  await supabase
    .from("submission_queue")
    .update({ status: "processing", updated_at: new Date().toISOString() })
    .eq("id", queueId);
}

async function markDone(queueId: string): Promise<void> {
  await supabase
    .from("submission_queue")
    .update({ status: "done", updated_at: new Date().toISOString() })
    .eq("id", queueId);
}

async function incrementFailure(
  queueId: string,
  attempts: number,
  lastError: string
): Promise<void> {
  const newAttempts = attempts + 1;
  const newStatus = newAttempts >= MAX_ATTEMPTS ? "failed" : "pending";

  await supabase
    .from("submission_queue")
    .update({
      status: newStatus,
      attempts: newAttempts,
      last_error: lastError,
      updated_at: new Date().toISOString(),
    })
    .eq("id", queueId);
}

async function loadApplicantData(applicationId: string): Promise<{
  profile: ApplicantProfile;
  application: Application;
  documents: ApplicationDocument[];
}> {
  const { data: application, error: appError } = await supabase
    .from("applications")
    .select("*")
    .eq("id", applicationId)
    .single();

  if (appError || !application) {
    throw new Error(`Application ${applicationId} not found: ${appError?.message}`);
  }

  const { data: profile, error: profileError } = await supabase
    .from("applicant_profiles")
    .select("*")
    .eq("id", application.applicant_id)
    .single();

  if (profileError || !profile) {
    throw new Error(`Applicant profile not found: ${profileError?.message}`);
  }

  const { data: documents, error: docsError } = await supabase
    .from("application_documents")
    .select("*")
    .eq("application_id", applicationId);

  if (docsError) {
    throw new Error(`Failed to load documents: ${docsError.message}`);
  }

  const normalizedDocuments = ((documents ?? []) as Array<ApplicationDocument & { filename?: string | null }>).map((doc) => ({
    ...doc,
    file_name: doc.file_name ?? doc.filename ?? null,
  }));

  return { profile, application, documents: normalizedDocuments };
}

async function updateApplicationSubmitted(
  applicationId: string,
  confirmationNumber: string
): Promise<void> {
  await supabase
    .from("applications")
    .update({
      status: "submitted",
      confirmation_number: confirmationNumber,
      submitted_at: new Date().toISOString(),
    })
    .eq("id", applicationId);
}

// ─── Document downloader ─────────────────────────────────────────────────────

async function downloadDocuments(
  documents: ApplicationDocument[],
  tempDir: string
): Promise<Map<string, string>> {
  const localPaths = new Map<string, string>();

  for (const doc of documents) {
    if (!doc.storage_path) continue;

    const { data, error } = await supabase.storage
      .from("application-documents")
      .download(doc.storage_path);

    if (error || !data) {
      console.warn(`[download] Could not download ${doc.document_type}: ${error?.message}`);
      continue;
    }

    const fileName = doc.file_name ?? `${doc.document_type}.bin`;
    const localPath = path.join(tempDir, fileName);
    const buffer = Buffer.from(await data.arrayBuffer());
    fs.writeFileSync(localPath, buffer);
    localPaths.set(doc.document_type, localPath);
    console.log(`[download] ${doc.document_type} → ${localPath}`);
  }

  return localPaths;
}

function firstLocalDocumentPath(
  localDocPaths: Map<string, string>,
  documentTypes: readonly string[]
): string | undefined {
  for (const documentType of documentTypes) {
    const localPath = localDocPaths.get(documentType);
    if (localPath) return localPath;
  }
  return undefined;
}

async function loadReusableApplicantDocuments(
  applicantId: string,
  currentApplicationId: string,
  currentDocuments: ApplicationDocument[],
): Promise<ApplicationDocument[]> {
  const { data: applications, error: appError } = await supabase
    .from("applications")
    .select("id")
    .eq("applicant_id", applicantId);
  if (appError) {
    console.warn(`[indonesia] Could not load sibling applications for reusable documents: ${appError.message}`);
    return currentDocuments;
  }

  const applicationIds = ((applications ?? []) as Array<{ id: string }>)
    .map((row) => row.id)
    .filter((id) => id && id !== currentApplicationId);
  if (applicationIds.length === 0) return currentDocuments;

  const { data: siblingDocs, error: docsError } = await supabase
    .from("application_documents")
    .select("*")
    .in("application_id", applicationIds);
  if (docsError) {
    console.warn(`[indonesia] Could not load reusable applicant documents: ${docsError.message}`);
    return currentDocuments;
  }

  const normalizedSiblingDocuments = (
    (siblingDocs ?? []) as Array<ApplicationDocument & { filename?: string | null }>
  ).map((doc) => ({
      ...doc,
      file_name: doc.file_name ?? doc.filename ?? null,
    }));
  return selectIndonesiaSubmissionDocuments(currentDocuments, normalizedSiblingDocuments);
}

function firstLocalDocumentPathMatching(
  localDocPaths: Map<string, string>,
  patterns: readonly RegExp[],
): string | undefined {
  const matches = Array.from(localDocPaths.entries()).filter(([documentType]) =>
    patterns.some((pattern) => pattern.test(documentType)),
  );
  const imageMatch = matches.find(([, localPath]) =>
    /\.(?:jpe?g|png|webp)$/i.test(localPath),
  );
  if (imageMatch) return imageMatch[1];
  const nonPdfMatch = matches.find(([, localPath]) => !/\.pdf$/i.test(localPath));
  if (nonPdfMatch) return nonPdfMatch[1];
  return matches[0]?.[1];
}

async function downloadLatestUserPhotoDocument(
  authUserId: string | null | undefined,
  tempDir: string,
): Promise<string | undefined> {
  if (!authUserId) return undefined;

  const { data: folders, error: folderError } = await supabase.storage
    .from("application-documents")
    .list(authUserId, { limit: 100 });
  if (folderError) {
    console.warn(`[phetravel] Could not list user photo folders: ${folderError.message}`);
    return undefined;
  }

  const candidates: Array<{ path: string; createdAt: string }> = [];
  for (const folder of folders ?? []) {
    if (folder.metadata?.size) continue;
    const { data: files, error: fileError } = await supabase.storage
      .from("application-documents")
      .list(`${authUserId}/${folder.name}/photo`, { limit: 20 });
    if (fileError) continue;
    for (const file of files ?? []) {
      if (!/\.(?:jpe?g|png|webp)$/i.test(file.name)) continue;
      candidates.push({
        path: `${authUserId}/${folder.name}/photo/${file.name}`,
        createdAt: file.created_at ?? file.updated_at ?? "",
      });
    }
  }

  candidates.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  const latest = candidates[0];
  if (!latest) return undefined;

  const { data, error } = await supabase.storage
    .from("application-documents")
    .download(latest.path);
  if (error || !data) {
    console.warn(`[phetravel] Could not download reusable user photo: ${error?.message}`);
    return undefined;
  }

  const ext = path.extname(latest.path) || ".jpg";
  const localPath = path.join(tempDir, `ph-etravel-profile-photo${ext}`);
  fs.writeFileSync(localPath, Buffer.from(await data.arrayBuffer()));
  console.log("[phetravel] Reusing latest user photo for eGovPH profile onboarding.");
  return localPath;
}

// ─── Playwright form filler ──────────────────────────────────────────────────

async function fillField(
  page: import("@playwright/test").Page,
  mapping: FormFieldMapping,
  value: string | null
): Promise<void> {
  if (!value) return;

  const selectors = mapping.selector.split(",").map((s) => s.trim());
  let filled = false;

  for (const selector of selectors) {
    try {
      const el = page.locator(selector).first();
      const count = await el.count();
      if (count === 0) continue;

      if (mapping.type === "select") {
        await el.selectOption(value, { timeout: 5_000 });
      } else if (mapping.type === "date") {
        await el.fill(value, { timeout: 5_000 });
      } else {
        await el.fill(value, { timeout: 5_000 });
      }

      filled = true;
      break;
    } catch {
      // try next selector
    }
  }

  if (!filled) {
    console.warn(`[form] Could not fill field "${mapping.label}" — no matching selector`);
  }
}

async function uploadFile(
  page: import("@playwright/test").Page,
  mapping: FormFieldMapping,
  localPath: string
): Promise<void> {
  const selectors = mapping.selector.split(",").map((s) => s.trim());

  for (const selector of selectors) {
    try {
      const el = page.locator(selector).first();
      const count = await el.count();
      if (count === 0) continue;

      await el.setInputFiles(localPath, { timeout: 10_000 });
      console.log(`[form] Uploaded ${mapping.label}`);
      return;
    } catch {
      // try next selector
    }
  }

  console.warn(`[form] Could not upload "${mapping.label}" — no matching file input`);
}

async function submitApplication(
  profile: ApplicantProfile,
  application: Application,
  localDocPaths: Map<string, string>
): Promise<string> {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  try {
    console.log(`[playwright] Navigating to ${EVISA_PORTAL_URL}`);
    await page.goto(EVISA_PORTAL_URL, { waitUntil: "networkidle", timeout: 60_000 });

    // TODO: If portal requires account login/creation, add those steps here
    // e.g. await page.click('[href*="register"]'); await page.fill('#email', ...);

    // Step 1 — Personal info
    console.log("[playwright] Filling personal information");
    for (const [key, mapping] of Object.entries(personalInfoMappings)) {
      const value = profile[key as keyof ApplicantProfile] as string | null;
      await fillField(page, mapping, value);
    }
    await page.locator(NEXT_BUTTON_SELECTOR).first().click({ timeout: 10_000 });
    await page.waitForLoadState("networkidle", { timeout: 30_000 });

    // Step 2 — Passport info
    console.log("[playwright] Filling passport information");
    for (const [key, mapping] of Object.entries(passportMappings)) {
      const value = profile[key as keyof ApplicantProfile] as string | null;
      await fillField(page, mapping, value);
    }
    await page.locator(NEXT_BUTTON_SELECTOR).first().click({ timeout: 10_000 });
    await page.waitForLoadState("networkidle", { timeout: 30_000 });

    // Step 3 — Travel info
    console.log("[playwright] Filling travel information");
    for (const [key, mapping] of Object.entries(travelInfoMappings)) {
      const value = application[key as keyof Application] as string | null;
      await fillField(page, mapping, value);
    }
    await page.locator(NEXT_BUTTON_SELECTOR).first().click({ timeout: 10_000 });
    await page.waitForLoadState("networkidle", { timeout: 30_000 });

    // Step 4 — Document uploads
    console.log("[playwright] Uploading documents");
    for (const [docType, mapping] of Object.entries(documentUploadMappings)) {
      const localPath = localDocPaths.get(docType);
      if (localPath) {
        await uploadFile(page, mapping, localPath);
      }
    }
    await page.locator(NEXT_BUTTON_SELECTOR).first().click({ timeout: 10_000 });
    await page.waitForLoadState("networkidle", { timeout: 30_000 });

    // Final submit
    console.log("[playwright] Submitting final form");
    const submitBtn = page.locator('button[type="submit"], button:has-text("Submit Application"), button:has-text("Kirim")').first();
    await submitBtn.click({ timeout: 10_000 });
    await page.waitForLoadState("networkidle", { timeout: 60_000 });

    // Extract confirmation number
    const confirmationEl = page.locator(CONFIRMATION_NUMBER_SELECTOR).first();
    let confirmationNumber = "PENDING";
    try {
      await confirmationEl.waitFor({ timeout: 15_000 });
      confirmationNumber = (await confirmationEl.textContent())?.trim() ?? "PENDING";
    } catch {
      console.warn("[playwright] Could not extract confirmation number from success page");
    }

    console.log("[playwright] Submission successful — confirmation captured.");
    return confirmationNumber;
  } finally {
    await browser.close();
  }
}

// ─── DS-160 Data Loaders ────────────────────────────────────────────────────

const HAS_CJK = /[\u3400-\u4DBF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/;

function applyEnglishAliases(answers: Record<string, string>): void {
  for (const [key, value] of Object.entries(answers)) {
    if (!key.endsWith("_en")) continue;
    const baseKey = key.slice(0, -3);
    if (!baseKey) continue;

    const current = answers[baseKey];
    // An explicitly cleared canonical answer must not be replaced by a stale
    // English alias. Only a missing key or an existing native-script value may
    // use the English alias.
    if (current === undefined || HAS_CJK.test(current)) {
      answers[baseKey] = value;
    }
  }
}

function failedStatusForQueueStatus(status: SubmissionQueueItem["status"]): SubmissionQueueItem["status"] {
  if (status.startsWith("ds160_live_assisted_")) return "ds160_live_assisted_failed";
  if (status.startsWith("ds160_proof_")) return "ds160_proof_failed";
  if (status.startsWith("ds160_")) return "ds160_prefill_failed";
  if (status.startsWith("fv_")) return "fv_prefill_failed";
  if (status.startsWith("uk_")) return "uk_prefill_failed";
  if (status.startsWith("vn_live_assisted_")) return "vn_live_assisted_failed";
  if (status.startsWith("vn_dry_run_")) return "vn_dry_run_failed";
  if (status.startsWith("vn_prearrival_live_assisted_")) return "vn_prearrival_live_assisted_failed";
  if (status.startsWith("vn_prearrival_dry_run_")) return "vn_prearrival_dry_run_failed";
  if (status.startsWith("vn_prearrival_")) return "vn_prearrival_blocked";
  if (status.startsWith("vn_")) return "vn_prefill_failed";
  if (status.startsWith("sgac_live_assisted_")) return "sgac_live_assisted_failed";
  if (status.startsWith("sgac_dry_run_")) return "sgac_dry_run_failed";
  if (status.startsWith("sgac_")) return "sgac_blocked";
  if (status.startsWith("mdac_live_assisted_")) return "mdac_live_assisted_failed";
  if (status.startsWith("mdac_dry_run_")) return "mdac_dry_run_failed";
  if (status.startsWith("mdac_")) return "mdac_blocked";
  if (status.startsWith("tdac_live_assisted_")) return "tdac_live_assisted_failed";
  if (status.startsWith("tdac_dry_run_")) return "tdac_dry_run_failed";
  if (status.startsWith("tdac_")) return "tdac_blocked";
  if (status.startsWith("id_c1_live_assisted_")) return "id_c1_live_assisted_failed";
  if (status.startsWith("id_c1_payment_")) return "id_c1_payment_failed";
  if (status.startsWith("id_b1_evoa_live_assisted_")) return "id_b1_evoa_live_assisted_failed";
  if (status.startsWith("id_b1_evoa_payment_")) return "id_b1_evoa_payment_failed";
  if (status.startsWith("phetravel_live_assisted_")) return "phetravel_live_assisted_failed";
  if (status.startsWith("phetravel_dry_run_")) return "phetravel_dry_run_failed";
  if (status.startsWith("phetravel_")) return "phetravel_blocked";
  if (status.startsWith("au_")) return "au_prefill_failed";
  return "failed";
}

let lastStaleQueueMaintenanceAt = 0;

async function markStaleQueueItemsTimedOut(): Promise<void> {
  const nowMs = Date.now();
  if (!Number.isFinite(STALE_QUEUE_TIMEOUT_MS) || STALE_QUEUE_TIMEOUT_MS <= 0) return;
  if (nowMs - lastStaleQueueMaintenanceAt < STALE_QUEUE_MAINTENANCE_INTERVAL_MS) return;
  lastStaleQueueMaintenanceAt = nowMs;

  const now = new Date(nowMs);
  const { data, error } = await supabase.rpc("mark_stale_submission_queue_batch", {
    p_stale_before: new Date(nowMs - STALE_QUEUE_TIMEOUT_MS).toISOString(),
    p_vn_live_stale_before: new Date(nowMs - VN_LIVE_PROCESSING_TIMEOUT_MS).toISOString(),
    p_ds160_live_stale_before: new Date(nowMs - DS160_LIVE_PROCESSING_TIMEOUT_MS).toISOString(),
    p_limit: STALE_QUEUE_MAINTENANCE_BATCH_SIZE,
  });
  if (error) {
    console.error(`[queue-timeout] Failed to mark stale submission_queue rows: ${error.message}`);
    return;
  }

  const rows = (Array.isArray(data) ? data : []) as Array<{
    id: string;
    application_id: string;
    status: string;
    timed_out_status: string;
    timeout_seconds: number;
  }>;
  if (rows.length > 0) {
    console.warn(
      `[queue-timeout] Marked ${rows.length} stale queue item(s) timed out in one atomic maintenance batch at ${now.toISOString()}.`,
    );
  }
}

async function loadDs160Answers(
  applicationId: string,
  options: { prepareForCeac?: boolean; onRows?: (rows: VisaApplicationAnswer[]) => void } = {},
): Promise<Record<string, string>> {
  const { data, error } = await supabase
    .from("visa_application_answers")
    .select("field_name, value_text, value_json")
    .eq("application_id", applicationId);

  if (error) throw new Error(`Failed to load DS-160 answers: ${error.message}`);

  const rows = (data ?? []) as VisaApplicationAnswer[];
  options.onRows?.(rows);
  const answers = buildDs160AnswerMap(rows);

  if (options.prepareForCeac) {
    applyEnglishAliases(answers);
    deriveDS160Answers(answers);
  }

  return answers;
}

// ─── DS-160 Playwright Prefill ──────────────────────────────────────────────

async function prefillDs160(
  answers: Record<string, string>,
  profile: ApplicantProfile
): Promise<{ applicationId: string; retrievalUrl: string; datFilePath: string }> {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();

  try {
    console.log(`[ds160] Navigating to ${DS160_PORTAL_URL}`);
    await page.goto(DS160_PORTAL_URL, { waitUntil: "networkidle", timeout: 60_000 });

    // Fill form sections page by page
    for (const group of DS160_MAPPING_GROUPS) {
      console.log(`[ds160] Filling section: ${group.name}`);
      for (const [fieldName, mapping] of Object.entries(group.mappings)) {
        // Prefer answers from visa_application_answers; fall back to profile fields
        const value = answers[fieldName] ?? (profile as unknown as Record<string, unknown>)[fieldName] as string | null ?? null;
        if (!value) continue;

        await fillField(page, mapping, value);
      }

      // Navigate to next page
      try {
        const nextBtn = page.locator(DS160_NEXT_SELECTOR).first();
        const count = await nextBtn.count();
        if (count > 0) {
          await nextBtn.click({ timeout: 10_000 });
          await page.waitForLoadState("networkidle", { timeout: 30_000 });
        }
      } catch {
        console.warn(`[ds160] Could not navigate after ${group.name} section`);
      }
    }

    // Save the application (Save button triggers .dat download)
    console.log("[ds160] Saving application...");
    const saveBtn = page.locator(DS160_SAVE_SELECTOR).first();

    // Set up download listener before clicking save
    const downloadPromise = page.waitForEvent("download", { timeout: 30_000 });
    await saveBtn.click({ timeout: 10_000 });

    const download = await downloadPromise;
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ds160-dat-"));
    const datFilePath = path.join(tempDir, download.suggestedFilename() || "ds160.dat");
    await download.saveAs(datFilePath);
    console.log(`[ds160] .dat file saved to: ${datFilePath}`);

    // Extract Application ID from the page
    let ds160AppId = "PENDING";
    try {
      const appIdEl = page.locator('[id*="ApplicationID"], [class*="applicationId"], text=/AA[0-9]+/').first();
      await appIdEl.waitFor({ timeout: 15_000 });
      ds160AppId = (await appIdEl.textContent())?.trim() ?? "PENDING";
      // Extract just the ID pattern if mixed with other text
      const match = ds160AppId.match(/AA\d{10}/);
      if (match) ds160AppId = match[0];
    } catch {
      console.warn("[ds160] Could not extract Application ID from page");
    }

    // Build retrieval URL
    const retrievalUrl = ds160AppId !== "PENDING"
      ? `https://ceac.state.gov/GenNIV/Default.aspx?ApplicationID=${ds160AppId}`
      : "";

    console.log(
      `[ds160] Application metadata captured: applicationId=${redactIdentifier(ds160AppId)}, retrievalUrl=${retrievalUrl ? "<redacted>" : "(none)"}`,
    );

    return { applicationId: ds160AppId, retrievalUrl, datFilePath };
  } finally {
    await browser.close();
  }
}

// ─── DS-160 Storage Upload ──────────────────────────────────────────────────

async function uploadDs160Dat(
  datFilePath: string,
  applicationId: string,
  authUserId: string,
): Promise<string> {
  const storagePath = await uploadArtifact({
    authUserId,
    applicationId,
    country: "US",
    kind: "dat",
    ext: "dat",
    contentType: "application/octet-stream",
    filePath: datFilePath,
  });
  console.log("[ds160] .dat uploaded to private storage.");
  return storagePath;
}

type Ds160DatArtifactStatus =
  | { status: "available" }
  | { status: "unavailable"; failureStages: Array<"storage" | "metadata"> };

async function captureDs160ProofArtifacts(
  page: import("@playwright/test").Page,
  tempDir: string,
): Promise<Ds160ProofLocalPaths> {
  const paths: Ds160ProofLocalPaths = {};
  const confirmationPdfPath = path.join(tempDir, "ds160-confirmation.pdf");
  try {
    await page.emulateMedia({ media: "print" }).catch(() => undefined);
    await page.pdf({
      path: confirmationPdfPath,
      format: "Letter",
      printBackground: true,
      preferCSSPageSize: true,
    });
    paths.confirmationPdfPath = confirmationPdfPath;
    // This is the same official confirmation content CEAC's Email
    // Confirmation action sends. We expose it as a downloadable copy instead
    // of triggering an outbound CEAC email from the worker.
    paths.emailConfirmationPdfPath = confirmationPdfPath;
  } catch (err) {
    console.warn(
      `[ds160] Could not capture confirmation PDF: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const printApplicationButton = page
    .locator(
      [
        'input[type="submit"][value*="Print Application" i]',
        'input[type="button"][value*="Print Application" i]',
        'button:has-text("Print Application")',
        'a:has-text("Print Application")',
      ].join(", "),
    )
    .first();
  if ((await printApplicationButton.count().catch(() => 0)) === 0) {
    return paths;
  }
  const printApplicationDisabled = await printApplicationButton
    .evaluate((element) => {
      if (element instanceof HTMLInputElement || element instanceof HTMLButtonElement) {
        return element.disabled;
      }
      return element.getAttribute("aria-disabled") === "true";
    })
    .catch(() => false);
  if (printApplicationDisabled) {
    console.warn("[ds160] CEAC Print Application control is disabled on the submitted confirmation page.");
    return paths;
  }

  const applicationPdfPath = path.join(tempDir, "ds160-application.pdf");
  try {
    await page.evaluate(() => {
      window.print = () => undefined;
    }).catch(() => undefined);
    const popupPromise = page.waitForEvent("popup", { timeout: 8_000 }).catch(() => null);
    try {
      await printApplicationButton.click({ force: true, timeout: 10_000 });
    } catch {
      await printApplicationButton.evaluate((element) => {
        if (element instanceof HTMLElement) element.click();
      });
    }
    const popup = await popupPromise;
    if (popup) {
      await popup.waitForLoadState("domcontentloaded", { timeout: 20_000 }).catch(() => undefined);
      await popup.pdf({
        path: applicationPdfPath,
        format: "Letter",
        printBackground: true,
        preferCSSPageSize: true,
      });
      await popup.close().catch(() => undefined);
      paths.applicationPdfPath = applicationPdfPath;
    }
  } catch (err) {
    console.warn(
      `[ds160] Could not capture application PDF from CEAC Print Application: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  return paths;
}

async function uploadDs160ProofArtifacts(
  localPaths: Ds160ProofLocalPaths,
  applicationId: string,
  authUserId: string,
): Promise<Ds160ProofStoragePaths> {
  const uploaded: Ds160ProofStoragePaths = {};

  if (localPaths.confirmationPdfPath && fs.existsSync(localPaths.confirmationPdfPath)) {
    uploaded.confirmationPdfStoragePath = await uploadArtifact({
      authUserId,
      applicationId,
      country: "US",
      kind: "confirmation",
      ext: "pdf",
      contentType: "application/pdf",
      filePath: localPaths.confirmationPdfPath,
    });
  }

  if (localPaths.applicationPdfPath && fs.existsSync(localPaths.applicationPdfPath)) {
    uploaded.applicationPdfStoragePath = await uploadArtifact({
      authUserId,
      applicationId,
      country: "US",
      kind: "application",
      ext: "pdf",
      contentType: "application/pdf",
      filePath: localPaths.applicationPdfPath,
    });
  }

  if (localPaths.emailConfirmationPdfPath && fs.existsSync(localPaths.emailConfirmationPdfPath)) {
    uploaded.emailConfirmationPdfStoragePath =
      uploaded.confirmationPdfStoragePath ??
      await uploadArtifact({
        authUserId,
        applicationId,
        country: "US",
        kind: "email-confirmation",
        ext: "pdf",
        contentType: "application/pdf",
        filePath: localPaths.emailConfirmationPdfPath,
      });
  }

  return uploaded;
}

async function processDs160ProofItem(
  item: SubmissionQueueItem,
  config: Ds160SubmissionConfig,
): Promise<void> {
  const runId = createRunId("ds160-proof");
  console.log(
    `[ceac-proof] Starting proof recovery ${runId} for application=${redactIdentifier(item.application_id)} (attempt ${item.attempts + 1})`,
  );

  await supabase
    .from("submission_queue")
    .update({
      status: "ds160_proof_processing",
      current_stage: "retrieving_confirmation",
      heartbeat_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", item.id);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ceac-proof-"));
  let session: Awaited<ReturnType<typeof startCeacSession>> | null = null;
  const heartbeatTimer = setInterval(() => {
    void supabase
      .from("submission_queue")
      .update({
        heartbeat_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id)
      .eq("status", "ds160_proof_processing");
  }, 60_000);

  try {
    const { profile } = await loadApplicantData(item.application_id);
    const { data: application, error } = await supabase
      .from("applications")
      .select("submission_result")
      .eq("id", item.application_id)
      .single();
    if (error) throw new Error(`Failed to load submitted DS-160 result: ${error.message}`);
    const currentResult = application?.submission_result as Partial<UsSubmissionResult> | null;
    if (!currentResult || currentResult.country !== "US" || currentResult.status !== "submitted") {
      throw new Error("DS-160 proof recovery requires an existing submitted US result.");
    }
    const securityAnswer =
      currentResult.securityAnswer ??
      (currentResult.securityAnswerCipher ? decryptSecret(currentResult.securityAnswerCipher) : null);
    if (!securityAnswer) {
      throw new Error("DS-160 proof recovery requires the stored security answer.");
    }
    // Backfill the applicant's readable copy for drafts created before it
    // was saved at capture time. Best-effort.
    await rememberDs160SecurityAnswer(supabase, item.application_id, securityAnswer)
      .catch((error: unknown) => console.warn(`[ceac] security answer copy not saved: ${error instanceof Error ? error.message : String(error)}`));

    // Proof recovery uses the same applicant-selected CEAC post as the live
    // submit flow.  Missing/invalid saved data is a typed terminal condition;
    // it must not start a CAPTCHA session with a blank location or loop retry.
    const branchAnswers = await loadDs160Answers(item.application_id);
    const startLocationCode = resolveDs160ProofStartLocationCode(branchAnswers);

    session = await startCeacSession({
      headless: config.playwrightHeadless,
      acceptDownloads: true,
      runId,
      captchaMaxAttempts: 3,
      startAction: "retrieve",
      startLocationCode,
    });
    await session.page.goto(retrievalUrlFor(currentResult.applicationId ?? ""), {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await fillRetrieveApplicationForm(session.page, {
      applicationId: currentResult.applicationId ?? "",
      surnameFirstFive: currentResult.surnameFirst5 ?? "",
      yearOfBirth: String(currentResult.yearOfBirth ?? ""),
      securityAnswer,
    });
    await waitForDs160ConfirmationPage(session.page);
    await prepareEnglishDs160ConfirmationCapture(session.page, currentResult.applicationId ?? "");

    const ownerId = profile.auth_user_id ?? profile.id;
    const proofStoragePaths = await uploadDs160ProofArtifacts(
      await captureDs160ProofArtifacts(session.page, tempDir),
      item.application_id,
      ownerId,
    );
    const merged = mergeUsProofStoragePaths(currentResult, proofStoragePaths);
    await writeSubmissionResult(item.application_id, merged, "submitted");

    await supabase
      .from("submission_queue")
      .update({
        status: "done",
        current_stage: "proof_artifacts_ready",
        ceac_result_payload: {
          status: "proof_artifacts_ready",
          proofStoragePaths,
          captchaSolve: session.captchaSolve?.telemetry ?? [],
        },
        last_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);

    console.log(
      `[ceac-proof] Proof recovery ${runId} completed for application=${redactIdentifier(item.application_id)}`,
    );
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    const newAttempts = item.attempts + 1;
    const terminalConfigurationError = err instanceof Ds160ProofConsularPostRequiredError;
    const newStatus = terminalConfigurationError || newAttempts >= MAX_ATTEMPTS
      ? "ds160_proof_failed"
      : "ds160_proof_pending";
    await supabase
      .from("submission_queue")
      .update({
        status: newStatus,
        attempts: newAttempts,
        last_error: errorMsg,
        error_code: terminalConfigurationError
          ? err.code
          : "ds160_proof_recovery_failed",
        error_message: errorMsg,
        current_stage: terminalConfigurationError
          ? "proof_consular_post_required"
          : "proof_recovery_failed",
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);
    console.error(
      `[ceac-proof] Proof recovery ${runId} failed for application=${redactIdentifier(item.application_id)}: ${errorMsg}`,
    );
  } finally {
    clearInterval(heartbeatTimer);
    if (session) await session.close();
    if (process.env.DS160_KEEP_TEMP === "1") {
      console.warn(`[ceac-proof] Keeping temp dir for diagnostics: ${tempDir}`);
    } else {
      try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore cleanup */ }
    }
  }
}

async function updateDs160Metadata(
  dbApplicationId: string,
  ds160AppId: string,
  retrievalUrl: string,
  storagePath: string
): Promise<boolean> {
  const { data, error } = await supabase
    .from("applications")
    .update({
      ds160_application_id: ds160AppId,
      ds160_retrieval_url: retrievalUrl,
      ds160_dat_storage_path: storagePath,
      updated_at: new Date().toISOString(),
    })
    .eq("id", dbApplicationId)
    .select("id")
    .maybeSingle();
  return !error && data !== null;
}

async function persistDs160RecoveryCheckpoint(
  item: SubmissionQueueItem,
  confirm: Pick<ConfirmApplicationCheckpoint, "applicationId" | "securityQuestionText" | "securityAnswer">,
): Promise<void> {
  const ownerId = item.locked_by?.trim();
  if (!ownerId) throw new Error("DS-160 recovery checkpoint requires the queue lease owner.");

  const capturedAt = new Date().toISOString();
  const retrievalUrl = retrievalUrlFor(confirm.applicationId);
  const existingPayload = item.ceac_result_payload ?? {};

  const { error: metadataError } = await supabase
    .from("applications")
    .update({
      ds160_application_id: confirm.applicationId,
      ds160_retrieval_url: retrievalUrl,
      updated_at: capturedAt,
    })
    .eq("id", item.application_id);
  if (metadataError) {
    throw new Error(`DS-160 recovery checkpoint application write failed: ${metadataError.message}`);
  }
  const { data, error } = await supabase
    .from("submission_queue")
    .update({
      official_application_id_encrypted: encryptSecret(confirm.applicationId),
      official_security_question_encrypted: encryptSecret(confirm.securityQuestionText),
      official_security_answer_encrypted: encryptSecret(confirm.securityAnswer),
      current_stage: "confirm_application_captured",
      ceac_result_payload: {
        ...existingPayload,
        recovery: {
          status: "application_captured",
          capturedAt,
          applicationIdStored: true,
          securityQuestionStored: true,
          securityAnswerStored: true,
        },
      },
      updated_at: capturedAt,
    })
    .eq("id", item.id)
    .eq("locked_by", ownerId)
    .select("id")
    .maybeSingle();

  if (error) throw new Error(`DS-160 recovery checkpoint queue write failed: ${error.message}`);
  if (!data || typeof data !== "object") {
    throw new Error("DS-160 recovery checkpoint queue lease ownership was lost.");
  }
}

interface Ds160StoredSubmissionState {
  officialApplicationId: string | null;
  submissionResult: Partial<UsSubmissionResult> | null;
}

async function readDs160SubmissionResult(
  applicationId: string,
): Promise<Ds160StoredSubmissionState> {
  const { data, error } = await supabase
    .from("applications")
    .select("ds160_application_id,submission_result")
    .eq("id", applicationId)
    .maybeSingle();
  if (error) throw new Error(`DS-160 recovery result lookup failed: ${error.message}`);
  if (!data || typeof data !== "object") {
    throw new Error("DS-160 recovery application record was not found.");
  }

  const storedApplicationId = data.ds160_application_id;
  const officialApplicationId =
    typeof storedApplicationId === "string" && storedApplicationId.trim()
      ? storedApplicationId.trim()
      : null;
  const value = data.submission_result;
  const submissionResult =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Partial<UsSubmissionResult>)
      : null;
  return { officialApplicationId, submissionResult };
}

async function markDs160FinalSubmissionActionRequired(
  item: SubmissionQueueItem,
  state: string,
  message: string,
  preserveApplicationResult = false,
): Promise<void> {
  const ownerId = item.locked_by?.trim();
  if (!ownerId) {
    console.error(
      `[ceac] Cannot persist DS-160 recovery action for application=${redactIdentifier(item.application_id)}: queue lease owner missing`,
    );
    return;
  }

  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("submission_queue")
    .update({
      status: "ds160_blocked",
      current_stage: "final_submission_recovery_required",
      last_error: message,
      error_code: "ds160_final_submission_recovery_required",
      error_message: message,
      ceac_result_payload: {
        ...(item.ceac_result_payload ?? {}),
        status: "action_required",
        recovery: {
          status: "final_submission_recovery_required",
          state,
        },
      },
      updated_at: now,
    })
    .eq("id", item.id)
    .eq("locked_by", ownerId)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(`DS-160 recovery action queue write failed: ${error.message}`);
  if (!data || typeof data !== "object") {
    throw new Error("DS-160 recovery action queue lease ownership was lost.");
  }

  if (preserveApplicationResult) {
    await setSubmissionStatus(item.application_id, "action_required");
  } else {
    await writeSubmissionResult(
      item.application_id,
      buildDs160ActionRequiredResult(item.application_id, "final_submission_recovery", message),
      "action_required",
    );
  }
}

async function routeDs160ExistingFinalSubmission(
  item: SubmissionQueueItem,
  state: string,
  storedState?: Ds160StoredSubmissionState,
): Promise<void> {
  const message =
    "The saved DS-160 recovery information or previous final-submission result needs verification before this application can continue.";

  try {
    const stored = storedState ?? (await readDs160SubmissionResult(item.application_id));
    const currentResult = stored.submissionResult;
    const resultApplicationId =
      currentResult?.country === "US" &&
      typeof currentResult.applicationId === "string" &&
      currentResult.applicationId.trim()
        ? currentResult.applicationId.trim()
        : null;
    if (
      stored.officialApplicationId &&
      resultApplicationId &&
      stored.officialApplicationId !== resultApplicationId
    ) {
      await markDs160FinalSubmissionActionRequired(
        item,
        "existing_application_identity_mismatch",
        "Stored DS-160 identifiers disagree. Automatic retries are disabled until the existing CEAC application is reviewed.",
        true,
      );
      return;
    }
    if (
      currentResult?.country === "US" &&
      currentResult.status === "submitted" &&
      resultApplicationId
    ) {
      const ownerId = item.locked_by?.trim();
      if (!ownerId) throw new Error("DS-160 recovery proof route requires the queue lease owner.");
      const { data, error } = await supabase
        .from("submission_queue")
        .update({
          status: "ds160_proof_pending",
          current_stage: "retrieving_confirmation",
          last_error: null,
          error_code: "ds160_final_submission_recovery_proof",
          error_message: "Existing submitted DS-160 detected; proof recovery is queued.",
          ceac_result_payload: {
            ...(item.ceac_result_payload ?? {}),
            status: "recovery_proof_pending",
            recovery: { status: "proof_pending", state },
          },
          updated_at: new Date().toISOString(),
        })
        .eq("id", item.id)
        .eq("locked_by", ownerId)
        .select("id")
        .maybeSingle();
      if (error) throw new Error(`DS-160 proof recovery queue write failed: ${error.message}`);
      if (!data || typeof data !== "object") {
        throw new Error("DS-160 proof recovery queue lease ownership was lost.");
      }
      return;
    }

    await markDs160FinalSubmissionActionRequired(
      item,
      state,
      message,
      currentResult?.country === "US",
    );
  } catch (error) {
    console.error(
      `[ceac] Existing DS-160 submission requires recovery for application=${redactIdentifier(item.application_id)}: ${error instanceof Error ? error.message : String(error)}`,
    );
    try {
      await markDs160FinalSubmissionActionRequired(
        item,
        state,
        "The existing DS-160 submission could not be verified safely. Automatic retries are disabled; recover the CEAC application manually.",
        true,
      );
    } catch (fallbackError) {
      console.error(
        `[ceac] Failed to persist DS-160 recovery stop for application=${redactIdentifier(item.application_id)}: ${fallbackError instanceof Error ? fallbackError.message : String(fallbackError)}`,
      );
    }
  }
}

function ds160FailureAlertsEnabled(): boolean {
  return process.env.DS160_FAILURE_ALERTS_ENABLED === "1";
}

async function sendDs160FailureAlertIfEnabled(
  applicationId: string,
  message: string,
): Promise<void> {
  if (!ds160FailureAlertsEnabled()) {
    console.warn("[ceac] DS-160 external failure alert suppressed; explicit runtime opt-in is required");
    return;
  }
  await sendFailureAlert(applicationId, message);
}

function buildDs160ActionRequiredResult(
  applicationId: string,
  actionType: string,
  message: string,
): GenericSubmissionResult {
  return {
    country: "GENERIC",
    targetCountry: "US",
    visaType: "DS160",
    status: "action_required",
    mode: "live_assisted",
    applicationId,
    actionType,
    actionInstructions: message,
    implementationStatus: "implemented",
    message,
  };
}

function buildFranceActionRequiredResult(
  applicationId: string,
  actionType: string,
  message: string,
): GenericSubmissionResult {
  return {
    country: "GENERIC",
    targetCountry: "FR",
    visaType: "EU_SCHENGEN_C_SHORT_STAY",
    status: "action_required",
    mode: "live_assisted",
    applicationId,
    actionType,
    actionInstructions: message,
    implementationStatus: "implemented",
    message,
  };
}

type FranceManualActionType =
  | "captcha_required"
  | "login_required"
  | "email_verification_required"
  | "official_review_required"
  | "final_validation_required"
  | "payment_required"
  | "appointment_required"
  | "provider_handoff_required"
  | "layout_changed"
  | "official_portal_error";

function redactManualActionMetadata(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactManualActionMetadata);
  if (typeof value !== "object" || value === null) return value;

  const out: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (/answer|captcha|password|cookie|token|secret|passport|reference/i.test(key)) {
      out[key] = "<redacted>";
    } else {
      out[key] = redactManualActionMetadata(nested);
    }
  }
  return out;
}

function franceManualActionTypeFromError(error: unknown): FranceManualActionType {
  const message = error instanceof Error ? error.message : String(error);
  if (/captcha|gate|anti[- ]?bot/i.test(message)) return "captcha_required";
  if (/login|sign.?in|session/i.test(message)) return "login_required";
  if (/email|mail|verification/i.test(message)) return "email_verification_required";
  if (/review|diff|mismatch/i.test(message)) return "official_review_required";
  if (/payment|pay/i.test(message)) return "payment_required";
  if (/appointment|booking|vac|vfs|tls|capago/i.test(message)) return "appointment_required";
  if (/layout|selector|unknown page/i.test(message)) return "layout_changed";
  return "official_portal_error";
}

async function createFranceManualAction(input: {
  item: SubmissionQueueItem;
  actionType: FranceManualActionType;
  instruction: string;
  metadata?: Record<string, unknown>;
  userId?: string | null;
}): Promise<void> {
  const now = new Date().toISOString();
  const metadata = redactManualActionMetadata(input.metadata ?? {}) as Record<string, unknown>;
  const userId = input.userId ?? input.item.user_id ?? null;

  const genericPayload = {
    submission_queue_id: input.item.id,
    application_id: input.item.application_id,
    user_id: userId,
    country: "france",
    action_type: input.actionType,
    status: "pending",
    instruction: input.instruction,
    screenshot_url: null,
    metadata,
    created_at: now,
  };

  const { error: genericError } = await supabase
    .from("submission_manual_actions")
    .insert(genericPayload);

  if (!genericError) return;

  const genericMessage = genericError.message.toLowerCase();
  const genericMissing =
    genericError.code === "PGRST204" ||
    genericMessage.includes("schema cache") ||
    genericMessage.includes("does not exist") ||
    genericMessage.includes("submission_manual_actions");
  if (!genericMissing) {
    console.warn(`[fv] Failed to create generic manual action for ${input.item.id}: ${genericError.message}`);
    return;
  }

  const { error: franceError } = await supabase
    .from("france_live_manual_actions")
    .insert({
      job_id: input.item.id,
      application_id: input.item.application_id,
      user_id: userId,
      action_type: input.actionType,
      status: "pending",
      instruction: input.instruction,
      screenshot_url: null,
      redacted_metadata_json: metadata,
      created_at: now,
    });

  if (franceError) {
    console.warn(`[fv] Failed to create France manual action for ${input.item.id}: ${franceError.message}`);
  }
}

async function processDs160LiveConfigBlockedItem(
  item: SubmissionQueueItem,
  reason: string,
): Promise<void> {
  console.warn(
    `[ceac] Live assisted blocked for application=${redactIdentifier(item.application_id)}: ${reason}`,
  );

  await supabase
    .from("submission_queue")
    .update({
      status: "ds160_blocked",
      last_error: reason,
      ceac_result_payload: {
        status: "blocked_by_config",
        reason,
        mode: "live_assisted",
      },
      updated_at: new Date().toISOString(),
    })
    .eq("id", item.id);

  await writeSubmissionResult(
    item.application_id,
    buildDs160ActionRequiredResult(item.application_id, "live_mode_config", reason),
    "action_required",
  );
}

// ─── DS-160 Job Processor (CEAC runtime pipeline) ──────────────────────────

async function updateOwnedDs160Queue(
  item: SubmissionQueueItem,
  patch: Record<string, unknown>,
): Promise<void> {
  const ownerId = item.locked_by?.trim();
  if (!ownerId) throw new SubmissionQueueOwnershipLostError("DS-160 queue lease owner is missing");
  const { data, error } = await supabase
    .from("submission_queue")
    .update(patch)
    .eq("id", item.id)
    .eq("locked_by", ownerId)
    .gt("locked_until", new Date().toISOString())
    .select("id")
    .maybeSingle();
  if (error) throw new Error(`Failed to update owned DS-160 queue row: ${error.message}`);
  if (!data) throw new SubmissionQueueOwnershipLostError();
}

/**
 * Record how far a run has got (for example `ceac_page:passport` or
 * `ph_step:review`) so the applicant's progress bar follows real checkpoints.
 * Only writes while the row is still in this run's processing status (and,
 * when the row is leased, while this worker still owns it), so a late report
 * never overwrites a terminal stage. Never throws.
 */
async function reportQueueProgress(
  item: SubmissionQueueItem,
  processingStatus: string,
  stage: string,
): Promise<void> {
  const now = new Date().toISOString();
  let query = supabase
    .from("submission_queue")
    .update({ current_stage: stage, heartbeat_at: now, updated_at: now })
    .eq("id", item.id)
    .eq("status", processingStatus);
  const ownerId = item.locked_by?.trim();
  if (ownerId) query = query.eq("locked_by", ownerId);
  const { error } = await query;
  if (error) {
    console.warn(`[progress] Progress report ${stage} failed: ${error.message}`);
  }
}

/** Runs a portal run with its checkpoints reported as `<prefix>:<step>`. */
function withQueueRunProgress<T>(
  item: SubmissionQueueItem,
  processingStatus: string,
  prefix: string,
  run: () => Promise<T>,
): Promise<T> {
  return withRunProgress(
    (step) => reportQueueProgress(item, processingStatus, `${prefix}:${step}`),
    run,
  );
}

async function reportDs160Progress(
  item: SubmissionQueueItem,
  processingStatus: string,
  stage: string,
): Promise<void> {
  if (!item.locked_by?.trim()) return;
  await reportQueueProgress(item, processingStatus, stage);
}

async function processDs160Item(
  item: SubmissionQueueItem,
  config: Ds160SubmissionConfig,
): Promise<void> {
  const liveAssisted = isDs160LiveAssistedQueueItem(item);
  const ds160ProcessingStatus = liveAssisted ? "ds160_live_assisted_processing" : "ds160_prefill_processing";
  const runId = createRunId(liveAssisted ? "ds160-live" : "ds160-prefill");
  console.log(
    `[ceac] Starting CEAC run ${runId} for application=${redactIdentifier(item.application_id)} (attempt ${item.attempts + 1})`,
  );

  let finalSubmissionGuard: ReturnType<typeof createDs160FinalSubmissionGuard>;
  try {
    finalSubmissionGuard = createDs160FinalSubmissionGuard({
      client: supabase as unknown as FinalSubmissionRpcClient,
      applicationId: item.application_id,
      authorizationId: item.id,
      queueId: item.id,
      ownerId: item.locked_by ?? "",
      leaseSeconds: SUBMISSION_QUEUE_LEASE_SECONDS,
    });
  } catch (error) {
    console.error(
      `[ceac] DS-160 final-submission guard setup failed for application=${redactIdentifier(item.application_id)}: ${error instanceof Error ? error.message : String(error)}`,
    );
    try {
      await markDs160FinalSubmissionActionRequired(
        item,
        "guard_setup_failed",
        "The DS-160 final-submission fence could not be initialized. Automatic retries are disabled until the existing CEAC application is reviewed.",
        true,
      );
    } catch (fallbackError) {
      console.error(
        `[ceac] Failed to persist DS-160 guard setup stop for application=${redactIdentifier(item.application_id)}: ${fallbackError instanceof Error ? fallbackError.message : String(fallbackError)}`,
      );
    }
    return;
  }

  let capturedResumeCheckpoint: CapturedDs160ResumeCheckpoint | null = null;
  try {
    // An explicit retry may create a new queue row. Recover its checkpoint
    // from the same application, while checking every final-submit fence.
    // Merely receiving a CEAC Application ID is not a final submission.
    const plan = await loadDs160RetryPlan(supabase, item.application_id, item, decryptSecret);
    if (plan.kind === "recover") {
      await routeDs160ExistingFinalSubmission(item, plan.reason);
      return;
    }
    capturedResumeCheckpoint = plan.kind === "resume" ? plan.checkpoint : null;
    const inspection = await finalSubmissionGuard.inspect();
    if (inspection.kind !== "available") {
      await routeDs160ExistingFinalSubmission(item, inspection.kind);
      return;
    }
  } catch (error) {
    console.error(
      `[ceac] DS-160 retry preflight failed for application=${redactIdentifier(item.application_id)}: ${error instanceof Error ? error.message : String(error)}`,
    );
    await markDs160FinalSubmissionActionRequired(
      item,
      "guard_inspection_failed",
      "The saved DS-160 draft and submission result could not be verified. Retry once the recovery service is available.",
      true,
    );
    return;
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ceac-run-"));
  let session: Awaited<ReturnType<typeof startCeacSession>> | null = null;
  let queueLease: SubmissionQueueLeaseHeartbeat | null = null;
  const assertQueueLeaseOwned = (): void => {
    if (!queueLease) throw new SubmissionQueueOwnershipLostError();
    queueLease.assertOwned();
  };

  const tracker = createRecoveryTracker({ runId });
  let recoveryCheckpointAttempted = false;
  let recoveryCheckpointPersisted = false;
  const capturedResumeActive = capturedResumeCheckpoint !== null;
  const auditArtifacts: Record<string, { storagePath: string; sha256: string }> = {};
  let auditEvidenceFailed = false;
  let submittedResultPersisted = false;
  const auditStoreOptions = {
    jobId: item.id,
    runId,
    transport: createDs160AuditStorageTransport({
      url: process.env.SUPABASE_URL!,
      key: process.env.SUPABASE_SERVICE_ROLE_KEY!,
    }),
    onStored: ({ name, path: storagePath, sha256 }: { name: string; path: string; sha256: string }) => {
      auditArtifacts[name] = { storagePath, sha256 };
    },
  };
  const auditStore = createDs160AuditStore(encryptSecret, {
    ...auditStoreOptions,
    assertActive: assertQueueLeaseOwned,
  });
  // Preserve terminal diagnostics even when the queue lease was lost. The
  // existing finally-block ownership check still fences queue-reference writes.
  const terminalAuditStore = createDs160AuditStore(encryptSecret, auditStoreOptions);
  const diagnosticRedactions = Object.entries(process.env)
    .filter(([key]) => /SECRET|TOKEN|PASSWORD|API_KEY|SERVICE_ROLE|CONNECT_URL/i.test(key))
    .map(([, value]) => value ?? "");

  try {
    // Fence the transition to processing, then renew through the service-only
    // RPC before any CEAC browser is opened. Later renewal loss closes the
    // active session and skips all stale settlement writes.
    await updateOwnedDs160Queue(item, {
      status: ds160ProcessingStatus,
      current_stage: "ceac_starting",
      updated_at: new Date().toISOString(),
    });

    queueLease = await startSubmissionQueueLeaseHeartbeat({
      client: supabase,
      queueId: item.id,
      workerId: item.locked_by ?? "",
      leaseSeconds: SUBMISSION_QUEUE_LEASE_SECONDS,
      onOwnershipLost: async () => {
        if (session) {
          session.reconnect = async () => {
            throw new SubmissionQueueOwnershipLostError();
          };
          await session.close().catch(() => undefined);
        }
      },
    });

    await setSubmissionStatus(item.application_id, "processing");

    if (capturedResumeCheckpoint) {
      // Copy the validated checkpoint to this owned retry row before opening
      // CEAC, so future retries do not depend on an older queue record.
      assertQueueLeaseOwned();
      recoveryCheckpointAttempted = true;
      await persistDs160RecoveryCheckpoint(item, capturedResumeCheckpoint);
      recoveryCheckpointPersisted = true;
    }

    // Load applicant data and answers before bootstrap so the CEAC start-page
    // post/location can be selected from the applicant's own DS-160 answers.
    const { profile, documents } = await loadApplicantData(item.application_id);
    let storedAnswerRows: VisaApplicationAnswer[] = [];
    const branchAnswers = await loadDs160Answers(item.application_id, { onRows: rows => { storedAnswerRows = rows; } });
    diagnosticRedactions.push(...Object.values(branchAnswers));
    const answers = deriveDS160Answers({ ...branchAnswers });
    await persistDs160InputSnapshot(auditStore, {
      queueId: item.id, applicationId: item.application_id, runId,
      storedAnswerRows, branchAnswers, answers, profileFallback: profile,
    });
    assertDs160RequiredAnswers(branchAnswers);
    assertDs160PreparerAnswers(branchAnswers);
    const startLocationCode = resolveCeacStartLocationCode(branchAnswers);
    const photoDocument = await resolveDs160PhotoDocument({
      applicationId: item.application_id,
      applicantId: profile.id,
      applicationDocuments: documents,
      async loadReusableProfileDocuments({ applicantId }) {
        const result = await supabase.from("universal_profile_documents")
          .select("id, applicant_id, document_type, storage_path, filename, status, updated_at")
          .eq("applicant_id", applicantId)
          .in("document_type", [...DS160_PHOTO_DOCUMENT_TYPES])
          .in("status", [...DS160_REUSABLE_PROFILE_PHOTO_STATUSES])
          .order("updated_at", { ascending: false, nullsFirst: false });
        if (result.error) throw new Error("Unable to load the applicant's reusable DS-160 photo.");
        return result.data ?? [];
      },
    });
    const documentPaths = photoDocument
      ? await downloadDocuments([{
          ...photoDocument,
          file_name: path.basename(photoDocument.file_name ?? "ds160-photo.bin"),
        }], tempDir)
      : new Map<string, string>();
    const photoFile = buildPhotoFileFromDownloadedDocument(photoDocument, documentPaths);
    const passportNumberForSignature = answers["passport_number"]?.trim();
    const savedPreparerAssistance = branchAnswers["ds160_preparer_assistance"]?.trim() || undefined;

    if (liveAssisted && !photoFile) {
      throw new Error("DS-160 live submission requires an uploaded applicant photo before CEAC submission.");
    }

    if (liveAssisted && photoFile?.kind === "path") {
      // Validate the exact downloaded application/profile file before opening
      // CEAC. Legacy profile rows must satisfy the same contract as new uploads.
      await assertDs160PhotoFile(photoFile.path);
    }

    if (liveAssisted && !passportNumberForSignature) {
      throw new Error("DS-160 live submission requires passport_number for the final signature step.");
    }

    // Recovery credentials are needed both by the initial Retrieve flow and
    // by orchestrateFill if CEAC expires the session mid-run.
    const surnameFirstFive = (answers["surname"] ?? profile.full_name?.split(" ").slice(-1)[0] ?? "")
      .replace(/[^A-Za-z]/g, "")
      .slice(0, 5)
      .toUpperCase();
    const yearOfBirth =
      answers["date_of_birth_year"] ??
      (profile.date_of_birth ? profile.date_of_birth.split("-")[0] : "") ??
      "";

    session = await startCeacSession({
      headless: config.playwrightHeadless,
      acceptDownloads: true,
      runId,
      diagnosticDirectory: tempDir,
      startLocationCode,
      // Every validated captured draft uses Retrieve, never New Application.
      ...(capturedResumeActive ? { startAction: "retrieve" as const } : {}),
    });
    assertQueueLeaseOwned();
    // Record bootstrap checkpoint — proves CEAC start page was reached
    await recordBootstrapCheckpoint(session.page, { sink: tracker, runId });
    await reportDs160Progress(item, ds160ProcessingStatus, "ceac_session_ready");

    let recoveryIdentity: CapturedDs160ResumeCheckpoint;
    if (capturedResumeCheckpoint) {
      // A captured resume must retrieve the existing CEAC application before
      // any field or final-submit orchestration. It never opens a new draft.
      await fillRetrieveApplicationForm(session.page, {
        applicationId: capturedResumeCheckpoint.applicationId,
        surnameFirstFive,
        yearOfBirth,
        securityAnswer: capturedResumeCheckpoint.securityAnswer,
      });
      const recoveredPageId = await assertRecoveredDs160Application(
        session.page,
        capturedResumeCheckpoint.applicationId,
      );
      await rewindRecoveredDs160ApplicationToPersonalInformation1(
        session.page,
        capturedResumeCheckpoint.applicationId,
        { currentPageId: recoveredPageId },
      );
      tracker.setApplicationId(capturedResumeCheckpoint.applicationId);
      recoveryIdentity = capturedResumeCheckpoint;
      console.log("[ceac] captured DS-160 application retrieved; continuing the same CEAC draft");
    } else {
      // Confirm-application page (Privacy Act ack + Application ID + security
      // question). Captures the recovery secret required to retrieve this
      // application later. Reuse the saved answer when available; otherwise
      // generate a readable one and save it with the applicant's answers
      // before CEAC sees it, so the draft stays retrievable even when the run
      // fails before the official confirmation PDF exists.
      const securityAnswerSource =
        branchAnswers[DS160_SECURITY_ANSWER_FIELD]?.trim() ||
        await ensureDs160SecurityAnswer(supabase, item.application_id);
      branchAnswers[DS160_SECURITY_ANSWER_FIELD] = securityAnswerSource;
      recoveryCheckpointAttempted = true;
      const confirm: ConfirmApplicationResult = await handleConfirmApplicationPage(
        session.page,
        {
          securityAnswer: securityAnswerSource,
          // Question 3 = "What is your maternal grandmother's maiden name?" —
          // the most deterministically answerable from applicant-provided data.
          securityQuestionValue: "3",
          onBeforeContinue: async (checkpoint) => {
            // The CEAC ID is authoritative as soon as it appears on the
            // SecureQuestion page. Record it in the in-memory recovery
            // tracker before persistence so a failed checkpoint write is
            // classified with the captured identity and never advances via
            // Continue. The callback's rejection is intentionally allowed to
            // propagate to the recovery-stop path below.
            tracker.setApplicationId(checkpoint.applicationId);
            await persistDs160RecoveryCheckpoint(item, checkpoint);
            recoveryCheckpointPersisted = true;
          },
        },
      );
      recoveryIdentity = {
        applicationId: confirm.applicationId,
        securityQuestionText: confirm.securityQuestionText,
        securityAnswer: confirm.securityAnswer,
      };
      console.log(
        `[ceac] confirm-application checkpoint captured applicationId=${redactIdentifier(confirm.applicationId)}`,
      );
    }
    // Keep a readable copy in the applicant's own answers so they can always
    // retrieve this draft. Best-effort: the run never fails on it.
    await rememberDs160SecurityAnswer(supabase, item.application_id, recoveryIdentity.securityAnswer)
      .catch((error: unknown) => console.warn(`[ceac] security answer copy not saved: ${error instanceof Error ? error.message : String(error)}`));

    const finalSubmit = passportNumberForSignature
      ? {
          passportNumber: passportNumberForSignature,
          savedPreparerAssistance,
          savedPreparerDetails: answers,
          finalSubmissionGuard: {
            ...finalSubmissionGuard,
            begin: async () => {
              assertQueueLeaseOwned();
              // Retain the official review before reserving the irreversible
              // final action, so a later process failure cannot erase it.
              await persistDs160RunEvidence(auditStore, tempDir, "pre-sign-review.enc");
              assertQueueLeaseOwned();
              return finalSubmissionGuard.begin();
            },
          },
        }
      : undefined;

    // Drive page-by-page fill through CEAC navigation/checkpoint helpers.
    // orchestrateFill handles: field filling, page advancement, section
    // checkpoints, .dat capture, photo upload, and final Sign and Submit.
    const { result, datArtifact, sectionCoverage } = await orchestrateFill(session, {
      answers,
      profile: profile as unknown as Record<string, unknown>,
      tracker,
      runId,
      outputDir: tempDir,
      photo: photoFile,
      finalSubmit,
      branchAnswers,
      assertActive: assertQueueLeaseOwned,
      onPage: (pageId) => reportDs160Progress(item, ds160ProcessingStatus, `ceac_page:${pageId}`),
      recoveryCredentials: {
        applicationId: recoveryIdentity.applicationId,
        surnameFirstFive,
        yearOfBirth,
        securityAnswer: recoveryIdentity.securityAnswer,
      },
    });
    // The orchestrator marks upload_photo skipped only when CEAC let the run
    // continue without a photo after repeated Identix service errors.
    const photoSkipped = sectionCoverage.skipped.includes("upload_photo");
    // orchestrateFill intentionally captures page errors into its result;
    // re-check here so a heartbeat loss cannot continue into any persisted
    // result or final-submit settlement path.
    assertQueueLeaseOwned();

    // Upload .dat artifact to Supabase Storage if captured. The path is
    // user-prefixed for RLS — fall back to applicantId if the profile has
    // no auth_user_id (legacy rows from before Supabase Auth was wired).
    let storagePath = "";
    const datArtifactFailureStages: Array<"storage" | "metadata"> = [];
    let applicationMetadataFailure = false;
    if (datArtifact) {
      assertQueueLeaseOwned();
      const ownerId = profile.auth_user_id ?? profile.id;
      try {
        storagePath = await uploadDs160Dat(datArtifact.path, item.application_id, ownerId);
      } catch {
        if (!isSubmittedResult(result)) throw new Error("DS-160 .dat artifact storage failed.");
        datArtifactFailureStages.push("storage");
        console.warn(
          "[ceac] Optional .dat artifact storage failed after submitted result; preserving submission.",
        );
      }
    }

    // Persist Application ID and .dat metadata
    if (result.applicationId) {
      assertQueueLeaseOwned();
      const retrievalUrl = `https://ceac.state.gov/GenNIV/Default.aspx?ApplicationID=${result.applicationId}`;
      let metadataPersisted = false;
      try {
        metadataPersisted = await updateDs160Metadata(
          item.application_id,
          result.applicationId,
          retrievalUrl,
          storagePath,
        );
      } catch {
        metadataPersisted = false;
      }
      if (!metadataPersisted) {
        if (!isSubmittedResult(result)) throw new Error("DS-160 application metadata persistence failed.");
        if (datArtifact) datArtifactFailureStages.push("metadata");
        applicationMetadataFailure = true;
        console.warn(
          "[ceac] DS-160 application metadata persistence failed after submitted result; preserving submission.",
        );
      }
    }

    // Capture CAPTCHA solve telemetry from session bootstrap (if a CAPTCHA was solved)
    const captchaTelemetry = session.captchaSolve
      ? { captchaSolve: session.captchaSolve.telemetry }
      : {};

    if (isSubmittedResult(result)) {
      const applicationId = result.applicationId ?? recoveryIdentity.applicationId;
      const ownerId = profile.auth_user_id ?? profile.id;
      assertQueueLeaseOwned();
      let proofStoragePaths: Ds160ProofStoragePaths = {};
      let proofArtifactStatus: Ds160ProofArtifactStatus = {
        status: "unavailable",
        failureStage: "confirmation_preparation",
      };
      let englishCaptureReady = false;
      try {
        await prepareEnglishDs160ConfirmationCapture(session.page, applicationId);
        assertQueueLeaseOwned();
        englishCaptureReady = true;
      } catch (error) {
        // The irreversible CEAC submission is already confirmed by result.
        // Preserve that result, but never capture an arbitrary page after the
        // official English/gate/identity preparation fails.
        const reason = error instanceof Ds160EnglishConfirmationError
          ? error.code
          : "ds160_english_confirmation_unavailable";
        console.warn(
          `[ceac] English confirmation capture skipped after submitted result (${reason}); preserving submission.`,
        );
      }
      if (englishCaptureReady) {
        const artifactResult = await persistDs160SubmittedArtifacts({
          capture: () => captureDs160ProofArtifacts(session!.page, tempDir),
          upload: (localPaths) => uploadDs160ProofArtifacts(
            localPaths,
            item.application_id,
            ownerId,
          ),
        });
        proofStoragePaths = artifactResult.storagePaths;
        proofArtifactStatus = artifactResult.status;
        if (proofArtifactStatus.status === "unavailable") {
          console.warn(
            `[ceac] Optional confirmation artifacts unavailable (${proofArtifactStatus.failureStage}) after submitted result; preserving submission.`,
          );
        }
      }
      const usPayload: UsSubmissionResult = {
        country: "US",
        status: "submitted",
        applicationId,
        confirmationNumber: result.confirmationNumber ?? undefined,
        submittedAt: result.submittedAt,
        surnameFirst5: surnameFirstFive,
        yearOfBirth: Number(yearOfBirth) || 0,
        securityQuestion: recoveryIdentity.securityQuestionText,
        securityAnswerCipher: encryptSecret(recoveryIdentity.securityAnswer),
        ...(photoSkipped ? { photoSkipped: true } : {}),
        embassyOrConsulate:
          answers["consular_post"] ??
          answers["embassy_or_consulate"] ??
          answers["location_where_applying_for_visa"] ??
          "Pending — confirm at appointment",
        retrievalUrl: `https://ceac.state.gov/GenNIV/Default.aspx?ApplicationID=${applicationId}`,
        ...(storagePath ? { datStoragePath: storagePath } : {}),
        ...proofStoragePaths,
        finalSubmissionMode: "external_verified",
        evidence: {
          source: "ceac_confirmation_page",
          submittedAt: result.submittedAt,
          confirmationText:
            "This confirms the submission of the Nonimmigrant visa application for:",
        },
      };
      assertQueueLeaseOwned();
      await writeSubmissionResult(item.application_id, usPayload, "submitted");
      // Proof/result persistence must finish while the row is still in a
      // processing state: the renewal RPC intentionally stops once the row
      // becomes terminal. Drain one last renewal before the fenced terminal
      // queue transition so a completed CEAC submit cannot lose its result.
      await queueLease?.stopRenewal();
      assertQueueLeaseOwned();
      await updateOwnedDs160Queue(item, {
        status: "ds160_submitted",
        current_stage: "submitted",
        ceac_result_payload: {
          ...result, sectionCoverage, ...captchaTelemetry,
          ...(datArtifact && datArtifactFailureStages.length > 0
            ? {
                datArtifact: {
                  status: "unavailable",
                  failureStages: datArtifactFailureStages,
                } satisfies Ds160DatArtifactStatus,
              }
            : {}),
          ...(applicationMetadataFailure
            ? { applicationMetadata: { status: "unavailable", failureStage: "persistence" } }
            : {}),
          proofArtifacts: proofArtifactStatus,
        } as unknown as Record<string, unknown>,
        live_submitted_at: result.submittedAt,
        updated_at: new Date().toISOString(),
      });
      submittedResultPersisted = true;

      console.log(
        `[ceac] Run ${runId} submitted for application=${redactIdentifier(item.application_id)} ceac=${redactIdentifier(applicationId)}`,
      );
    } else if (isSuccessResult(result)) {
      // Handoff-ready: form filled up to Sign and Submit page.
      // Persist full CEAC result payload for operator diagnostics.
      // Write the user-facing UsSubmissionResult to applications so the
      // frontend's realtime subscription can swap StatusStep to UsResultCard.
      // embassyOrConsulate is sourced from form answers; falls back to a
      // pending-confirmation message when the applicant didn't pick a post
      // server-side (CEAC will require it at retrieval time anyway).
      const usPayload: UsSubmissionResult = {
        country: "US",
        status: "stopped_at_sign",
        applicationId: result.applicationId ?? recoveryIdentity.applicationId,
        surnameFirst5: surnameFirstFive,
        yearOfBirth: Number(yearOfBirth) || 0,
        securityQuestion: recoveryIdentity.securityQuestionText,
        securityAnswerCipher: encryptSecret(recoveryIdentity.securityAnswer),
        ...(photoSkipped ? { photoSkipped: true } : {}),
        embassyOrConsulate:
          answers["consular_post"] ??
          answers["embassy_or_consulate"] ??
          answers["location_where_applying_for_visa"] ??
          "Pending — confirm at appointment",
        retrievalUrl: `https://ceac.state.gov/GenNIV/Default.aspx?ApplicationID=${result.applicationId ?? recoveryIdentity.applicationId}`,
        ...(storagePath ? { datStoragePath: storagePath } : {}),
        finalSubmissionMode: "applicant_handoff",
      };
      assertQueueLeaseOwned();
      await writeSubmissionResult(item.application_id, usPayload, "stopped_at_sign");
      await queueLease?.stopRenewal();
      assertQueueLeaseOwned();
      await updateOwnedDs160Queue(item, {
        status: "ds160_prefilled",
        ceac_result_payload: { ...result, sectionCoverage, ...captchaTelemetry } as unknown as Record<string, unknown>,
        updated_at: new Date().toISOString(),
      });

      console.log(
        `[ceac] Run ${runId} handoff_ready for application=${redactIdentifier(item.application_id)}`,
      );
    } else {
      // Orchestrator caught an error internally but preserved recovery state.
      // Persist the failure result payload so ops can inspect recovery metadata.
      const errorMsg = result.error?.message as string ?? "Unknown orchestration error";
      const recoveryFailurePayload = withDs160RecoveryFailure(item.ceac_result_payload, result.error, runId, diagnosticRedactions);
      console.error(
        `[ceac] Run ${runId} orchestration failed for application=${redactIdentifier(item.application_id)}:`,
        String(recoveryFailurePayload.reason),
      );

      if (recoveryCheckpointAttempted && !recoveryCheckpointPersisted) {
        await routeDs160ExistingFinalSubmission(item, "recovery_checkpoint_failed");
        return;
      }
      try {
        const inspection = await finalSubmissionGuard.inspect();
        if (inspection.kind !== "available") {
          await routeDs160ExistingFinalSubmission(item, inspection.kind);
          return;
        }
      } catch (guardError) {
        console.error(
          `[ceac] DS-160 final-submission guard read failed after orchestration error for application=${redactIdentifier(item.application_id)}: ${guardError instanceof Error ? guardError.message : String(guardError)}`,
        );
        try {
          await markDs160FinalSubmissionActionRequired(
            item,
            "guard_inspection_failed",
            "The DS-160 final-submission fence could not be verified after an error. Automatic retries are disabled until the existing CEAC application is reviewed.",
            true,
          );
        } catch (fallbackError) {
          console.error(
            `[ceac] Failed to persist DS-160 post-error guard stop for application=${redactIdentifier(item.application_id)}: ${fallbackError instanceof Error ? fallbackError.message : String(fallbackError)}`,
          );
        }
        return;
      }

      // Data rejection and explicit portal gates require a correction or a
      // later user retry; do not burn all attempts on unchanged input.
      const reviewFailureCode = getDs160ReviewFailureCode(result.error);
      if (reviewFailureCode) {
        const reviewMessage = ds160ReviewFailureMessage(reviewFailureCode);
        const reviewFailurePayload = buildDs160ReviewBlockedPayload(
          recoveryFailurePayload,
          result,
          reviewFailureCode,
        );
        await updateOwnedDs160Queue(item, {
          status: "ds160_blocked",
          current_stage: "official_review_verification_required",
          last_error: reviewMessage,
          error_code: reviewFailureCode,
          error_message: reviewMessage,
          ceac_result_payload: reviewFailurePayload,
          updated_at: new Date().toISOString(),
        });
        await writeSubmissionResult(
          item.application_id,
          buildDs160ActionRequiredResult(item.application_id, "input_review_required", reviewMessage),
          "action_required",
        );
        return;
      }
      const retryDisposition = classifyDs160RetryFailure(result.error, item.attempts, MAX_ATTEMPTS);
      if (retryDisposition === "blocked") {
        await updateOwnedDs160Queue(item, {
          status: "ds160_blocked",
          current_stage: "portal_action_required",
          last_error: String(recoveryFailurePayload.reason),
          ceac_result_payload: recoveryFailurePayload,
          updated_at: new Date().toISOString(),
        });
        await writeSubmissionResult(
          item.application_id,
          buildDs160ActionRequiredResult(item.application_id, "portal_action_required", String(recoveryFailurePayload.reason)),
          "action_required",
        );
        return;
      }

      const newAttempts = item.attempts + 1;
      const newStatus = retryDisposition === "failed"
        ? liveAssisted ? "ds160_live_assisted_failed" : "ds160_prefill_failed"
        : liveAssisted ? "ds160_live_assisted_pending" : "ds160_prefill_pending";

      await updateOwnedDs160Queue(item, {
          status: newStatus,
          attempts: newAttempts,
          last_error: errorMsg,
          ceac_result_payload: { ...result, sectionCoverage, ...captchaTelemetry } as unknown as Record<string, unknown>,
          updated_at: new Date().toISOString(),
        });

      if (retryDisposition === "failed") {
        await markSubmissionFailed(item.application_id, errorMsg);
        await sendDs160FailureAlertIfEnabled(item.application_id, `[CEAC] ${errorMsg}`);
      }
    }
  } catch (err) {
    // A lost legacy lease is a concurrent ownership conflict. The heartbeat
    // has already aborted and closed CEAC; do not write queue/application
    // status because a replacement worker may own the row now.
    if (err instanceof SubmissionQueueOwnershipLostError || queueLease?.isOwnershipLost()) {
      console.warn(
        `[ceac] DS-160 queue lease ownership lost for queue=${redactIdentifier(item.id)}; stopping without settlement`,
      );
      return;
    }

    const recovery = session
      ? await preserveRecoveryOnFailure({
          tracker,
          error: err,
          page: session.page,
          screenshotDir: tempDir,
        })
      : {
          ...tracker.snapshot(),
          failureScreenshot: null,
        };

    const result = buildFailureResult(recovery, {
      error: serializeError(err),
      failureScreenshot: recovery.failureScreenshot,
    });

    const errorMsg = err instanceof Error ? err.message : String(err);
    const exceptionCaptchaTelemetry = session?.captchaSolve
      ? { captchaSolve: session.captchaSolve.telemetry }
      : {};

    if (err instanceof Ds160PhotoPreflightError) {
      const existingPayload = item.ceac_result_payload &&
        typeof item.ceac_result_payload === "object" &&
        !Array.isArray(item.ceac_result_payload)
        ? item.ceac_result_payload as Record<string, unknown>
        : {};
      const failurePayload: Record<string, unknown> = {
        ...existingPayload,
        status: "failed",
        runId,
        error: serializeError(err),
        failedAt: result.failedAt,
        ...(result.applicationId ? { applicationId: result.applicationId } : {}),
        ...(result.lastCheckpoint ? { lastCheckpoint: result.lastCheckpoint } : {}),
        ...(result.datArtifact ? { datArtifact: result.datArtifact } : {}),
        ...(result.failureScreenshot ? { failureScreenshot: result.failureScreenshot } : {}),
      };
      await updateOwnedDs160Queue(item, {
        status: liveAssisted ? "ds160_live_assisted_failed" : "ds160_prefill_failed",
        current_stage: "photo_validation_failed",
        last_error: errorMsg,
        error_code: err.code,
        error_message: errorMsg,
        ceac_result_payload: failurePayload,
        updated_at: new Date().toISOString(),
      });
      await markSubmissionFailed(item.application_id, errorMsg);
      return;
    }

    // Checked before the input-review branch: an unsaved CEAC Application ID
    // must leave the "recovery_checkpoint_failed" marker, because the retry
    // planner does not treat "input_review_required" as CEAC evidence.
    if (recoveryCheckpointAttempted && !recoveryCheckpointPersisted) {
      await routeDs160ExistingFinalSubmission(item, "recovery_checkpoint_failed");
      return;
    }

    if (err instanceof Ds160PlaceholderAnswersError ||
        err instanceof Ds160RequiredAnswersError ||
        err instanceof Ds160DuplicatePurposeError ||
        err instanceof Ds160UsContactRelationshipError ||
        err instanceof Ds160ImmediateRelativeRelationshipError) {
      // Applicant input cannot be repaired by retrying the browser. Preserve
      // any captured official result/checkpoint and stop before another job.
      await markDs160FinalSubmissionActionRequired(item, "input_review_required", errorMsg, true);
      return;
    }

    // Preserve the one-shot fence even if an exception happened after CEAC
    // accepted the final click but before local result persistence finished.
    try {
      const inspection = await finalSubmissionGuard.inspect();
      if (inspection.kind !== "available") {
        await routeDs160ExistingFinalSubmission(item, inspection.kind);
        return;
      }
    } catch {
      await markDs160FinalSubmissionActionRequired(
        item, "guard_inspection_failed",
        "The DS-160 submission result could not be verified. Check the existing result before retrying.", true,
      );
      return;
    }

    // Gate errors (anti-bot, captcha, manual intervention) are external CEAC
    // blockers — retrying won't help. Mark as blocked immediately with
    // operator-facing context; external alerts remain opt-in for DS-160.
    if (isManualActionRequiredError(err)) {
      console.warn(
        `[ceac] Run ${runId} waiting for manual action for application=${redactIdentifier(item.application_id)}:`,
        errorMsg,
      );

      await updateOwnedDs160Queue(item, {
          status: "ds160_blocked",
          last_error: `[CEAC manual action: ${err.actionType}] ${errorMsg}`,
          ceac_result_payload: {
            ...result as unknown as Record<string, unknown>,
            manualAction: {
              actionType: err.actionType,
              instruction: err.instruction,
              context: err.context,
            },
            ...exceptionCaptchaTelemetry,
          },
          updated_at: new Date().toISOString(),
        });

      await writeSubmissionResult(
        item.application_id,
        buildDs160ActionRequiredResult(item.application_id, err.actionType, err.instruction),
        "action_required",
      );
    } else if (isGateError(err)) {
      console.error(
        `[ceac] Run ${runId} GATED for application=${redactIdentifier(item.application_id)}:`,
        errorMsg,
      );

      // Persist Application ID if captured before gate
      if (result.applicationId) {
        const retrievalUrl = `https://ceac.state.gov/GenNIV/Default.aspx?ApplicationID=${result.applicationId}`;
        await updateDs160Metadata(item.application_id, result.applicationId, retrievalUrl, "");
      }

      await updateOwnedDs160Queue(item, {
          status: "ds160_blocked",
          last_error: `[CEAC gate: ${err.context.details?.gateKind ?? "unknown"}] ${errorMsg}`,
          ceac_result_payload: {
            ...result as unknown as Record<string, unknown>,
            gateContext: err.context,
            ...exceptionCaptchaTelemetry,
          },
          updated_at: new Date().toISOString(),
        });

      await markSubmissionFailed(item.application_id, `[CEAC gate] ${errorMsg}`);
      await sendDs160FailureAlertIfEnabled(
        item.application_id,
        `[CEAC gate detected] ${errorMsg}`,
      );
    } else if (getDs160ReviewFailureCode(err)) {
      const reviewFailureCode = getDs160ReviewFailureCode(err);
      if (!reviewFailureCode) {
        throw new Error("DS-160 review failure code could not be read safely.");
      }
      const reviewMessage = ds160ReviewFailureMessage(reviewFailureCode);
      const payload = buildDs160ReviewBlockedPayload(
        withDs160RecoveryFailure(item.ceac_result_payload, err, runId, diagnosticRedactions),
        result,
        reviewFailureCode,
      );
      await updateOwnedDs160Queue(item, {
        status: "ds160_blocked",
        current_stage: "official_review_verification_required",
        last_error: reviewMessage,
        error_code: reviewFailureCode,
        error_message: reviewMessage,
        ceac_result_payload: payload,
        updated_at: new Date().toISOString(),
      });
      await writeSubmissionResult(
        item.application_id,
        buildDs160ActionRequiredResult(item.application_id, "input_review_required", reviewMessage),
        "action_required",
      );
    } else if (classifyDs160RetryFailure(err, item.attempts, MAX_ATTEMPTS) === "blocked") {
      const payload = withDs160RecoveryFailure(item.ceac_result_payload, err, runId, diagnosticRedactions);
      await updateOwnedDs160Queue(item, {
        status: "ds160_blocked",
        current_stage: "portal_action_required",
        last_error: String(payload.reason),
        ceac_result_payload: payload,
        updated_at: new Date().toISOString(),
      });
      await writeSubmissionResult(
        item.application_id,
        buildDs160ActionRequiredResult(item.application_id, "portal_action_required", String(payload.reason)),
        "action_required",
      );
    } else {
      // Genuine worker/runtime failure — standard retry logic
      console.error(
        `[ceac] Run ${runId} failed for application=${redactIdentifier(item.application_id)}:`,
        errorMsg,
      );

      // Persist Application ID if captured before failure
      if (result.applicationId) {
        const retrievalUrl = `https://ceac.state.gov/GenNIV/Default.aspx?ApplicationID=${result.applicationId}`;
        await updateDs160Metadata(item.application_id, result.applicationId, retrievalUrl, "");
      }

      const newAttempts = item.attempts + 1;
      const retryDisposition = classifyDs160RetryFailure(err, item.attempts, MAX_ATTEMPTS);
      const newStatus = retryDisposition === "failed"
        ? liveAssisted ? "ds160_live_assisted_failed" : "ds160_prefill_failed"
        : liveAssisted ? "ds160_live_assisted_pending" : "ds160_prefill_pending";

      await updateOwnedDs160Queue(item, {
          status: newStatus,
          attempts: newAttempts,
          last_error: errorMsg,
          ceac_result_payload: { ...result as unknown as Record<string, unknown>, ...exceptionCaptchaTelemetry },
          updated_at: new Date().toISOString(),
        });

      if (retryDisposition === "failed") {
        console.error(
          `[ceac] Retry policy ended the run for application=${redactIdentifier(item.application_id)}`,
        );
        await markSubmissionFailed(item.application_id, errorMsg);
        await sendDs160FailureAlertIfEnabled(item.application_id, `[CEAC] ${errorMsg}`);
      }
    }
  } finally {
    try {
      try {
        await persistDs160RunEvidence(terminalAuditStore, tempDir);
      } catch {
        auditEvidenceFailed = true;
        console.error("[ceac] Private run evidence upload failed; comparison evidence is incomplete.");
      }
      if (!queueLease?.isOwnershipLost()) {
        // Read the final payload rather than replacing it with the originally
        // claimed row; terminal confirmation/recovery evidence must survive.
        const current = await supabase.from("submission_queue")
          .select("ceac_result_payload")
          .eq("id", item.id).eq("locked_by", item.locked_by ?? "")
          .eq("locked_at", item.locked_at ?? "")
          .gt("locked_until", new Date().toISOString())
          .abortSignal(AbortSignal.timeout(15_000)).maybeSingle();
        if (current.error || !current.data) throw new Error("Could not read DS-160 audit evidence references");
        if (current.data) {
          const saved = await supabase.from("submission_queue").update({
            ceac_result_payload: {
              ...(current.data.ceac_result_payload ?? {}),
              audit: { runId, artifacts: auditArtifacts, evidenceUploadFailed: auditEvidenceFailed },
            },
          }).eq("id", item.id).eq("locked_by", item.locked_by ?? "")
            .eq("locked_at", item.locked_at ?? "")
            .gt("locked_until", new Date().toISOString())
            .select("id").abortSignal(AbortSignal.timeout(15_000)).maybeSingle();
          if (saved.error || !saved.data) throw new Error("Could not save DS-160 audit evidence references");
        }
      }
    } catch {
      auditEvidenceFailed = true;
      console.error("[ceac] Audit evidence persistence is incomplete; private local diagnostics retained.");
    } finally {
      try {
        await finishDs160Attempt({
          closeSession: async () => { if (session) await session.close(); },
          stopRenewal: async () => { await queueLease?.stopRenewal(); },
          releaseRetry: async () => {
            if (queueLease?.isOwnershipLost()) return;
            await releaseDs160RetryLease(supabase, item, {
              verifyTerminal: async () => {
                try {
                  // Re-read the application-wide final fence and official
                  // result after the browser has closed. A fresh/resumable
                  // plan proves there is no final attempt or success; any
                  // recovery/parse/read error deliberately retains the lease.
                  const plan = await loadDs160RetryPlan(
                    supabase,
                    item.application_id,
                    null,
                    decryptSecret,
                  );
                  return plan.kind === "fresh" || plan.kind === "resume"
                    ? { finalSubmissionAttemptCount: 0, officialSuccess: false }
                    : null;
                } catch {
                  return null;
                }
              },
            });
          },
        });
        // Browser cleanup and heartbeat shutdown must finish before releasing
        // the exact submitted claim. A lease-release failure never changes
        // the confirmed official result.
        if (submittedResultPersisted && !queueLease?.isOwnershipLost()) {
          try {
            // finishDs160Attempt above has already closed CEAC and stopped the
            // heartbeat. Release only the exact submitted claim; a
            // replacement/dead claim returns false and is never released.
            const released = await releaseDs160SubmittedLeaseWithRetry(supabase, item);
            if (!released) {
              console.warn("[ceac] Submitted DS-160 lease was not released; preserving submission.");
            }
          } catch {
            console.warn("[ceac] Submitted DS-160 lease release needs recovery; submission is preserved.");
          }
        }
      } finally {
        if (process.env.DS160_KEEP_TEMP === "1" || auditEvidenceFailed) {
          console.warn(`[ceac] Keeping temp dir for diagnostics: ${tempDir}`);
        } else {
          try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore cleanup */ }
        }
      }
    }
  }
}

// ─── France-Visas autofill ──────────────────────────────────────────────────

function isMissingFvAccountColumnError(error: { message?: string; code?: string }): boolean {
  const message = (error.message ?? "").toLowerCase();
  return (
    error.code === "PGRST204" ||
    message.includes("column fv_accounts.") ||
    message.includes("could not find the") ||
    message.includes("schema cache")
  );
}

function normalizeFvAccountRow(row: Record<string, unknown> | null): FvAccount | null {
  if (!row) return null;

  const rawEmail = typeof row.email === "string" ? row.email : null;
  const rawPassword = typeof row.password_encrypted === "string" ? row.password_encrypted : null;
  let officialEmail: string | null = null;
  let officialPassword: string | null = null;

  try {
    officialEmail =
      typeof row.official_account_email_encrypted === "string"
        ? decryptSecret(row.official_account_email_encrypted)
        : null;
    officialPassword =
      typeof row.official_account_password_encrypted === "string"
        ? decryptSecret(row.official_account_password_encrypted)
        : null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[fv] Could not decrypt fv_accounts credentials; manual login required: ${message}`);
  }

  const email = rawEmail ?? officialEmail;
  const passwordEncrypted = rawPassword ?? officialPassword;

  if (!email || !passwordEncrypted || typeof row.id !== "string") return null;

  return {
    id: row.id,
    applicant_id: typeof row.applicant_id === "string" ? row.applicant_id : null,
    application_id: typeof row.application_id === "string" ? row.application_id : null,
    submission_queue_id: typeof row.submission_queue_id === "string" ? row.submission_queue_id : null,
    user_id: typeof row.user_id === "string" ? row.user_id : null,
    email,
    password_encrypted: passwordEncrypted,
    official_account_email_encrypted:
      typeof row.official_account_email_encrypted === "string"
        ? row.official_account_email_encrypted
        : null,
    official_account_password_encrypted:
      typeof row.official_account_password_encrypted === "string"
        ? row.official_account_password_encrypted
        : null,
    storage_state_json:
      typeof row.storage_state_json === "object" && row.storage_state_json !== null
        ? (row.storage_state_json as Record<string, unknown>)
        : null,
    last_authenticated_at:
      typeof row.last_authenticated_at === "string" ? row.last_authenticated_at : null,
    created_at: typeof row.created_at === "string" ? row.created_at : new Date().toISOString(),
    updated_at: typeof row.updated_at === "string" ? row.updated_at : new Date().toISOString(),
  };
}

async function loadFvAccount(
  applicationId: string,
  queueId: string,
): Promise<FvAccount | null> {
  // Each application has its own France-Visas account; never reuse another
  // application's (a new application registers a fresh one).
  const lookups: Array<{ column: string; value: string }> = [
    { column: "application_id", value: applicationId },
    { column: "submission_queue_id", value: queueId },
  ];

  for (const lookup of lookups) {
    const { data, error } = await supabase
      .from("fv_accounts")
      .select("*")
      .eq(lookup.column, lookup.value)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      if (isMissingFvAccountColumnError(error)) continue;
      throw new Error(`Failed to load fv_accounts: ${error.message}`);
    }

    const account = normalizeFvAccountRow((data ?? null) as Record<string, unknown> | null);
    if (account) return account;
  }

  return null;
}

function generateFvPortalPassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$*?";
  const all = upper + lower + digits + symbols;
  const required = [
    upper[randomBytes(1)[0] % upper.length],
    lower[randomBytes(1)[0] % lower.length],
    digits[randomBytes(1)[0] % digits.length],
    symbols[randomBytes(1)[0] % symbols.length],
  ];
  while (required.length < 18) {
    required.push(all[randomBytes(1)[0] % all.length]);
  }
  return required
    .map((char) => ({ char, sort: randomBytes(2).readUInt16BE(0) }))
    .sort((a, b) => a.sort - b.sort)
    .map((entry) => entry.char)
    .join("");
}

function registrationNameParts(
  profile: ApplicantProfile,
  answers: Record<string, string | null>,
): { firstName: string; lastName: string } {
  const lastName =
    answers.surname ??
    answers.surname_en ??
    profile.full_name?.trim().split(/\s+/).slice(-1)[0] ??
    "Applicant";
  const firstName =
    answers.given_names ??
    answers.given_names_en ??
    profile.full_name?.trim().split(/\s+/).slice(0, -1).join(" ") ??
    "VIZA";
  return {
    firstName: firstName.trim() || "VIZA",
    lastName: lastName.trim() || "Applicant",
  };
}

function isMissingFvAccountWriteColumnError(error: { message?: string; code?: string }): boolean {
  const message = (error.message ?? "").toLowerCase();
  return (
    error.code === "PGRST204" ||
    message.includes("schema cache") ||
    message.includes("column") ||
    message.includes("could not find")
  );
}

async function insertFvAccountRow(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data, error } = await supabase
    .from("fv_accounts")
    .insert(payload)
    .select("*")
    .single();

  if (error) {
    throw error;
  }
  return (data ?? {}) as Record<string, unknown>;
}

async function persistRegisteredFvAccount(input: {
  item: SubmissionQueueItem;
  applicantId: string;
  userId: string | null;
  email: string;
  password: string;
  storageState: Record<string, unknown>;
}): Promise<FvAccount> {
  const now = new Date().toISOString();
  const emailCipher = encryptSecret(input.email);
  const passwordCipher = encryptSecret(input.password);
  const payload = {
    application_id: input.item.application_id,
    submission_queue_id: input.item.id,
    user_id: input.userId,
    official_account_email_encrypted: emailCipher,
    official_account_password_encrypted: passwordCipher,
    storage_state_json: input.storageState,
    last_authenticated_at: now,
    created_at: now,
    updated_at: now,
  };

  const candidatePayloads: Array<{ label: string; payload: Record<string, unknown> }> = [
    { label: "fv_accounts row", payload },
    {
      label: "minimal fv_accounts row",
      payload: {
        application_id: input.item.application_id,
        submission_queue_id: input.item.id,
        user_id: input.userId,
        official_account_email_encrypted: emailCipher,
        official_account_password_encrypted: passwordCipher,
        created_at: now,
        updated_at: now,
      },
    },
    {
      label: "legacy fv_accounts row",
      payload: {
        applicant_id: input.applicantId,
        email: input.email,
        password_encrypted: passwordCipher,
        storage_state_json: input.storageState,
        last_authenticated_at: now,
        created_at: now,
        updated_at: now,
      },
    },
  ];

  let lastError: unknown = null;
  for (const candidate of candidatePayloads) {
    try {
      const row = await insertFvAccountRow(candidate.payload);
      const account = normalizeFvAccountRow(row);
      if (!account) throw new Error(`Persisted ${candidate.label} could not be normalized`);
      return account;
    } catch (error) {
      lastError = error;
      if (!isMissingFvAccountWriteColumnError(error as { message?: string; code?: string })) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Failed to persist ${candidate.label}: ${message}`);
      }
    }
  }

  const message = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`Failed to persist fv_accounts row with any supported schema: ${message}`);
}

async function registerFvAccountForQueue(input: {
  item: SubmissionQueueItem;
  profile: ApplicantProfile;
  answers: Record<string, string | null>;
  config: FranceSubmissionConfig;
  runId: string;
}): Promise<FvAccount> {
  if (!input.config.accountRegistrationEnabled) {
    throw new Error("France-Visas account registration is disabled by configuration.");
  }

  // Every France application gets its own France-Visas account on its own
  // inbox alias, so verification mail and logins never cross applications.
  const alias = await ensureApplicationInboxAlias(input.item.application_id, input.profile.id);
  const password = generateFvPortalPassword();
  const name = registrationNameParts(input.profile, input.answers);
  const registration = await registerFvAccount(
    {
      firstName: name.firstName,
      lastName: name.lastName,
      email: alias.alias,
      password,
      language: "English",
    },
    {
      mailbox: createSupabaseMailboxProvider(input.item.application_id, input.profile.id),
      headless: input.config.playwrightHeadless,
      maxCaptchaAttempts: input.config.registrationMaxCaptchaAttempts,
      verificationTimeoutMs: input.config.registrationEmailTimeoutMs,
      enableCaptchaSolving: input.config.registrationTwoCaptchaEnabled,
      runId: input.runId,
    },
  );

  const { error: resultPayloadError } = await supabase
    .from("submission_queue")
    .update({
      fv_result_payload: {
        status: "account_registered",
        mode: "live_assisted",
        captchaTelemetry: registration.captcha?.telemetry ?? [],
        aliasCreated: alias.created,
      },
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.item.id);
  if (resultPayloadError) {
    const message = resultPayloadError.message.toLowerCase();
    if (
      resultPayloadError.code === "PGRST204" ||
      message.includes("fv_result_payload") ||
      message.includes("could not find")
    ) {
      await supabase
        .from("submission_queue")
        .update({
          official_status: "account_registered",
          updated_at: new Date().toISOString(),
        })
        .eq("id", input.item.id);
    } else {
      throw new Error(`Failed to record France account registration telemetry: ${resultPayloadError.message}`);
    }
  }

  return persistRegisteredFvAccount({
    item: input.item,
    applicantId: input.profile.id,
    userId: input.profile.auth_user_id,
    email: registration.email,
    password: registration.password,
    storageState: registration.storageState as Record<string, unknown>,
  });
}

async function loadRawAnswers(applicationId: string): Promise<VisaApplicationAnswer[]> {
  const { data, error } = await supabase
    .from("visa_application_answers")
    .select("field_name, value_text, value_json")
    .eq("application_id", applicationId);
  if (error) throw new Error(`Failed to load answers: ${error.message}`);
  return (data ?? []) as VisaApplicationAnswer[];
}

/**
 * Decrypt a stored FV password. Production deployments MUST replace this
 * with a real decrypt against the project's KMS/secrets backend.
 * The `fv_accounts.password_encrypted` column is declared TEXT so encrypted
 * blobs can live there once crypto is wired; for now we treat the column
 * as plain text for dev parity with the smoke runner's env-var flow.
 */
function decryptFvPassword(encrypted: string): string {
  try {
    return decryptSecret(encrypted);
  } catch {
    return encrypted;
  }
}

function missingColumnNameFromPostgrestError(error: { message?: string; code?: string }): string | null {
  const message = error.message ?? "";
  const quoted = message.match(/Could not find the '([^']+)' column/i);
  if (quoted?.[1]) return quoted[1];
  const dotted = message.match(/column\s+(?:public\.)?submission_queue\.([a-z0-9_]+)/i);
  if (dotted?.[1]) return dotted[1];
  if (error.code === "PGRST204") {
    const plain = message.match(/\b([a-z][a-z0-9_]+)\b(?=.*schema cache)/i);
    return plain?.[1] ?? null;
  }
  return null;
}

async function updateSubmissionQueueCompat(
  queueId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const remaining = { ...payload };
  const removed = new Set<string>();

  for (let attempt = 0; attempt < 12; attempt += 1) {
    const { error } = await supabase
      .from("submission_queue")
      .update(remaining)
      .eq("id", queueId);
    if (!error) return;

    const missingColumn = missingColumnNameFromPostgrestError(error);
    if (!missingColumn || !(missingColumn in remaining) || removed.has(missingColumn)) {
      throw new Error(`submission_queue update failed: ${error.message}`);
    }

    delete remaining[missingColumn];
    removed.add(missingColumn);
    console.warn(
      `[queue] submission_queue.${missingColumn} is not available in this schema; retrying without it.`,
    );
  }

  throw new Error("submission_queue update failed after removing unsupported columns.");
}

async function processUkConfigBlockedItem(
  item: SubmissionQueueItem,
  reason: string,
): Promise<void> {
  console.warn(
    `[uk] Live assisted blocked for application=${redactIdentifier(item.application_id)}: ${reason}`,
  );

  await supabase
    .from("submission_queue")
    .update({
      status: "uk_blocked",
      mode: "live_assisted",
      provider: "uk_standard_visitor_live",
      last_error: reason,
      manual_action_status: "blocked",
      official_status: "blocked_by_config",
      error_code: "live_mode_config",
      error_message: reason,
      updated_at: new Date().toISOString(),
    })
    .eq("id", item.id);

  await markSubmissionFailed(item.application_id, reason);
}

async function processFvConfigBlockedItem(
  item: SubmissionQueueItem,
  reason: string,
): Promise<void> {
  console.warn(
    `[fv] Live assisted blocked for application=${redactIdentifier(item.application_id)}: ${reason}`,
  );

  await supabase
    .from("submission_queue")
    .update({
      status: "fv_blocked",
      mode: "live_assisted",
      provider: "france_visas_live",
      last_error: reason,
      manual_action_status: "blocked",
      official_status: "blocked_by_config",
      error_code: "live_mode_config",
      error_message: reason,
      fv_result_payload: {
        status: "blocked_by_config",
        reason,
        mode: "live_assisted",
      },
      updated_at: new Date().toISOString(),
    })
    .eq("id", item.id);

  await writeSubmissionResult(
    item.application_id,
    buildFranceActionRequiredResult(item.application_id, "live_mode_config", reason),
    "action_required",
  );
}

function redactOfficialReference(reference: string): string {
  if (reference.length <= 7) return "captured";
  return `${reference.slice(0, 3)}...${reference.slice(-4)}`;
}

async function processFvItem(
  item: SubmissionQueueItem,
  config: FranceSubmissionConfig,
): Promise<void> {
  const runId = createRunId("fv");
  console.log(
    `[fv] Starting run ${runId} for application=${redactIdentifier(item.application_id)} (attempt ${item.attempts + 1})`,
  );
  const liveAssisted = isLiveAssistedQueueItem(item);
  const writeFvStage = async (
    currentStage: string,
    patch: Record<string, unknown> = {},
  ): Promise<void> => {
    const now = new Date().toISOString();
    await updateSubmissionQueueCompat(item.id, {
      current_stage: currentStage,
      heartbeat_at: now,
      updated_at: now,
      ...patch,
    });
  };

  await writeFvStage("starting", {
    status: liveAssisted ? "france_live_processing" : "fv_prefill_processing",
    mode: liveAssisted ? "live_assisted" : "dry_run",
    provider: liveAssisted ? "france_visas_live" : "france_visas_dry_run",
    manual_action_status: liveAssisted ? null : undefined,
    live_started_at: liveAssisted ? new Date().toISOString() : undefined,
    live_checkpoint: liveAssisted ? null : undefined,
  });
  await setSubmissionStatus(item.application_id, "processing");

  const heartbeatTimer = setInterval(() => {
    const now = new Date().toISOString();
    void updateSubmissionQueueCompat(item.id, {
      heartbeat_at: now,
      updated_at: now,
    }).catch((error) => {
      console.warn(
        `[fv] Heartbeat update failed for queue=${redactIdentifier(item.id)}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    });
  }, 45_000);

  try {
    await writeFvStage("loading_application_data");
    const { profile, application, documents } = await loadApplicantData(item.application_id);
    await writeFvStage("loading_answers");
    const rawAnswers = await loadRawAnswers(item.application_id);
    const answerMap = buildAnswerMap(rawAnswers);

    await writeFvStage("normalizing_answers");
    // FV-specific overrides that the seed schema doesn't carry — the frontend
    // writes them into visa_application_answers with `fv_` prefixed keys.
    const normalizeInput: NormalizeInput = {
      answers: answerMap,
      profile,
      application,
      fvOverrides: {
        // Optional overrides: by default the filing country is the country of
        // residence and the town is matched from the applicant's submission_centre.
        depositCountry: answerMap.fv_deposit_country?.trim() || undefined,
        depositTown: answerMap.fv_deposit_town?.trim() || undefined,
        authority: answerMap.fv_authority ?? undefined,
        destination: answerMap.fv_destination ?? undefined,
        purpose: answerMap.fv_purpose?.trim() || undefined,
        occupationCode: answerMap.fv_occupation_code ?? undefined,
        businessSegment: answerMap.fv_business_segment ?? undefined,
      },
    };

    const answers = normalizeFvAnswers(normalizeInput);
    // Fail before the France-Visas account or browser is touched: the
    // official form must only receive the applicant's own valid answers.
    const answerIssues = findFranceAnswerIssues(answers);
    if (answerIssues.length > 0) throw new FranceAnswersInvalidError(answerIssues);

    await writeFvStage("loading_official_account");
    let account = await loadFvAccount(item.application_id, item.id);
    if (!account && !config.accountRegistrationEnabled) {
      // Applicants link the France-Visas login they registered themselves.
      throw new FranceAccountRequiredError();
    }
    if (!account) {
      if (liveAssisted) {
        try {
          await writeFvStage("account_registration", {
            live_checkpoint: "account_registration",
            official_status: "account_registration_in_progress",
          });
          account = await registerFvAccountForQueue({
            item,
            profile,
            answers: answerMap,
            config,
            runId,
          });
        } catch (registrationError) {
          const instruction =
            "France-Visas account registration needs manual help. Complete the official registration, CAPTCHA, or email verification checkpoint, then click continue.";
          const actionType = franceManualActionTypeFromError(registrationError);
          const message = registrationError instanceof Error ? registrationError.message : String(registrationError);
          await createFranceManualAction({
            item,
            actionType,
            instruction,
            userId: profile.auth_user_id,
            metadata: {
              reason: "fv_account_registration_failed",
              errorCode: (registrationError as { code?: unknown }).code,
              context: (registrationError as { context?: unknown }).context,
            },
          });
          await supabase
            .from("submission_queue")
            .update({
              status: "action_required",
              mode: "live_assisted",
              provider: "france_visas_live",
              manual_action_status: "pending",
              live_checkpoint: actionType,
              official_status: "manual_action_required",
              error_code: "france_visas_account_registration_required",
              error_message: message,
              updated_at: new Date().toISOString(),
            })
            .eq("id", item.id);
          await writeSubmissionResult(
            item.application_id,
            buildFranceActionRequiredResult(item.application_id, actionType, instruction),
            "action_required",
          );
          console.warn(
            `[fv] Live assisted paused for ${redactIdentifier(item.application_id)} during account registration: ${message}`,
          );
          return;
        }
      } else {
        throw new Error(`No fv_accounts row for applicant ${application.applicant_id} — register first`);
      }
      if (!account) {
        throw new Error(`France-Visas account registration did not return credentials for applicant ${application.applicant_id}`);
      }
    }

    await writeFvStage("running_official_portal");
    // FRANCE_SKIP_FINALIZE=1 (Fly secret) stops on the France-Visas dashboard
    // with an unfinalized draft, to test the form fill without filing it.
    const skipFinalize = process.env.FRANCE_SKIP_FINALIZE?.trim() === "1";
    const result = await fillFranceVisasApplication(
      {
        credentials: {
          email: account.email,
          password: decryptFvPassword(account.password_encrypted),
        },
        answers,
      },
      {
        headless: liveAssisted ? config.playwrightHeadless : true,
        runId,
        finalize: !skipFinalize,
        continueAfterConfirmation:
          liveAssisted && process.env.FRANCE_CONTINUE_AFTER_CONFIRMATION_ENABLED !== "false",
        stepTimeoutMs: Math.min(config.liveMaxDurationSeconds * 1000, 30 * 60 * 1000),
        // Live progress: the current France-Visas phase, e.g. fv_stage:step3.
        onStage: (phase) => writeFvStage(`fv_stage:${phase}`),
        // France-Visas emails a one-time access code after the password; read
        // it from this application's own inbox alias.
        loginCodeProvider: async (sinceIso) => {
          const message = await inbox.waitForApplicationMessage(
            item.application_id,
            application.applicant_id,
            (row) =>
              /authentication code|code d'authentification/i.test(row.subject ?? "")
              && extractFranceVisasLoginCode(row.text ?? row.html) !== null,
            180_000,
            // The code usually lands within seconds; poll every second instead
            // of the default 5 s so sign-in does not sit idle.
            { since: sinceIso, newestFirst: true, pollIntervalMs: 1_000 },
          );
          const code = extractFranceVisasLoginCode(message.text ?? message.html);
          if (!code) throw new Error("France-Visas access-code email had no 6-digit code");
          return code;
        },
        onOfficialPortalOpened: liveAssisted
          ? async ({ url }) => {
              const now = new Date().toISOString();
              await updateSubmissionQueueCompat(item.id, {
                  status: "france_live_official_portal_opened",
                  current_stage: "official_portal_opened",
                  heartbeat_at: now,
                  official_status: "official_portal_opened",
                  official_confirmation_url: url,
                  updated_at: now,
                });
            }
          : undefined,
      },
    );
    if (result.stepTimings?.length) {
      console.log(
        `[fv] Run ${runId} timings: ${result.stepTimings.map((t) => `${t.phase}=${Math.round(t.ms / 1000)}s`).join(" ")}`,
      );
    }

    if (result.status === "prefilled") {
      // A test run that stopped before finalizing filed nothing: record it as
      // a draft so it is neither shown as submitted nor blocks a real submit.
      const draftOnly = skipFinalize && !result.applicationReference;
      await writeFvStage(draftOnly ? "draft_prefilled" : "official_record_confirmed");
      // Upload the downloaded CERFA PDF (if present) to the
      // submission-artifacts bucket. The autofiller saves to a temp path
      // locally; we move it to durable storage so the applicant can fetch
      // it via signed URL minted by the agent-backend artifact-url route.
      let pdfStoragePath: string | null = null;
      if (result.pdfPath && fs.existsSync(result.pdfPath)) {
        try {
          const ownerId = profile.auth_user_id ?? profile.id;
          pdfStoragePath = await uploadArtifact({
            authUserId: ownerId,
            applicationId: item.application_id,
            country: "FR",
            kind: "cerfa",
            ext: "pdf",
            contentType: "application/pdf",
            filePath: result.pdfPath,
          });
          // Best-effort cleanup of the local temp file.
          try { fs.unlinkSync(result.pdfPath); } catch { /* ignore */ }
        } catch (uploadEx) {
          const msg = uploadEx instanceof Error ? uploadEx.message : String(uploadEx);
          console.warn(
            `[fv] PDF upload failed for application=${redactIdentifier(item.application_id)}: ${msg}`,
          );
          pdfStoragePath = null;
        }
      }

      const officialReference = result.applicationReference ?? result.draftReference ?? "";
      const officialReferenceCipher = liveAssisted && officialReference
        ? encryptSecret(officialReference)
        : null;
      const lodgedAtVisaCentre =
        liveAssisted && result.postConfirmationContinue?.clickedSubmitToVisaCenter === true;

      await updateSubmissionQueueCompat(item.id, {
          status: "fv_prefilled",
          current_stage: lodgedAtVisaCentre ? "submitted_to_visa_center" : liveAssisted && !draftOnly ? "submitted" : "prefilled",
          heartbeat_at: new Date().toISOString(),
          last_error: null,
          error_code: null,
          error_message: null,
          mode: liveAssisted ? "live_assisted" : "dry_run",
          provider: liveAssisted ? "france_visas_live" : "france_visas_dry_run",
          fv_result_payload: result as unknown as Record<string, unknown>,
          official_application_id_encrypted: officialReferenceCipher,
          official_application_reference_encrypted: officialReferenceCipher,
          review_diff_status: liveAssisted ? "not_run" : "not_run",
          manual_action_status: liveAssisted ? "completed" : null,
          payment_status: liveAssisted ? "manual_required" : "manual_required",
          appointment_status: lodgedAtVisaCentre ? "booked" : "manual_required",
          official_status: lodgedAtVisaCentre
            ? "lodged_at_visa_centre"
            : liveAssisted && !draftOnly ? "official_record_confirmed" : "draft_prefilled",
          fv_application_reference: liveAssisted ? null : result.applicationReference,
          fv_pdf_storage_path: pdfStoragePath,
          updated_at: new Date().toISOString(),
        });

      // User-facing FrSubmissionResult. In live mode the runner continues
      // through the France-Visas visa-center handoff when the official page
      // exposes it, then surfaces the full reference plus downloadable PDF as
      // proof. Offline payment/biometrics still happen at the visa center.
      const frPayload: FrSubmissionResult = {
        country: "FR",
        status: lodgedAtVisaCentre ? "submitted" : liveAssisted ? "final_review_required" : "stopped_at_pay",
        mode: liveAssisted ? "live_assisted" : "dry_run",
        provider: liveAssisted ? "france_visas_live" : "france_visas_dry_run",
        applicationReference: officialReference,
        reviewDiffStatus: liveAssisted ? "not_run" : undefined,
        stepTimings: result.stepTimings,
        manualAction: undefined,
        paymentStatus: "manual_required",
        appointmentStatus: lodgedAtVisaCentre ? "booked" : "manual_required",
        officialStatus: lodgedAtVisaCentre
          ? "lodged_at_visa_centre"
          : liveAssisted && !draftOnly ? "official_record_confirmed" : "draft_prefilled",
        postConfirmationContinue: result.postConfirmationContinue,
        ...(pdfStoragePath ? { printablePdfStoragePath: pdfStoragePath } : {}),
      };
      await writeSubmissionResult(
        item.application_id,
        frPayload,
        liveAssisted && !draftOnly ? "completed" : "stopped_at_pay",
      );
      const logReference = liveAssisted && officialReference
        ? redactOfficialReference(officialReference)
        : result.applicationReference ?? "(none)";
      console.log(`[fv] Run ${runId} prefilled — ref=${logReference}, pdf=${pdfStoragePath ?? "(none)"}`);
    } else {
      await writeFvStage("official_portal_failed");
      const errorMsg = typeof result.error?.message === "string"
        ? result.error.message
        : result.validationMessages.length > 0
          ? result.validationMessages.join("; ")
          : `failed at ${result.failedStep}`;
      const resultErrorCode = typeof result.error?.code === "string"
        ? result.error.code
        : "";
      // Data problems, a step France-Visas rejected, and the hotel-field
      // capture stop are not fixed by retrying (each retry files a new draft).
      const stepRejected = resultErrorCode === "STEP_REJECTED";
      const nonRetryableResult =
        stepRejected ||
        resultErrorCode === "france_answers_invalid" ||
        resultErrorCode === "france_option_unmatched" ||
        resultErrorCode === "france_host_organization_capture";
      const answerIssues = resultErrorCode === "france_answers_invalid"
        ? (result.error as { issues?: FranceAnswerIssue[] }).issues ?? []
        : [];
      const applicantMessage = answerIssues.length > 0
        ? franceAnswerIssuesMessageZh(answerIssues)
        : stepRejected
          ? `France-Visas 官网拒绝了申请中的一项内容（${errorMsg}）。请检查相关答案后重新提交；如无法确定，请联系 VIZA 客服。`
          : errorMsg;
      const isManualGateFailure =
        liveAssisted &&
        (resultErrorCode === "GATE_DETECTED" ||
          /captcha|manual|account creation|email verification|login/i.test(errorMsg));
      const manualActionType = isManualGateFailure
        ? franceManualActionTypeFromError(errorMsg)
        : null;
      const newAttempts = item.attempts + 1;
      const newStatus = isManualGateFailure
        ? "action_required"
        : nonRetryableResult || newAttempts >= MAX_ATTEMPTS ? "fv_prefill_failed" : "fv_prefill_pending";

      if (manualActionType) {
        await createFranceManualAction({
          item,
          actionType: manualActionType,
          instruction:
            "France-Visas requires manual action. Complete the checkpoint in the visible official browser or provide the one-time answer in VIZA, then click continue.",
          metadata: {
            failedStep: result.failedStep,
            errorCode: resultErrorCode,
            url: result.url,
          },
          userId: profile.auth_user_id,
        });
      }

      await updateSubmissionQueueCompat(item.id, {
          status: newStatus,
          current_stage: result.failedStep ?? "failed",
          heartbeat_at: new Date().toISOString(),
          attempts: newAttempts,
          last_error: errorMsg,
          ...(liveAssisted
            ? {
                provider: "france_visas_live",
                manual_action_status: isManualGateFailure ? "pending" : "blocked",
                live_checkpoint: manualActionType,
                official_status: isManualGateFailure ? "manual_action_required" : "official_portal_error",
                error_code: isManualGateFailure
                  ? "france_visas_manual_gate"
                  : stepRejected
                    ? "france_step_rejected"
                    : nonRetryableResult ? resultErrorCode : "france_visas_prefill_failed",
                error_message: applicantMessage,
                // submission_queue has no France payload column: keep the
                // captured hotel-block field list (names, types, labels and
                // limits — no answers) where it can be read to map step 5.
                ...(resultErrorCode === "france_host_organization_capture"
                  ? {
                      official_error_message: JSON.stringify(
                        (result.error as { hostOrganizationFields?: unknown }).hostOrganizationFields ?? [],
                      ).slice(0, 8_000),
                    }
                  : {}),
              }
            : {}),
          fv_result_payload: result as unknown as Record<string, unknown>,
          updated_at: new Date().toISOString(),
        });

      if (isManualGateFailure) {
        await writeSubmissionResult(
            item.application_id,
            buildFranceActionRequiredResult(
              item.application_id,
              manualActionType ?? "captcha_required",
              "France-Visas requires manual action before VIZA can continue. Complete CAPTCHA, login, or account verification on the official page, then retry live assisted mode.",
            ),
            "action_required",
        );
      } else if (nonRetryableResult || newAttempts >= MAX_ATTEMPTS) {
        await markSubmissionFailed(item.application_id, errorMsg);
        await sendFailureAlert(item.application_id, `[FV] ${errorMsg}`);
      }
      console.error(`[fv] Run ${runId} failed at ${result.failedStep}: ${errorMsg}`);
    }
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    const isNormalizationFailure = err instanceof NormalizationError;
    const isGateFailure = isFvGateError(err);
    const manualActionType = isGateFailure ? franceManualActionTypeFromError(err) : null;
    const newAttempts = item.attempts + 1;
    // Normalization failures are data errors — don't burn retries on them.
    const newStatus = isNormalizationFailure
      ? "fv_prefill_failed"
      : isGateFailure
        ? "action_required"
        : (newAttempts >= MAX_ATTEMPTS ? "fv_prefill_failed" : "fv_prefill_pending");

    if (manualActionType) {
      await createFranceManualAction({
        item,
        actionType: manualActionType,
        instruction:
          "France-Visas requires manual action. Complete the checkpoint in the visible official browser or provide the one-time answer in VIZA, then click continue.",
        metadata: {
          errorCode: (err as { code?: unknown }).code,
          context: (err as { context?: unknown }).context,
        },
      });
    }

    await updateSubmissionQueueCompat(item.id, {
        status: newStatus,
        current_stage: isNormalizationFailure
          ? "normalization_failed"
          : isGateFailure
            ? (manualActionType ?? "manual_action_required")
            : "failed",
        heartbeat_at: new Date().toISOString(),
        attempts: newAttempts,
        last_error: errorMsg,
        ...(isLiveAssistedQueueItem(item)
          ? {
              provider: "france_visas_live",
              manual_action_status: isGateFailure ? "pending" : "blocked",
              live_checkpoint: manualActionType,
              official_status: isGateFailure ? "manual_action_required" : "official_portal_error",
              error_code: isGateFailure
                ? "france_visas_manual_gate"
                : err instanceof FranceAnswersInvalidError || err instanceof FranceAccountRequiredError
                  ? err.errorCode
                  : isNormalizationFailure
                    ? "france_visas_normalization_failed"
                    : "france_visas_unhandled_error",
              error_message: err instanceof FranceAnswersInvalidError
                ? franceAnswerIssuesMessageZh(err.issues)
                : err instanceof FranceAccountRequiredError
                  ? err.messageZh
                  : errorMsg,
            }
          : {}),
        ...(err instanceof FranceAnswersInvalidError
          ? { fv_result_payload: { code: err.errorCode, issues: err.issues } as unknown as Record<string, unknown> }
          : {}),
        updated_at: new Date().toISOString(),
      });

    if (newStatus === "action_required" && isLiveAssistedQueueItem(item)) {
      await writeSubmissionResult(
        item.application_id,
        buildFranceActionRequiredResult(
          item.application_id,
          manualActionType ?? "captcha_required",
          "France-Visas requires manual action before VIZA can continue. Complete CAPTCHA, login, or account verification on the official page, then retry live assisted mode.",
        ),
        "action_required",
      );
    } else if (newStatus === "fv_prefill_failed") {
      // The applicant sees this message; answer problems get the Chinese
      // fix-it list instead of the internal field codes.
      await markSubmissionFailed(
        item.application_id,
        err instanceof FranceAnswersInvalidError
          ? franceAnswerIssuesMessageZh(err.issues)
          : err instanceof FranceAccountRequiredError
            ? err.messageZh
            : errorMsg,
      );
      await sendFailureAlert(item.application_id, `[FV] ${errorMsg}`);
    }
    console.error(`[fv] Unhandled error in ${runId}:`, errorMsg);
  } finally {
    clearInterval(heartbeatTimer);
  }
}

// ─── UK Standard Visitor Job Processor ───────────────────────────────
//
// Delegates to runUkHalt (register → resume → verified declaration/payment checkpoint).
async function processUkItem(item: SubmissionQueueItem, config?: UkSubmissionConfig): Promise<void> {
  const runId = createRunId("uk");
  const live = isUkLiveAssistedQueueItem(item);
  const ukConfig = config ?? loadUkSubmissionConfig();
  const processingStatus: SubmissionQueueItem["status"] = live
    ? "uk_live_processing"
    : "uk_prefill_processing";
  const successStatus: SubmissionQueueItem["status"] = "uk_prefilled";
  console.log(
    `[uk] Starting ${live ? "live" : "prefill"} run ${runId} for application=${redactIdentifier(item.application_id)} (attempt ${item.attempts + 1})`,
  );

  const writeUkStage = async (
    currentStage: string,
    patch: Record<string, unknown> = {},
  ): Promise<void> => {
    const now = new Date().toISOString();
    await updateSubmissionQueueCompat(item.id, {
      current_stage: currentStage,
      heartbeat_at: now,
      updated_at: now,
      ...patch,
    });
  };

  await writeUkStage("starting", { status: processingStatus });
  await setSubmissionStatus(item.application_id, "processing");

  const heartbeatTimer = setInterval(() => {
    const now = new Date().toISOString();
    void updateSubmissionQueueCompat(item.id, {
      heartbeat_at: now,
      updated_at: now,
    }).catch((error) => {
      console.warn(
        `[uk] Heartbeat update failed for queue=${redactIdentifier(item.id)}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    });
  }, 45_000);

  try {
    await writeUkStage("loading_application_data");
    const { application } = await loadApplicantData(item.application_id);
    await writeUkStage("ensuring_inbox_alias");
    await ensureApplicationInboxAlias(item.application_id, application.applicant_id);

    await writeUkStage("gov_uk_automation");
    const outcome = await runUkHalt(item.application_id, item.id, undefined, (stage) => writeUkStage(stage));
    const verifiedHandoff = outcome.reachedStep === "declaration" || outcome.reachedStep === "payment";
    await writeUkStage(
      verifiedHandoff ? "handoff_ready" : `needs_attention_${outcome.reachedStep}`,
      {
        status: verifiedHandoff ? successStatus : "action_required",
        ...(verifiedHandoff ? {} : { last_error: `UK runner stopped at ${outcome.reachedStep}; applicant/staff action is required` }),
      },
    );
    console.log(
      `[uk] Run ${runId} halted @ ${outcome.reachedStep} (outcome=${outcome.outcome})`,
    );
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);

    if (err instanceof NeedsHumanError) {
      await supabase
        .from("submission_queue")
        .update({
          status: "action_required",
          last_error: errorMsg,
          updated_at: new Date().toISOString(),
        })
        .eq("id", item.id);
      await markSubmissionFailed(item.application_id, errorMsg);
      console.warn(`[uk] Run ${runId} needs human: ${errorMsg}`);
      return;
    }

    const newAttempts = item.attempts + 1;
    const retryStatus: SubmissionQueueItem["status"] = live
      ? "uk_live_assisted_pending"
      : "uk_prefill_pending";
    const newStatus = newAttempts >= MAX_ATTEMPTS ? "uk_prefill_failed" : retryStatus;
    await supabase
      .from("submission_queue")
      .update({
        status: newStatus,
        attempts: newAttempts,
        last_error: errorMsg,
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);
    if (newStatus === "uk_prefill_failed") {
      await markSubmissionFailed(item.application_id, errorMsg);
      await sendFailureAlert(item.application_id, `[UK] ${errorMsg}`);
    }
    console.error(`[uk] Run ${runId} failed:`, errorMsg);
  } finally {
    clearInterval(heartbeatTimer);
  }
}

// ─── Vietnam e-Visa Job Processor ────────────────────────────────────
//
// Drives evisa.gov.vn through the safe pre-pay checkpoint. A captured
// registration code is a user-action handoff, not a background completion:
// the applicant must still review/pay on the official portal.
function readBooleanEnv(key: string, defaultValue: boolean): boolean {
  const raw = process.env[key];
  if (raw === undefined) return defaultValue;
  return raw === "1" || raw.toLowerCase() === "true";
}

function readNumberEnv(key: string, defaultValue: number): number {
  const raw = process.env[key];
  if (!raw) return defaultValue;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : defaultValue;
}

function isMissingSubmissionQueueColumnError(error: { message?: string; code?: string }): boolean {
  const message = (error.message ?? "").toLowerCase();
  return (
    error.code === "PGRST204" ||
    message.includes("submission_queue.mode") ||
    message.includes("submission_queue.provider") ||
    message.includes("submission_queue.current_stage") ||
    message.includes("submission_queue.heartbeat_at") ||
    message.includes("submission_queue.vn_result_payload") ||
    message.includes("submission_queue.vn_registration_code_encrypted") ||
    message.includes("submission_queue.official_portal_url") ||
    message.includes("submission_queue.official_trace_url") ||
    message.includes("column submission_queue.") ||
    message.includes("could not find the")
  );
}

async function updateVnQueueRow(
  queueId: string,
  richPatch: Record<string, unknown>,
  legacyPatch: Record<string, unknown>,
): Promise<void> {
  let lastError: { message: string } | null = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const { error } = await supabase
      .from("submission_queue")
      .update(richPatch)
      .eq("id", queueId);
    if (!error) return;

    lastError = error;
    if (isMissingSubmissionQueueColumnError(error)) {
      const { error: legacyError } = await supabase
        .from("submission_queue")
        .update(legacyPatch)
        .eq("id", queueId);
      if (!legacyError) return;
      lastError = legacyError;
    }

    if (attempt < 3) {
      await sleepMs(attempt * 750);
    }
  }

  throw new Error(
    `Failed to update Vietnam queue ${queueId} after 3 attempts: ${lastError?.message ?? "unknown database error"}`,
  );
}

function redactVnDiagnosticText(value: string): string {
  return value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "<email>")
    .replace(/([?&](?:access_token|token|code|captcha|security_answer|password|key)=)[^&\s]+/gi, "$1<redacted>")
    .replace(/\b[A-Z0-9]{8,}\b/g, "<id>");
}

function redactedVnDiagnostics(result: FillVietnamResult): Record<string, unknown> | null {
  const diagnostics = "diagnostics" in result ? result.diagnostics : undefined;
  if (!diagnostics) return null;
  const snapshot = diagnostics.lastSnapshot;
  return {
    consoleErrors: diagnostics.consoleErrors.map(redactVnDiagnosticText),
    failedRequests: diagnostics.failedRequests.map(redactVnDiagnosticText),
    captchaSolves: diagnostics.captchaSolves,
    validationErrors: diagnostics.validationErrors?.map((entry) => ({
      label: redactVnDiagnosticText(entry.label),
      message: redactVnDiagnosticText(entry.message),
      ...(entry.domId ? { domId: redactVnDiagnosticText(entry.domId) } : {}),
    })),
    fieldFallbacks: diagnostics.fieldFallbacks,
    proxiedPublicRequestCount: diagnostics.proxiedPublicRequestCount,
    publicProxyFailures: diagnostics.publicProxyFailures?.map(redactVnDiagnosticText),
    reviewBlockers: diagnostics.reviewBlockers
      ? {
          requiredUnfilled: diagnostics.reviewBlockers.requiredUnfilled.map(redactVnDiagnosticText),
          invalidControls: diagnostics.reviewBlockers.invalidControls.map(redactVnDiagnosticText),
          validationMessages: diagnostics.reviewBlockers.validationMessages.map((entry) => ({
            label: redactVnDiagnosticText(entry.label),
            message: redactVnDiagnosticText(entry.message),
            ...(entry.domId ? { domId: redactVnDiagnosticText(entry.domId) } : {}),
          })),
          declaration: {
            found: diagnostics.reviewBlockers.declaration.found,
            checked: diagnostics.reviewBlockers.declaration.checked,
            identifier: diagnostics.reviewBlockers.declaration.identifier
              ? redactVnDiagnosticText(diagnostics.reviewBlockers.declaration.identifier)
              : null,
          },
          finalCommitment: {
            found: diagnostics.reviewBlockers.finalCommitment.found,
            checked: diagnostics.reviewBlockers.finalCommitment.checked,
            identifier: diagnostics.reviewBlockers.finalCommitment.identifier
              ? redactVnDiagnosticText(diagnostics.reviewBlockers.finalCommitment.identifier)
              : null,
          },
        }
      : undefined,
    tracePath: diagnostics.tracePath,
    finalScreenshotPath: diagnostics.finalScreenshotPath,
    lastSnapshot: snapshot
      ? {
          url: snapshot.url,
          title: snapshot.title,
          antFormItemCount: snapshot.antFormItemCount,
          inputCount: snapshot.inputCount,
          failedRequestCount: snapshot.failedRequestCount,
          mainRequestFailed: snapshot.mainRequestFailed,
          hasVisibleModal: snapshot.hasVisibleModal,
          registrationCodeDetected: Boolean(snapshot.registrationCode),
        }
      : null,
  };
}

function buildVnQueuePayload(
  result: FillVietnamResult,
  tracePath: string | undefined,
  finalScreenshotPath: string | undefined,
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    status: result.status,
    runId: result.runId,
    tracePath,
    finalScreenshotPath,
    diagnostics: redactedVnDiagnostics(result),
  };

  if (result.status === "submitted_pending_pay" || result.status === "submitted_paid") {
    return {
      ...base,
      registrationCodeCaptured: true,
      submittedAtIso: result.submittedAtIso,
      fieldsFilled: result.fieldsFilled,
      fieldsSkipped: result.fieldsSkipped,
      fieldFallbacks: result.fieldFallbacks,
      ...(result.status === "submitted_paid"
        ? {
            paymentReceiptReference: result.paymentReceiptReference,
            redactedCard: result.redactedCard,
          }
        : {}),
    };
  }
  if (result.status === "action_required") {
    return {
      ...base,
      actionType: result.actionType,
      checkpoint: result.checkpoint,
      instruction: result.instruction,
      url: result.url,
      registrationCodeCaptured: Boolean(result.registrationCode),
    };
  }
  if (result.status === "scaffolded_pending_walk") {
    return {
      ...base,
      reason: result.reason,
      errorCode: result.errorCode,
      checkpoint: result.checkpoint,
      url: result.url,
    };
  }
  if (result.status === "awaiting_applicant_official_submit") {
    // Never include applicantHandoff: its live-view URL is a bearer link.
    return {
      ...base,
      checkpoint: result.checkpoint,
      handoffReadyAt: result.applicantHandoff.readyAt,
      fieldsFilled: result.fieldsFilled,
      fieldsSkipped: result.fieldsSkipped,
    };
  }
  return {
    ...base,
    failedStep: result.failedStep,
    error: result.error,
    url: result.url,
    checkpoint: result.checkpoint,
  };
}

type VietnamActionRequiredRunResult = Extract<FillVietnamResult, { status: "action_required" }>;

function vietnamStatusForAction(result: VietnamActionRequiredRunResult): VnSubmissionResult["status"] {
  if (result.actionType === "note_modal_required") return "note_modal_required";
  if (result.actionType === "captcha_required") return "captcha_required";
  if (result.actionType === "upload_required") return "upload_required";
  if (
    result.actionType === "payment_required" ||
    result.actionType === "final_submit_required" ||
    result.actionType === "official_fee_payment_review_required"
  ) {
    return "stopped_at_pay";
  }
  if (result.actionType === "official_portal_error") return "official_portal_error";
  if (result.actionType === "needs_manual_verification") return "needs_manual_verification";
  if (result.actionType === "layout_changed") return "layout_changed";
  if (result.checkpoint === "application_form_visible") return "official_form_reached";
  return "official_landing_reached";
}

function buildVietnamActionRequiredResult(
  result: VietnamActionRequiredRunResult,
  finalScreenshotPath: string | undefined,
): VnSubmissionResult {
  return {
    country: "VN",
    status: vietnamStatusForAction(result),
    mode: "live_assisted",
    provider: "vietnam_evisa_live",
    portalUrl: result.url,
    checkpoint: result.checkpoint,
    ...(result.registrationCode ? { registrationCode: result.registrationCode } : {}),
    manualAction: {
      type: result.actionType,
      status: "open",
      instructions: result.instruction,
      ...(finalScreenshotPath ? { screenshotUrl: finalScreenshotPath } : {}),
    },
    paymentStatus:
      result.actionType === "payment_required" ||
      result.actionType === "final_submit_required" ||
      result.actionType === "official_fee_payment_review_required"
        ? "blocked"
        : "not_required",
  };
}

async function createVietnamManualAction(
  item: SubmissionQueueItem,
  result: VietnamActionRequiredRunResult,
  screenshotPath: string | undefined,
): Promise<void> {
  const { error } = await supabase
    .from("vietnam_live_manual_actions")
    .insert({
      job_id: item.id,
      application_id: item.application_id,
      user_id: item.user_id ?? null,
      action_type: result.actionType,
      status: "pending",
      instruction: result.instruction,
      screenshot_url: screenshotPath ?? null,
      redacted_metadata_json: {
        checkpoint: result.checkpoint,
        url: result.url,
      },
    });
  if (error) {
    console.warn(`[vn] Failed to create manual action for queue=${redactIdentifier(item.id)}: ${error.message}`);
  }
}

function generatePhEtravelMpin(): string {
  const value = randomBytes(4).readUInt32BE(0) % 1_000_000;
  return value.toString().padStart(6, "0");
}

const PH_ETRAVEL_RETRYABLE_ACCOUNT_ERROR_CODES = new Set([
  "ph_etravel_official_account_required",
  "ph_etravel_official_login_verification_required",
  "ph_etravel_official_mpin_invalid",
  "ph_etravel_official_registration_verification_required",
  "ph_etravel_registration_turnstile_blocked",
  "ph_etravel_registration_request_missing",
  "ph_etravel_registration_request_rejected",
  "ph_etravel_registration_otp_continue_disabled",
  "ph_etravel_registration_password_fill_failed",
  "ph_etravel_registration_password_request_missing",
  "ph_etravel_registration_password_rejected",
  "ph_etravel_otp_continue_disabled",
]);

function isRetryablePhEtravelPortalError(error: unknown): error is PhEtravelPortalError {
  if (!(error instanceof PhEtravelPortalError)) return false;
  return PH_ETRAVEL_RETRYABLE_ACCOUNT_ERROR_CODES.has(error.code);
}

async function loadOrCreatePhEtravelAccountPlan(input: {
  applicantId: string;
  forceCreateNew?: boolean;
  existingAccount?: Awaited<ReturnType<typeof loadPhEtravelAccount>>;
}): Promise<ReturnType<typeof choosePhEtravelAccountPlan>> {
  const alias = await ensureApplicantInboxAlias(input.applicantId);
  // The email worker accepts only the exact active applicant_profiles alias.
  // Derived local-parts are intentionally rejected as unknown aliases, so the
  // official account must use the managed address verbatim for OTP delivery.
  const aliasEmail = phEtravelAccountEmailFromManagedAlias(alias.alias);
  const generatedPassword = `VizaPH-${randomBytes(9).toString("base64url")}9!`;
  const generatedMpin = generatePhEtravelMpin();

  return choosePhEtravelAccountPlan({
    existingAccount: input.forceCreateNew ? null : input.existingAccount,
    aliasEmail,
    generatedPassword,
    generatedMpin,
  });
}

async function markPhEtravelPlanFailed(input: {
  applicantId: string;
  plan: ReturnType<typeof choosePhEtravelAccountPlan>;
}): Promise<void> {
  await upsertPhEtravelAccount({
    applicantId: input.applicantId,
    email: input.plan.email,
    password: input.plan.password,
    mpin: input.plan.mpin,
    status: "failed",
  });
}

type VnOfficialFeeIntentRow = {
  id: string;
  user_id: string;
  fee_quote_id: string | null;
  mode: string | null;
  provider: string | null;
  payment_method_type: string | null;
  official_fee_amount: number | string | null;
  official_fee_currency: string | null;
  status: string | null;
};

function readVnRegistrationCodeFromResult(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const code = (value as { registrationCode?: unknown }).registrationCode;
  return typeof code === "string" && code.trim() ? code.trim() : null;
}

async function loadVnRegistrationCode(applicationId: string, item: SubmissionQueueItem): Promise<string | null> {
  if (item.vn_registration_code_encrypted) {
    try {
      return decryptSecret(item.vn_registration_code_encrypted);
    } catch {
      return null;
    }
  }
  const { data } = await supabase
    .from("applications")
    .select("submission_result")
    .eq("id", applicationId)
    .maybeSingle();
  return readVnRegistrationCodeFromResult((data as { submission_result?: unknown } | null)?.submission_result);
}

async function getVietnamOfficialLookupEmail(applicantId: string): Promise<string> {
  const alias = await ensureApplicantInboxAlias(applicantId);
  const officialLookupEmail = alias.alias.trim().toLowerCase();
  await assertInboxAliasDomainRoutable(officialLookupEmail);
  return officialLookupEmail;
}

function readAnswerValue(
  answers: Record<string, string>,
  keys: string[],
): string | null {
  for (const key of keys) {
    const value = answers[key]?.trim();
    if (value) return value;
  }
  return null;
}

function managedCardToOneTimeCard(card: ManagedPaymentCard) {
  const [expiryMonth = "", expiryYear = ""] = card.expiry.split("/");
  return {
    pan: card.pan,
    expiryMonth,
    expiryYear,
    cvv: card.cvv,
    holderName: card.holderName,
  };
}

async function activateVietnamTracking(
  applicationId: string,
  officialLookupEmail?: string,
): Promise<void> {
  const { profile } = await loadApplicantData(applicationId);
  const lookupEmail =
    officialLookupEmail ?? (await getVietnamOfficialLookupEmail(profile.id));
  await activateVietnamStatusTracking({
    applicationId,
    applicantId: profile.id,
    authUserId: profile.auth_user_id,
    officialLookupEmail: lookupEmail,
  });
}

async function getLatestVnOfficialFeeIntent(applicationId: string): Promise<VnOfficialFeeIntentRow | null> {
  const { data, error } = await supabase
    .from("official_fee_payment_intents")
    .select("id, user_id, fee_quote_id, mode, provider, payment_method_type, official_fee_amount, official_fee_currency, status")
    .eq("application_id", applicationId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    throw new Error(`Failed to load official fee intent: ${error.message}`);
  }
  return (data ?? null) as VnOfficialFeeIntentRow | null;
}

function isManagedVirtualCardIntent(
  intent: VnOfficialFeeIntentRow | null,
): intent is VnOfficialFeeIntentRow {
  return intent?.payment_method_type === "viza_managed_virtual_card";
}

async function nextOfficialFeeAttemptNumber(intentId: string): Promise<number> {
  const { data, error } = await supabase
    .from("official_fee_payment_attempts")
    .select("attempt_number")
    .eq("official_fee_payment_intent_id", intentId)
    .order("attempt_number", { ascending: false })
    .limit(1);
  if (error) throw new Error(`Failed to load official fee attempts: ${error.message}`);
  const first = (data ?? [])[0] as { attempt_number?: number | string } | undefined;
  const current = Number(first?.attempt_number ?? 0);
  return Number.isFinite(current) ? current + 1 : 1;
}

async function insertVnOfficialFeeAttempt(input: {
  applicationId: string;
  intent: VnOfficialFeeIntentRow;
  status: "manual_review" | "succeeded" | "failed";
  registrationCode: string | null;
  message: string;
  receiptNumber?: string | null;
  receiptUrl?: string | null;
  screenshotUrl?: string | null;
}): Promise<{ attemptId: string; receiptId: string | null }> {
  const now = new Date().toISOString();
  const amount = Number(input.intent.official_fee_amount ?? 25);
  const currency = input.intent.official_fee_currency ?? "USD";
  const attemptNumber = await nextOfficialFeeAttemptNumber(input.intent.id);
  const { data: attempt, error: attemptError } = await supabase
    .from("official_fee_payment_attempts")
    .insert({
      official_fee_payment_intent_id: input.intent.id,
      application_id: input.applicationId,
      attempt_number: attemptNumber,
      provider: input.intent.provider ?? "vietnam_evisa_official_fee",
      mode: input.intent.mode ?? "manual",
      status: input.status,
      request_payload_redacted_json: {
        application_id: input.applicationId,
        registration_code_present: Boolean(input.registrationCode),
        amount,
        currency,
        provider: input.intent.provider,
      },
      response_payload_redacted_json: {
        message: input.message,
        dry_run_only: input.status === "succeeded" && process.env.VN_OFFICIAL_PAYMENT_DRY_RUN_RECEIPT === "true",
      },
      official_receipt_number: input.receiptNumber ?? null,
      official_receipt_url: input.receiptUrl ?? null,
      screenshot_url: input.screenshotUrl ?? null,
      error_code: input.status === "manual_review" ? "manual_payment_required" : input.status === "failed" ? "payment_failed" : null,
      error_message: input.status === "succeeded" ? null : input.message,
      started_at: now,
      finished_at: now,
    })
    .select("id")
    .single();
  if (attemptError || !attempt) {
    throw new Error(`Failed to insert official fee attempt: ${attemptError?.message ?? "empty response"}`);
  }

  let receiptId: string | null = null;
  if (input.status === "succeeded") {
    const { data: receipt, error: receiptError } = await supabase
      .from("official_fee_receipts")
      .insert({
        application_id: input.applicationId,
        user_id: input.intent.user_id,
        official_fee_payment_intent_id: input.intent.id,
        country_code: "VN",
        receipt_number: input.receiptNumber ?? null,
        receipt_url: input.receiptUrl ?? null,
        receipt_file_url: null,
        amount,
        currency,
        paid_at: now,
        source: process.env.VN_OFFICIAL_PAYMENT_DRY_RUN_RECEIPT === "true" ? "dry_run" : "vietnam_evisa_portal",
        raw_receipt_redacted_json: {
          registration_code_present: Boolean(input.registrationCode),
          receipt_number: input.receiptNumber ?? null,
          amount,
          currency,
        },
        created_at: now,
      })
      .select("id")
      .single();
    if (receiptError || !receipt) {
      throw new Error(`Failed to insert official fee receipt: ${receiptError?.message ?? "empty response"}`);
    }
    receiptId = (receipt as { id: string }).id;
  }

  return { attemptId: (attempt as { id: string }).id, receiptId };
}

async function updateVnOfficialFeeIntent(intentId: string, status: string): Promise<void> {
  const { error } = await supabase
    .from("official_fee_payment_intents")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", intentId);
  if (error) throw new Error(`Failed to update official fee intent: ${error.message}`);
}

function isVnOfficialFeeIntentExecutable(intent: VnOfficialFeeIntentRow | null): boolean {
  return ["admin_approved", "ready", "pending"].includes(intent?.status ?? "");
}

function isVnOfficialFeeSchemaMissing(error: unknown): boolean {
  const value = error as { code?: unknown; message?: unknown } | null;
  const message = typeof value?.message === "string" ? value.message.toLowerCase() : String(error).toLowerCase();
  return (
    value?.code === "PGRST204" ||
    value?.code === "PGRST205" ||
    message.includes("official_fee_payment_intents") ||
    message.includes("official_fee_quotes") ||
    message.includes("schema cache") ||
    message.includes("does not exist") ||
    message.includes("could not find")
  );
}

async function hasVnOfficialFeeFallbackAuthorization(applicationId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("consent_events")
    .select("id")
    .eq("application_id", applicationId)
    .eq("consent_type", "official_fee_payment_authorization")
    .eq("accepted", true)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    if (isVnOfficialFeeSchemaMissing(error)) return false;
    throw new Error(`Failed to load fallback official fee authorization: ${error.message}`);
  }
  return Boolean(data);
}

async function processVnPaymentItem(item: SubmissionQueueItem): Promise<void> {
  let managedPaymentHooks: ManagedPaymentHooks | null = null;
  let managedPaymentCard: ManagedPaymentCard | null = null;
  let managedOfficialFeeContext: ManagedOfficialFeeExecutionContext | null = null;
  let repairTempDir: string | null = null;
  const startedAt = new Date().toISOString();
  await updateVnQueueRow(
    item.id,
    {
      status: "vn_payment_processing",
      current_stage: "official_fee_payment_starting",
      payment_status: "processing",
      heartbeat_at: startedAt,
      updated_at: startedAt,
    },
    { status: "vn_payment_processing", updated_at: startedAt },
  );

  try {
    let intent: VnOfficialFeeIntentRow | null = null;
    try {
      intent = await getLatestVnOfficialFeeIntent(item.application_id);
    } catch (error) {
      throw error;
    }
    const stopBeforeCardEntry = readBooleanEnv(
      "VN_OFFICIAL_PAYMENT_STOP_BEFORE_CARD_ENTRY",
      false,
    );
    const preCardQaMode =
      stopBeforeCardEntry &&
      item.vn_result_payload?.qaMode === "pre_card_only";
    const autopayEnabled = readBooleanEnv("VN_OFFICIAL_PAYMENT_AUTOPAY", false);
    if (!preCardQaMode && (!intent || !isManagedVirtualCardIntent(intent))) {
      throw new Error("No managed official-fee intent and allocation are available for Vietnam payment.");
    }
    if (!preCardQaMode && !["admin_approved", "ready"].includes(intent?.status ?? "")) {
      throw new Error(`Official fee intent is not executable from status ${intent?.status ?? "(empty)"}.`);
    }

    const registrationCode = await loadVnRegistrationCode(item.application_id, item);
    const dryRunReceipt =
      process.env.NODE_ENV !== "production" &&
      readBooleanEnv("VN_OFFICIAL_PAYMENT_DRY_RUN_RECEIPT", false);
    const now = new Date().toISOString();

    if (autopayEnabled && !dryRunReceipt) {
      const { profile, application, documents } = await loadApplicantData(item.application_id);
      const answers = await loadDs160Answers(item.application_id).catch(() => ({}));
      // The initial official submission always uses the managed applicant
      // alias. Reusing an older profile/persisted email here makes the official
      // search tuple (registration code, email, DOB) fail even though the
      // registration code is valid. Keep submission, payment resume, and
      // status tracking on the same alias.
      const email = await getVietnamOfficialLookupEmail(profile.id);
      const dateOfBirth = readAnswerValue(answers, [
        "date_of_birth",
        "birth_date",
        "dob",
      ]) ?? profile.date_of_birth ?? null;
      if (!registrationCode || !email || !dateOfBirth) {
        throw new Error("Vietnam payment resume requires registration code, email, and date of birth.");
      }

      const diagnosticsDir = path.resolve("diag-out", "vn-payment", item.id);
      fs.mkdirSync(diagnosticsDir, { recursive: true });
      const screenshotPath = path.join(diagnosticsDir, "payment-resume.png");
      let repairAnswers: Record<string, string> | undefined;
      if (stopBeforeCardEntry && !preCardQaMode) {
        repairAnswers = applyVietnamAnswerAliases({ ...answers }, profile, application);
        repairTempDir = fs.mkdtempSync(path.join(os.tmpdir(), `vn-payment-repair-${item.id}-`));
        const localDocPaths = await downloadDocuments(documents, repairTempDir);
        const portraitPath = firstLocalDocumentPath(localDocPaths, [
          "photo",
          "applicant_photo",
          "portrait_photo",
        ]);
        const passportPath = firstLocalDocumentPath(localDocPaths, [
          "passport_copy",
          "passport_scan",
          "passport_photo",
          "passport",
        ]);
        if (portraitPath) repairAnswers.portrait_photo = portraitPath;
        if (passportPath) {
          repairAnswers.passport_copy = passportPath;
          repairAnswers.passport_photo = passportPath;
        }
      }
      if (!stopBeforeCardEntry) {
        managedOfficialFeeContext = await loadManagedOfficialFeeExecutionContext(item.application_id);
        managedPaymentHooks = createManagedPaymentHooks({
          applicationId: item.application_id,
          workerId: item.id,
          country: application.country ?? "vietnam",
          visaType: application.visa_type ?? "VN_E_VISA",
        });
      }
      const payment = await resumeVietnamOfficialPayment({
        registrationCode,
        email,
        dateOfBirth,
        headless: readBooleanEnv("VN_PLAYWRIGHT_HEADLESS", false),
        screenshotPath,
        timeoutMs: readNumberEnv("VN_PAYMENT_RESUME_TIMEOUT_MS", 180_000),
        stopBeforeCardEntry,
        repairAnswers,
        expectedPaymentAmountCents: managedOfficialFeeContext?.canonicalAmountCents ?? null,
        expectedPaymentCurrency: managedOfficialFeeContext?.canonicalCurrency ?? null,
        takeCard: async () => {
          managedPaymentCard = await managedPaymentHooks?.takePaymentCard?.() ?? null;
          return managedPaymentCard ? managedCardToOneTimeCard(managedPaymentCard) : null;
        },
      });
      if (payment.status === "card_entry_ready") {
        await updateVnQueueRow(
          item.id,
          {
            status: "vn_blocked",
            attempts: item.attempts + 1,
            last_error: null,
            current_stage: "official_fee_card_entry_ready",
            payment_status: "card_entry_ready",
            official_status: "payment_card_entry_ready",
            error_code: null,
            error_message: null,
            manual_action_status: "completed",
            vn_result_payload: {
              ...(item.vn_result_payload ?? {}),
              status: "payment_card_entry_ready",
              checkpoint: "card_entry_ready",
              officialFeePaymentIntentId: intent?.id ?? null,
              registrationCodeCaptured: true,
              screenshotPath,
              paymentDiagnostics: payment.diagnostics ?? null,
              paymentSubmitted: false,
            },
            heartbeat_at: now,
            updated_at: now,
          },
          {
            status: "vn_blocked",
            attempts: item.attempts + 1,
            last_error: null,
            updated_at: now,
          },
        );
        await supabase
          .from("applications")
          .update({
            official_fee_status: "official_fee_card_entry_ready",
            ...(intent ? { official_fee_payment_intent_id: intent.id } : {}),
            updated_at: now,
          })
          .eq("id", item.application_id);
        return;
      }
      if (payment.status === "paid") {
        if (managedPaymentCard) {
          await managedPaymentHooks?.finalizePaymentCard?.(managedPaymentCard, "consumed");
          managedPaymentCard = null;
        }
        const receiptNumber = payment.receiptReference;
        const feeEvidence = intent
          ? await insertVnOfficialFeeAttempt({
              applicationId: item.application_id,
              intent,
              status: "succeeded",
              registrationCode,
              message: "Vietnam official fee payment completed through the official payment resume flow.",
              receiptNumber,
              screenshotUrl: screenshotPath,
            })
          : { attemptId: null, receiptId: null };
        if (intent) await updateVnOfficialFeeIntent(intent.id, "succeeded");

        const vnPayload: VnSubmissionResult = {
          country: "VN",
          status: "submitted_pending_email",
          mode: "live_assisted",
          provider: "vietnam_evisa_live",
          portalUrl: process.env.VN_OFFICIAL_BASE_URL ?? "https://evisa.gov.vn/",
          checkpoint: "official_fee_paid",
          registrationCode,
          submittedAtIso: now,
          noticeText: "Your e-visa PDF will be emailed within ~3 working days.",
          paymentStatus: "paid",
        };
        await writeSubmissionResult(item.application_id, vnPayload, "completed");
        await updateVnQueueRow(
          item.id,
          {
            status: "vn_payment_paid",
            last_error: null,
            current_stage: "official_fee_paid",
            payment_status: "paid",
            official_status: "payment_submitted",
            manual_action_status: "completed",
            vn_result_payload: {
              ...(item.vn_result_payload ?? {}),
              status: "payment_submitted",
              officialFeePaymentIntentId: intent?.id ?? null,
              officialFeePaymentAttemptId: feeEvidence.attemptId,
              officialFeeReceiptId: feeEvidence.receiptId,
              receiptNumber,
              registrationCodeCaptured: true,
              screenshotPath,
              paymentDiagnostics: payment.diagnostics ?? null,
            },
            heartbeat_at: now,
            updated_at: now,
          },
          {
            status: "vn_payment_paid",
            last_error: null,
            updated_at: now,
          },
        );
        await supabase
          .from("applications")
          .update({
            official_fee_status: "official_fee_payment_succeeded",
            ...(intent ? { official_fee_payment_intent_id: intent.id } : {}),
            ...(feeEvidence.receiptId ? { official_fee_receipt_id: feeEvidence.receiptId } : {}),
            external_status: "submitted_to_official_portal",
            external_reference: registrationCode,
            external_status_updated_at: now,
            updated_at: now,
          })
          .eq("id", item.application_id);
        await activateVietnamTracking(item.application_id, email);
        return;
      }

      const message = `Vietnam official payment resume did not complete automatically: ${payment.reason}`;
      if (managedPaymentCard) {
        await managedPaymentHooks?.finalizePaymentCard?.(managedPaymentCard, "review_required");
        managedPaymentCard = null;
      }
      if (payment.status === "review_required" && managedOfficialFeeContext) {
        await recordOfficialFeeReview({
          context: managedOfficialFeeContext,
          errorCode: "official_fee_amount_unverified",
          message,
        });
      }
      await updateVnQueueRow(
        item.id,
        {
          status: "vn_blocked",
          attempts: item.attempts + 1,
          last_error: message,
          current_stage: "official_fee_manual_review",
          payment_status: payment.status === "declined" ? "failed" : "manual_review",
          official_status: "payment_authorized",
          error_code: payment.status === "declined" ? "payment_declined" : "official_fee_payment_review_required",
          error_message: message,
          vn_result_payload: {
            ...(item.vn_result_payload ?? {}),
            status: "payment_manual_review",
            officialFeePaymentIntentId: intent?.id ?? null,
            registrationCodeCaptured: true,
            paymentResumeUrl: payment.url,
            screenshotPath,
            paymentDiagnostics: payment.diagnostics ?? null,
          },
          heartbeat_at: now,
          updated_at: now,
        },
        {
          status: "vn_blocked",
          attempts: item.attempts + 1,
          last_error: message,
          updated_at: now,
        },
      );
      return;
    }

    if (!dryRunReceipt || !intent) {
      const message = autopayEnabled
        ? "Vietnam managed official-fee payment could not run through the queued resume path. VIZA staff review is required; the applicant must not pay the portal directly."
        : "Vietnam managed official-fee automation is disabled. VIZA staff review is required; the applicant must not pay the portal directly.";
      const { attemptId } = intent
        ? await insertVnOfficialFeeAttempt({
            applicationId: item.application_id,
            intent,
            status: "manual_review",
            registrationCode,
            message,
          })
        : { attemptId: null };
      if (intent) await updateVnOfficialFeeIntent(intent.id, "manual_review");
      await Promise.all([
        updateVnQueueRow(
          item.id,
          {
            status: "vn_blocked",
            attempts: item.attempts + 1,
            last_error: message,
            current_stage: "official_fee_manual_review",
            payment_status: "manual_review",
            official_status: "payment_authorized",
            error_code: "official_fee_payment_review_required",
            error_message: message,
            vn_result_payload: {
              ...(item.vn_result_payload ?? {}),
              status: "payment_manual_review",
              officialFeePaymentIntentId: intent?.id ?? null,
              officialFeePaymentAttemptId: attemptId,
              registrationCodeCaptured: Boolean(registrationCode),
            },
            heartbeat_at: now,
            updated_at: now,
          },
          {
            status: "vn_blocked",
            attempts: item.attempts + 1,
            last_error: message,
            updated_at: now,
          },
        ),
        intent
          ? supabase
              .from("applications")
              .update({
                official_fee_status: "official_fee_payment_manual_review",
                official_fee_payment_intent_id: intent.id,
                updated_at: now,
              })
              .eq("id", item.application_id)
          : Promise.resolve({ error: null }),
      ]);
      return;
    }

    const receiptNumber = `VN-EVISA-${registrationCode ?? item.application_id.slice(0, 8)}-${Date.now().toString(36)}`;
    const { attemptId, receiptId } = await insertVnOfficialFeeAttempt({
      applicationId: item.application_id,
      intent,
      status: "succeeded",
      registrationCode,
      message: dryRunReceipt
        ? "Dry-run Vietnam official fee receipt captured. No real payment was made."
        : "Vietnam official fee payment completed by the configured payment provider.",
      receiptNumber,
      receiptUrl: process.env.VN_OFFICIAL_PAYMENT_RECEIPT_URL ?? null,
    });
    await updateVnOfficialFeeIntent(intent.id, "succeeded");

    const vnPayload: VnSubmissionResult = {
      country: "VN",
      status: "submitted_pending_email",
      mode: "live_assisted",
      provider: "vietnam_evisa_live",
      portalUrl: process.env.VN_OFFICIAL_BASE_URL ?? "https://evisa.gov.vn/",
      checkpoint: "official_fee_paid",
      ...(registrationCode ? { registrationCode } : {}),
      submittedAtIso: now,
      noticeText: "Your e-visa PDF will be emailed within ~3 working days.",
      paymentStatus: "paid",
    };
    await writeSubmissionResult(item.application_id, vnPayload, "completed");
    await Promise.all([
      updateVnQueueRow(
        item.id,
        {
          status: "vn_payment_paid",
          last_error: null,
          current_stage: "official_fee_paid",
          payment_status: "paid",
          official_status: "payment_submitted",
          manual_action_status: "completed",
          vn_result_payload: {
            ...(item.vn_result_payload ?? {}),
            status: "payment_submitted",
            officialFeePaymentIntentId: intent.id,
            officialFeePaymentAttemptId: attemptId,
            officialFeeReceiptId: receiptId,
            receiptNumber,
            registrationCodeCaptured: Boolean(registrationCode),
          },
          heartbeat_at: now,
          updated_at: now,
        },
        { status: "vn_payment_paid", last_error: null, updated_at: now },
      ),
      supabase
        .from("applications")
        .update({
          official_fee_status: "official_fee_payment_succeeded",
          official_fee_payment_intent_id: intent.id,
          official_fee_receipt_id: receiptId,
          external_status: "submitted_to_official_portal",
          external_reference: registrationCode,
          external_status_updated_at: now,
          updated_at: now,
        })
        .eq("id", item.application_id),
    ]);
    if (!dryRunReceipt) {
      await activateVietnamTracking(item.application_id);
    }
  } catch (err) {
    if (managedPaymentCard) {
      await managedPaymentHooks?.finalizePaymentCard?.(managedPaymentCard, "review_required").catch(() => undefined);
      managedPaymentCard = null;
    }
    const message = err instanceof Error ? err.message : String(err);
    const failedAt = new Date().toISOString();
    await updateVnQueueRow(
      item.id,
      {
        status: "vn_payment_failed",
        attempts: item.attempts + 1,
        last_error: message,
        current_stage: "official_fee_payment_failed",
        payment_status: "failed",
        official_status: "payment_failed",
        error_code: "official_fee_payment_failed",
        error_message: message,
        heartbeat_at: failedAt,
        updated_at: failedAt,
      },
      {
        status: "vn_payment_failed",
        attempts: item.attempts + 1,
        last_error: message,
        updated_at: failedAt,
      },
    );
  } finally {
    if (repairTempDir) {
      fs.rmSync(repairTempDir, { recursive: true, force: true });
    }
  }
}

async function persistVietnamProgressStage(
  queueId: string,
  stage: VietnamProgressStage,
  previousStage: { value: string | null },
): Promise<void> {
  const normalizedStage = normalizeVietnamProgressStage(stage);
  if (!shouldPersistVietnamProgressStage(previousStage.value, normalizedStage)) return;
  previousStage.value = normalizedStage;
  const now = new Date().toISOString();
  await updateVnQueueRow(
    queueId,
    {
      current_stage: normalizedStage,
      heartbeat_at: now,
      updated_at: now,
    },
    {
      updated_at: now,
    },
  );
}

async function processVnItem(item: SubmissionQueueItem): Promise<void> {
  const liveAssisted = item.status !== "vn_dry_run_pending" && item.mode !== "dry_run";
  const retryPendingStatus: SubmissionQueueItem["status"] =
    item.status === "vn_cloud_live_pending"
      ? "vn_cloud_live_pending"
      : liveAssisted
        ? "vn_live_assisted_pending"
        : "vn_prefill_pending";
  const processingStatus = liveAssisted ? "vn_live_assisted_processing" : "vn_prefill_processing";
  const runId = createRunId(liveAssisted ? "vn-live" : "vn-dry");
  console.log(
    `[vn] Starting run ${runId} for application=${redactIdentifier(item.application_id)} (attempt ${item.attempts + 1})`,
  );
  const diagnosticsDir = path.resolve("diag-out", "vn-live", runId);
  const captureTrace = readBooleanEnv("VN_CAPTURE_TRACE", true);
  const captureScreenshot = readBooleanEnv("VN_CAPTURE_SCREENSHOT", true);
  const tracePath = captureTrace ? path.join(diagnosticsDir, "trace.zip") : undefined;
  const finalScreenshotPath = captureScreenshot ? path.join(diagnosticsDir, "final.png") : undefined;
  const now = new Date().toISOString();
  const currentVnProgressStage = { value: "starting" as string | null };
  let consumedOneTimeCardAuthorization = false;
  let managedPaymentHooks: ManagedPaymentHooks | null = null;
  let managedPaymentCard: ManagedPaymentCard | null = null;
  let managedOfficialFeeContext: ManagedOfficialFeeExecutionContext | null = null;

  await updateVnQueueRow(
    item.id,
    {
      status: processingStatus,
      mode: liveAssisted ? "live_assisted" : "dry_run",
      provider: liveAssisted ? "vietnam_evisa_live" : "vietnam_evisa_dry_run",
      current_stage: "starting",
      started_at: now,
      heartbeat_at: now,
      official_status: "processing",
      updated_at: now,
    },
    {
      status: processingStatus,
      updated_at: now,
    },
  );
  await setSubmissionStatus(item.application_id, "processing");

  const heartbeatTimer = setInterval(() => {
    const heartbeatAt = new Date().toISOString();
    void updateVnQueueRow(
      item.id,
      {
        heartbeat_at: heartbeatAt,
        // The applicant handoff RPC requires a live lease held by this worker.
        ...(item.locked_by === SUBMISSION_QUEUE_WORKER_ID
          ? { locked_until: new Date(Date.now() + SUBMISSION_QUEUE_LEASE_SECONDS * 1_000).toISOString() }
          : {}),
        updated_at: heartbeatAt,
      },
      {
        updated_at: heartbeatAt,
      },
    ).catch((error) => {
      console.warn(
        `[vn] Heartbeat update failed for queue=${redactIdentifier(item.id)}; the next interval will retry: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    });
  }, 60_000);
  heartbeatTimer.unref?.();

  try {
    const { profile, application, documents } = await loadApplicantData(item.application_id);
    const officialPaymentAutopayEnabled = false;
    const managedIssuingEnabled = officialPaymentAutopayEnabled;
    const oneTimeCardPaymentEnabled =
      officialPaymentAutopayEnabled &&
      vietnamCardSessionsEnabled();
    const envFixedCardPaymentEnabled =
      officialPaymentAutopayEnabled && vietnamCardSessionsEnabled() && readBooleanEnv("VN_FIXED_CARD_ENABLED", false);
    const oneTimeFixedCard = await consumeVietnamCardSessionWithGrace(
      item.application_id,
      oneTimeCardPaymentEnabled,
    );
    let officialFeeIntent: VnOfficialFeeIntentRow | null = null;
    let officialFeeFallbackAuthorized = false;
    if (oneTimeCardPaymentEnabled || envFixedCardPaymentEnabled || managedIssuingEnabled) {
      try {
        officialFeeIntent = await getLatestVnOfficialFeeIntent(item.application_id);
      } catch (error) {
        if (isVnOfficialFeeSchemaMissing(error)) {
          officialFeeFallbackAuthorized = await hasVnOfficialFeeFallbackAuthorization(item.application_id);
        } else {
          console.warn(
            `[vn] Run ${runId} could not load official fee intent; fixed-card payment will stay disabled: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
    }
    const queueAuthorizedOneTimeCard = vietnamCardSessionsEnabled() && Boolean(oneTimeFixedCard);
    consumedOneTimeCardAuthorization = queueAuthorizedOneTimeCard;
    if (queueAuthorizedOneTimeCard) {
      console.log(
        `[vn] Run ${runId} using queue-scoped one-time card authorization for application=${item.application_id.slice(0, 4)}...${item.application_id.slice(-4)} payment_status=${item.payment_status ?? "(empty)"}`,
      );
    }
    const answers = applyVietnamAnswerAliases(
      await loadDs160Answers(item.application_id),
      profile,
      application,
    );
    const officialLookupEmail = liveAssisted
      ? await getVietnamOfficialLookupEmail(profile.id)
      : null;
    if (officialLookupEmail) {
      Object.assign(
        answers,
        applyVietnamOfficialLookupEmail(answers, officialLookupEmail),
      );
    }
    const vnDocsDir = fs.mkdtempSync(path.join(os.tmpdir(), `${runId}-docs-`));
    const localDocPaths = await downloadDocuments(documents, vnDocsDir);
    const portraitPath = firstLocalDocumentPath(localDocPaths, [
      "photo",
      "applicant_photo",
      "portrait_photo",
    ]);
    const passportPath = firstLocalDocumentPath(localDocPaths, [
      "passport_copy",
      "passport_scan",
      "passport_photo",
      "passport",
    ]);
    if (portraitPath) answers.portrait_photo = portraitPath;
    if (passportPath) {
      answers.passport_copy = passportPath;
      answers.passport_photo = passportPath;
    }
    const managedIssuingIntent = isManagedVirtualCardIntent(officialFeeIntent)
      ? officialFeeIntent
      : null;
    if (managedIssuingIntent && managedIssuingEnabled) {
      managedOfficialFeeContext = await loadManagedOfficialFeeExecutionContext(item.application_id);
      managedPaymentHooks = createManagedPaymentHooks({
        applicationId: item.application_id,
        workerId: item.id,
        country: application.country ?? "vietnam",
        visaType: application.visa_type ?? "VN_E_VISA",
      });
    }
    const vnPaymentHooks = managedPaymentHooks;
    const result = await fillVietnamApplication(
      { answers },
      {
        headless: readBooleanEnv("VN_PLAYWRIGHT_HEADLESS", false),
        runId,
        officialBaseUrl: process.env.VN_OFFICIAL_BASE_URL ?? "https://evisa.gov.vn/",
        officialFallbackBaseUrl:
          process.env.VN_OFFICIAL_FALLBACK_BASE_URL ?? "https://thithucdientu.gov.vn/",
        stepTimeoutMs: readNumberEnv(
          "VN_SMOKE_STEP_TIMEOUT_MS",
          Math.min(readNumberEnv("VN_SMOKE_TIMEOUT_MS", 240_000), 60_000),
        ),
        ...(tracePath ? { tracePath } : {}),
        ...(finalScreenshotPath ? { finalScreenshotPath } : {}),
        allowFixedCardPayment: false,
        fixedCard: oneTimeFixedCard,
        expectedPaymentAmountCents: managedOfficialFeeContext?.canonicalAmountCents ?? null,
        expectedPaymentCurrency: managedOfficialFeeContext?.canonicalCurrency ?? null,
        takeFixedCard: !oneTimeFixedCard && vnPaymentHooks
          ? async () => {
              managedPaymentCard ??= await vnPaymentHooks.takePaymentCard?.() ?? null;
              return managedPaymentCard ? managedCardToOneTimeCard(managedPaymentCard) : null;
            }
          : undefined,
        // Product policy: live runs stop before the official review CAPTCHA
        // (the official submit) and hand the session to the applicant.
        applicantHandoff: liveAssisted,
        onProgress: async (stage) => {
          if (liveAssisted) await throwIfApplicantCancelRequested(item.id);
          await persistVietnamProgressStage(item.id, stage, currentVnProgressStage);
        },
      },
    );

    if (result.status === "awaiting_applicant_official_submit") {
      const handoff = result.applicantHandoff;
      let opened: Awaited<ReturnType<typeof openOfficialApplicantHandoff>> = null;
      try {
        await throwIfApplicantCancelRequested(item.id);
        // The live-view URL is a bearer link: it goes only to the handoff row.
        opened = await openOfficialApplicantHandoff(supabase, {
          queueId: item.id,
          workerId: SUBMISSION_QUEUE_WORKER_ID,
          applicationId: item.application_id,
          applicantId: profile.id,
          session: handoff,
          stoppedResult: {
            country: "GENERIC",
            targetCountry: "VN",
            mode: "live_assisted",
            provider: "vietnam_evisa_live",
            officialPortalUrl: process.env.VN_OFFICIAL_BASE_URL ?? "https://evisa.gov.vn/",
            checkpoint: result.checkpoint,
            handoffReadyAt: handoff.readyAt,
          },
        });
      } finally {
        // Any failure to register the handoff must not leak the kept-alive session.
        if (!opened) await releaseBrowserbaseCloudSession(handoff.sessionId);
      }
      if (!opened) {
        throw new Error("Vietnam applicant handoff could not be opened; queue lease was lost or the application changed.");
      }
      console.log(
        `[vn] Run ${runId} handed the official session to the applicant at ${result.checkpoint} ` +
        `application=${redactIdentifier(item.application_id)} fields=${result.fieldsFilled}`,
      );
      return;
    }

    if (result.status === "submitted_pending_pay" || result.status === "submitted_paid") {
      const paid = result.status === "submitted_paid";
      if (managedPaymentCard) {
        await managedPaymentHooks?.finalizePaymentCard?.(
          managedPaymentCard,
          paid ? "consumed" : "review_required",
        );
        managedPaymentCard = null;
      }
      let officialFeeAttemptId: string | null = null;
      let officialFeeReceiptId: string | null = null;
      if (paid) {
        let intent = officialFeeIntent;
        if (!intent && !officialFeeFallbackAuthorized) {
          try {
            intent = await getLatestVnOfficialFeeIntent(item.application_id);
          } catch (error) {
            if (isVnOfficialFeeSchemaMissing(error)) {
              officialFeeFallbackAuthorized = await hasVnOfficialFeeFallbackAuthorization(item.application_id);
            } else {
              throw error;
            }
          }
        }
        if (intent && isVnOfficialFeeIntentExecutable(intent)) {
          officialFeeIntent = intent;
          const feeEvidence = await insertVnOfficialFeeAttempt({
            applicationId: item.application_id,
            intent,
            status: "succeeded",
            registrationCode: result.registrationCode,
            message: "Vietnam official fee payment completed by the configured fixed-card payment pilot.",
            receiptNumber: result.paymentReceiptReference,
            screenshotUrl: finalScreenshotPath ?? null,
          });
          officialFeeAttemptId = feeEvidence.attemptId;
          officialFeeReceiptId = feeEvidence.receiptId;
          await updateVnOfficialFeeIntent(intent.id, "succeeded");
        } else if (!officialFeeFallbackAuthorized) {
          throw new Error("Vietnam official fee payment completed without an executable authorized intent.");
        }
      }
      const vnPayload: VnSubmissionResult = {
        country: "VN",
        status: "submitted_pending_email",
        mode: liveAssisted ? "live_assisted" : "dry_run",
        provider: liveAssisted ? "vietnam_evisa_live" : "vietnam_evisa_dry_run",
        portalUrl: process.env.VN_OFFICIAL_BASE_URL ?? "https://evisa.gov.vn/",
        checkpoint: paid ? "official_fee_paid" : "registration_code_visible",
        ...(result.registrationCode ? { registrationCode: result.registrationCode } : {}),
        submittedAtIso: result.submittedAtIso,
        noticeText: "Your e-visa PDF will be emailed within ~3 working days.",
        paymentStatus: paid ? "paid" : "blocked",
      };
      await writeSubmissionResult(item.application_id, vnPayload, paid ? "completed" : "action_required");
      const completedAt = new Date().toISOString();
      await updateVnQueueRow(
        item.id,
        {
          status: paid ? "vn_payment_paid" : "vn_prefilled",
          mode: liveAssisted ? "live_assisted" : "dry_run",
          provider: liveAssisted ? "vietnam_evisa_live" : "vietnam_evisa_dry_run",
          vn_result_payload: buildVnQueuePayload(result, tracePath, finalScreenshotPath),
          ...(result.registrationCode ? { vn_registration_code_encrypted: encryptSecret(result.registrationCode) } : {}),
          official_status: paid ? "payment_submitted" : "registration_code_captured",
          current_stage: paid ? "official_fee_paid" : "payment_required",
          manual_action_status: paid ? "completed" : "review_required",
          payment_status: paid ? "paid" : "manual_review",
          ...(paid && officialFeeIntent
            ? { official_fee_payment_intent_id: officialFeeIntent.id }
            : {}),
          ...(officialFeeAttemptId ? { official_fee_payment_attempt_id: officialFeeAttemptId } : {}),
          ...(officialFeeReceiptId ? { official_fee_receipt_id: officialFeeReceiptId } : {}),
          official_portal_url: process.env.VN_OFFICIAL_BASE_URL ?? "https://evisa.gov.vn/",
          official_trace_url: tracePath ?? null,
          heartbeat_at: completedAt,
          updated_at: completedAt,
        },
        {
          status: paid ? "vn_payment_paid" : "vn_prefilled",
          last_error: null,
          updated_at: completedAt,
        },
      );
      if (paid) {
        await supabase
          .from("applications")
          .update({
            official_fee_status: "official_fee_payment_succeeded",
            ...(officialFeeIntent ? { official_fee_payment_intent_id: officialFeeIntent.id } : {}),
            ...(officialFeeReceiptId ? { official_fee_receipt_id: officialFeeReceiptId } : {}),
            external_status: "submitted_to_official_portal",
            external_reference: result.registrationCode ?? result.paymentReceiptReference,
            external_status_updated_at: completedAt,
            updated_at: completedAt,
          })
          .eq("id", item.application_id);
        await activateVietnamTracking(
          item.application_id,
          officialLookupEmail ?? undefined,
        );
      }
      console.log(
        paid
          ? `[vn] Run ${runId} submitted and paid — receipt/reference captured`
          : `[vn] Run ${runId} prefilled — registration code captured`,
      );
      return;
    }

    if (result.status === "action_required") {
      if (managedPaymentCard) {
        await managedPaymentHooks?.finalizePaymentCard?.(managedPaymentCard, "review_required");
        managedPaymentCard = null;
      }
      if (result.actionType === "official_fee_payment_review_required" && managedOfficialFeeContext) {
        await recordOfficialFeeReview({
          context: managedOfficialFeeContext,
          errorCode: "official_fee_amount_unverified",
          message: result.instruction,
        });
      }
      const actionResult = buildVietnamActionRequiredResult(result, finalScreenshotPath);
      await createVietnamManualAction(item, result, finalScreenshotPath);
      const actionAt = new Date().toISOString();
      await updateVnQueueRow(
        item.id,
        {
          status: "vn_blocked",
          mode: "live_assisted",
          provider: "vietnam_evisa_live",
          attempts: item.attempts,
          last_error: result.instruction,
          vn_result_payload: buildVnQueuePayload(result, tracePath, finalScreenshotPath),
          ...(result.registrationCode
            ? { vn_registration_code_encrypted: encryptSecret(result.registrationCode) }
            : {}),
          manual_action_status: "pending",
          official_status: result.registrationCode
            ? "registration_code_captured_payment_pending"
            : "manual_action_required",
          error_code: result.actionType,
          error_message: result.instruction,
          current_stage: result.checkpoint,
          official_portal_url: result.url,
          official_trace_url: tracePath ?? null,
          heartbeat_at: actionAt,
          updated_at: actionAt,
        },
        {
          status: "vn_blocked",
          attempts: item.attempts,
          last_error: result.instruction,
          updated_at: actionAt,
        },
      );
      await writeSubmissionResult(item.application_id, actionResult, "action_required");
      if (
        result.registrationCode &&
        officialLookupEmail &&
        (result.actionType === "payment_required" || result.actionType === "final_submit_required")
      ) {
        await activateVietnamTracking(item.application_id, officialLookupEmail);
      }
      console.warn(`[vn] Run ${runId} requires manual action at ${result.checkpoint}: ${result.actionType}`);
      return;
    }

    if (result.status === "scaffolded_pending_walk") {
      // Parser/selector gap after reaching the form/review surface. This is
      // not a user checkpoint; surface it as a real failure so the UI cannot
      // spin forever at confirming_result.
      const reason =
        result.reason ||
        "Vietnam runner reached the portal but could not capture the registration code.";
      const failedAt = new Date().toISOString();
      await updateVnQueueRow(
        item.id,
        {
          status: liveAssisted ? "vn_live_assisted_failed" : "vn_prefill_failed",
          attempts: Math.max(item.attempts + 1, MAX_ATTEMPTS),
          last_error: reason,
          vn_result_payload: buildVnQueuePayload(result, tracePath, finalScreenshotPath),
          official_status: "official_portal_error",
          error_code: result.errorCode ?? "registration_code_not_found",
          error_message: reason,
          current_stage: result.checkpoint ?? "layout_changed",
          official_portal_url: result.url ?? null,
          official_trace_url: tracePath ?? null,
          heartbeat_at: failedAt,
          updated_at: failedAt,
        },
        {
          status: liveAssisted ? "vn_live_assisted_failed" : "vn_prefill_failed",
          attempts: Math.max(item.attempts + 1, MAX_ATTEMPTS),
          last_error: reason,
          updated_at: failedAt,
        },
      );
      await markSubmissionFailed(item.application_id, reason);
      await sendFailureAlert(item.application_id, `[VN] ${reason}`);
      console.log(`[vn] Run ${runId} stopped at scaffold: ${result.reason}`);
      return;
    }

    // status === "failed"
    const errorMsg = typeof result.error?.message === "string" ? result.error.message : `failed at ${result.failedStep}`;
    const errorCode = typeof result.error?.code === "string" ? result.error.code : "vietnam_prefill_failed";
    const officialPortalFailure =
      errorCode.startsWith("official_portal") ||
      result.checkpoint === "white_screen" ||
      result.checkpoint === "network_blocked" ||
      result.checkpoint === "portal_error";
    const newAttempts = nextVietnamQueueAttemptCount({
      currentAttempts: item.attempts,
      officialPortalFailure,
      consumedOneTimeCardAuthorization,
      maxAttempts: MAX_ATTEMPTS,
    });
    const newStatus = newAttempts >= MAX_ATTEMPTS
      ? (liveAssisted ? "vn_live_assisted_failed" : "vn_prefill_failed")
      : retryPendingStatus;
    const failedAt = new Date().toISOString();
    await updateVnQueueRow(
      item.id,
      {
        status: newStatus,
        attempts: newAttempts,
        last_error: errorMsg,
        vn_result_payload: buildVnQueuePayload(result, tracePath, finalScreenshotPath),
        official_status: "official_portal_error",
        error_code: errorCode,
        error_message: errorMsg,
        ...(consumedOneTimeCardAuthorization ? { payment_status: "failed" } : {}),
        current_stage: result.checkpoint ?? "failed",
        official_portal_url: result.url,
        official_trace_url: tracePath ?? null,
        heartbeat_at: failedAt,
        ...(newStatus === retryPendingStatus
          ? { locked_by: null, locked_until: null }
          : {}),
        updated_at: failedAt,
      },
      {
        status: newStatus,
        attempts: newAttempts,
        last_error: errorMsg,
        updated_at: failedAt,
      },
    );
    await markSubmissionFailed(item.application_id, errorMsg);
    if (newStatus === "vn_prefill_failed" || newStatus === "vn_live_assisted_failed") {
      await sendFailureAlert(item.application_id, `[VN] ${errorMsg}`);
    }
    console.error(`[vn] Run ${runId} failed at ${result.failedStep}: ${errorMsg}`);
  } catch (err) {
    if (err instanceof ApplicantCancelledError) {
      const now = new Date().toISOString();
      await supabase
        .from("submission_queue")
        .update({
          status: "vn_live_assisted_cancelled",
          current_stage: "cancelled_by_applicant",
          cancel_requested_at: null,
          locked_by: null,
          locked_until: null,
          heartbeat_at: now,
          updated_at: now,
        })
        .eq("id", item.id)
        .eq("locked_by", SUBMISSION_QUEUE_WORKER_ID);
      const { data: current } = await supabase
        .from("applications")
        .select("submission_result")
        .eq("id", item.application_id)
        .maybeSingle();
      const previous = (current as { submission_result?: Record<string, unknown> | null } | null)?.submission_result ?? {};
      await supabase
        .from("applications")
        .update({
          submission_result: { ...previous, cancelledByApplicant: true, cancelledAt: now },
          submission_result_status: "cancelled",
          submission_result_updated_at: now,
          updated_at: now,
        })
        .eq("id", item.application_id);
      console.log(`[vn] Run ${runId} cancelled by applicant application=${redactIdentifier(item.application_id)}`);
      return;
    }
    if (managedPaymentCard) {
      await managedPaymentHooks?.finalizePaymentCard?.(managedPaymentCard, "review_required").catch(() => undefined);
      managedPaymentCard = null;
    }
    const errorMsg = err instanceof Error ? err.message : String(err);
    const newAttempts = nextVietnamQueueAttemptCount({
      currentAttempts: item.attempts,
      officialPortalFailure: false,
      consumedOneTimeCardAuthorization,
      maxAttempts: MAX_ATTEMPTS,
    });
    const newStatus = newAttempts >= MAX_ATTEMPTS
      ? (liveAssisted ? "vn_live_assisted_failed" : "vn_prefill_failed")
      : retryPendingStatus;
    const failedAt = new Date().toISOString();
    await updateVnQueueRow(
      item.id,
      {
        status: newStatus,
        attempts: newAttempts,
        last_error: errorMsg,
        official_status: "official_portal_error",
        error_code: "vietnam_unhandled_error",
        error_message: errorMsg,
        ...(consumedOneTimeCardAuthorization ? { payment_status: "failed" } : {}),
        current_stage: "failed",
        official_trace_url: tracePath ?? null,
        heartbeat_at: failedAt,
        ...(newStatus === retryPendingStatus
          ? { locked_by: null, locked_until: null }
          : {}),
        updated_at: failedAt,
      },
      {
        status: newStatus,
        attempts: newAttempts,
        last_error: errorMsg,
        updated_at: failedAt,
      },
    );
    await markSubmissionFailed(item.application_id, errorMsg);
    if (newStatus === "vn_prefill_failed" || newStatus === "vn_live_assisted_failed") {
      await sendFailureAlert(item.application_id, `[VN] ${errorMsg}`);
    }
    console.error(`[vn] Unhandled error in ${runId}:`, errorMsg);
  } finally {
    clearInterval(heartbeatTimer);
  }
}

async function loadAuAccount(applicantId: string): Promise<AuAccount | null> {
  const { data, error } = await supabase
    .from("au_accounts")
    .select("*")
    .eq("applicant_id", applicantId)
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Failed to load au_accounts: ${error.message}`);
  return (data ?? null) as AuAccount | null;
}

function decryptAuSecret(encrypted: string): string {
  // Try the project cipher first; if the column is still plaintext (dev
  // parity), pass it through unchanged. Production rows are encrypted.
  try {
    return decryptSecret(encrypted);
  } catch {
    return encrypted;
  }
}

// ─── AU Subclass 600 Job Processor ───────────────────────────────────
//
// Walks the 20-page VSS-AP-600 form via the au-visitor runner, then
// halts on the Review page. Persists an AuSubmissionResult with status
// `stopped_at_review` so the user is the one who actually clicks Submit
// inside ImmiAccount — Subclass 600 lodgement legally requires the
// applicant's own action; VIZA cannot finalise on their behalf.
async function processAuItem(item: SubmissionQueueItem): Promise<void> {
  const runId = createRunId("au");
  console.log(
    `[au] Starting run ${runId} for application=${redactIdentifier(item.application_id)} (attempt ${item.attempts + 1})`,
  );

  await supabase
    .from("submission_queue")
    .update({ status: "au_prefill_processing", updated_at: new Date().toISOString() })
    .eq("id", item.id);
  await setSubmissionStatus(item.application_id, "processing");

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "au-run-"));
  let handles: Awaited<ReturnType<typeof launchStealthBrowser>> | null = null;

  try {
    const { profile, application } = await loadApplicantData(item.application_id);
    const answers = await loadDs160Answers(item.application_id);

    // Prefer au_accounts row; lazy-upsert from step-0 answer fields if
    // the applicant filled them but the row hasn't been materialized yet
    // (mirrors the UK uk_accounts lazy-upsert pattern).
    let account = await loadAuAccount(application.applicant_id);
    if (!account) {
      const username = answers["au_immi_username"];
      const password = answers["au_immi_password"];
      const totpSecret = answers["au_immi_totp_secret"];
      const resumeTrnFromAnswers = answers["au_resume_trn"];
      if (username && password) {
        const passwordEncrypted = encryptSecret(password);
        const totpEncrypted = totpSecret ? encryptSecret(totpSecret) : null;
        const { error: upsertErr } = await supabase
          .from("au_accounts")
          .upsert(
            {
              applicant_id: application.applicant_id,
              username,
              password_encrypted: passwordEncrypted,
              totp_secret_encrypted: totpEncrypted,
              resume_trn: resumeTrnFromAnswers || null,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "applicant_id,username" },
          );
        if (upsertErr) {
          console.warn(`[au] au_accounts upsert failed: ${upsertErr.message}`);
        } else {
          account = await loadAuAccount(application.applicant_id);
        }
      }
    }

    if (!account) {
      throw new Error(
        "No au_accounts row and no au_immi_username/au_immi_password in answers — applicant must register an ImmiAccount and persist credentials before submission.",
      );
    }

    const username = account.username;
    const password = decryptAuSecret(account.password_encrypted);
    const totpSecret = account.totp_secret_encrypted
      ? decryptAuSecret(account.totp_secret_encrypted)
      : undefined;
    const resumeTrn = account.resume_trn ?? answers["au_resume_trn"] ?? null;

    handles = await launchStealthBrowser({ headless: true, acceptDownloads: true });

    const result = await fillVisitor600Application({
      context: handles.context,
      credentials: {
        username,
        password,
        mfaCodeProvider: totpSecret
          ? async () => generateTotp(totpSecret)
          : undefined,
      },
      answers: answers as AuAnswerMap,
      resumeTrn,
      options: {},
    });

    if (result.outcome === "review_reached" && result.result) {
      const trn = result.result.trn ?? resumeTrn ?? "";
      const portalUrl = "https://online.immi.gov.au/ola/app";

      // Capture the Review page so the user can verify what was filled
      // before they hit Submit themselves.
      let screenshotStoragePath: string | undefined;
      try {
        const pages = handles.context.pages();
        const activePage = pages[pages.length - 1];
        if (activePage) {
          const localPath = path.join(tempDir, "au-review.png");
          await activePage.screenshot({ path: localPath, fullPage: true });
          const ownerId = profile.auth_user_id ?? profile.id;
          screenshotStoragePath = await uploadArtifact({
            authUserId: ownerId,
            applicationId: item.application_id,
            country: "AU",
            kind: "review-screenshot",
            ext: "png",
            contentType: "image/png",
            filePath: localPath,
          });
        }
      } catch (screenshotErr) {
        const msg = screenshotErr instanceof Error ? screenshotErr.message : String(screenshotErr);
        console.warn(
          `[au] Review screenshot capture failed for application=${redactIdentifier(item.application_id)}: ${msg}`,
        );
      }

      const auPayload: AuSubmissionResult = {
        country: "AU",
        status: "stopped_at_review",
        trn,
        portalUrl,
        portalUsername: username,
        ...(screenshotStoragePath ? { reviewScreenshotStoragePath: screenshotStoragePath } : {}),
      };

      await writeSubmissionResult(item.application_id, auPayload, "stopped_at_review");

      await supabase
        .from("submission_queue")
        .update({
          status: "au_prefilled",
          au_result_payload: result.result as unknown as Record<string, unknown>,
          au_trn: trn || null,
          au_review_screenshot_storage_path: screenshotStoragePath ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", item.id);

      console.log(
        `[au] Run ${runId} stopped_at_review — trnCaptured=${Boolean(trn)}, screenshotCaptured=${Boolean(screenshotStoragePath)}`,
      );
      return;
    }

    if (result.outcome === "stopped_early" && result.result) {
      // Walked but never reached Review (e.g. orchestrator hit maxPages on
      // an unmapped section). Treat as a recoverable failure so ops can
      // re-queue after fixing selectors.
      const reason = `stopped early at ${result.result.reachedPage}`;
      const newAttempts = item.attempts + 1;
      const newStatus = newAttempts >= MAX_ATTEMPTS ? "au_prefill_failed" : "au_prefill_pending";
      await supabase
        .from("submission_queue")
        .update({
          status: newStatus,
          attempts: newAttempts,
          last_error: reason,
          au_result_payload: result.result as unknown as Record<string, unknown>,
          au_trn: result.result.trn ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", item.id);
      if (newStatus === "au_prefill_failed") {
        await markSubmissionFailed(item.application_id, reason);
        await sendFailureAlert(item.application_id, `[AU] ${reason}`);
      }
      console.error(`[au] Run ${runId} ${reason}`);
      return;
    }

    // outcome === "failed"
    const errBag = result.error ?? {};
    const errorMsg = typeof errBag.message === "string" ? errBag.message : "AU runner failed";

    // Nationality-ineligible is a data error, not a transient failure —
    // burning retries on it is wasteful and will never succeed.
    const isIneligible = errBag.name === "NationalityIneligibleError";
    const newAttempts = item.attempts + 1;
    const newStatus = isIneligible
      ? "au_prefill_failed"
      : (newAttempts >= MAX_ATTEMPTS ? "au_prefill_failed" : "au_prefill_pending");

    await supabase
      .from("submission_queue")
      .update({
        status: newStatus,
        attempts: newAttempts,
        last_error: errorMsg,
        au_result_payload: errBag as unknown as Record<string, unknown>,
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);

    if (newStatus === "au_prefill_failed") {
      await markSubmissionFailed(item.application_id, errorMsg);
      await sendFailureAlert(item.application_id, `[AU] ${errorMsg}`);
    }
    console.error(`[au] Run ${runId} failed: ${errorMsg}`);
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    const newAttempts = item.attempts + 1;

    // MFA + ineligibility are data-side blockers that re-running cannot
    // resolve until the applicant updates their answers/credentials.
    const isBlocker = err instanceof MfaRequiredError || err instanceof NationalityIneligibleError;
    const newStatus = isBlocker
      ? "au_blocked"
      : (newAttempts >= MAX_ATTEMPTS ? "au_prefill_failed" : "au_prefill_pending");

    await supabase
      .from("submission_queue")
      .update({
        status: newStatus,
        attempts: newAttempts,
        last_error: errorMsg,
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);

    if (newStatus === "au_prefill_failed" || newStatus === "au_blocked") {
      await markSubmissionFailed(item.application_id, errorMsg);
      await sendFailureAlert(item.application_id, `[AU${isBlocker ? " blocked" : ""}] ${errorMsg}`);
    }
    console.error(`[au] Unhandled error in ${runId}:`, errorMsg);
  } finally {
    if (handles) {
      try { await handles.context.close(); } catch { /* ignore */ }
      try { await handles.browser.close(); } catch { /* ignore */ }
    }
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/**
 * Summary of the applicant's mapped SGAC payload for a scheduled result. The
 * mapping is the live run's; only when it cannot be built does the summary
 * fall back to nulls, so the result card never shows a fabricated value.
 */
async function loadScheduledSgacPayloadSummary(
  applicationId: string,
  answers: Record<string, string>,
): Promise<SgacPayloadSummary> {
  const arrivalDate = answers.arrival_date ?? answers.intended_arrival_date;
  try {
    const { profile, application } = await loadApplicantData(applicationId);
    const provider = getCountrySubmissionProvider(application.country, application.visa_type);
    if (!provider || provider.countryCode !== "SG" || application.visa_type !== "SG_ARRIVAL_CARD") {
      return emptySgacPayloadSummary(arrivalDate);
    }
    const payload = provider.mapToSubmissionPayload(
      buildCountrySubmissionApplication(profile, application, answers),
      { dryRun: true, idempotencyKey: `sgac-scheduled-summary:${applicationId}` },
    );
    return sgacPayloadSummary(payload);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[sgac] Scheduled payload summary unavailable for ${applicationId}: ${message.slice(0, 200)}`);
    return emptySgacPayloadSummary(arrivalDate);
  }
}

function buildScheduledSgacResult(input: {
  applicationId: string;
  earliestSubmissionDate: string;
  payloadSummary: SgacPayloadSummary;
}): SgArrivalCardSubmissionResult & { scheduledFor: string } {
  return {
    country: "SG",
    visaType: "SG_ARRIVAL_CARD",
    status: "scheduled",
    mode: "live_assisted",
    provider: "sg_arrival_card_live",
    applicationId: input.applicationId,
    submitted: false,
    confirmationNumber: null,
    referenceNumber: null,
    portalUrl: SGAC_OFFICIAL_PORTAL_URL,
    portalResponseSummary:
      `ICA accepts SG Arrival Card submissions within three days including arrival day. This application is scheduled for ${input.earliestSubmissionDate}.`,
    scheduledFor: input.earliestSubmissionDate,
    artifacts: { screenshots: [], pdfs: [], logs: [], traces: [] },
    payloadSummary: input.payloadSummary,
  };
}

function buildScheduledMdacResult(input: {
  applicationId: string;
  arrivalDate: string | null | undefined;
  departureDate?: string | null | undefined;
  earliestSubmissionDate: string;
}): DigitalArrivalCardSubmissionResult & { scheduledFor: string } {
  return {
    country: "MY",
    visaType: "MY_MDAC_ARRIVAL_CARD",
    status: "scheduled",
    mode: "live_assisted",
    provider: "malaysia_mdac_live",
    applicationId: input.applicationId,
    submitted: false,
    confirmationNumber: null,
    referenceNumber: null,
    portalUrl: MDAC_OFFICIAL_PORTAL_URL,
    portalResponseSummary:
      `Malaysia MDAC accepts submissions within three days before arrival. This application is scheduled for ${input.earliestSubmissionDate}.`,
    scheduledFor: input.earliestSubmissionDate,
    artifacts: { screenshots: [], pdfs: [], logs: [], traces: [] },
    payloadSummary: {
      arrivalDate: input.arrivalDate ?? null,
      departureDate: input.departureDate ?? null,
      modeOfTravel: null,
      transportNumber: null,
      accommodationAddressProvided: false,
    },
  };
}

function buildScheduledTdacResult(input: {
  applicationId: string;
  arrivalDate: string | null | undefined;
  departureDate?: string | null | undefined;
  earliestSubmissionDate: string;
}): DigitalArrivalCardSubmissionResult & { scheduledFor: string } {
  return {
    country: "TH",
    visaType: "TH_TDAC_ARRIVAL_CARD",
    status: "scheduled",
    mode: "live_assisted",
    provider: "thailand_tdac_live",
    applicationId: input.applicationId,
    submitted: false,
    confirmationNumber: null,
    referenceNumber: null,
    portalUrl: TDAC_OFFICIAL_PORTAL_URL,
    portalResponseSummary:
      `Thailand TDAC accepts submissions within three days before arrival. This application is scheduled for ${input.earliestSubmissionDate}.`,
    scheduledFor: input.earliestSubmissionDate,
    artifacts: { screenshots: [], pdfs: [], logs: [], traces: [] },
    payloadSummary: {
      arrivalDate: input.arrivalDate ?? null,
      departureDate: input.departureDate ?? null,
      modeOfTravel: null,
      transportNumber: null,
      accommodationAddressProvided: false,
    },
  };
}

function buildScheduledPhEtravelResult(input: {
  applicationId: string;
  visaType?: "PH_ETRAVEL_ARRIVAL_CARD" | "PH_ETRAVEL_DEPARTURE_CARD";
  arrivalDate: string | null | undefined;
  departureDate?: string | null | undefined;
  earliestSubmissionDate: string;
}): DigitalArrivalCardSubmissionResult & { scheduledFor: string } {
  return {
    country: "PH",
    visaType: input.visaType ?? "PH_ETRAVEL_ARRIVAL_CARD",
    status: "scheduled",
    mode: "live_assisted",
    provider: "philippines_etravel_live",
    applicationId: input.applicationId,
    submitted: false,
    confirmationNumber: null,
    referenceNumber: null,
    portalUrl: PH_ETRAVEL_OFFICIAL_PORTAL_URL,
    portalResponseSummary:
      `Philippines eTravel normally accepts submissions within 72 hours before ${input.visaType === "PH_ETRAVEL_DEPARTURE_CARD" ? "departure" : "arrival"}. This application is scheduled for ${input.earliestSubmissionDate}.`,
    scheduledFor: input.earliestSubmissionDate,
    artifacts: { screenshots: [], pdfs: [], logs: [], traces: [] },
    payloadSummary: {
      arrivalDate: input.arrivalDate ?? null,
      departureDate: input.departureDate ?? null,
      modeOfTravel: null,
      transportNumber: null,
      accommodationAddressProvided: false,
    },
  };
}

function buildScheduledVietnamPrearrivalResult(input: {
  applicationId: string;
  arrivalDate: string | null | undefined;
  earliestSubmissionDate: string;
}): DigitalArrivalCardSubmissionResult & { scheduledFor: string } {
  return {
    country: "VN",
    visaType: "VN_PREARRIVAL_DECLARATION",
    status: "scheduled",
    mode: "live_assisted",
    provider: "vietnam_prearrival_live",
    applicationId: input.applicationId,
    submitted: false,
    confirmationNumber: null,
    referenceNumber: null,
    portalUrl: VN_PREARRIVAL_OFFICIAL_PORTAL_URL,
    portalResponseSummary:
      `Vietnam Pre-Arrival Information Declaration is scheduled for the 72-hour pre-arrival window on ${input.earliestSubmissionDate}.`,
    scheduledFor: input.earliestSubmissionDate,
    artifacts: { screenshots: [], pdfs: [], logs: [], traces: [] },
    payloadSummary: {
      arrivalDate: input.arrivalDate ?? null,
      departureDate: null,
      modeOfTravel: null,
      transportNumber: null,
      accommodationAddressProvided: false,
    },
  };
}

async function enqueueSgacLiveAfterDryRun(
  item: SubmissionQueueItem,
  answers: Record<string, string>,
): Promise<string | null> {
  const now = new Date().toISOString();
  const window = evaluateSgacSubmissionWindow(answers.arrival_date ?? answers.intended_arrival_date);
  const scheduled = window.status === "scheduled";
  const { data, error } = await supabase
    .from("submission_queue")
    .insert({
      application_id: item.application_id,
      status: scheduled ? "sgac_live_assisted_scheduled" : "sgac_live_assisted_pending",
      mode: "live_assisted",
      provider: "sg_arrival_card_live",
      attempts: 0,
      last_error: null,
      current_stage: scheduled ? "scheduled_for_ica_window" : "queued_after_dry_run",
      heartbeat_at: scheduled ? null : now,
      created_at: now,
      updated_at: now,
    })
    .select("id")
    .single();

  if (error) {
    throw new Error(`SGAC dry-run passed but live submission could not be queued: ${error.message}`);
  }

  if (scheduled) {
    await writeSubmissionResult(
      item.application_id,
      buildScheduledSgacResult({
        applicationId: item.application_id,
        earliestSubmissionDate: window.earliestSubmissionDate,
        payloadSummary: await loadScheduledSgacPayloadSummary(item.application_id, answers),
      }),
      "scheduled",
    );
  } else {
    await setSubmissionStatus(item.application_id, "waiting");
  }
  const row = data as { id?: string | null } | null;
  return row?.id ?? null;
}

async function enqueueDigitalArrivalCardLiveAfterDryRun(
  item: SubmissionQueueItem,
  code: ArrivalCardCode,
  answers: Record<string, string>,
): Promise<string | null> {
  const now = new Date().toISOString();
  const isMdac = code === "MDAC";
  const isTdac = code === "TDAC";
  const isPhDeparture = code === "PH_ETRAVEL" && answers.travel_type?.toUpperCase() === "DEPARTURE";
  const arrivalDateAnswer = code === "PH_ETRAVEL"
    ? answers.flight_arrival_date ?? answers.arrival_date ?? answers.intended_arrival_date
    : answers.arrival_date ?? answers.intended_arrival_date;
  const departureDateAnswer = code === "PH_ETRAVEL"
    ? answers.flight_departure_date ?? answers.departure_date ?? answers.intended_departure_date
    : answers.departure_date ?? answers.intended_departure_date;
  const phWindowDate = isPhDeparture ? departureDateAnswer : arrivalDateAnswer;
  const window = code === "PH_ETRAVEL"
    ? evaluatePhEtravelSubmissionWindow(phWindowDate)
    : evaluateSgacSubmissionWindow(arrivalDateAnswer);
  if (window.status === "past") {
    throw new Error(`${code} ${isPhDeparture ? "departure" : "arrival"} date is already in the past. Please update the travel dates before submitting.`);
  }
  if (window.status === "invalid") {
    throw new Error(`${code} ${isPhDeparture ? "departure" : "arrival"} date must use YYYY-MM-DD.`);
  }
  const scheduled = window.status === "scheduled";
  const queuedStatus: SubmissionQueueItem["status"] = isMdac
    ? scheduled
      ? "mdac_live_assisted_scheduled"
      : "mdac_live_assisted_pending"
    : isTdac
      ? scheduled
        ? "tdac_live_assisted_scheduled"
        : "tdac_live_assisted_pending"
      : scheduled
        ? "phetravel_live_assisted_scheduled"
        : "phetravel_live_assisted_pending";
  const provider = isMdac
    ? "malaysia_mdac_live"
    : isTdac
      ? "thailand_tdac_live"
      : "philippines_etravel_live";
  const scheduledStage = isMdac
    ? "scheduled_for_mdac_window"
    : isTdac
      ? "scheduled_for_tdac_window"
      : "scheduled_for_phetravel_window";
  const { data, error } = await supabase
    .from("submission_queue")
    .insert({
      application_id: item.application_id,
      status: queuedStatus,
      mode: "live_assisted",
      provider,
      attempts: 0,
      last_error: null,
      current_stage: scheduled ? scheduledStage : "queued_after_dry_run",
      heartbeat_at: scheduled ? null : now,
      created_at: now,
      updated_at: now,
    })
    .select("id")
    .single();

  if (error) {
    throw new Error(`${code} dry-run passed but live submission could not be queued: ${error.message}`);
  }

  if (scheduled) {
    await writeSubmissionResult(
      item.application_id,
      isMdac
        ? buildScheduledMdacResult({
            applicationId: item.application_id,
            arrivalDate: answers.arrival_date ?? answers.intended_arrival_date,
            departureDate: answers.departure_date ?? answers.intended_departure_date,
            earliestSubmissionDate: window.earliestSubmissionDate,
          })
        : isTdac
          ? buildScheduledTdacResult({
              applicationId: item.application_id,
              arrivalDate: answers.arrival_date ?? answers.intended_arrival_date,
              departureDate: answers.departure_date ?? answers.intended_departure_date,
              earliestSubmissionDate: window.earliestSubmissionDate,
            })
          : buildScheduledPhEtravelResult({
              applicationId: item.application_id,
              visaType: isPhDeparture ? "PH_ETRAVEL_DEPARTURE_CARD" : "PH_ETRAVEL_ARRIVAL_CARD",
              arrivalDate: arrivalDateAnswer,
              departureDate: departureDateAnswer,
              earliestSubmissionDate: window.earliestSubmissionDate,
            }),
      "scheduled",
    );
  } else {
    await setSubmissionStatus(item.application_id, "waiting");
  }
  const row = data as { id?: string | null } | null;
  return row?.id ?? null;
}

async function enqueueVietnamPrearrivalLiveAfterDryRun(
  item: SubmissionQueueItem,
  answers: Record<string, string>,
): Promise<string | null> {
  const now = new Date().toISOString();
  const arrivalDateAnswer = answers.arrival_date ?? answers.intended_arrival_date;
  const window = evaluateVietnamPrearrivalSubmissionWindow(arrivalDateAnswer);
  if (window.status === "past") {
    throw new Error("Vietnam Pre-Arrival declaration arrival date is already in the past. Please update the travel dates before submitting.");
  }
  if (window.status === "invalid") {
    throw new Error("Vietnam Pre-Arrival declaration arrival date must use YYYY-MM-DD.");
  }
  const scheduled = window.status === "scheduled";
  const { data, error } = await supabase
    .from("submission_queue")
    .insert({
      application_id: item.application_id,
      status: scheduled ? "vn_prearrival_live_assisted_scheduled" : "vn_prearrival_live_assisted_pending",
      mode: "live_assisted",
      provider: "vietnam_prearrival_live",
      attempts: 0,
      last_error: null,
      current_stage: scheduled ? "scheduled_for_vn_prearrival_window" : "queued_after_dry_run",
      heartbeat_at: scheduled ? null : now,
      created_at: now,
      updated_at: now,
    })
    .select("id")
    .single();

  if (error) {
    throw new Error(`Vietnam Pre-Arrival dry-run passed but live submission could not be queued: ${error.message}`);
  }

  if (scheduled) {
    await writeSubmissionResult(
      item.application_id,
      buildScheduledVietnamPrearrivalResult({
        applicationId: item.application_id,
        arrivalDate: arrivalDateAnswer,
        earliestSubmissionDate: window.earliestSubmissionDate,
      }),
      "scheduled",
    );
  } else {
    await setSubmissionStatus(item.application_id, "waiting");
  }
  const row = data as { id?: string | null } | null;
  return row?.id ?? null;
}

async function promoteSgacScheduledIfDue(item: SubmissionQueueItem): Promise<SubmissionQueueItem | null> {
  if (item.status !== "sgac_live_assisted_scheduled") return item;
  const answers = await loadDs160Answers(item.application_id);
  const window = evaluateSgacSubmissionWindow(answers.arrival_date ?? answers.intended_arrival_date);
  if (window.status === "scheduled") {
    await supabase
      .from("submission_queue")
      .update({
        current_stage: "scheduled_for_ica_window",
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);
    await writeSubmissionResult(
      item.application_id,
      buildScheduledSgacResult({
        applicationId: item.application_id,
        earliestSubmissionDate: window.earliestSubmissionDate,
        payloadSummary: await loadScheduledSgacPayloadSummary(item.application_id, answers),
      }),
      "scheduled",
    );
    return null;
  }

  if (window.status === "past" || window.status === "invalid") {
    const message = window.status === "past"
      ? "SGAC scheduled submission missed the ICA submission window because the arrival date is in the past."
      : "SGAC scheduled submission cannot run because the arrival date is invalid.";
    await supabase
      .from("submission_queue")
      .update({
        status: "sgac_live_assisted_failed",
        last_error: message,
        error_code: `sgac_arrival_date_${window.status}`,
        error_message: message,
        current_stage: "validation_failed",
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);
    await markSubmissionFailed(item.application_id, message);
    return null;
  }

  const now = new Date().toISOString();
  await supabase
    .from("submission_queue")
    .update({
      status: "sgac_live_assisted_pending",
      current_stage: "ica_window_open",
      heartbeat_at: now,
      updated_at: now,
    })
    .eq("id", item.id);
  await setSubmissionStatus(item.application_id, "waiting");
  return {
    ...item,
    status: "sgac_live_assisted_pending",
    current_stage: "ica_window_open",
    heartbeat_at: now,
    updated_at: now,
  };
}

async function promoteMdacScheduledIfDue(item: SubmissionQueueItem): Promise<SubmissionQueueItem | null> {
  if (item.status !== "mdac_live_assisted_scheduled") return item;
  const answers = await loadDs160Answers(item.application_id);
  const window = evaluateSgacSubmissionWindow(answers.arrival_date ?? answers.intended_arrival_date);
  if (window.status === "scheduled") {
    await supabase
      .from("submission_queue")
      .update({
        current_stage: "scheduled_for_mdac_window",
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);
    await writeSubmissionResult(
      item.application_id,
      buildScheduledMdacResult({
        applicationId: item.application_id,
        arrivalDate: answers.arrival_date ?? answers.intended_arrival_date,
        departureDate: answers.departure_date ?? answers.intended_departure_date,
        earliestSubmissionDate: window.earliestSubmissionDate,
      }),
      "scheduled",
    );
    return null;
  }

  if (window.status === "past" || window.status === "invalid") {
    const message = window.status === "past"
      ? "MDAC scheduled submission missed the official submission window because the arrival date is in the past."
      : "MDAC scheduled submission cannot run because the arrival date is invalid.";
    await supabase
      .from("submission_queue")
      .update({
        status: "mdac_live_assisted_failed",
        last_error: message,
        error_code: `mdac_arrival_date_${window.status}`,
        error_message: message,
        current_stage: "validation_failed",
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);
    await markSubmissionFailed(item.application_id, message);
    return null;
  }

  const now = new Date().toISOString();
  await supabase
    .from("submission_queue")
    .update({
      status: "mdac_live_assisted_pending",
      current_stage: "mdac_window_open",
      heartbeat_at: now,
      updated_at: now,
    })
    .eq("id", item.id);
  await setSubmissionStatus(item.application_id, "waiting");
  return {
    ...item,
    status: "mdac_live_assisted_pending",
    current_stage: "mdac_window_open",
    heartbeat_at: now,
    updated_at: now,
  };
}

async function promoteTdacScheduledIfDue(item: SubmissionQueueItem): Promise<SubmissionQueueItem | null> {
  if (item.status !== "tdac_live_assisted_scheduled") return item;
  const answers = await loadDs160Answers(item.application_id);
  const window = evaluateSgacSubmissionWindow(answers.arrival_date ?? answers.intended_arrival_date);
  if (window.status === "scheduled") {
    await supabase
      .from("submission_queue")
      .update({
        current_stage: "scheduled_for_tdac_window",
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);
    await writeSubmissionResult(
      item.application_id,
      buildScheduledTdacResult({
        applicationId: item.application_id,
        arrivalDate: answers.arrival_date ?? answers.intended_arrival_date,
        departureDate: answers.departure_date ?? answers.intended_departure_date,
        earliestSubmissionDate: window.earliestSubmissionDate,
      }),
      "scheduled",
    );
    return null;
  }

  if (window.status === "past" || window.status === "invalid") {
    const message = window.status === "past"
      ? "TDAC scheduled submission missed the official submission window because the arrival date is in the past."
      : "TDAC scheduled submission cannot run because the arrival date is invalid.";
    await supabase
      .from("submission_queue")
      .update({
        status: "tdac_live_assisted_failed",
        last_error: message,
        error_code: `tdac_arrival_date_${window.status}`,
        error_message: message,
        current_stage: "validation_failed",
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);
    await markSubmissionFailed(item.application_id, message);
    return null;
  }

  const now = new Date().toISOString();
  await supabase
    .from("submission_queue")
    .update({
      status: "tdac_live_assisted_pending",
      current_stage: "tdac_window_open",
      heartbeat_at: now,
      updated_at: now,
    })
    .eq("id", item.id);
  await setSubmissionStatus(item.application_id, "waiting");
  return {
    ...item,
    status: "tdac_live_assisted_pending",
    current_stage: "tdac_window_open",
    heartbeat_at: now,
    updated_at: now,
  };
}

async function promotePhEtravelScheduledIfDue(item: SubmissionQueueItem): Promise<SubmissionQueueItem | null> {
  if (item.status !== "phetravel_live_assisted_scheduled") return item;
  const answers = await loadDs160Answers(item.application_id);
  const arrivalDateAnswer = answers.flight_arrival_date ?? answers.arrival_date ?? answers.intended_arrival_date;
  const departureDateAnswer = answers.flight_departure_date ?? answers.departure_date ?? answers.intended_departure_date;
  const isDeparture = answers.travel_type?.toUpperCase() === "DEPARTURE";
  const window = evaluatePhEtravelSubmissionWindow(isDeparture ? departureDateAnswer : arrivalDateAnswer);
  if (window.status === "scheduled") {
    await supabase
      .from("submission_queue")
      .update({
        current_stage: "scheduled_for_phetravel_window",
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);
    await writeSubmissionResult(
      item.application_id,
      buildScheduledPhEtravelResult({
        applicationId: item.application_id,
        visaType: isDeparture ? "PH_ETRAVEL_DEPARTURE_CARD" : "PH_ETRAVEL_ARRIVAL_CARD",
        arrivalDate: arrivalDateAnswer,
        departureDate: departureDateAnswer,
        earliestSubmissionDate: window.earliestSubmissionDate,
      }),
      "scheduled",
    );
    return null;
  }

  if (window.status === "past" || window.status === "invalid") {
    const message = window.status === "past"
      ? `Philippines eTravel scheduled submission missed the official 72-hour window because the ${isDeparture ? "departure" : "arrival"} date is in the past.`
      : `Philippines eTravel scheduled submission cannot run because the ${isDeparture ? "departure" : "arrival"} date is invalid.`;
    await supabase
      .from("submission_queue")
      .update({
        status: "phetravel_live_assisted_failed",
        last_error: message,
        error_code: `phetravel_${isDeparture ? "departure" : "arrival"}_date_${window.status}`,
        error_message: message,
        current_stage: "validation_failed",
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);
    await markSubmissionFailed(item.application_id, message);
    return null;
  }

  const now = new Date().toISOString();
  await supabase
    .from("submission_queue")
    .update({
      status: "phetravel_live_assisted_pending",
      current_stage: "phetravel_window_open",
      heartbeat_at: now,
      updated_at: now,
    })
    .eq("id", item.id);
  await setSubmissionStatus(item.application_id, "waiting");
  return {
    ...item,
    status: "phetravel_live_assisted_pending",
    current_stage: "phetravel_window_open",
    heartbeat_at: now,
    updated_at: now,
  };
}

async function promoteVietnamPrearrivalScheduledIfDue(item: SubmissionQueueItem): Promise<SubmissionQueueItem | null> {
  if (item.status !== "vn_prearrival_live_assisted_scheduled") return item;
  const answers = await loadDs160Answers(item.application_id);
  const arrivalDateAnswer = answers.arrival_date ?? answers.intended_arrival_date;
  const window = evaluateVietnamPrearrivalSubmissionWindow(arrivalDateAnswer);
  if (window.status === "scheduled") {
    await supabase
      .from("submission_queue")
      .update({
        current_stage: "scheduled_for_vn_prearrival_window",
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);
    await writeSubmissionResult(
      item.application_id,
      buildScheduledVietnamPrearrivalResult({
        applicationId: item.application_id,
        arrivalDate: arrivalDateAnswer,
        earliestSubmissionDate: window.earliestSubmissionDate,
      }),
      "scheduled",
    );
    return null;
  }

  if (window.status === "past" || window.status === "invalid") {
    const message = window.status === "past"
      ? "Vietnam Pre-Arrival scheduled submission missed the official 72-hour window because the arrival date is in the past."
      : "Vietnam Pre-Arrival scheduled submission cannot run because the arrival date is invalid.";
    await supabase
      .from("submission_queue")
      .update({
        status: "vn_prearrival_live_assisted_failed",
        last_error: message,
        error_code: `vn_prearrival_arrival_date_${window.status}`,
        error_message: message,
        current_stage: "validation_failed",
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);
    await markSubmissionFailed(item.application_id, message);
    return null;
  }

  const now = new Date().toISOString();
  await supabase
    .from("submission_queue")
    .update({
      status: "vn_prearrival_live_assisted_pending",
      current_stage: "vn_prearrival_window_open",
      heartbeat_at: now,
      updated_at: now,
    })
    .eq("id", item.id);
  await setSubmissionStatus(item.application_id, "waiting");
  return {
    ...item,
    status: "vn_prearrival_live_assisted_pending",
    current_stage: "vn_prearrival_window_open",
    heartbeat_at: now,
    updated_at: now,
  };
}

async function processSgacLiveItem(item: SubmissionQueueItem): Promise<void> {
  console.log(
    `[sgac] Processing live submission application=${redactIdentifier(item.application_id)} (attempt ${item.attempts + 1})`,
  );

  await supabase
    .from("submission_queue")
    .update({
      status: "sgac_live_assisted_processing",
      current_stage: "mapping_answers",
      heartbeat_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", item.id);
  await setSubmissionStatus(item.application_id, "processing");

  let lastPayloadSummary: SgArrivalCardSubmissionResult["payloadSummary"] | undefined;
  let artifactOwnerId: string | null = null;
  let portalHeartbeatTimer: ReturnType<typeof setInterval> | null = null;

  function stopPortalHeartbeat(): void {
    if (!portalHeartbeatTimer) return;
    clearInterval(portalHeartbeatTimer);
    portalHeartbeatTimer = null;
  }

  async function uploadSgacScreenshots(paths: string[]): Promise<string[]> {
    if (!artifactOwnerId) return paths;
    const uploaded: string[] = [];
    for (const filePath of paths) {
      try {
        uploaded.push(
          await uploadArtifact({
            authUserId: artifactOwnerId,
            applicationId: item.application_id,
            country: "SG",
            kind: "sgac-screenshot",
            ext: "png",
            contentType: "image/png",
            filePath,
          }),
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`[sgac] Failed to upload screenshot artifact: ${message}`);
        uploaded.push(filePath);
      }
    }
    return uploaded;
  }

  async function uploadSgacPdfs(paths: string[]): Promise<string[]> {
    if (!artifactOwnerId) return paths;
    const uploaded: string[] = [];
    for (const filePath of paths) {
      try {
        uploaded.push(
          await uploadArtifact({
            authUserId: artifactOwnerId,
            applicationId: item.application_id,
            country: "SG",
            kind: "sgac-confirmation-pdf",
            ext: "pdf",
            contentType: "application/pdf",
            filePath,
          }),
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`[sgac] Failed to upload confirmation PDF artifact: ${message}`);
        uploaded.push(filePath);
      }
    }
    return uploaded;
  }

  try {
    const { profile, application, documents } = await loadApplicantData(item.application_id);
    artifactOwnerId = profile.auth_user_id ?? null;
    const answers = await loadDs160Answers(item.application_id);
    const sgacApplication = buildCountrySubmissionApplication(profile, application, answers);
    const provider = getCountrySubmissionProvider(application.country, application.visa_type);
    if (!provider || provider.countryCode !== "SG" || application.visa_type !== "SG_ARRIVAL_CARD") {
      throw new Error(
        `SGAC live submission requires SG_ARRIVAL_CARD; got country=${application.country} visa_type=${application.visa_type}`,
      );
    }

    const validation = provider.validate(sgacApplication);
    const payload = provider.mapToSubmissionPayload(sgacApplication, {
      dryRun: false,
      idempotencyKey: `sgac-live:${item.id}`,
    });
    const payloadSummary = sgacPayloadSummary(payload);
    lastPayloadSummary = payloadSummary;

    if (!validation.ok) {
      const missingFields = validation.missingRequiredFields;
      const message = `SGAC live validation failed: missing ${missingFields.join(", ")}.`;
      const result: SgArrivalCardSubmissionResult = {
        country: "SG",
        visaType: "SG_ARRIVAL_CARD",
        status: "validation_failed",
        mode: "live_assisted",
        provider: "sg_arrival_card_live",
        applicationId: item.application_id,
        submitted: false,
        confirmationNumber: null,
        referenceNumber: null,
        portalUrl: SGAC_OFFICIAL_PORTAL_URL,
        portalResponseSummary: "SG Arrival Card was not submitted because required VIZA form data is missing.",
        errorDetails: {
          code: "sgac_validation_failed",
          message,
          missingFields,
        },
        artifacts: { screenshots: [], pdfs: [], logs: [], traces: [] },
        payloadSummary,
      };
      await writeSubmissionResult(item.application_id, result, "failed");
      await supabase
        .from("submission_queue")
        .update({
          status: "sgac_live_assisted_failed",
          attempts: item.attempts + 1,
          last_error: message,
          error_code: "sgac_validation_failed",
          error_message: message,
          current_stage: "validation_failed",
          updated_at: new Date().toISOString(),
        })
        .eq("id", item.id);
      return;
    }

    await supabase
      .from("submission_queue")
      .update({
        current_stage: "running_ica_portal",
        official_portal_url: SGAC_OFFICIAL_PORTAL_URL,
        heartbeat_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);

    const portalPayload = normalizeSgacPortalPayload(payload);
    portalHeartbeatTimer = setInterval(() => {
      void supabase
        .from("submission_queue")
        // Heartbeat only: `current_stage` carries the latest sgac_step checkpoint.
        .update({
          heartbeat_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", item.id)
        .eq("status", "sgac_live_assisted_processing")
        .then(({ error }) => {
          if (error) {
            console.warn(
              `[sgac] Heartbeat update failed for queue=${redactIdentifier(item.id)}: ${error.message}`,
            );
          }
        });
    }, 60_000);

    let portalResult: Awaited<ReturnType<typeof runSgacPortalSubmission>>;
    try {
      portalResult = await withQueueRunProgress(item, "sgac_live_assisted_processing", "sgac_step", () =>
        runSgacPortalSubmission(portalPayload, {
          headless: process.env.SGAC_PLAYWRIGHT_HEADLESS !== "false",
        }),
      );
    } finally {
      stopPortalHeartbeat();
    }
    const screenshotArtifacts = await uploadSgacScreenshots(portalResult.screenshots);
    const pdfArtifacts = await uploadSgacPdfs(portalResult.pdfs);

    const result: SgArrivalCardSubmissionResult = {
      country: "SG",
      visaType: "SG_ARRIVAL_CARD",
      status: portalResult.submitted ? "submitted" : "official_portal_error",
      mode: "live_assisted",
      provider: "sg_arrival_card_live",
      applicationId: item.application_id,
      submitted: portalResult.submitted,
      confirmationNumber: portalResult.confirmationNumber ?? null,
      referenceNumber: portalResult.referenceNumber ?? null,
      portalUrl: portalResult.portalUrl,
      portalResponseSummary: portalResult.portalResponseSummary,
      errorDetails: portalResult.submitted
        ? undefined
        : {
            code: "sgac_stopped_before_submit",
            message:
              "ICA SGAC runner reached Review and stopped; the applicant must submit the official card.",
          },
      confirmationPdfStoragePath: pdfArtifacts[0] ?? null,
      artifacts: { screenshots: screenshotArtifacts, pdfs: pdfArtifacts, logs: portalResult.logs, traces: [] },
      payloadSummary,
    };

    await writeSubmissionResult(item.application_id, result, portalResult.submitted ? "completed" : "failed");
    await supabase
      .from("submission_queue")
      .update({
        status: portalResult.submitted ? "done" : "sgac_live_assisted_failed",
        last_error: null,
        error_code: result.errorDetails?.code ?? null,
        error_message: result.errorDetails?.message ?? null,
        current_stage: portalResult.submitted ? "submitted" : "stopped_before_submit",
        official_portal_url: portalResult.portalUrl,
        official_confirmation_number_encrypted: portalResult.confirmationNumber
          ? encryptSecret(portalResult.confirmationNumber)
          : null,
        live_submitted_at: portalResult.submitted ? new Date().toISOString() : null,
        live_screenshot_url: screenshotArtifacts[0] ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);
  } catch (err) {
    stopPortalHeartbeat();
    const errorMsg = err instanceof Error ? err.message : String(err);
    const screenshots =
      err instanceof SgacPortalError ? await uploadSgacScreenshots(err.screenshotPaths) : [];
    const isValidationError = err instanceof SgacPortalValidationError;
    const result: SgArrivalCardSubmissionResult = {
      country: "SG",
      visaType: "SG_ARRIVAL_CARD",
      status: isValidationError ? "validation_failed" : "official_portal_error",
      mode: "live_assisted",
      provider: "sg_arrival_card_live",
      applicationId: item.application_id,
      submitted: false,
      confirmationNumber: null,
      referenceNumber: null,
      portalUrl: SGAC_OFFICIAL_PORTAL_URL,
      portalResponseSummary:
        err instanceof SgacPortalError && err.portalSummary
          ? err.portalSummary
          : isValidationError
            ? "SG Arrival Card was not submitted because VIZA could not map all required data into the ICA portal payload."
            : "SG Arrival Card submission failed before an ICA confirmation could be captured.",
      errorDetails: {
        code: isValidationError
          ? err.code
          : err instanceof SgacPortalError
            ? err.code
            : "sgac_live_worker_error",
        message: errorMsg,
        missingFields: isValidationError ? err.missingFields : undefined,
      },
      artifacts: { screenshots, pdfs: [], logs: [], traces: [] },
      payloadSummary: lastPayloadSummary,
    };
    await writeSubmissionResult(item.application_id, result, "failed");
    await supabase
      .from("submission_queue")
      .update({
        status: "sgac_live_assisted_failed",
        attempts: item.attempts + 1,
        last_error: errorMsg,
        error_code: result.errorDetails?.code ?? "sgac_live_worker_error",
        error_message: errorMsg,
        current_stage: isValidationError ? "portal_payload_validation_failed" : "failed",
        live_screenshot_url: screenshots[0] ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);
    console.error(`[sgac] Live submission failed: ${errorMsg}`);
  }
}

type ArrivalCardCode = "MDAC" | "TDAC" | "PH_ETRAVEL";

function arrivalCardLogCode(code: ArrivalCardCode): string {
  return code === "PH_ETRAVEL" ? "phetravel" : code.toLowerCase();
}

function arrivalCardPayloadSummary(payload: SubmissionPayload): DigitalArrivalCardSubmissionResult["payloadSummary"] {
  const accommodationAddress =
    payload.countrySpecific.address_in_malaysia ??
    payload.countrySpecific.address_in_thailand ??
    payload.countrySpecific.philippines_address ??
    payload.countrySpecific.address_in_vietnam ??
    payload.trip.accommodationAddress ??
    "";
  return {
    arrivalDate: payload.trip.arrivalDate ?? null,
    departureDate: payload.trip.departureDate ?? null,
    modeOfTravel: payload.countrySpecific.mode_of_travel ?? payload.countrySpecific.transport_type ?? null,
    transportNumber:
      payload.countrySpecific.transport_number ??
      payload.countrySpecific.flight_number ??
      payload.countrySpecific.flight_or_transport_number ??
      payload.countrySpecific.vehicle_or_vessel_number ??
      null,
    accommodationAddressProvided: Boolean(accommodationAddress.trim()),
  };
}

async function uploadArrivalCardArtifacts(input: {
  authUserId: string | null;
  applicationId: string;
  country: "MY" | "TH" | "PH" | "VN";
  kind: string;
  ext: "png" | "pdf";
  contentType: string;
  paths: string[];
  strict?: boolean;
}): Promise<string[]> {
  if (!input.authUserId) {
    if (input.strict) {
      throw new Error(`Cannot persist required ${input.kind} artifact without an artifact owner.`);
    }
    return input.paths;
  }
  const uploaded: string[] = [];
  for (const filePath of input.paths) {
    try {
      uploaded.push(
        await uploadArtifact({
          authUserId: input.authUserId,
          applicationId: input.applicationId,
          country: input.country,
          kind: input.kind,
          ext: input.ext,
          contentType: input.contentType,
          filePath,
        }),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[arrival-card] Failed to upload ${input.kind} artifact: ${message}`);
      if (input.strict) {
        throw new Error(`Required ${input.kind} artifact could not be persisted: ${message}`);
      }
      uploaded.push(filePath);
    }
  }
  return uploaded;
}

function legacyPendingQueueStatuses(): SubmissionQueueItem["status"][] {
  return STALE_QUEUE_STATUSES.filter((status) =>
    (status.endsWith("_pending") ||
      status.endsWith("_scheduled") ||
      status === "pending") &&
    status !== "id_c1_live_assisted_pending" &&
    status !== "id_b1_evoa_live_assisted_pending" &&
    status !== "vn_prearrival_dry_run_pending" &&
    status !== "vn_prearrival_live_assisted_scheduled" &&
    status !== "vn_prearrival_live_assisted_pending",
  );
}

async function processVietnamPrearrivalLiveItem(item: SubmissionQueueItem): Promise<void> {
  console.log(
    `[vn-prearrival] Processing live submission application=${redactIdentifier(item.application_id)} (attempt ${item.attempts + 1})`,
  );

  const processingAt = new Date().toISOString();
  const { error: processingUpdateError } = await supabase
    .from("submission_queue")
    .update({
      status: "vn_prearrival_live_assisted_processing",
      current_stage: "mapping_answers",
      started_at: item.started_at ?? processingAt,
      heartbeat_at: processingAt,
      updated_at: processingAt,
    })
    .eq("id", item.id);
  if (processingUpdateError) {
    throw new Error(
      `Vietnam Pre-Arrival queue could not enter processing: ${processingUpdateError.message}`,
    );
  }
  await setSubmissionStatus(item.application_id, "processing");

  let artifactOwnerId: string | null = null;
  let payloadSummary: DigitalArrivalCardSubmissionResult["payloadSummary"] | undefined;
  const heartbeatTimer = setInterval(() => {
    const heartbeatAt = new Date().toISOString();
    void supabase
      .from("submission_queue")
      .update({
        heartbeat_at: heartbeatAt,
        updated_at: heartbeatAt,
      })
      .eq("id", item.id)
      .eq("status", "vn_prearrival_live_assisted_processing")
      .then(({ error }) => {
        if (error) {
          console.warn(`[vn-prearrival] Queue heartbeat failed: ${error.message}`);
        }
      });
  }, 20_000);
  heartbeatTimer.unref?.();

  async function writeFailure(input: {
    status: DigitalArrivalCardSubmissionResult["status"];
    code: string;
    message: string;
    portalSummary: string;
    missingFields?: string[];
    screenshotPaths?: string[];
    logs?: string[];
  }): Promise<void> {
    const screenshotArtifacts = await uploadArrivalCardArtifacts({
      authUserId: artifactOwnerId,
      applicationId: item.application_id,
      country: "VN",
      kind: "vn-prearrival-screenshot",
      ext: "png",
      contentType: "image/png",
      paths: input.screenshotPaths ?? [],
    });
    const result: DigitalArrivalCardSubmissionResult = {
      country: "VN",
      visaType: "VN_PREARRIVAL_DECLARATION",
      status: input.status,
      mode: "live_assisted",
      provider: "vietnam_prearrival_live",
      applicationId: item.application_id,
      submitted: false,
      confirmationNumber: null,
      referenceNumber: null,
      portalUrl: VN_PREARRIVAL_OFFICIAL_PORTAL_URL,
      portalResponseSummary: input.portalSummary,
      errorDetails: {
        code: input.code,
        message: input.message,
        missingFields: input.missingFields,
      },
      artifacts: { screenshots: screenshotArtifacts, pdfs: [], logs: input.logs ?? [], traces: [] },
      payloadSummary,
    };
    await writeSubmissionResult(item.application_id, result, "failed");
    await supabase
      .from("submission_queue")
      .update({
        status: "vn_prearrival_live_assisted_failed",
        attempts: item.attempts + 1,
        last_error: input.message,
        error_code: input.code,
        error_message: input.message,
        current_stage: input.status === "validation_failed" ? "validation_failed" : "official_portal_failed",
        live_screenshot_url: screenshotArtifacts[0] ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);
  }

  try {
    const { profile, application } = await loadApplicantData(item.application_id);
    artifactOwnerId = profile.auth_user_id ?? null;
    if (!isVietnamPrearrivalApplicationMetadata(application)) {
      throw new Error(
        `Vietnam Pre-Arrival live submission requires VN_PREARRIVAL_DECLARATION; got country=${application.country} visa_type=${application.visa_type}`,
      );
    }

    const storedAnswers = await loadDs160Answers(item.application_id);
    const managedAlias = await ensureApplicantInboxAlias(profile.id);
    try {
      await assertInboxAliasDomainRoutable(managedAlias.alias);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      await writeFailure({
        status: "official_portal_error",
        code: "vn_prearrival_otp_inbox_unroutable",
        message: detail,
        portalSummary:
          "Vietnam Pre-Arrival was not started because the managed OTP inbox cannot currently receive official email.",
        logs: ["vn_prearrival_otp_inbox_unroutable"],
      });
      return;
    }
    if (!(await hasAliasEmailForwardingConsent(profile.id))) {
      await writeFailure({
        status: "validation_failed",
        code: "vn_prearrival_email_forwarding_consent_required",
        message:
          "Official email forwarding authorization is required before Vietnam Pre-Arrival can start.",
        portalSummary:
          "Vietnam Pre-Arrival was not started because official confirmation emails, QR codes, PDFs, and attachments are not yet authorized for forwarding to the traveller's profile email.",
        logs: ["vn_prearrival_email_forwarding_consent_required"],
      });
      return;
    }
    const answers = routeVnPrearrivalEmailAnswers(
      storedAnswers,
      managedAlias.alias,
      profile.email,
    );
    const arrivalCardApplication = buildCountrySubmissionApplication(profile, application, answers);
    const provider = getCountrySubmissionProvider(application.country, application.visa_type);
    if (!provider || provider.countryCode !== "VN") {
      throw new Error("Vietnam Pre-Arrival country submission provider is not registered.");
    }

    const validation = provider.validate(arrivalCardApplication);
    const payload = provider.mapToSubmissionPayload(arrivalCardApplication, {
      dryRun: false,
      idempotencyKey: `vn-prearrival-live:${item.id}`,
    });
    payloadSummary = arrivalCardPayloadSummary(payload);

    if (!validation.ok) {
      await writeFailure({
        status: "validation_failed",
        code: "vn_prearrival_validation_failed",
        message: `Vietnam Pre-Arrival live validation failed: missing ${validation.missingRequiredFields.join(", ")}.`,
        portalSummary: "Vietnam Pre-Arrival was not submitted because required VIZA form data is missing.",
        missingFields: validation.missingRequiredFields,
      });
      return;
    }

    await supabase
      .from("submission_queue")
      .update({
        current_stage: "running_vn_prearrival_portal",
        official_portal_url: VN_PREARRIVAL_OFFICIAL_PORTAL_URL,
        heartbeat_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);

    const vnPrearrivalPayload = normalizeVnPrearrivalPortalPayload(payload);
    const portalResult = await withQueueRunProgress(
      item,
      "vn_prearrival_live_assisted_processing",
      "vnpa_step",
      () =>
        runVietnamPrearrivalPortalSubmission(vnPrearrivalPayload, {
          headless: process.env.VN_PREARRIVAL_PLAYWRIGHT_HEADLESS !== "false",
          stopBeforeSubmit: process.env.VN_PREARRIVAL_STOP_BEFORE_SUBMIT === "1",
          applicantId: profile.id,
        }),
    );
    const screenshotArtifacts = await uploadArrivalCardArtifacts({
      authUserId: artifactOwnerId,
      applicationId: item.application_id,
      country: "VN",
      kind: "vn-prearrival-screenshot",
      ext: "png",
      contentType: "image/png",
      paths: portalResult.screenshots,
    });
    const qrArtifacts = await uploadArrivalCardArtifacts({
      authUserId: artifactOwnerId,
      applicationId: item.application_id,
      country: "VN",
      kind: "vn-prearrival-qr",
      ext: "png",
      contentType: "image/png",
      paths: portalResult.qrCodes,
      strict: true,
    });
    if (portalResult.submitted && qrArtifacts.length === 0) {
      throw new Error("Vietnam Pre-Arrival submission cannot complete without a stored QR artifact.");
    }
    const pdfArtifacts = await uploadArrivalCardArtifacts({
      authUserId: artifactOwnerId,
      applicationId: item.application_id,
      country: "VN",
      kind: "vn-prearrival-confirmation-pdf",
      ext: "pdf",
      contentType: "application/pdf",
      paths: portalResult.pdfs,
    });
    const result: DigitalArrivalCardSubmissionResult = {
      country: "VN",
      visaType: "VN_PREARRIVAL_DECLARATION",
      status: portalResult.submitted ? "submitted" : "official_portal_error",
      mode: "live_assisted",
      provider: "vietnam_prearrival_live",
      applicationId: item.application_id,
      submitted: portalResult.submitted,
      confirmationNumber: portalResult.confirmationNumber ?? null,
      referenceNumber: portalResult.referenceNumber ?? null,
      portalUrl: portalResult.portalUrl,
      portalResponseSummary: portalResult.portalResponseSummary,
      confirmationPdfStoragePath: pdfArtifacts[0] ?? null,
      artifacts: {
        screenshots: screenshotArtifacts,
        qrCodes: qrArtifacts,
        pdfs: pdfArtifacts,
        logs: portalResult.logs,
        traces: [],
      },
      payloadSummary,
    };
    await writeSubmissionResult(item.application_id, result, portalResult.submitted ? "completed" : "failed");
    if (portalResult.submitted) {
      const officialReference = portalResult.confirmationNumber ?? portalResult.referenceNumber ?? null;
      const { error: applicationStatusError } = await supabase
        .from("applications")
        .update({
          status: "submitted",
          confirmation_number: portalResult.confirmationNumber ?? officialReference,
          external_reference: portalResult.referenceNumber ?? officialReference,
          submitted_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", item.application_id);
      if (applicationStatusError) {
        console.error(
          `[vn-prearrival] Official submission succeeded but application status sync failed: ${applicationStatusError.message}`,
        );
      }
    }
    await supabase
      .from("submission_queue")
      .update({
        status: portalResult.submitted ? "done" : "vn_prearrival_live_assisted_failed",
        last_error: portalResult.submitted ? null : portalResult.portalResponseSummary,
        error_code: portalResult.submitted ? null : "vn_prearrival_not_submitted",
        error_message: portalResult.submitted ? null : portalResult.portalResponseSummary,
        current_stage: portalResult.submitted ? "submitted" : "official_portal_error",
        official_portal_url: portalResult.portalUrl,
        official_status: portalResult.submitted ? "submitted" : "official_portal_error",
        official_confirmation_number_encrypted: portalResult.confirmationNumber
          ? encryptSecret(portalResult.confirmationNumber)
          : null,
        official_confirmation_page_url: portalResult.portalUrl,
        official_confirmation_pdf_url: pdfArtifacts[0] ?? null,
        vn_result_payload: result,
        live_submitted_at: portalResult.submitted ? new Date().toISOString() : null,
        live_screenshot_url: screenshotArtifacts[0] ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    const validationError = err instanceof VnPrearrivalPortalValidationError;
    const portalError = err instanceof VnPrearrivalPortalError;
    await writeFailure({
      status: validationError ? "validation_failed" : "official_portal_error",
      code: validationError
        ? err.code
        : portalError
          ? err.code
          : "vn_prearrival_live_worker_error",
      message: errorMsg,
      portalSummary:
        portalError && err.portalSummary
          ? err.portalSummary
          : validationError
            ? "Vietnam Pre-Arrival was not submitted because VIZA could not map all required data into the official portal payload."
            : "Vietnam Pre-Arrival submission failed before an official confirmation could be captured.",
      missingFields: validationError ? err.missingFields : undefined,
      screenshotPaths: portalError ? err.screenshotPaths : [],
      logs: portalError ? err.logs : [],
    });
  } finally {
    clearInterval(heartbeatTimer);
  }
}

async function suppressDuplicateArrivalCardQueueAfterSuccess(
  item: SubmissionQueueItem,
  code: ArrivalCardCode,
): Promise<boolean> {
  const [{ data: application, error: applicationError }, { data: completedQueues, error: queueError }] = await Promise.all([
    supabase
      .from("applications")
      .select("submission_result_status, submission_result")
      .eq("id", item.application_id)
      .maybeSingle(),
    supabase
      .from("submission_queue")
      .select("id, mode, official_status, live_submitted_at")
      .eq("application_id", item.application_id)
      .eq("status", "done")
      .neq("id", item.id)
      .limit(20),
  ]);
  if (applicationError || queueError) {
    const message = applicationError?.message ?? queueError?.message ?? "unknown lookup error";
    console.warn(`[${arrivalCardLogCode(code)}] Could not check duplicate-success guard: ${message}`);
    return false;
  }

  const result = application?.submission_result as { submitted?: unknown } | null;
  const alreadySucceeded = hasOfficialArrivalCardSuccess({
    applicationResult: result,
    completedQueues,
  });
  if (!alreadySucceeded) return false;

  const now = new Date().toISOString();
  const { error: updateError } = await supabase
    .from("submission_queue")
    .update({
      status: "retry_superseded",
      current_stage: "duplicate_suppressed",
      error_code: "duplicate_retry_after_success",
      error_message: `Suppressed duplicate retry job after ${code} official submission completed.`,
      last_error: null,
      heartbeat_at: now,
      updated_at: now,
    })
    .eq("id", item.id);
  if (updateError) {
    throw new Error(`Failed to suppress duplicate ${code} queue item: ${updateError.message}`);
  }
  console.warn(
    `[${arrivalCardLogCode(code)}] Suppressed duplicate queue item after an earlier official submission succeeded.`,
  );
  return true;
}

async function processDigitalArrivalCardLiveItem(item: SubmissionQueueItem, code: ArrivalCardCode): Promise<void> {
  const isMdac = code === "MDAC";
  const isTdac = code === "TDAC";
  const logCode = arrivalCardLogCode(code);
  const country = isMdac ? "MY" : isTdac ? "TH" : "PH";
  let visaType: DigitalArrivalCardSubmissionResult["visaType"] = isMdac ? "MY_MDAC_ARRIVAL_CARD" : isTdac ? "TH_TDAC_ARRIVAL_CARD" : "PH_ETRAVEL_ARRIVAL_CARD";
  const providerName = isMdac ? "malaysia_mdac_live" : isTdac ? "thailand_tdac_live" : "philippines_etravel_live";
  const targetedFailedRetry = TARGET_FAILED_RETRY_ENABLED
    && process.env.SUBMISSION_SERVICE_TARGET_JOB_ID?.trim() === item.id;
  const processingStatus: SubmissionQueueItem["status"] = targetedFailedRetry
    ? "arrival_card_targeted_retry_processing" as SubmissionQueueItem["status"]
    : isMdac
      ? "mdac_live_assisted_processing"
      : isTdac
        ? "tdac_live_assisted_processing"
        : "phetravel_live_assisted_processing";
  const failedStatus: SubmissionQueueItem["status"] = isMdac
    ? "mdac_live_assisted_failed"
    : isTdac
      ? "tdac_live_assisted_failed"
      : "phetravel_live_assisted_failed";
  const portalUrl = isMdac ? MDAC_OFFICIAL_PORTAL_URL : isTdac ? TDAC_OFFICIAL_PORTAL_URL : PH_ETRAVEL_OFFICIAL_PORTAL_URL;

  console.log(
    `[${logCode}] Processing live submission application=${redactIdentifier(item.application_id)} (attempt ${item.attempts + 1})`,
  );

  if (await suppressDuplicateArrivalCardQueueAfterSuccess(item, code)) return;

  await supabase
    .from("submission_queue")
    .update({
      status: processingStatus,
      current_stage: "mapping_answers",
      heartbeat_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", item.id);
  await setSubmissionStatus(item.application_id, "processing");

  let artifactOwnerId: string | null = null;
  let payloadSummary: DigitalArrivalCardSubmissionResult["payloadSummary"] | undefined;

  async function writeFailure(input: {
    status: DigitalArrivalCardSubmissionResult["status"];
    code: string;
    message: string;
    portalSummary: string;
    missingFields?: string[];
    screenshotPaths?: string[];
    logs?: string[];
  }): Promise<void> {
    const screenshotArtifacts = await uploadArrivalCardArtifacts({
      authUserId: artifactOwnerId,
      applicationId: item.application_id,
      country,
      kind: `${logCode}-screenshot`,
      ext: "png",
      contentType: "image/png",
      paths: input.screenshotPaths ?? [],
    });
    const result: DigitalArrivalCardSubmissionResult = {
      country,
      visaType,
      status: input.status,
      mode: "live_assisted",
      provider: providerName,
      applicationId: item.application_id,
      submitted: false,
      confirmationNumber: null,
      referenceNumber: null,
      portalUrl,
      portalResponseSummary: input.portalSummary,
      errorDetails: {
        code: input.code,
        message: input.message,
        missingFields: input.missingFields,
      },
      artifacts: { screenshots: screenshotArtifacts, pdfs: [], logs: input.logs ?? [], traces: [] },
      payloadSummary,
    };
    await writeSubmissionResult(item.application_id, result, "failed");
    await supabase
      .from("submission_queue")
      .update({
        status: failedStatus,
        attempts: item.attempts + 1,
        last_error: input.message,
        error_code: input.code,
        error_message: input.message,
        current_stage: input.status === "validation_failed" ? "validation_failed" : "official_portal_failed",
        live_screenshot_url: screenshotArtifacts[0] ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);
  }

  try {
    const { profile, application, documents } = await loadApplicantData(item.application_id);
    if (!isMdac && !isTdac && application.visa_type === "PH_ETRAVEL_DEPARTURE_CARD") {
      visaType = "PH_ETRAVEL_DEPARTURE_CARD";
    }
    artifactOwnerId = profile.auth_user_id ?? null;
    const countryMatches = isMdac
      ? MALAYSIA_COUNTRY_ALIASES.has(normalizeQueueRoutingValue(application.country))
      : isTdac
        ? THAILAND_COUNTRY_ALIASES.has(normalizeQueueRoutingValue(application.country))
        : PHILIPPINES_COUNTRY_ALIASES.has(normalizeQueueRoutingValue(application.country));
    if (!countryMatches || application.visa_type !== visaType) {
      throw new Error(
        `${code} live submission requires ${visaType}; got country=${application.country} visa_type=${application.visa_type}`,
      );
    }

    const answers = await loadDs160Answers(item.application_id);
    let phProfilePhotoPath: string | undefined;
    if (!isMdac && !isTdac) {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), `viza-ph-etravel-docs-${item.application_id}-`));
      const reusableDocuments = await loadReusableApplicantDocuments(
        profile.id,
        item.application_id,
        documents,
      );
      const localDocPaths = await downloadDocuments(reusableDocuments, tempDir);
      phProfilePhotoPath = firstLocalDocumentPathMatching(localDocPaths, [
        /(^|_)(photo|portrait|visa_photo|applicant_photo|personal_photo)(_|$)/i,
        /passport.*photo/i,
      ]);
      const customsSignaturePath = firstLocalDocumentPath(localDocPaths, [
        "customs_signature_file",
        "electronic_signature",
        "signature",
        "signature_image",
      ]);
      if (customsSignaturePath) {
        answers.customs_signature_file = customsSignaturePath;
      }
      if (phProfilePhotoPath) {
        console.log("[phetravel] Using application photo for eGovPH profile onboarding.");
      } else {
        phProfilePhotoPath = await downloadLatestUserPhotoDocument(profile.auth_user_id, tempDir);
      }
    }
    const arrivalCardApplication = buildCountrySubmissionApplication(profile, application, answers);
    const provider = getCountrySubmissionProvider(application.country, application.visa_type);
    if (!provider || provider.countryCode !== country) {
      throw new Error(`${code} country submission provider is not registered.`);
    }

    const validation = provider.validate(arrivalCardApplication);
    const payload = provider.mapToSubmissionPayload(arrivalCardApplication, {
      dryRun: false,
      idempotencyKey: `${logCode}-live:${item.id}`,
    });
    payloadSummary = arrivalCardPayloadSummary(payload);

    if (!validation.ok) {
      await writeFailure({
        status: "validation_failed",
        code: `${code.toLowerCase()}_validation_failed`,
        message: `${code} live validation failed: missing ${validation.missingRequiredFields.join(", ")}.`,
        portalSummary: `${code} was not submitted because required VIZA form data is missing.`,
        missingFields: validation.missingRequiredFields,
      });
      return;
    }

    await supabase
      .from("submission_queue")
      .update({
        current_stage: isMdac ? "running_mdac_portal" : isTdac ? "running_tdac_portal" : "running_phetravel_portal",
        official_portal_url: portalUrl,
        heartbeat_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);

    let phAccountPlan: ReturnType<typeof choosePhEtravelAccountPlan> | null = null;
    let portalResult: {
      submitted: boolean;
      confirmationNumber?: string | null;
      referenceNumber?: string | null;
      portalUrl: string;
      portalResponseSummary: string;
      screenshots: string[];
      qrCodes?: string[];
      pdfs: string[];
      logs: string[];
      authoritativeRead?: Awaited<ReturnType<typeof runPhEtravelPortalSubmission>>["authoritativeRead"];
      qrRender?: Awaited<ReturnType<typeof runPhEtravelPortalSubmission>>["qrRender"];
    };
    if (isMdac) {
      const mdacPayload = normalizeMdacPortalPayload(payload);
      const resultMdac = await withQueueRunProgress(item, processingStatus, "mdac_step", () =>
        runMdacPortalSubmission(mdacPayload, {
          headless: readBooleanEnv("MDAC_WORKER_PLAYWRIGHT_HEADLESS", false),
          stopBeforeSubmit: process.env.MDAC_STOP_BEFORE_SUBMIT === "1",
        }),
      );
      portalResult = resultMdac;
    } else if (isTdac) {
      const tdacPayload = normalizeTdacPortalPayload(payload);
      const resultTdac = await withQueueRunProgress(item, processingStatus, "tdac_step", () =>
        runTdacPortalSubmission(tdacPayload, {
          headless: process.env.TDAC_PLAYWRIGHT_HEADLESS !== "false",
          stopBeforeSubmit: process.env.TDAC_STOP_BEFORE_SUBMIT === "1",
        }),
      );
      portalResult = resultTdac;
    } else {
      const existingPhAccount = await loadPhEtravelAccount(profile.id);
      phAccountPlan = await loadOrCreatePhEtravelAccountPlan({
        applicantId: profile.id,
        existingAccount: existingPhAccount,
      });

      if (phAccountPlan.mode === "create_new") {
        await upsertPhEtravelAccount({
          applicantId: profile.id,
          email: phAccountPlan.email,
          password: phAccountPlan.password,
          mpin: phAccountPlan.mpin,
          status: "pending_registration",
        });
      }
      await supabase
        .from("submission_queue")
        .update({
          official_account_email_encrypted: encryptSecret(phAccountPlan.email),
          updated_at: new Date().toISOString(),
        })
        .eq("id", item.id);

      let phAttempts = 0;
      let resultPh: Awaited<ReturnType<typeof runPhEtravelPortalSubmission>>;
      while (true) {
        try {
          const phPayload = normalizePhEtravelPortalPayload(payload);
          const phOptions: Parameters<typeof runPhEtravelPortalSubmission>[1] = {
            headless: process.env.PH_ETRAVEL_PLAYWRIGHT_HEADLESS !== "false",
            stopBeforeSubmit: readBooleanEnv("PH_ETRAVEL_STOP_BEFORE_SUBMIT", true),
            applicantId: profile.id,
            profilePhotoPath: phProfilePhotoPath,
            officialAccountEmail: phAccountPlan.email,
            officialAccountPassword: phAccountPlan.password,
            officialAccountMpin: phAccountPlan.mpin,
            forceAccountRegistration: phAccountPlan.mode === "create_new",
            mailbox: createPhEtravelMailboxProvider(profile.id, phAccountPlan.email),
            onOfficialAccountPassword: async (password) => {
              phAccountPlan = {
                ...phAccountPlan!,
                password,
              };
              await upsertPhEtravelAccount({
                applicantId: profile.id,
                email: phAccountPlan.email,
                password,
                mpin: phAccountPlan.mpin,
                status: "pending_registration",
              });
            },
          };
          resultPh = await withQueueRunProgress(item, processingStatus, "ph_step", () =>
            runPhEtravelPortalSubmission(phPayload, phOptions),
          );
          break;
        } catch (error) {
          if (!isRetryablePhEtravelPortalError(error) || phAttempts >= 1) {
            throw error;
          }
          phAttempts += 1;
          await markPhEtravelPlanFailed({ applicantId: profile.id, plan: phAccountPlan });
          phAccountPlan = await loadOrCreatePhEtravelAccountPlan({
            applicantId: profile.id,
            // An eGovPH account whose saved MPIN is rejected cannot be
            // repaired by repeating registration with the same alias.
            // Rotate to a fresh catch-all alias and establish credentials
            // that VIZA can persist for subsequent submissions.
            forceCreateNew: error.code === "ph_etravel_official_mpin_invalid",
            existingAccount: await loadPhEtravelAccount(profile.id),
          });
          if (phAccountPlan.mode === "create_new") {
            await upsertPhEtravelAccount({
              applicantId: profile.id,
              email: phAccountPlan.email,
              password: phAccountPlan.password,
              mpin: phAccountPlan.mpin,
              status: "pending_registration",
            });
          }
          await supabase
            .from("submission_queue")
            .update({
              official_account_email_encrypted: encryptSecret(phAccountPlan.email),
              updated_at: new Date().toISOString(),
            })
            .eq("id", item.id);
        }
      }
      portalResult = resultPh!;
      if (resultPh.officialAccountPassword) {
        phAccountPlan = {
          ...phAccountPlan,
          password: resultPh.officialAccountPassword,
        };
      }
      await upsertPhEtravelAccount({
        applicantId: profile.id,
        email: phAccountPlan.email,
        password: phAccountPlan.password,
        mpin: phAccountPlan.mpin,
        status: resultPh.submitted ? "submitted" : "authenticated",
        lastAuthenticatedAt: new Date().toISOString(),
      });
    }

    const screenshotArtifacts = await uploadArrivalCardArtifacts({
      authUserId: artifactOwnerId,
      applicationId: item.application_id,
      country,
      kind: `${logCode}-screenshot`,
      ext: "png",
      contentType: "image/png",
      paths: portalResult.screenshots,
    });
    const pdfArtifacts = await uploadArrivalCardArtifacts({
      authUserId: artifactOwnerId,
      applicationId: item.application_id,
      country,
      kind: `${logCode}-confirmation-pdf`,
      ext: "pdf",
      contentType: "application/pdf",
      paths: portalResult.pdfs,
    });
    const qrArtifacts = await uploadArrivalCardArtifacts({
      authUserId: artifactOwnerId,
      applicationId: item.application_id,
      country,
      kind: `${logCode}-qr`,
      ext: "png",
      contentType: "image/png",
      paths: portalResult.qrCodes ?? [],
    });
    if (!isMdac && !isTdac && portalResult.submitted && qrArtifacts.length === 0) {
      throw new Error("Philippines eTravel submission cannot complete without a stored official QR artifact.");
    }
    const result: DigitalArrivalCardSubmissionResult = {
      country,
      visaType,
      status: portalResult.submitted ? "submitted" : "official_portal_error",
      mode: "live_assisted",
      provider: providerName,
      applicationId: item.application_id,
      submitted: portalResult.submitted,
      confirmationNumber: portalResult.confirmationNumber ?? null,
      referenceNumber: portalResult.referenceNumber ?? null,
      portalUrl: portalResult.portalUrl,
      portalResponseSummary: portalResult.portalResponseSummary,
      confirmationPdfStoragePath: pdfArtifacts[0] ?? null,
      ...(!isMdac && !isTdac
        ? {
            resultEvidence: {
              authoritativeRead: portalResult.authoritativeRead ?? null,
              qrRender: portalResult.qrRender ?? null,
            },
          }
        : {}),
      artifacts: {
        screenshots: screenshotArtifacts,
        qrCodes: qrArtifacts,
        pdfs: pdfArtifacts,
        logs: portalResult.logs,
        traces: [],
      },
      payloadSummary,
    };
    await writeSubmissionResult(item.application_id, result, portalResult.submitted ? "completed" : "failed");
    if (portalResult.submitted) {
      const officialReference = portalResult.confirmationNumber ?? portalResult.referenceNumber ?? null;
      const { error: applicationStatusError } = await supabase
        .from("applications")
        .update({
          status: "submitted",
          confirmation_number: portalResult.confirmationNumber ?? officialReference,
          external_reference: portalResult.referenceNumber ?? officialReference,
          submitted_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", item.application_id);
      if (applicationStatusError) {
        console.error(
          `[${logCode}] Official submission succeeded but application status sync failed: ${applicationStatusError.message}`,
        );
      }
    }
    await supabase
      .from("submission_queue")
      .update({
        status: portalResult.submitted ? "done" : failedStatus,
        last_error: null,
        error_code: null,
        error_message: null,
        current_stage: portalResult.submitted ? "submitted" : "official_portal_error",
        official_portal_url: portalResult.portalUrl,
        official_confirmation_number_encrypted: portalResult.confirmationNumber
          ? encryptSecret(portalResult.confirmationNumber)
          : null,
        official_confirmation_pdf_url: pdfArtifacts[0] ?? null,
        live_submitted_at: portalResult.submitted ? new Date().toISOString() : null,
        live_screenshot_url: screenshotArtifacts[0] ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    if (await suppressDuplicateArrivalCardQueueAfterSuccess(item, code)) return;
    const validationError = err instanceof MdacPortalValidationError || err instanceof TdacPortalValidationError || err instanceof PhEtravelPortalValidationError;
    const portalError = err instanceof MdacPortalError || err instanceof TdacPortalError || err instanceof PhEtravelPortalError;
    await writeFailure({
      status: validationError ? "validation_failed" : "official_portal_error",
      code: validationError
        ? err.code
        : portalError
          ? err.code
          : `${logCode}_live_worker_error`,
      message: errorMsg,
      portalSummary:
        portalError && err.portalSummary
          ? err.portalSummary
          : validationError
            ? `${code} was not submitted because VIZA could not map all required data into the official portal payload.`
            : `${code} submission failed before an official confirmation could be captured.`,
      missingFields: validationError ? err.missingFields : undefined,
      screenshotPaths: portalError ? err.screenshotPaths : [],
      logs: err instanceof PhEtravelPortalError ? err.logs : [],
    });
    console.error(`[${logCode}] Live submission failed: ${errorMsg}`);
  }
}

async function processIndonesiaItem(item: SubmissionQueueItem): Promise<void> {
  const isB1 = item.status.startsWith("id_b1_evoa_") || item.provider === "indonesia_b1_evoa_live";
  const provider = isB1 ? "indonesia_b1_evoa_live" : "indonesia_c1_live";
  const processingStatus: SubmissionQueueItem["status"] = isB1
    ? "id_b1_evoa_live_assisted_processing"
    : "id_c1_live_assisted_processing";
  const pendingStatus: SubmissionQueueItem["status"] = isB1
    ? "id_b1_evoa_live_assisted_pending"
    : "id_c1_live_assisted_pending";
  const failedStatus: SubmissionQueueItem["status"] = isB1
    ? "id_b1_evoa_live_assisted_failed"
    : "id_c1_live_assisted_failed";
  const paymentPendingStatus: SubmissionQueueItem["status"] = isB1
    ? "id_b1_evoa_payment_pending"
    : "id_c1_payment_pending";
  const paymentFailedStatus: SubmissionQueueItem["status"] = isB1
    ? "id_b1_evoa_payment_failed"
    : "id_c1_payment_failed";
  const paymentProcessingStatus: SubmissionQueueItem["status"] = isB1
    ? "id_b1_evoa_payment_processing"
    : "id_c1_payment_processing";
  const paymentPaidStatus: SubmissionQueueItem["status"] = isB1
    ? "id_b1_evoa_payment_paid"
    : "id_c1_payment_paid";

  console.log(
    `[indonesia] Processing ${provider} application=${redactIdentifier(item.application_id)} (attempt ${item.attempts + 1})`,
  );

  await supabase
    .from("submission_queue")
    .update({
      status: processingStatus,
      provider,
      current_stage: "preparing_managed_alias",
      last_error: null,
      error_code: null,
      error_message: null,
      heartbeat_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", item.id);
  await setSubmissionStatus(item.application_id, "processing");

  const heartbeatTimer = setInterval(() => {
    const heartbeatAt = new Date().toISOString();
    void (async () => {
      // Renew this worker's own lease so a long official run can still open
      // the applicant handoff, which requires a live lease.
      const { error } = await supabase
        .from("submission_queue")
        .update({
          heartbeat_at: heartbeatAt,
          locked_until: new Date(Date.now() + SUBMISSION_QUEUE_LEASE_SECONDS * 1_000).toISOString(),
          updated_at: heartbeatAt,
        })
        .eq("id", item.id)
        .eq("locked_by", SUBMISSION_QUEUE_WORKER_ID)
        .in("status", [processingStatus, paymentProcessingStatus]);
      if (error) {
        console.error(`[indonesia] Queue heartbeat failed: ${error.message}`);
      }
    })().catch((error: unknown) => {
      console.error(
        `[indonesia] Queue heartbeat request failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }, 60_000);

  let consumedOneTimeCardAuthorization = false;
  let managedPaymentHooks: ManagedPaymentHooks | null = null;
  let managedPaymentCard: ManagedPaymentCard | null = null;
  let managedOfficialFeeContext: ManagedOfficialFeeExecutionContext | null = null;
  try {
    const vaultOpts = {
      actor: "submission-service:indonesia",
      correlationId: item.id,
    };
    const { profile, application, documents } = await loadApplicantData(item.application_id);
    const answers = await loadDs160Answers(item.application_id);
    const managedVaultEmail = await applicantVault.get(profile.id, "indonesia.portal.email", vaultOpts);
    const managedVaultPassword = await applicantVault.get(profile.id, "indonesia.portal.password", vaultOpts);
    const legacyManagedVaultEmail = await applicantVault.get(
      profile.id,
      "indonesia.portal.legacy.email",
      vaultOpts,
    );
    const legacyManagedVaultPassword = await applicantVault.get(
      profile.id,
      "indonesia.portal.legacy.password",
      vaultOpts,
    );
    const managedAliasVersion = await applicantVault.get(
      profile.id,
      "indonesia.portal.alias_version",
      vaultOpts,
    );
    const managedAccount = await prepareIndonesiaCanonicalAliasAccount({
      applicantId: profile.id,
      currentEmail: managedVaultEmail,
      currentPassword: managedVaultPassword,
      currentAliasVersion: managedAliasVersion,
      generatedPassword: generateIndonesiaPortalPassword(),
      correlationId: item.id,
    });
    console.log(
      `[indonesia] Canonical alias ready application=${redactIdentifier(item.application_id)} ` +
      `migrated=${managedAccount.migrated} reuseAccount=${managedAccount.reuseExistingAccount}`,
    );

    const reusableDocuments = await loadReusableApplicantDocuments(
      profile.id,
      item.application_id,
      documents,
    );
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), `viza-id-${item.application_id}-`));
    const localDocPaths = await downloadDocuments(reusableDocuments, tempDir);
    const passportImagePath = firstLocalDocumentPathMatching(localDocPaths, [
      /passport.*(copy|bio|data|scan|page|image)?/i,
      /(copy|bio|data|scan).*passport/i,
    ]);
    const photoImagePath = firstLocalDocumentPathMatching(localDocPaths, [
      /(^|_)(photo|portrait|visa_photo|applicant_photo|personal_photo)(_|$)/i,
      /passport.*photo/i,
    ]);
    const returnTicketPath = firstLocalDocumentPathMatching(localDocPaths, [
      /return_ticket/i,
      /onward_ticket/i,
      /(return|onward).*ticket/i,
      /(flight|travel).*itinerary/i,
      /travel_itinerary/i,
      /itinerary/i,
      /flight/i,
    ]);
    const bankStatementPath = firstLocalDocumentPathMatching(localDocPaths, [
      /bank.*statement/i,
      /personal.*bank/i,
      /financial.*statement/i,
      /proof.*fund/i,
      /funds?/i,
    ]);
    const passportSupportPath = firstLocalDocumentPathMatching(localDocPaths, [
      /passport.*pdf/i,
      /passport_bio_page/i,
      /passport_copy/i,
    ]);
    const missingDocuments = missingIndonesiaRequiredDocumentPaths({
      isB1,
      documentTravelType:
        answers.document_travel_id ??
        answers.document_type ??
        answers.travel_document_type ??
        answers.passport_type,
      passportImagePath,
      photoImagePath,
      returnTicketPath,
      bankStatementPath,
    });
    if (missingDocuments.length > 0) {
      const cardSessionDiscarded = discardIndonesiaCardSession(item.application_id);
      const message =
        `Indonesia ${isB1 ? "B1" : "C1"} submission needs the following applicant documents before payment: ` +
        `${missingDocuments.join(", ")}.`;
      const documentResult: GenericSubmissionResult = {
        country: "GENERIC",
        targetCountry: "ID",
        visaType: isB1 ? "ID_B1_EVOA" : "ID_C1_TOURIST",
        status: "action_required",
        mode: "live_assisted",
        applicationId: item.application_id,
        actionType: "required_documents_invalid",
        actionInstructions: message,
        implementationStatus: "blocked",
        message,
      };
      await writeSubmissionResult(item.application_id, documentResult, "action_required");
      const { error: documentQueueError } = await supabase
        .from("submission_queue")
        .update({
          status: "action_required",
          provider,
          current_stage: "indonesia_documents_required",
          last_error: null,
          error_code: "required_documents_invalid",
          error_message: message,
          manual_action_status: "pending",
          locked_until: null,
          locked_by: null,
          heartbeat_at: null,
          vn_result_payload: {
            status: "action_required",
            actionType: "required_documents_invalid",
            checkpoint: "indonesia_documents_required",
            message,
            implementationStatus: "blocked",
            missingDocuments,
            evidence: {
              paymentSubmitted: false,
              officialPaymentSuccess: false,
            },
          },
          updated_at: new Date().toISOString(),
        })
        .eq("id", item.id);
      if (documentQueueError) {
        throw new Error(`Failed to mark Indonesia documents action required: ${documentQueueError.message}`);
      }
      console.warn(
        `[indonesia] Required documents blocked before card consume application=${redactIdentifier(item.application_id)} ` +
        `missing=${missingDocuments.join(",")} cardSessionDiscarded=${cardSessionDiscarded}`,
      );
      return;
    }
    // Indonesia B1/C1 payment is a closed cloud workflow. Never downgrade a
    // card-authorized run to a visible/manual official-payment handoff.
    const userPaymentHandoffEnabled = false;
    managedPaymentHooks = createManagedPaymentHooks({ applicationId: item.application_id, workerId: item.id, country: application.country ?? "indonesia", visaType: application.visa_type ?? "ID_C1_TOURIST" });
    // Product policy (2026-11): the applicant pays on the official site.
    // VIZA never consumes card material for Indonesia.
    const oneTimeIndonesiaCard = null;
    consumedOneTimeCardAuthorization = false;
    const portalProbeHeadless = readBooleanEnv("INDONESIA_PLAYWRIGHT_HEADLESS", true);
    const userPaymentHandoff = {
      enabled: userPaymentHandoffEnabled,
      waitTimeoutMs: Number.parseInt(process.env.INDONESIA_USER_PAYMENT_WAIT_MS ?? `${10 * 60 * 1000}`, 10),
      oneTimeCard: oneTimeIndonesiaCard,
      expectedAmountCents: null,
      expectedCurrency: null,
      takeOneTimeCard: async () => {
        managedPaymentCard ??= await managedPaymentHooks?.takePaymentCard?.() ?? null;
        return managedPaymentCard ? managedCardToOneTimeCard(managedPaymentCard) : null;
      },
      beforeCardSubmit: async () => {
        const memory = process.memoryUsage();
        const rssMb = Math.round(memory.rss / 1024 / 1024);
        const heapUsedMb = Math.round(memory.heapUsed / 1024 / 1024);
        let runtimeUsedMb = rssMb;
        let runtimeMemorySource = "process_rss";
        try {
          const cgroupBytes = Number.parseInt(
            fs.readFileSync("/sys/fs/cgroup/memory.current", "utf8").trim(),
            10,
          );
          if (Number.isFinite(cgroupBytes)) {
            runtimeUsedMb = Math.round(cgroupBytes / 1024 / 1024);
            runtimeMemorySource = "cgroup_v2";
          }
        } catch {
          // Local development and non-cgroup hosts fall back to process RSS.
        }
        const configuredLimit = Number.parseInt(
          process.env.INDONESIA_PAYMENT_MAX_MEMORY_MB ??
            process.env.INDONESIA_PAYMENT_MAX_RSS_MB ??
            "1700",
          10,
        );
        const limitMb = Number.isFinite(configuredLimit)
          ? Math.max(512, configuredLimit)
          : 1700;
        const allowed = runtimeUsedMb < limitMb;
        console.log(
          `[indonesia] Payment memory preflight application=${redactIdentifier(item.application_id)} ` +
          `runtimeUsedMb=${runtimeUsedMb} source=${runtimeMemorySource} rssMb=${rssMb} ` +
          `heapUsedMb=${heapUsedMb} limitMb=${limitMb} allowed=${allowed}`,
        );
        await supabase
          .from("submission_queue")
          .update({
            heartbeat_at: new Date().toISOString(),
            vn_result_payload: {
              ...(item.vn_result_payload ?? {}),
              memoryPreflight: {
                runtimeUsedMb,
                runtimeMemorySource,
                rssMb,
                heapUsedMb,
                limitMb,
                allowed,
              },
            },
            updated_at: new Date().toISOString(),
          })
          .eq("id", item.id);
        return {
          allowed,
          reason: allowed
            ? undefined
            : `runtime_memory_mb_${runtimeUsedMb}_exceeds_safe_payment_limit_${limitMb}`,
        };
      },
      onWaitingForUser: async (snapshot: {
        url: string;
        title: string | null;
        state: string;
        diagnostics: string[];
      }) => {
        const isOtpCheckpoint = snapshot.state === "payment_otp_required";
        const message = isOtpCheckpoint
          ? "VIZA submitted the card and is waiting for the bank authentication result."
          : "VIZA submitted the card and is confirming the official payment result.";
        await supabase
          .from("submission_queue")
          .update({
            status: paymentProcessingStatus,
            provider,
            current_stage: isOtpCheckpoint ? "bank_authentication_processing" : "official_fee_payment_processing",
            manual_action_status: null,
            error_code: null,
            error_message: null,
            vn_result_payload: {
              ...(item.vn_result_payload ?? {}),
              actionType: "official_fee_payment_processing",
              actionInstructions: message,
              checkpoint: isOtpCheckpoint ? "bank_authentication_processing" : "official_fee_payment_processing",
              message,
              implementationStatus: "partial",
              evidence: {
                provider,
                state: snapshot.state,
                title: snapshot.title,
                diagnostics: snapshot.diagnostics.slice(-8),
              },
            },
            heartbeat_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq("id", item.id);
      },
    };

    await markIndonesiaQueueStage(item.id, "official_portal_running", provider);
    const result = await runIndonesiaLiveSubmission({
      applicationId: item.application_id,
      visaType: application.visa_type || (isB1 ? "ID_B1_EVOA" : "ID_C1_TOURIST"),
      answers: {
        ...answers,
        email: managedAccount.email,
        email_address: managedAccount.email,
      },
      managedAccountAvailable: true,
      managedAccountEmail: managedAccount.email,
      managedAccountPassword: managedAccount.password,
      managedAccountReusable: managedAccount.reuseExistingAccount,
      accountRecoveryPassword: generateIndonesiaPortalPassword(),
      onAccountPasswordReset: async (password: string) => {
        await applicantVault.set(profile.id, "indonesia.portal.password", password, {
          ...vaultOpts,
          note: "VIZA-managed Indonesia eVisa portal password recovered through the official reset flow",
        });
      },
      legacyManagedAccountEmail: legacyManagedVaultEmail,
      legacyManagedAccountPassword: legacyManagedVaultPassword,
      applicantId: profile.id,
      passportImagePath,
      photoImagePath,
      returnTicketPath,
      bankStatementPath,
      passportSupportPath,
      profile: {
        fullName: profile.full_name,
        gender: profile.gender,
        dateOfBirth: profile.date_of_birth,
        placeOfBirth: profile.place_of_birth,
        nationality: profile.nationality,
        passportNumber: profile.passport_number,
        passportIssueDate: profile.passport_issue_date,
        passportExpiryDate: profile.passport_expiry_date,
        passportIssuingCountry: profile.issuing_country,
        passportIssuingAuthority: profile.issuing_authority,
        phone: profile.phone,
      },
      probeOfficialPortal: true,
      portalProbeHeadless,
      userPaymentHandoff,
      onStage: async (stage, snapshot) => {
        await throwIfApplicantCancelRequested(item.id);
        await markIndonesiaQueueStage(item.id, stage, provider, snapshot.url);
      },
    });

    if (result.country === "GENERIC" && result.applicantHandoff) {
      // Product policy: the applicant submits and pays on the official site.
      // Register the kept-alive official session; the RPC atomically writes
      // the applicant-visible result and releases this queue lease.
      const handoff = result.applicantHandoff;
      try {
        await throwIfApplicantCancelRequested(item.id);
      } catch (error) {
        await releaseBrowserbaseCloudSession(handoff.sessionId);
        throw error;
      }
      // The live-view URL is a bearer link: it goes only to the handoff row,
      // never into the applicant-visible result.
      const { applicantHandoff: _omitLiveSession, operatorDiagnostics, ...applicantVisible } = result;
      let opened: Awaited<ReturnType<typeof openOfficialApplicantHandoff>> = null;
      try {
        opened = await openOfficialApplicantHandoff(supabase, {
          queueId: item.id,
          workerId: SUBMISSION_QUEUE_WORKER_ID,
          applicationId: item.application_id,
          applicantId: profile.id,
          session: handoff,
          stoppedResult: {
            ...applicantVisible,
            country: "GENERIC",
            targetCountry: "ID",
            provider,
            officialPortalUrl: isB1 ? INDONESIA_B1_EVOA_PORTAL_URL : INDONESIA_C1_PORTAL_URL,
            handoffReadyAt: handoff.readyAt,
          },
        });
      } finally {
        // Any failure to register the handoff must not leak the kept-alive session.
        if (!opened) await releaseBrowserbaseCloudSession(handoff.sessionId);
      }
      if (!opened) {
        throw new Error("Indonesia applicant handoff could not be opened; queue lease was lost or the application changed.");
      }
      console.log(
        `[indonesia] ${provider} handed official session to applicant application=${redactIdentifier(item.application_id)} ` +
        `readyAt=${handoff.readyAt} diagnostics=${operatorDiagnostics?.length ?? 0}`,
      );
      return;
    }

    if (result.country === "ID" && result.status === "submitted") {
      if (managedPaymentCard) {
        await managedPaymentHooks?.finalizePaymentCard?.(managedPaymentCard, "consumed");
        managedPaymentCard = null;
      }
      const artifactStoragePath = await uploadArtifact({
        authUserId: profile.auth_user_id,
        applicationId: item.application_id,
        country: "ID",
        kind: "official-payment-success-evidence",
        ext: "pdf",
        contentType: "application/pdf",
        data: result.evidencePdf,
      });
      const submittedResult: GenericEvisaSubmissionResult = {
        country: "ID",
        status: "submitted",
        reference: result.reference,
        portalUrl: result.portalUrl,
        artifactStoragePath,
      };
      const { error: artifactPathError } = await supabase
        .from("applications")
        .update({ result_storage_path: artifactStoragePath })
        .eq("id", item.application_id);
      if (artifactPathError) {
        throw new Error(`Failed to persist Indonesia official evidence path: ${artifactPathError.message}`);
      }
      await writeSubmissionResult(item.application_id, submittedResult, "completed");
      const { error: paidQueueError } = await supabase
        .from("submission_queue")
        .update({
          status: paymentPaidStatus,
          provider,
          last_error: null,
          error_code: null,
          error_message: null,
          current_stage: "completed",
          manual_action_status: null,
          official_portal_url: result.portalUrl,
          live_submitted_at: new Date().toISOString(),
          vn_result_payload: {
            checkpoint: "completed",
            message: "Indonesia official payment and submission succeeded; official evidence was stored.",
            reference: result.reference ?? null,
            artifactStoragePath,
          },
          updated_at: new Date().toISOString(),
        })
        .eq("id", item.id);
      if (paidQueueError) {
        throw new Error(`Failed to mark Indonesia payment paid: ${paidQueueError.message}`);
      }
      console.log(
        `[indonesia] ${provider} completed application=${redactIdentifier(item.application_id)} with official evidence`,
      );
      return;
    }

    const isPaymentAuthorizationRequired =
      result.status === "action_required" &&
      (result.actionType === "official_fee_payment_required" || result.actionType === "official_fee_otp_required");
    const isPaymentFailed =
      result.status === "action_required" &&
      result.actionType === "official_fee_payment_failed";

    if (managedPaymentCard) {
      await managedPaymentHooks?.finalizePaymentCard?.(managedPaymentCard, "review_required");
      managedPaymentCard = null;
    }
    if (result.actionType === "official_fee_payment_review_required" && managedOfficialFeeContext) {
      await recordOfficialFeeReview({
        context: managedOfficialFeeContext,
        errorCode: "official_fee_amount_unverified",
        message: result.message,
      });
    }

    const resultStatus = isPaymentFailed ? "failed" : result.status === "action_required" ? "action_required" : "unsupported";
    const nextQueueStatus = isPaymentAuthorizationRequired
      ? paymentPendingStatus
      : isPaymentFailed
        ? paymentFailedStatus
        : result.status === "action_required"
        ? "action_required"
        : failedStatus;
    const currentStage = isPaymentFailed
      ? "official_fee_payment_failed"
      : result.actionType === "official_fee_payment_required" || result.actionType === "official_fee_otp_required"
      ? "official_fee_payment_review"
      : result.actionType ?? "indonesia_live_action_required";
    const portalUrl =
      result.portalUrl ??
      (isB1 ? INDONESIA_B1_EVOA_PORTAL_URL : INDONESIA_C1_PORTAL_URL);

    const queuePayload = {
      actionType: result.actionType ?? null,
      actionInstructions: result.actionInstructions ?? null,
      checkpoint: currentStage,
      message: result.message,
      url: portalUrl,
      implementationStatus: result.implementationStatus,
      evidence: {
        provider,
        message: result.message,
        diagnostics: "operatorDiagnostics" in result
          ? result.operatorDiagnostics?.slice(-20) ?? []
          : [],
      },
    };

    await writeSubmissionResult(item.application_id, result, resultStatus);
    const { error: queueUpdateError } = await supabase
      .from("submission_queue")
      .update({
        status: nextQueueStatus,
        provider,
        last_error: null,
        error_code: result.actionType ?? null,
        error_message: result.message,
        current_stage: currentStage,
        official_portal_url: portalUrl,
        manual_action_status: result.status === "action_required"
          ? isPaymentFailed
            ? "payment_failed"
            : isPaymentAuthorizationRequired
            ? "review_required"
            : "pending"
          : null,
        vn_result_payload: queuePayload,
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);
    if (queueUpdateError) {
      throw new Error(`Failed to update Indonesia submission queue: ${queueUpdateError.message}`);
    }

    console.log(
      `[indonesia] ${provider} prepared managed alias for application=${redactIdentifier(item.application_id)}; action=${result.actionType ?? result.status}`,
    );
  } catch (err) {
    if (err instanceof ApplicantCancelledError) {
      const cancelledStatus = isB1 ? "id_b1_evoa_live_assisted_cancelled" : "id_c1_live_assisted_cancelled";
      const now = new Date().toISOString();
      await supabase
        .from("submission_queue")
        .update({
          status: cancelledStatus,
          current_stage: "cancelled_by_applicant",
          cancel_requested_at: null,
          locked_by: null,
          locked_until: null,
          updated_at: now,
        })
        .eq("id", item.id)
        .eq("locked_by", SUBMISSION_QUEUE_WORKER_ID);
      const { data: current } = await supabase
        .from("applications")
        .select("submission_result")
        .eq("id", item.application_id)
        .maybeSingle();
      const previous = (current as { submission_result?: Record<string, unknown> | null } | null)?.submission_result ?? {};
      await supabase
        .from("applications")
        .update({
          submission_result: { ...previous, cancelledByApplicant: true, cancelledAt: now },
          submission_result_status: "cancelled",
          submission_result_updated_at: now,
          updated_at: now,
        })
        .eq("id", item.application_id);
      console.log(`[indonesia] ${provider} cancelled by applicant application=${redactIdentifier(item.application_id)}`);
      return;
    }
    if (managedPaymentCard) {
      await managedPaymentHooks?.finalizePaymentCard?.(managedPaymentCard, "review_required").catch(() => undefined);
      managedPaymentCard = null;
    }
    const errorMsg = err instanceof Error ? err.message : String(err);
    if (err instanceof IndonesiaAliasPreflightError) {
      const actionResult = {
        country: "GENERIC" as const,
        targetCountry: "ID",
        visaType: isB1 ? "ID_B1_EVOA" : "ID_C1_TOURIST",
        status: "action_required" as const,
        mode: "live_assisted" as const,
        applicationId: item.application_id,
        actionType: err.code,
        actionInstructions: errorMsg,
        implementationStatus: "blocked" as const,
        message: errorMsg,
      };
      await writeSubmissionResult(item.application_id, actionResult, "action_required");
      await supabase
        .from("submission_queue")
        .update({
          status: "action_required",
          provider,
          last_error: null,
          error_code: err.code,
          error_message: errorMsg,
          current_stage: "alias_preflight_action_required",
          manual_action_status: "pending",
          vn_result_payload: {
            actionType: err.code,
            actionInstructions: errorMsg,
            checkpoint: "alias_preflight_action_required",
            message: errorMsg,
            implementationStatus: "blocked",
          },
          updated_at: new Date().toISOString(),
        })
        .eq("id", item.id);
      console.warn(
        `[indonesia] Alias preflight requires action application=${redactIdentifier(item.application_id)} code=${err.code}`,
      );
      return;
    }
    // A one-time card authorization is removed from memory as soon as this
    // worker claims it. Never put that row back into an automatic pending
    // state after an unhandled error: a later worker cannot safely reproduce
    // the same run without the user explicitly entering the card again.
    const newAttempts = consumedOneTimeCardAuthorization
      ? MAX_ATTEMPTS
      : item.attempts + 1;
    const newStatus = newAttempts >= MAX_ATTEMPTS ? failedStatus : pendingStatus;
    const failedAt = new Date().toISOString();
    await supabase
      .from("submission_queue")
      .update({
        status: newStatus,
        attempts: newAttempts,
        last_error: errorMsg,
        error_code: "indonesia_live_worker_error",
        error_message: errorMsg,
        ...(consumedOneTimeCardAuthorization
          ? {
              payment_status: "failed",
              manual_action_status: "payment_failed",
              locked_by: null,
              locked_at: null,
              locked_until: null,
            }
          : {}),
        current_stage: "failed",
        heartbeat_at: failedAt,
        updated_at: failedAt,
      })
      .eq("id", item.id);
    if (newAttempts >= MAX_ATTEMPTS) {
      await markSubmissionFailed(item.application_id, errorMsg);
      await sendFailureAlert(item.application_id, `[ID] ${errorMsg}`);
    }
    console.error(`[indonesia] ${provider} failed for application=${redactIdentifier(item.application_id)}:`, errorMsg);
  } finally {
    clearInterval(heartbeatTimer);
  }
}

/** Thrown when the applicant cancelled a run in progress (migration 0209). */
class ApplicantCancelledError extends Error {
  constructor() {
    super("The applicant cancelled this official submission.");
    // Runners match on the name to propagate it instead of reporting a portal failure.
    this.name = "ApplicantCancelledError";
  }
}

async function throwIfApplicantCancelRequested(queueId: string): Promise<void> {
  const { data, error } = await supabase
    .from("submission_queue")
    .select("cancel_requested_at")
    .eq("id", queueId)
    .maybeSingle();
  if (error) {
    // Never block a run on this read; the open RPC refuses cancelled rows.
    console.error(`[official-handoff] Cancel check failed: ${error.message}`);
    return;
  }
  if ((data as { cancel_requested_at?: string | null } | null)?.cancel_requested_at) {
    throw new ApplicantCancelledError();
  }
}

async function markIndonesiaQueueStage(
  queueId: string,
  currentStage: string,
  provider: "indonesia_c1_live" | "indonesia_b1_evoa_live",
  portalUrl?: string | null,
): Promise<void> {
  await supabase
    .from("submission_queue")
    .update({
      provider,
      current_stage: currentStage,
      last_error: null,
      error_code: null,
      error_message: null,
      ...(portalUrl ? { official_portal_url: portalUrl } : {}),
      heartbeat_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", queueId);
}

async function processDryRunItem(
  item: SubmissionQueueItem,
  source: "global_dry_run" | "legacy_fallback" | "ds160_default_dry_run",
): Promise<void> {
  if (isUkJob(item)) {
    console.warn(
      `[dry-run] UK queue item ${redactIdentifier(item.id)} reached dry-run (${source}); delegating to UK prefill`,
    );
    await processUkItem(item);
    return;
  }

  console.log(
    `[dry-run] Processing application=${redactIdentifier(item.application_id)} via ${source} (attempt ${item.attempts + 1})`,
  );

  await supabase
    .from("submission_queue")
    .update({
      status:
        item.status === "sgac_dry_run_pending"
          ? "sgac_dry_run_processing"
          : item.status === "mdac_dry_run_pending"
            ? "mdac_dry_run_processing"
            : item.status === "tdac_dry_run_pending"
              ? "tdac_dry_run_processing"
              : item.status === "phetravel_dry_run_pending"
                ? "phetravel_dry_run_processing"
                : item.status === "vn_prearrival_dry_run_pending"
                  ? "vn_prearrival_dry_run_processing"
                  : "processing",
      updated_at: new Date().toISOString(),
    })
    .eq("id", item.id);
  await setSubmissionStatus(item.application_id, "processing");

  try {
    const { profile, application } = await loadApplicantData(item.application_id);
    const isUsDs160 =
      application.visa_type.toUpperCase() === "DS160" ||
      application.country.toLowerCase().includes("united_states") ||
      application.country.toLowerCase() === "us";
    const answers = await loadDs160Answers(item.application_id, { prepareForCeac: isUsDs160 });
    const dryRunApplication = buildCountrySubmissionApplication(
      profile,
      application,
      answers,
    );
    const result = await runDryRunSubmission(dryRunApplication, {
      dryRun: true,
      idempotencyKey: `submission-queue:${item.id}`,
    });
    const isSgacDryRun =
      isSgArrivalCardQueueItem(item, application) &&
      item.status.startsWith("sgac_dry_run_") &&
      result.status === "submitted_mock";
    const isMdacDryRun = isMdacQueueItem(item, application) && item.status.startsWith("mdac_dry_run_");
    const isTdacDryRun = isTdacQueueItem(item, application) && item.status.startsWith("tdac_dry_run_");
    const isPhEtravelDryRun = isPhEtravelQueueItem(item, application) && item.status.startsWith("phetravel_dry_run_");
    const isVietnamPrearrivalDryRun =
      isVietnamPrearrivalQueueItem(item, application) &&
      item.status.startsWith("vn_prearrival_dry_run_");
    const validationFailed =
      result.status === "unsupported" &&
      result.message.startsWith("Dry-run validation failed:");
    const resultStatus =
      result.status === "submitted_mock" ? "submitted_mock" : "unsupported";

    if (validationFailed) {
      try {
        const { application } = await loadApplicantData(item.application_id);
        const normalizedCountry = application.country?.trim().toLowerCase().replace(/[\s-]+/g, "_");
        if (
          (normalizedCountry === "united_kingdom" ||
            normalizedCountry === "uk" ||
            normalizedCountry === "gb") &&
          application.visa_type?.toUpperCase() === "UK_STANDARD_VISITOR"
        ) {
          console.warn(
            `[dry-run] UK application ${redactIdentifier(item.application_id)} hit legacy dry-run validation; delegating to UK prefill`,
          );
          await processUkItem(item);
          return;
        }
      } catch (delegateErr) {
        console.warn(
          `[dry-run] UK delegate failed for ${redactIdentifier(item.application_id)}:`,
          delegateErr instanceof Error ? delegateErr.message : String(delegateErr),
        );
      }
      await markSubmissionFailed(item.application_id, result.message);
    } else if (isSgacDryRun) {
      const liveJobId = await enqueueSgacLiveAfterDryRun(item, answers);
      console.log(
        `[sgac] Dry-run passed for application=${redactIdentifier(item.application_id)}; queued live job=${redactIdentifier(liveJobId)}`,
      );
    } else if (result.status === "submitted_mock" && (isMdacDryRun || isTdacDryRun || isPhEtravelDryRun)) {
      const code: ArrivalCardCode = isMdacDryRun ? "MDAC" : isTdacDryRun ? "TDAC" : "PH_ETRAVEL";
      const liveJobId = await enqueueDigitalArrivalCardLiveAfterDryRun(item, code, answers);
      console.log(
        `[${arrivalCardLogCode(code)}] Dry-run passed for application=${redactIdentifier(item.application_id)}; queued live job=${redactIdentifier(liveJobId)}`,
      );
    } else if (result.status === "submitted_mock" && isVietnamPrearrivalDryRun) {
      const liveJobId = await enqueueVietnamPrearrivalLiveAfterDryRun(item, answers);
      console.log(
        `[vn-prearrival] Dry-run passed for application=${redactIdentifier(item.application_id)}; queued live job=${redactIdentifier(liveJobId)}`,
      );
    } else {
      await writeSubmissionResult(item.application_id, result, resultStatus);
    }

    await supabase
      .from("submission_queue")
      .update({
        status: result.status === "submitted_mock" ? "done" : failedStatusForQueueStatus(item.status),
        last_error: result.status === "unsupported" ? result.message : null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);

    console.log(
      `[dry-run] application=${redactIdentifier(item.application_id)} -> ${result.status} (${result.targetCountry})`,
    );
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error(`[dry-run] Error processing application=${redactIdentifier(item.application_id)}:`, errorMsg);
    await incrementFailure(item.id, item.attempts, errorMsg);
    await markSubmissionFailed(item.application_id, errorMsg);
  }
}

// ─── Main processing loop ────────────────────────────────────────────────────

async function processItem(item: SubmissionQueueItem): Promise<void> {
  if (!isLegacyRealSubmitEnabled()) {
    await processDryRunItem(item, "legacy_fallback");
    return;
  }

  console.log(
    `[queue] Processing application=${redactIdentifier(item.application_id)} (attempt ${item.attempts + 1})`,
  );

  await markProcessing(item.id);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "viza-submission-"));
  console.log(`[queue] Temp dir: ${tempDir}`);

  try {
    const { profile, application, documents } = await loadApplicantData(item.application_id);
    const localDocPaths = await downloadDocuments(documents, tempDir);
    const confirmationNumber = await submitApplication(profile, application, localDocPaths);

    await updateApplicationSubmitted(item.application_id, confirmationNumber);
    await markDone(item.id);
    console.log(`[queue] Done — application=${redactIdentifier(item.application_id)}`);
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error(`[queue] Error processing application=${redactIdentifier(item.application_id)}:`, errorMsg);

    await incrementFailure(item.id, item.attempts, errorMsg);

    const newAttempts = item.attempts + 1;
    if (newAttempts >= MAX_ATTEMPTS) {
      console.error(
        `[queue] Max attempts reached for application=${redactIdentifier(item.application_id)} — sending alert`,
      );
      await sendFailureAlert(item.application_id, errorMsg);
    }
  } finally {
    // Clean up temp files
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
}

async function processPendingQueueItem(rawItem: SubmissionQueueItem): Promise<void> {
  const item = await normalizeDigitalArrivalCardQueueItem(
    await normalizeSgacQueueItem(await normalizeVietnamQueueItem(rawItem)),
  );
  if (isDryRunQueueItem(item) || (isSubmissionDryRunMode() && !isLiveAssistedQueueItem(item))) {
    await processDryRunItem(item, "global_dry_run");
  } else if (isDs160ProofJob(item)) {
    const ds160Config = loadDs160SubmissionConfig();
    const liveStartError = validateDs160LiveStart(ds160Config);
    if (isDs160OfficialEmailJob(item)) {
      await processDs160OfficialEmailJob(item, {
        client: supabase,
        headless: ds160Config.playwrightHeadless,
        leaseSeconds: SUBMISSION_QUEUE_LEASE_SECONDS,
        loadProfile: async applicationId => (await loadApplicantData(applicationId)).profile,
        loadAnswers: loadDs160Answers,
        configurationError: liveStartError,
      });
      return;
    }
    if (liveStartError) {
      await supabase
        .from("submission_queue")
        .update({
          status: "ds160_proof_failed",
          attempts: item.attempts + 1,
          last_error: liveStartError,
          error_code: "ds160_proof_config_blocked",
          error_message: liveStartError,
          updated_at: new Date().toISOString(),
        })
        .eq("id", item.id);
      return;
    }
    await processDs160ProofItem(item, ds160Config);
  } else if (isDs160Job(item)) {
    const liveRequested = isDs160LiveAssistedQueueItem(item);
    if (!liveRequested) {
      await processDryRunItem(item, "ds160_default_dry_run");
      return;
    }

    const ds160Config = loadDs160SubmissionConfig();
    if (ds160Config.mode !== "live_assisted") {
      await processDs160LiveConfigBlockedItem(
        item,
        "DS-160 live assisted was requested, but DS160_SUBMISSION_MODE is not live_assisted.",
      );
      return;
    }

    const liveStartError = validateDs160LiveStart(ds160Config);
    if (liveStartError) {
      await processDs160LiveConfigBlockedItem(item, liveStartError);
      return;
    }

    await processDs160Item(item, ds160Config);
  } else if (isFvJob(item)) {
    const franceConfig = loadFranceSubmissionConfig();
    if (!isLiveAssistedQueueItem(item)) {
      await processDryRunItem(item, "global_dry_run");
      return;
    }

    const liveStartError = validateFranceLiveStart(franceConfig);
    if (liveStartError) {
      await processFvConfigBlockedItem(item, liveStartError);
      return;
    }

    await processFvItem(item, franceConfig);
  } else if (isUkJob(item)) {
    const ukConfig = loadUkSubmissionConfig();
    if (isUkLiveAssistedQueueItem(item)) {
      const liveStartError = validateUkLiveStart(ukConfig);
      if (liveStartError) {
        await processUkConfigBlockedItem(item, liveStartError);
        return;
      }
    }
    await processUkItem(item, ukConfig);
  } else if (isVnJob(item)) {
    if (item.status === "vn_payment_pending") {
      await processVnPaymentItem(item);
    } else {
      await processVnItem(item);
    }
  } else if (isSgacJob(item)) {
    const dueItem = await promoteSgacScheduledIfDue(item);
    if (dueItem) {
      await processSgacLiveItem(dueItem);
    }
  } else if (isMdacJob(item)) {
    const dueItem = await promoteMdacScheduledIfDue(item);
    if (dueItem) {
      await processDigitalArrivalCardLiveItem(dueItem, "MDAC");
    }
  } else if (isTdacJob(item)) {
    const dueItem = await promoteTdacScheduledIfDue(item);
    if (dueItem) {
      await processDigitalArrivalCardLiveItem(dueItem, "TDAC");
    }
  } else if (isPhEtravelJob(item)) {
    const dueItem = await promotePhEtravelScheduledIfDue(item);
    if (dueItem) {
      await processDigitalArrivalCardLiveItem(dueItem, "PH_ETRAVEL");
    }
  } else if (isVietnamPrearrivalJob(item)) {
    const dueItem = await promoteVietnamPrearrivalScheduledIfDue(item);
    if (dueItem) {
      await processVietnamPrearrivalLiveItem(dueItem);
    }
  } else if (isIndonesiaJob(item)) {
    await processIndonesiaItem(item);
  } else if (isAuJob(item)) {
    await processAuItem(item);
  } else {
    await processItem(item);
  }
}

async function pollOnce(runMaintenance = true): Promise<boolean> {
  console.log("[poll] Checking submission_queue for pending items...");
  const targetJobId = process.env.SUBMISSION_SERVICE_TARGET_JOB_ID?.trim();
  if (runMaintenance && !targetJobId && VN_STATUS_CHECKS_ENABLED) {
    try {
      const queuedDailyChecks = await enqueueDueVietnamStatusChecks();
      if (queuedDailyChecks > 0) {
        idleExitController?.noteActivity();
        console.log(`[poll] Queued ${queuedDailyChecks} daily Vietnam official status check(s).`);
      }
      const queuedEmailChecks = await enqueueVietnamEmailTriggeredChecks();
      if (queuedEmailChecks > 0) {
        idleExitController?.noteActivity();
        console.log(`[poll] Queued ${queuedEmailChecks} email-triggered Vietnam status check(s).`);
      }
      const processedStatusChecks = await processQueuedVietnamStatusChecks(
        SUBMISSION_QUEUE_WORKER_ID,
      );
      if (processedStatusChecks > 0) {
        idleExitController?.noteActivity();
        console.log(`[poll] Processed ${processedStatusChecks} Vietnam official status check(s).`);
      }
    } catch (err) {
      console.error("[poll] Vietnam official status checks failed:", err);
    }
  }
  if (runMaintenance && LEGACY_US_APPOINTMENT_POLL_ENABLED) {
    try {
      const processedUsAppointmentJobs = await pollUSAppointmentAssistedJobs(
        createUSAppointmentRunnerRepository(),
        loadUSAppointmentRunnerConfig(),
        async (jobId) => (await wakeUSAppointmentJob(jobId)).outcome === "accepted",
      );
      if (processedUsAppointmentJobs > 0) {
        idleExitController?.noteActivity();
        console.log(
          `[poll] Processed ${processedUsAppointmentJobs} US appointment assisted job(s).`,
        );
      }
    } catch (err) {
      console.error("[poll] US appointment runner failed:", err);
    }
  }

  const concurrency = targetJobId ? 1 : readSubmissionQueueConcurrency(process.env);
  let items: SubmissionQueueItem[];
  legacyQueueWorkInFlight = true;
  try {
    items = await fetchPendingItems({ concurrency, targetJobId });
  } catch (err) {
    legacyQueueWorkInFlight = false;
    console.error("[poll] Failed to claim queue:", err);
    return false;
  }

  if (items.length === 0) {
    legacyQueueWorkInFlight = false;
    console.log("[poll] No pending items.");
    if (!targetJobId) {
      await markStaleQueueItemsTimedOut();
    }
    return false;
  }

  if (targetJobId && items.length === 0) {
    console.log(`[poll] No claimable pending item matched target job ${redactIdentifier(targetJobId)}.`);
    return false;
  }

  console.log(`[poll] Found ${items.length} pending item(s).`);

  console.log(`[poll] Processing pending item(s) with concurrency=${concurrency}.`);
  idleExitController?.workStarted();
  try {
    await runSubmissionQueueBatch(items, processPendingQueueItem, { concurrency });
  } finally {
    legacyQueueWorkInFlight = false;
    idleExitController?.workFinished();
  }

  if (!targetJobId) {
    await markStaleQueueItemsTimedOut();
  }
  return true;
}

let pollInFlight = false;
let immediatePollRequested = false;
let healthServer: ReturnType<typeof startHealthServer> | null = null;
let shutdownRequested = false;
let runnerJobInFlight = false;
// Deployment readiness must block queue claims and user work, but not
// best-effort maintenance queries that are safe to interrupt during rollout.
let legacyQueueWorkInFlight = false;
let activeHttpWork = 0;
let idleExitController: IdleExitController | null = null;
let usAppointmentDispatcher: USAppointmentDispatcher | null = null;

// Official applicant handoffs are watched on their own timer: the queue poll
// is wake-driven, but an applicant can submit on the official site at any
// time while the handoff is open.
const OFFICIAL_HANDOFF_WATCH_INTERVAL_MS = 60_000;
let officialHandoffWatchInFlight = false;

function officialHandoffSubmittedResult(
  handoff: LeasedOfficialHandoff,
  receipt: OfficialReceiptEvidence,
): Record<string, unknown> {
  const applicantSubmit = {
    submittedBy: "applicant_on_official_portal",
    officialReceipt: receipt,
    // Lets the applicant reopen the same session to pay until it closes.
    handoffId: handoff.takeover_id,
    handoffExpiresAt: handoff.expires_at,
  };
  if (handoff.provider === "vietnam_evisa_live") {
    return {
      country: "VN",
      status: "submitted_pending_email",
      mode: "live_assisted",
      provider: "vietnam_evisa_live",
      portalUrl: receipt.portalUrl,
      checkpoint: receipt.officialState === "official_fee_paid" ? "official_fee_paid" : "registration_code_visible",
      registrationCode: receipt.reference,
      submittedAtIso: receipt.capturedAt,
      noticeText: "Your e-visa PDF will be emailed within ~3 working days.",
      paymentStatus: receipt.officialState === "official_fee_paid" ? "paid" : "manual_required",
      ...applicantSubmit,
    };
  }
  if (handoff.provider === "taiwan_entry_permit_live") {
    return {
      country: "TW",
      status: "submitted",
      caseNumber: receipt.reference,
      portalUrl: receipt.portalUrl,
      submittedAt: receipt.capturedAt,
      provider: handoff.provider,
      ...applicantSubmit,
      officialReceipt: { ...receipt, caseNumber: receipt.reference },
      // Lets the website route a reopen of this session to the runner_job RPCs (0243).
      handoffOwner: "runner_job",
    };
  }
  if (handoff.provider === "sg_arrival_card_live") {
    return {
      country: "SG",
      visaType: "SG_ARRIVAL_CARD",
      status: "submitted",
      mode: "live_assisted",
      provider: handoff.provider,
      applicationId: handoff.application_id,
      submitted: true,
      confirmationNumber: receipt.reference,
      referenceNumber: receipt.reference,
      portalUrl: receipt.portalUrl,
      portalResponseSummary: "Submitted by the applicant on ICA.",
      submittedAt: receipt.capturedAt,
      ...applicantSubmit,
      // Lets the website route a reopen of this session to the runner_job RPCs (0243).
      handoffOwner: "runner_job",
    };
  }
  return {
    country: "ID",
    status: "submitted",
    reference: receipt.reference,
    portalUrl: receipt.portalUrl,
    provider: handoff.provider,
    ...applicantSubmit,
  };
}

async function watchOfficialApplicantHandoffs(): Promise<void> {
  if (officialHandoffWatchInFlight || shutdownRequested) return;
  officialHandoffWatchInFlight = true;
  try {
    const examined = await runOfficialHandoffWatchTick({
      client: supabase,
      workerId: SUBMISSION_QUEUE_WORKER_ID,
      inspectors: {
        indonesia_c1_live: indonesiaHandoffInspector,
        indonesia_b1_evoa_live: indonesiaHandoffInspector,
        vietnam_evisa_live: vietnamHandoffInspector,
        // Runner-pool handoff (0243): the shared Taiwan runner fills the
        // official page and hands it over; this sticky worker records the
        // applicant's own official submit.
        taiwan_entry_permit_live: taiwanHandoffInspector,
        // Runner-pool handoff (0244): the applicant ticks ICA's declaration
        // and submits; this worker records the DE number read-only.
        sg_arrival_card_live: sgacHandoffInspector,
      },
      submittedResult: officialHandoffSubmittedResult,
      onSubmitted: async (handoff) => {
        if (handoff.provider === "vietnam_evisa_live") {
          // Same follow-up as a VIZA-captured registration code: daily official
          // status checks and e-Visa PDF delivery. The code is in submission_result.
          await activateVietnamTracking(handoff.application_id);
        }
      },
      log: (message) => console.log(message),
    });
    if (examined > 0) idleExitController?.noteActivity();
  } catch (err) {
    console.error("[official-handoff] Watch tick failed:", err);
  } finally {
    officialHandoffWatchInFlight = false;
  }
}

function wakeSubmissionQueue(): void {
  if (shutdownRequested) return;
  immediatePollRequested = true;
  if (!pollInFlight) {
    void poll();
  }
}

async function poll(): Promise<void> {
  if (pollInFlight) {
    console.log("[poll] Previous poll is still running; skipping this tick.");
    return;
  }

  pollInFlight = true;
  try {
    let runMaintenance = true;
    do {
      immediatePollRequested = false;
      const processedWork = await pollOnce(runMaintenance);
      runMaintenance = false;
      // A drain wake keeps claiming until the queue is empty. A wake arriving
      // while a batch is running is coalesced by immediatePollRequested.
      if (processedWork) immediatePollRequested = true;
    } while (immediatePollRequested && !shutdownRequested);
  } finally {
    pollInFlight = false;
    if (shutdownRequested) closeHealthServer();
  }
}

// QUE-002: runner_job consumer wiring. Runs alongside the legacy
// submission_queue poll. Stops cleanly on SIGTERM for Cloud Run shutdown.
const RUNNER_WORKER_ID =
  process.env.FLY_MACHINE_ID?.trim() ||
  process.env.SUBMISSION_SERVICE_WORKER_ID?.trim() ||
  `local-submission-service-${process.pid}`;

function wakeUSAppointmentJob(jobId: string): Promise<USAppointmentWakeResult> {
  if (shutdownRequested || !runnerStarted || !runnerPoolDatabaseHealthy
    || (process.env.FLY_MACHINE_ID && RUNNER_MACHINE_KIND && !runnerSlotLease?.isHealthy())) {
    return Promise.resolve({ outcome: "unavailable" });
  }
  if (!usAppointmentDispatcher) {
    const repository = createUSAppointmentRunnerRepository();
    const config = loadUSAppointmentRunnerConfig();
    if (!repository.getJob) return Promise.resolve({ outcome: "unavailable" });
    const getJob = repository.getJob.bind(repository);
    usAppointmentDispatcher = new USAppointmentDispatcher({
      getJob,
      claims: new SupabaseUSAppointmentClaims(),
      workerId: RUNNER_WORKER_ID,
      config,
      runJob: async (job, signal) => {
        const client = await createPlaywrightUSVisaSchedulingPortalClient(config);
        const abort = () => { void client.abort().catch(() => undefined); };
        signal.addEventListener("abort", abort, { once: true });
        try {
          if (signal.aborted) { await client.abort(); return "skipped"; }
          return await processUSAppointmentJob(job, repository, config, client);
        } finally {
          signal.removeEventListener("abort", abort);
          await client.close().catch(() => undefined);
        }
      },
      onWorkStart: () => idleExitController?.workStarted(),
      onWorkFinish: () => {
        idleExitController?.workFinished();
        if (shutdownRequested && !pollInFlight && !runnerJobInFlight) closeHealthServer();
      },
      onFailure: (code) => console.warn(`[us-appointment] ${code}`),
      onFatal: (code) => {
        console.error(`[us-appointment] ${code}`);
        shutdownRunner("appointment cleanup deadline");
        // An unresponsive browser must not leave a billable worker alive or
        // run beside another job. Its durable claim remains reconciliation-only.
        // Exit successfully so Fly's on-failure policy does not restart a loop.
        const exitTimer = setTimeout(() => process.exit(0), 1_000);
        void runnerSlotLease?.stop().catch(() => undefined).finally(() => {
          clearTimeout(exitTimer);
          process.exit(0);
        });
      },
    });
  }
  return usAppointmentDispatcher.wake(jobId);
}

const runnerAbort = new AbortController();
let runnerStarted = false;
let runnerPoolDatabaseHealthy = true;
let runnerSlotLease: RunnerSlotLease | null = null;
let shutdownFinalizing = false;
let runnerDrainInFlight: Promise<void> | null = null;
let runnerWakeRequested = false;
let runnerRetryWakeTimer: NodeJS.Timeout | null = null;
let runnerRetryWakeAt = 0;

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function consumeVietnamCardSessionWithGrace(
  applicationId: string,
  enabled: boolean,
  waitMs = 15_000,
): Promise<ReturnType<typeof consumeVietnamCardSession>> {
  if (!enabled) return null;
  const deadline = Date.now() + Math.max(0, waitMs);
  let card = consumeVietnamCardSession(applicationId);
  while (!card && Date.now() < deadline) {
    await sleepMs(500);
    card = consumeVietnamCardSession(applicationId);
  }
  return card;
}

async function consumeIndonesiaCardSessionWithGrace(
  applicationId: string,
  enabled: boolean,
  waitMs = 15_000,
): Promise<ReturnType<typeof consumeIndonesiaCardSession>> {
  if (!enabled) return null;
  const deadline = Date.now() + Math.max(0, waitMs);
  let card = consumeIndonesiaCardSession(applicationId);
  while (!card && Date.now() < deadline) {
    await sleepMs(500);
    card = consumeIndonesiaCardSession(applicationId);
  }
  return card;
}

function finishShutdown(): void {
  if (shutdownFinalizing) return;
  shutdownFinalizing = true;
  void (async () => {
    await runnerSlotLease?.stop();
    runnerSlotLease = null;
    console.log("[main] Shutdown complete");
    process.exit(0);
  })();
}

function closeHealthServer(): void {
  if ((usAppointmentDispatcher?.activeCount ?? 0) > 0) return;
  if (!healthServer) {
    finishShutdown();
    return;
  }
  const server = healthServer;
  healthServer = null;
  server.close(() => {
    console.log("[main] Health server closed");
    finishShutdown();
  });
  server.closeIdleConnections();
}

function shutdownRunner(signal: string): void {
  if (shutdownRequested) return;
  shutdownRequested = true;
  idleExitController?.stop();
  console.log(`[main] ${signal} received — stopping queue consumers`);
  runnerAbort.abort();
  void usAppointmentDispatcher?.shutdown().catch(() => undefined);
  immediatePollRequested = false;
  if (runnerRetryWakeTimer) {
    clearTimeout(runnerRetryWakeTimer);
    runnerRetryWakeTimer = null;
  }
  runnerRetryWakeAt = 0;
  if (!pollInFlight && !runnerJobInFlight && (usAppointmentDispatcher?.activeCount ?? 0) === 0) {
    closeHealthServer();
  } else {
    console.log("[main] Waiting for active queue work to finish before shutdown");
  }
}

function wakeRunnerJobs(): void {
  if (shutdownRequested || !RUNNER_JOB_CONSUMER_ENABLED) return;
  if (runnerDrainInFlight) {
    runnerWakeRequested = true;
    return;
  }

  runnerWakeRequested = false;
  const operation = drainAndRun({
    workerId: RUNNER_WORKER_ID,
    handler: runnerJobHandler,
    signal: runnerAbort.signal,
    onClaimHealthy: () => {
      runnerPoolDatabaseHealthy = true;
    },
    onClaimError: () => {
      runnerPoolDatabaseHealthy = false;
    },
    onRetryScheduled: (delayMs) => {
      if (shutdownRequested) return;
      const dueAt = Date.now() + Math.max(0, delayMs);
      // Keep the earliest local retry wake when a drain fails multiple jobs;
      // never postpone a row that became claimable sooner.
      if (runnerRetryWakeTimer && runnerRetryWakeAt <= dueAt) return;
      if (runnerRetryWakeTimer) clearTimeout(runnerRetryWakeTimer);
      runnerRetryWakeAt = dueAt;
      runnerRetryWakeTimer = setTimeout(() => {
        runnerRetryWakeTimer = null;
        runnerRetryWakeAt = 0;
        wakeRunnerJobs();
      }, Math.max(0, dueAt - Date.now()));
      runnerRetryWakeTimer.unref?.();
    },
    onJobStart: () => {
      runnerJobInFlight = true;
      idleExitController?.workStarted();
    },
    onJobFinish: () => {
      runnerJobInFlight = false;
      idleExitController?.workFinished();
      if (shutdownRequested && !pollInFlight) {
        closeHealthServer();
      }
    },
  })
    .then((result) => {
      if (result.stoppedBecause === "claim_error") {
        console.error("[main] runner_job drain stopped after claim failure");
      }
    })
    .catch((error) => {
      runnerPoolDatabaseHealthy = false;
      console.error("[main] runner_job drain crashed", error);
    })
    .finally(() => {
      runnerDrainInFlight = null;
      if (runnerWakeRequested && !shutdownRequested) {
        wakeRunnerJobs();
      }
    });
  runnerDrainInFlight = operation;
}

process.on("SIGTERM", () => shutdownRunner("SIGTERM"));
process.on("SIGINT", () => shutdownRunner("SIGINT"));

async function isSafeForIdleExit(): Promise<boolean> {
  if (
    shutdownRequested ||
    pollInFlight ||
    runnerJobInFlight ||
    (usAppointmentDispatcher?.activeCount ?? 0) > 0 ||
    activeHttpWork > 0 ||
    hasVietnamCardSessions() ||
    hasIndonesiaCardSessions() ||
    hasActiveKoreaKvacOfficialSessions()
  ) {
    return false;
  }
  if (!runnerPoolDatabaseHealthy || (runnerSlotLease && !runnerSlotLease.isHealthy())) {
    return false;
  }

  // Idle polling is off, so work that was enqueued while this Machine sat idle
  // (for example when the enqueue wake failed) is never claimed by itself.
  // When the authoritative check finds such work, start the matching drain
  // instead of only refusing to exit; otherwise the job waits forever and the
  // Machine never stops.
  try {
    if (
      RUNNER_JOB_CONSUMER_ENABLED
      && await hasCountryRunnerWork(RUNNER_JOB_COUNTRY || undefined)
    ) {
      console.log("[idle] Unclaimed runner_job work found while idle; starting a drain.");
      wakeRunnerJobs();
      return false;
    }
    if (LEGACY_SUBMISSION_QUEUE_ENABLED && await hasLegacyWorkerWork({
      providerAllowlist: SUBMISSION_PROVIDER_ALLOWLIST,
      providerDenylist: SUBMISSION_PROVIDER_DENYLIST,
      vietnamStatusChecks: VN_STATUS_CHECKS_ENABLED,
    })) {
      console.log("[idle] Unclaimed submission_queue work found while idle; starting a drain.");
      wakeSubmissionQueue();
      return false;
    }
    if (INDONESIA_QUEUE_ENABLED && await hasIndonesiaWorkerWork()) {
      console.log("[idle] Unclaimed Indonesia queue work found while idle; starting a drain.");
      wakeSubmissionQueue();
      return false;
    }
    return true;
  } catch (error) {
    console.error("[idle] Authoritative work check failed; keeping Machine running.", error);
    return false;
  }
}

async function main(): Promise<void> {
  // DEP-003: fail fast on misconfiguration before doing any work.
  validateEnv();

  const configuredIdleMs = Number.parseInt(
    process.env.SUBMISSION_SERVICE_IDLE_EXIT_MS ?? "0",
    10,
  );
  const idleMs = Number.isFinite(configuredIdleMs) ? Math.max(0, configuredIdleMs) : 0;
  idleExitController = new IdleExitController({
    enabled: Boolean(process.env.FLY_MACHINE_ID) && idleMs > 0,
    idleMs: idleMs || 120_000,
    isSafeToExit: isSafeForIdleExit,
    onExit: () => shutdownRunner("idle timeout"),
  });
  idleExitController.start();

  // DEP-004: local handoff endpoints and Cloud Run probes should be available
  // before slower runner configuration logging and queue startup complete.
  healthServer = startHealthServer({
    isWorkerStarted: () => runnerStarted && !shutdownRequested && runnerPoolDatabaseHealthy
      && (usAppointmentDispatcher?.healthy ?? true)
      && (!process.env.FLY_MACHINE_ID || !RUNNER_MACHINE_KIND || Boolean(runnerSlotLease?.isHealthy())),
    isWorkerBusy: () => legacyQueueWorkInFlight || runnerJobInFlight || activeHttpWork > 0
      || (usAppointmentDispatcher?.activeCount ?? 0) > 0,
    hasOneTimeCardSessions: () =>
      hasVietnamCardSessions() || hasIndonesiaCardSessions(),
    wakeSubmissionQueue,
    wakeRunnerJob: wakeRunnerJobs,
    wakeUSAppointmentJob,
    onWorkStart: () => {
      activeHttpWork += 1;
      idleExitController?.workStarted();
    },
    onWorkFinish: () => {
      activeHttpWork = Math.max(0, activeHttpWork - 1);
      idleExitController?.workFinished();
    },
    getLifecycle: () => idleExitController?.snapshot() ?? {
      state: "booting",
      activeWork: 0,
      idleSince: null,
    },
  });

  const flyMachineId = process.env.FLY_MACHINE_ID?.trim();
  if (flyMachineId && RUNNER_MACHINE_KIND) {
    runnerSlotLease = new RunnerSlotLease({
      machineId: flyMachineId,
      kind: RUNNER_MACHINE_KIND,
      // Slot leases are valid for 30 minutes; renew once per minute through
      // the exact owner-fenced renew RPC, never by re-reserving a slot.
      renewEveryMs: 60_000,
      onLeaseLost: () => shutdownRunner("capacity slot reassigned"),
    });
    runnerPoolDatabaseHealthy = false;
    const acquired = await acquireRunnerSlotWithRetry(runnerSlotLease, {
      signal: runnerAbort.signal,
      onError: (_error, attempt) => {
        console.error(`[capacity] Machine slot reserve unavailable; retrying attempt=${attempt}.`);
      },
    });
    if (!acquired) {
      if (!shutdownRequested) {
        console.log(
          `[capacity] No logical slot is available for kind=${RUNNER_MACHINE_KIND}; exiting without polling.`,
        );
      }
      await runnerSlotLease.stop();
      runnerSlotLease = null;
      if (!shutdownRequested) closeHealthServer();
      return;
    }
    runnerPoolDatabaseHealthy = true;
  }

  console.log("[main] VIZA Submission Service starting...");
  console.log("[main] Queue consumers run on startup and explicit enqueue wake; idle polling disabled");
  if (SUBMISSION_PROVIDER_ALLOWLIST.size > 0) {
    console.log(`[main] Provider allowlist active: ${Array.from(SUBMISSION_PROVIDER_ALLOWLIST).join(",")}`);
  }
  if (!LEGACY_US_APPOINTMENT_POLL_ENABLED) {
    console.log("[main] Legacy US appointment poll disabled by env");
  }
  if (!RUNNER_JOB_CONSUMER_ENABLED) {
    console.log("[main] runner_job consumer disabled by env");
  }
  if (
    !LEGACY_SUBMISSION_QUEUE_ENABLED &&
    !VN_CLOUD_QUEUE_ENABLED &&
    !INDONESIA_QUEUE_ENABLED
  ) {
    console.log("[main] submission_queue polling disabled by env");
  } else if (INDONESIA_QUEUE_ENABLED) {
    console.log("[main] Dedicated Indonesia submission_queue polling enabled");
  }
  if (RUNNER_JOB_COUNTRY) {
    console.log(`[main] runner_job country scope=${RUNNER_JOB_COUNTRY}`);
  }
  const ds160Config = loadDs160SubmissionConfig();
  console.log(
    [
      "[main] DS-160 config:",
      `mode=${ds160Config.mode}`,
      `liveEnabled=${ds160Config.liveSubmissionEnabled}`,
      `liveAssistedOnly=${ds160Config.liveAssistedOnly}`,
      `finalUserConfirmation=${ds160Config.requireFinalUserConfirmation}`,
      `reviewDiffRequired=${ds160Config.requireOfficialReviewDiffPass}`,
      `headless=${ds160Config.playwrightHeadless}`,
      `manualStartWait=${process.env.DS160_WAIT_FOR_MANUAL_START_CHECKPOINT === "true" || process.env.DS160_WAIT_FOR_MANUAL_START_CHECKPOINT === "1" ? "on" : "off"}`,
      `secretConfigured=${ds160Config.submissionSecretConfigured}`,
    ].join(" "),
  );
  console.log(`[main] Global dry-run override=${isSubmissionDryRunMode() ? "on" : "off"}`);
  if (LEGACY_SUBMISSION_QUEUE_ENABLED && ds160Config.submissionSecretConfigured) {
    // Older DS-160 results only kept the security answer as ciphertext.
    // Give each applicant a readable copy; never blocks queue startup.
    void backfillDs160SecurityAnswers(supabase, decryptSecret)
      .then((summary) => {
        if (summary.checked > 0) {
          console.log(`[main] DS-160 security answer backfill checked=${summary.checked} filled=${summary.filled} failed=${summary.failed}`);
        }
      })
      .catch((error: unknown) => console.warn(`[main] DS-160 security answer backfill skipped: ${error instanceof Error ? error.message : String(error)}`));
  }
  const ds160LiveStartError = validateDs160LiveStart(ds160Config);
  if (ds160Config.mode === "live_assisted" && ds160LiveStartError) {
    console.warn(`[main] DS-160 live assisted startup check blocked: ${ds160LiveStartError}`);
  }
  const franceConfig = loadFranceSubmissionConfig();
  console.log(
    [
      "[main] France config:",
      `mode=${franceConfig.mode}`,
      `liveEnabled=${franceConfig.liveSubmissionEnabled}`,
      `liveAssistedOnly=${franceConfig.liveAssistedOnly}`,
      `finalUserConfirmation=${franceConfig.requireFinalUserConfirmation}`,
      `reviewDiffRequired=${franceConfig.requireOfficialReviewDiffPass}`,
      `headless=${franceConfig.playwrightHeadless}`,
      `trace=${franceConfig.captureTrace}`,
      `screenshot=${franceConfig.captureScreenshot}`,
      `paymentLive=${franceConfig.paymentLiveEnabled}`,
      `appointmentLive=${franceConfig.appointmentLiveEnabled}`,
      `secretConfigured=${franceConfig.officialReferenceEncryptionConfigured}`,
      `accountRegistration=${franceConfig.accountRegistrationEnabled}`,
      `registration2captcha=${franceConfig.registrationTwoCaptchaEnabled}`,
      `twoCaptchaConfigured=${franceConfig.twoCaptchaConfigured}`,
    ].join(" "),
  );
  const franceLiveStartError = validateFranceLiveStart(franceConfig);
  if (franceConfig.mode === "live_assisted" && franceLiveStartError) {
    console.warn(`[main] France live assisted startup check blocked: ${franceLiveStartError}`);
  }
  const usAppointmentConfig = loadUSAppointmentRunnerConfig();
  console.log(
    [
      "[main] US appointment runner:",
      `enabled=${usAppointmentConfig.enabled}`,
      `providers=${usAppointmentConfig.providerAllowlist.join(",")}`,
      `countries=${usAppointmentConfig.supportedCountries.join(",")}`,
      `batchSize=${usAppointmentConfig.batchSize}`,
      `emailTimeoutMs=${usAppointmentConfig.emailTimeoutMs}`,
      `slotCooldownMs=${usAppointmentConfig.slotCheckCooldownMs}`,
      `captchaSolving=${usAppointmentConfig.captchaSolvingEnabled}`,
      `twoCaptchaConfigured=${usAppointmentConfig.twoCaptchaConfigured}`,
      `playwright=${usAppointmentConfig.playwrightEnabled}`,
      `headless=${usAppointmentConfig.playwrightHeadless}`,
      `baseUrl=${usAppointmentConfig.baseUrl}`,
    ].join(" "),
  );
  const usAppointmentStartError = validateUSAppointmentRunnerStart(usAppointmentConfig);
  if (usAppointmentStartError) {
    console.warn(`[main] US appointment runner startup check blocked: ${usAppointmentStartError}`);
  }

  if (/^(1|true|yes|on)$/i.test(process.env.SUBMISSION_SERVICE_LOCAL_ENDPOINTS_ONLY ?? "")) {
    runnerStarted = true;
    idleExitController.markReady();
    console.log("[main] Local endpoints only mode enabled; submission polling and runner_job consumer are disabled.");
    return;
  }

  // Country-scoped cloud workers must not also contend for the legacy queue.
  // A single dedicated legacy worker retains this consumer during migration.
  if (
    LEGACY_SUBMISSION_QUEUE_ENABLED ||
    VN_CLOUD_QUEUE_ENABLED ||
    INDONESIA_QUEUE_ENABLED
  ) {
    await poll();
  }
  if (INDONESIA_QUEUE_ENABLED || VN_CLOUD_QUEUE_ENABLED) {
    void watchOfficialApplicantHandoffs();
    setInterval(() => void watchOfficialApplicantHandoffs(), OFFICIAL_HANDOFF_WATCH_INTERVAL_MS).unref();
  }

  // QUE-002: start the runner_job consumer (does not block the legacy poll).
  if (RUNNER_JOB_CONSUMER_ENABLED) {
    console.log(`[main] runner_job consumer active (workerId=${RUNNER_WORKER_ID})`);
    runnerStarted = true;
    // Startup performs one explicit drain. There is no idle claim/poll loop;
    // subsequent enqueues wake this process through /internal/submission-queue/wake.
    wakeRunnerJobs();
  } else {
    runnerStarted = true;
  }
  idleExitController.markReady();
}

main().catch((err) => {
  console.error("[main] Fatal error:", err);
  process.exit(1);
});
