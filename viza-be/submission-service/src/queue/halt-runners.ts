/**
 * Halt-before-government-payment runOne wrappers (QUE-005).
 *
 * United States (CEAC/DS-160), United Kingdom, France-Visas, and Australia
 * stop before the legacy government-payment boundary or signature. Applicants
 * must not be asked to enter a card; electronically payable fees migrate to
 * VIZA's application-scoped virtual-card flow. This module
 * exposes each as a `runOne(applicationId)` over the existing orchestrators,
 * so the same runner_job worker drives them. A halt resolves to a
 * `halted_before_pay` DispatchOutcome (worker → `succeeded`); portal failures
 * throw RetryableRunnerError; missing portal accounts / unmappable data throw
 * NeedsHumanError.
 */
import { createHash } from "node:crypto";
import { supabase } from "../supabase.js";
import {
  startCeacSession,
  createRecoveryTracker,
  recordBootstrapCheckpoint,
  handleConfirmApplicationPage,
  orchestrateFill,
  isSuccessResult,
  isFailureResult,
  resolveCeacStartLocationCode,
} from "../ceac/index.js";
import { resumeUkApplication, normalizeUkAnswers, UkNormalizationError } from "../uk/index.js";
import { registerUkAccount } from "../uk/register.js";
import { writeSubmissionResult } from "../result-writer.js";
import type { UkSubmissionResult } from "../submission-result.js";
import { deriveUkBiometricsCountryIso3 } from "../uk/country-iso3.js";
import { mapUkResumeResult } from "../uk/managed-result.js";
import {
  fillFranceVisasApplication,
  buildAnswerMap,
  normalizeFvAnswers,
  NormalizationError,
} from "../france-visas/index.js";
import { fillVisitor600Application } from "../au-visitor/run.js";
import { generateTotp } from "../au-visitor/totp.js";
import { launchStealthBrowser } from "../ceac/stealth-browser.js";
import {
  loadUkAccount,
  UkAccountBindingAmbiguousError,
  loadFvAccount,
  loadAuAccount,
} from "../account-loader.js";
import {
  fillTwEntryPermitApplication,
  type TwApplyInput,
  type TwApplyOptions,
  normalizeTwAnswers,
  TwNormalizationError,
  HK_MACAU_EMBASSY_OFFICE_VALUES,
  TwDuplicateRunError,
  TwOfficialLoginConfigurationError,
  createTwOfficialLoginProviderFromEnvironment,
  createTwOfficialLoginOtpProviderFromEnvironment,
  parseTwOfficialTermsConsentAudit,
  type TwOfficialTermsConsentAudit,
} from "../tw/index.js";
import { resolveApplicationDocumentPaths } from "../documents/resolve-application-documents.js";
import { releaseBrowserbaseCloudSession } from "../browserbase-session.js";
import { openOfficialApplicantJobHandoff } from "../official-handoff/index.js";
import {
  assertTwPrepareGuard,
  TW_ACTIVE_RUNNER_JOB_STATUSES,
} from "../tw/prepare-guard.js";
import type { VisaApplicationAnswer, ApplicantProfile, Application } from "../types.js";
import {
  RetryableRunnerError,
  NeedsHumanError,
  type RunOne,
  type DispatchOutcome,
} from "./types.js";
import {
  requirePoolExecutionIdentity,
} from "./execution-context.js";

const HALTED: (reachedStep: string, artefacts?: string[]) => DispatchOutcome = (
  reachedStep,
  artefacts = [],
) => ({ outcome: "halted_before_pay", reachedStep, artefacts });

/* ----------------------------- loaders ----------------------------- */

async function loadFieldAnswers(applicationId: string): Promise<Record<string, string>> {
  const { data, error } = await supabase
    .from("visa_application_answers")
    .select("field_name, value_text")
    .eq("application_id", applicationId);
  if (error) throw new Error(`answers lookup failed: ${error.message}`);
  const out: Record<string, string> = {};
  for (const row of (data ?? []) as { field_name: string; value_text: string | null }[]) {
    if (row.value_text != null) out[row.field_name] = row.value_text;
  }
  return out;
}

async function loadRawAnswers(applicationId: string): Promise<VisaApplicationAnswer[]> {
  const { data, error } = await supabase
    .from("visa_application_answers")
    .select("*")
    .eq("application_id", applicationId);
  if (error) throw new Error(`raw answers lookup failed: ${error.message}`);
  return (data ?? []) as VisaApplicationAnswer[];
}

async function loadProfileAndApp(
  applicationId: string,
): Promise<{ applicantId: string; profile: ApplicantProfile; application: Application }> {
  const { data: app, error: appErr } = await supabase
    .from("applications")
    .select("*")
    .eq("id", applicationId)
    .single();
  if (appErr) throw new Error(`applications lookup failed: ${appErr.message}`);
  const application = app as Application;
  const { data: profile, error: profErr } = await supabase
    .from("applicant_profiles")
    .select("*")
    .eq("id", (app as { applicant_id: string }).applicant_id)
    .single();
  if (profErr) throw new Error(`applicant_profiles lookup failed: ${profErr.message}`);
  return {
    applicantId: (app as { applicant_id: string }).applicant_id,
    profile: profile as ApplicantProfile,
    application,
  };
}

function requireAnswer(map: Record<string, string | null>, key: string): string {
  const v = map[key];
  if (v == null || v === "") {
    throw new NeedsHumanError(`france: missing required answer '${key}'`);
  }
  return v;
}

/* --------------------------- US / CEAC --------------------------- */

export const runUsHalt: RunOne = async (applicationId, jobId) => {
  const runId = jobId ?? applicationId;
  const { profile } = await loadProfileAndApp(applicationId);
  const answers = await loadFieldAnswers(applicationId);
  const startLocationCode = resolveCeacStartLocationCode(answers);

  const session = await startCeacSession({
    headless: process.env.CEAC_PLAYWRIGHT_HEADLESS !== "false",
    acceptDownloads: true,
    runId,
    startLocationCode,
  });
  try {
    const tracker = createRecoveryTracker({ runId });
    await recordBootstrapCheckpoint(session.page, { sink: tracker, runId });

    const securityAnswer =
      answers["ds160_security_answer"] ?? answers["mother_surname"] ?? "VIZAREDOC";
    const confirm = await handleConfirmApplicationPage(session.page, {
      securityAnswer,
      securityQuestionValue: "3",
    });

    const profileRec = profile as unknown as Record<string, unknown>;
    const surname = (answers["surname"] ?? String(profileRec.surname ?? "")).toUpperCase();
    const dob = answers["date_of_birth"] ?? String(profileRec.date_of_birth ?? "");
    const { result } = await orchestrateFill(session, {
      answers,
      profile: profile as unknown as Record<string, unknown>,
      tracker,
      runId,
      recoveryCredentials: {
        applicationId: confirm.applicationId,
        surnameFirstFive: surname.replace(/[^A-Z]/g, "").slice(0, 5),
        yearOfBirth: dob.slice(0, 4),
        securityAnswer: confirm.securityAnswer,
      },
    });
    if (isSuccessResult(result)) {
      return HALTED("handoff_ready");
    }
    if (result.status === "submitted") {
      return HALTED("submitted");
    }
    if (result.status === "failed") {
    if (isFailureResult(result)) {
      throw new RetryableRunnerError(`ceac failed: ${JSON.stringify(result.error)}`);
    }
    }
    throw new RetryableRunnerError(`ceac ended with unsupported status: ${JSON.stringify(result)}`);
  } finally {
    await session.close();
  }
};

/* ------------------------------ UK ------------------------------ */

export const runUkHalt: RunOne = async (applicationId, jobId, _execution, onStage) => {
  const runId = jobId ?? applicationId;
  const { applicantId, profile } = await loadProfileAndApp(applicationId);
  const answerMap = buildAnswerMap(await loadRawAnswers(applicationId));

  // Translate the wizard's answer shape → the seed wire-shape the
  // page-bindings fillers consume (mirrors runFranceHalt + normalizeFvAnswers).
  let answers: Record<string, string>;
  try {
    answers = normalizeUkAnswers({ answers: answerMap, profile });
  } catch (err) {
    if (err instanceof UkNormalizationError) {
      throw new NeedsHumanError(`uk: ${err.message}`);
    }
    throw err;
  }

  let account;
  try {
    account = await loadUkAccount(applicationId, applicantId);
  } catch (err) {
    if (err instanceof UkAccountBindingAmbiguousError) {
      const payload: UkSubmissionResult = {
        country: "UK",
        status: "needs_attention",
        checkpoint: "registration",
        staffReviewCode: "legacy_account_unbound",
        reason: err.message,
      };
      await writeSubmissionResult(applicationId, payload, "needs_attention");
      return HALTED("registration");
    }
    throw err;
  }
  if (!account) {
    // No saved-application (email+password) provisioned yet → register one on
    // gov.uk: fills the "Enter an email address and password to save your
    // answers" page and captures the emailed unique resume link into
    // uk_accounts. Real account creation stays gated behind UK_REGISTER_COMMIT,
    // so this is safe to reach in QA without creating live accounts.
    const biometricsCountryIso3 = deriveUkBiometricsCountryIso3(answers);
    if (!biometricsCountryIso3) {
      const payload: UkSubmissionResult = {
        country: "UK",
        status: "needs_attention",
        checkpoint: "registration",
        staffReviewCode: "biometrics_country_missing",
        reason: "An explicit biometrics country or country of residence is required before UK registration",
      };
      await writeSubmissionResult(applicationId, payload, "needs_attention");
      return HALTED("registration");
    }
    const reg = await registerUkAccount({ applicationId, applicantId, biometricsCountryIso3, runId, onStage });
    if (reg.status === "stopped_before_commit") {
      const payload: UkSubmissionResult = {
        country: "UK",
        status: "needs_attention",
        checkpoint: "registration",
        staffReviewCode: "registration_gate",
        reason: "UKVI account registration is gated; no official account was created",
      };
      await writeSubmissionResult(applicationId, payload, "needs_attention");
      return HALTED("registration");
    }
    if (reg.status === "needs_attention") {
      const payload: UkSubmissionResult = {
        country: "UK",
        status: "needs_attention",
        checkpoint: "registration",
        staffReviewCode: "registration_ambiguous",
        reason: reg.reason,
      };
      await writeSubmissionResult(applicationId, payload, "needs_attention");
      return HALTED("registration");
    }
    if (reg.status !== "registered") {
      throw new RetryableRunnerError(`uk: account registration failed (${reg.reason})`);
    }
    account = await loadUkAccount(applicationId, applicantId);
    if (!account) {
      throw new RetryableRunnerError("uk: account registered but uk_accounts row not yet readable");
    }
  }
  if (account.row.application_id !== applicationId || !account.row.resume_url) {
    const payload: UkSubmissionResult = {
      country: "UK",
      status: "needs_attention",
      checkpoint: "registration",
      staffReviewCode: "resume_link_missing",
      reason: "The application-bound UKVI account has no usable resume link yet",
    };
    await writeSubmissionResult(applicationId, payload, "needs_attention");
    return HALTED("registration");
  }
  const result = await resumeUkApplication(
    {
      resumeUrl: account.row.resume_url,
      password: account.password,
      email: account.row.email,
      answers,
    },
    {
      headless: process.env.UK_PLAYWRIGHT_HEADLESS !== "false",
      runId,
      onStage,
    },
  );
  if (result.status === "failed") {
    throw new RetryableRunnerError(`uk failed at ${result.failedAt}`);
  }
  const mapped = mapUkResumeResult(result);
  await writeSubmissionResult(applicationId, mapped.payload, "needs_attention");
  return HALTED(mapped.reachedStep);
};

/* ---------------------------- France ---------------------------- */

export const runFranceHalt: RunOne = async (applicationId, jobId) => {
  const runId = jobId ?? applicationId;
  const { applicantId, profile, application } = await loadProfileAndApp(applicationId);
  const rawAnswers = await loadRawAnswers(applicationId);
  const answerMap = buildAnswerMap(rawAnswers);

  let answers;
  try {
    answers = normalizeFvAnswers({
      answers: answerMap,
      profile,
      application,
      fvOverrides: {
        depositCountry: requireAnswer(answerMap, "fv_deposit_country"),
        depositTown: requireAnswer(answerMap, "fv_deposit_town"),
        purpose: requireAnswer(answerMap, "fv_purpose"),
        authority: answerMap["fv_authority"] ?? undefined,
        destination: answerMap["fv_destination"] ?? undefined,
        occupationCode: answerMap["fv_occupation_code"] ?? undefined,
        businessSegment: answerMap["fv_business_segment"] ?? undefined,
      },
    });
  } catch (err) {
    if (err instanceof NormalizationError) {
      throw new NeedsHumanError(`france: ${err.message}`);
    }
    throw err;
  }

  const account = await loadFvAccount(applicantId);
  if (!account) {
    throw new NeedsHumanError("france: no fv_accounts row provisioned for applicant");
  }
  const result = await fillFranceVisasApplication(
    { credentials: { email: account.row.email, password: account.password }, answers },
    { headless: true, runId },
  );
  switch (result.status) {
    case "prefilled":
      return HALTED("prefilled");
    case "failed":
      throw new RetryableRunnerError(`france failed at ${result.failedStep}`);
    default:
      throw new Error(`unexpected france status: ${(result as { status: string }).status}`);
  }
};

/* ----------------------------- Taiwan ----------------------------- */

export interface PreparedTwEntryPermitApplication {
  applicantId: string;
  alias: string;
  answers: Record<string, string>;
  input: TwApplyInput;
  applyOptions: Pick<TwApplyOptions, "photoFilePath" | "supportingDocuments">;
  requiredDocumentCount: number;
  cleanupDocuments: () => Promise<void>;
}

export const TW_OFFICIAL_PORTAL_URL = "https://coa.immigration.gov.tw/coa-frontend/overseas-foreign-china";

/**
 * Taiwan Online Entry Permit (旅居海外大陸地區人民申請來臺觀光入境許可). VIZA does
 * not create Taiwan official accounts. Every run uses a deterministic,
 * application-scoped VIZA managed inbox alias for the official email OTP.
 * The optional official-login hook is only used if the NIA page actually
 * presents a username/password login page. See src/tw/AGENTS.md.
 *
 * Product policy (2026-11): the applicant submits on the official site. The
 * runner fills every field and file inside a keepAlive Browserbase session,
 * stops with the official final CAPTCHA empty, and opens a runner_job-owned
 * official applicant handoff (migration 0243). The applicant types the
 * CAPTCHA and clicks "確認資料" themselves; the official-handoff watcher
 * records the case number from the official success page. VIZA never solves
 * that CAPTCHA or clicks that button.
 */
export const runTwHalt: RunOne = async (applicationId, jobId, execution) => {
  const identity = requirePoolExecutionIdentity(execution, jobId, "taiwan runner");
  const { executionContext } = identity;
  const runId = identity.jobId;
  const officialTermsConsent = await loadTwOfficialTermsConsent(identity.jobId, applicationId);
  let prepared: PreparedTwEntryPermitApplication;
  try {
    prepared = await prepareTwEntryPermitApplication(applicationId, { currentJobId: identity.jobId });
  } catch (err) {
    if (err instanceof TwDuplicateRunError) throw new NeedsHumanError(err.message);
    if (err instanceof TwNormalizationError) throw new NeedsHumanError(`taiwan: ${err.message}`);
    throw err;
  }

  try {
  const { input, applyOptions } = prepared;

  let result;
  try {
    result = await fillTwEntryPermitApplication(
      input,
      {
        ...applyOptions,
        headless: true,
        runId,
        applicantHandoff: true,
        officialTermsConsent,
        executionContext,
        officialLoginProvider: createTwOfficialLoginProviderFromEnvironment(),
        officialLoginOtpProvider: createTwOfficialLoginOtpProviderFromEnvironment(),
      },
    );
  } catch (err) {
    if (err instanceof TwOfficialLoginConfigurationError) {
      throw new NeedsHumanError(err.message);
    }
    throw err;
  }

  if (result.status === "failed") {
    throw new RetryableRunnerError(`taiwan failed: ${result.error}`);
  }
  const handoff = result.applicantHandoff;
  if (!handoff) {
    // Filled but not handed over (session window too short or live view
    // unavailable). The session was already released; nothing was submitted.
    throw new RetryableRunnerError(
      `taiwan official page filled but the applicant handoff was unavailable (${result.handoffUnavailableReason ?? "unknown"})`,
    );
  }

  // The live-view URL is a bearer link: it goes only to the handoff row, never
  // into the applicant-visible result.
  let opened: Awaited<ReturnType<typeof openOfficialApplicantJobHandoff>> = null;
  try {
    executionContext.assertOwned();
    opened = await openOfficialApplicantJobHandoff(supabase, {
      jobId: identity.jobId,
      workerId: executionContext.workerId,
      applicationId,
      applicantId: input.applicantId,
      session: handoff,
      stoppedResult: {
        country: "GENERIC",
        targetCountry: "TW",
        provider: "taiwan_entry_permit_live",
        officialPortalUrl: TW_OFFICIAL_PORTAL_URL,
        handoffReadyAt: handoff.readyAt,
        stoppedAt: "official_final_captcha",
        pagesFilled: result.pagesFilled,
        capturedAt: result.capturedAt,
        repairRounds: result.repairRounds,
        fieldAudit: result.fieldAudit,
        runMetadata: result.runMetadata,
        officialTermsConsent,
      },
    });
  } finally {
    // Any failure to register the handoff must not leak the kept-alive session.
    if (!opened) await releaseBrowserbaseCloudSession(handoff.sessionId).catch(() => undefined);
  }
  if (!opened) {
    throw new RetryableRunnerError(
      "taiwan applicant handoff could not be opened; the runner lease was lost, another handoff is active, or the application changed",
    );
  }
  console.log(
    `[taiwan] handed official session to applicant job=${identity.jobId} expiresAt=${opened.expiresAt}`,
  );
  return HALTED("applicant_handoff");
  } finally {
    await prepared.cleanupDocuments();
  }
};

export async function prepareTwEntryPermitApplication(
  applicationId: string,
  options: {
    currentJobId?: string;
    /**
     * Local no-job dry run only (scripts/run-tw-pre-submit-e2e.ts): lets a
     * test re-fill an application that was already submitted, to exercise the
     * fill on the real site. Safe because that run never submits, never opens a
     * handoff, and writes nothing to the database. Active jobs and open
     * handoffs still block. The production runner never sets it.
     */
    localDryRunIgnoreEarlierSubmit?: boolean;
  } = {},
): Promise<PreparedTwEntryPermitApplication> {
  await assertTwPrepareIsAllowed(applicationId, options.currentJobId, options.localDryRunIgnoreEarlierSubmit === true);
  const { applicantId, profile } = await loadProfileAndApp(applicationId);
  const answerMap = buildAnswerMap(await loadRawAnswers(applicationId));
  const answers = normalizeTwAnswers({ answers: answerMap, profile });

  // Deterministic per application so retries reuse the same generated alias.
  // The current routable alias domain is viza.it.com unless overridden by env.
  const alias = twApplicationInboxAlias(applicationId);

  // Applicant-uploaded documents (photo + the "應檢附文件" supporting
  // documents) live in application_documents, keyed by requirement_key —
  // NOT in visa_application_answers, so they can't come through `answers`
  // (see the comment on this in src/tw/normalize.ts). Resolve them here.
  const documentLease = await resolveApplicationDocumentPaths(applicationId);
  const documentPaths = documentLease.paths;
  try {
  let requiredDocumentCount = 0;
  const requiredDocMissing = (key: string, condition: boolean): void => {
    if (condition) requiredDocumentCount += 1;
    if (condition && !documentPaths.get(key)) {
      throw new NeedsHumanError(`taiwan: required document "${key}" has not been uploaded yet`);
    }
  };
  // The "eligibility_supporting_document" requirement is split into 4
  // category-specific document_requirements rows
  // (eligibility_supporting_document_1..4, one per eligibility_category
  // value) so the Documents step only shows the applicant the ONE document
  // description relevant to their actual answer, instead of all 4 lumped
  // together. Resolve the correct key from the answered category here.
  const eligibilityDocKey = `eligibility_supporting_document_${answers.eligibility_category}`;
  requiredDocMissing("photo", true);
  requiredDocMissing("mainland_travel_document", true);
  requiredDocMissing(eligibilityDocKey, true);
  requiredDocMissing("hk_macau_id_scan", HK_MACAU_EMBASSY_OFFICE_VALUES.has(answers.embassy_office));
  requiredDocMissing("other_nationality_passport_scan", answers.has_other_nationality_passport === "yes");
  requiredDocMissing(
    "mainland_id_card_scan",
    answers.eligibility_category === "4" || answers.mainland_id_number_not_applicable !== "true",
  );

  return {
    applicantId,
    alias,
    answers,
    input: { applicantId, email: alias, answers },
    applyOptions: {
        photoFilePath: documentPaths.get("photo") ?? null,
        supportingDocuments: {
          mainlandTravelDocumentPath: documentPaths.get("mainland_travel_document"),
          eligibilityProofPath: documentPaths.get(eligibilityDocKey),
          hkMacauIdScanPath: documentPaths.get("hk_macau_id_scan"),
          otherNationalityPassportScanPath: documentPaths.get("other_nationality_passport_scan"),
          mainlandIdCardScanPath: documentPaths.get("mainland_id_card_scan"),
          otherSupportingDocumentPath: documentPaths.get("other_supporting_document"),
        },
    },
    requiredDocumentCount,
    cleanupDocuments: documentLease.cleanup,
  };
  } catch (error) {
    await documentLease.cleanup();
    throw error;
  }
}

export function twApplicationInboxAlias(applicationId: string): string {
  const domain = normalizeTwInboxDomain(
    process.env.TW_ENTRY_PERMIT_ALIAS_DOMAIN ??
    process.env.VIZA_MANAGED_INBOX_DOMAIN ??
    "viza.it.com",
  );
  const digest = createHash("sha256")
    .update(`tw-entry-permit:${applicationId}`)
    .digest("hex")
    .slice(0, 24);
  return `tw-${digest}@${domain}`;
}

function normalizeTwInboxDomain(domain: string): string {
  const normalized = domain.trim().toLowerCase();
  return normalized.startsWith("@") ? normalized.slice(1) : normalized;
}

async function assertTwPrepareIsAllowed(
  applicationId: string,
  currentJobId?: string,
  localDryRunIgnoreEarlierSubmit = false,
): Promise<void> {
  const { data, error } = await supabase
    .from("applications")
    .select("submission_result_status, submission_result")
    .eq("id", applicationId)
    .single();
  if (error) throw new Error(`taiwan duplicate-run guard lookup failed: ${error.message}`);
  const row = data as { submission_result_status?: string | null; submission_result?: Record<string, unknown> | null } | null;

  const { data: activeRunnerJobs, error: activeJobError } = await supabase
    .from("runner_job")
    .select("id")
    .eq("application_id", applicationId)
    .eq("country", "taiwan")
    .in("status", [...TW_ACTIVE_RUNNER_JOB_STATUSES]);
  if (activeJobError) throw new Error(`taiwan active-job guard lookup failed: ${activeJobError.message}`);

  const { data: activeHandoffs, error: activeHandoffError } = await supabase
    .from("takeover_session")
    .select("id")
    .eq("application_id", applicationId)
    .eq("handoff_kind", "official_applicant_final_submit")
    .in("status", ["queued", "claimed"])
    .gt("expires_at", new Date().toISOString());
  if (activeHandoffError) throw new Error(`taiwan active-handoff guard lookup failed: ${activeHandoffError.message}`);

  assertTwPrepareGuard({
    submissionResultStatus: row?.submission_result_status ?? null,
    submissionResult: localDryRunIgnoreEarlierSubmit ? null : row?.submission_result ?? null,
    activeRunnerJobs: ((activeRunnerJobs ?? []) as Array<{ id: string }>),
    activeHandoffs: ((activeHandoffs ?? []) as Array<{ id: string }>),
    ...(currentJobId ? { currentJobId } : {}),
  });
}

async function loadTwOfficialTermsConsent(
  jobId: string,
  applicationId: string,
): Promise<TwOfficialTermsConsentAudit> {
  const { data, error } = await supabase
    .from("runner_job")
    .select("metadata")
    .eq("id", jobId)
    .eq("application_id", applicationId)
    .eq("country", "taiwan")
    .single();
  if (error || !data) {
    throw new NeedsHumanError(
      `taiwan: official terms authorization lookup failed: ${error?.message ?? "job not found"}`,
    );
  }
  const metadata = (data as { metadata?: Record<string, unknown> | null }).metadata;
  const consent = parseTwOfficialTermsConsentAudit(metadata?.taiwanOfficialTermsConsent);
  if (!consent) {
    throw new NeedsHumanError(
      "taiwan: both official entry-prompt and terms-modal authorizations are required before formal submission",
    );
  }
  return consent;
}

/* --------------------------- Australia --------------------------- */

export const runAuHalt: RunOne = async (applicationId, jobId) => {
  const { applicantId } = await loadProfileAndApp(applicationId);
  const answers = await loadFieldAnswers(applicationId);

  const account = await loadAuAccount(applicantId);
  if (!account) {
    throw new NeedsHumanError("australia: no au_accounts row provisioned for applicant");
  }
  const totpSecret = account.totpSecret;
  const handles = await launchStealthBrowser({ headless: true, acceptDownloads: true });
  try {
    const result = await fillVisitor600Application({
      context: handles.context,
      credentials: {
        username: account.row.username,
        password: account.password,
        mfaCodeProvider: totpSecret ? async () => generateTotp(totpSecret) : undefined,
      },
      answers,
      resumeTrn: account.row.resume_trn ?? answers["au_resume_trn"] ?? null,
      options: {},
    });
    switch (result.outcome) {
      case "review_reached":
        return HALTED("review_reached");
      case "stopped_early":
        throw new RetryableRunnerError("australia stopped before review");
      case "failed":
        throw new RetryableRunnerError(`australia failed: ${JSON.stringify(result.error)}`);
      default:
        throw new Error(`unexpected au outcome: ${(result as { outcome: string }).outcome}`);
    }
  } finally {
    await handles.context.close();
    await handles.browser.close();
  }
};
