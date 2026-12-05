import * as fs from "node:fs/promises";
import * as path from "node:path";
import { artifact } from "../artifact.js";
import { getCountrySubmissionProvider } from "../country-submissions/index.js";
import {
  loadCanonicalAnswers,
  loadCountrySubmissionContext,
} from "../queue/answers.js";
import { NeedsHumanError, RetryableRunnerError, type DispatchOutcome } from "../queue/types.js";
import {
  RunnerJobOwnershipLostError,
  requirePoolExecutionIdentity,
  type RunnerExecutionContext,
} from "../queue/execution-context.js";
import { writeRunnerPoolSubmissionResult } from "../result-writer.js";
import {
  normalizeSgacLongTermPassPortalPayload,
  normalizeSgacPortalPayload,
  runSgacLongTermPassPortalSubmission,
  runSgacPortalSubmission,
  SgacPortalError,
  SgacPortalValidationError,
} from "../sgac/index.js";
import type { CountrySubmissionApplication, SubmissionPayload } from "../country-submissions/types.js";
import type { SgArrivalCardSubmissionResult } from "../submission-result.js";
import { ensureApplicationInboxAlias } from "../inbox/alias.js";
import { releaseBrowserbaseCloudSession } from "../browserbase-session.js";
import { openOfficialApplicantJobHandoff, type OfficialHandoffSession } from "../official-handoff/index.js";
import { supabase } from "../supabase.js";
import { hasAliasEmailForwardingConsent } from "../inbox/forwarding-consent.js";

async function persistFiles(
  jobId: string,
  prefix: "screenshots" | "pdfs",
  paths: string[],
  contentType: "image/png" | "application/pdf",
): Promise<string[]> {
  const stored: string[] = [];
  for (let index = 0; index < paths.length; index += 1) {
    const filePath = paths[index];
    try {
      const bytes = await fs.readFile(filePath);
      const extension = contentType === "image/png" ? "png" : "pdf";
      const safeBase = path.basename(filePath).replace(/[^a-zA-Z0-9._-]+/gu, "-");
      const ref = await artifact.put(
        jobId,
        `sgac/${prefix}/${String(index + 1).padStart(2, "0")}-${safeBase || `artifact.${extension}`}`,
        bytes,
        { contentType, upsert: true },
      );
      stored.push(ref.path);
    } catch (error) {
      const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
      console.warn(`[runner-pool] sgac/${prefix} artifact persistence failed: ${message}`);
    }
  }
  return stored;
}

function fullName(answers: Record<string, string>): string | null {
  const value = answers.full_name ?? [answers.given_names, answers.surname].filter(Boolean).join(" ");
  return value.trim() || null;
}

/**
 * ICA correspondence must use VIZA's application-scoped mailbox. The
 * applicant's personal address remains only the verified forwarding target.
 */
export function routeSgacEmailAnswers(
  answers: Record<string, string>,
  managedAlias: string,
): Record<string, string> {
  const alias = managedAlias.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/u.test(alias)) {
    throw new Error("SGAC managed inbox alias is invalid");
  }
  return {
    ...answers,
    email: alias,
    email_address: alias,
  };
}

function toSgacApplication(applicationId: string, answers: Record<string, string>): CountrySubmissionApplication {
  return {
    applicationId,
    countryCode: "SG",
    visaType: "SG_ARRIVAL_CARD",
    profile: {
      fullName: fullName(answers),
      dateOfBirth: answers.date_of_birth ?? null,
      gender: answers.sex ?? answers.gender ?? null,
      nationality: answers.nationality ?? null,
      passportNumber: answers.passport_number ?? null,
      passportExpiryDate: answers.passport_expiry_date ?? null,
      passportIssuingCountry: answers.passport_issuing_country ?? null,
      email: answers.email ?? answers.email_address ?? null,
      phone: answers.phone ?? answers.phone_number ?? null,
    },
    trip: {
      destinationCountry: "Singapore",
      arrivalDate: answers.arrival_date ?? null,
      departureDate: answers.departure_date ?? null,
      purpose: answers.purpose_of_travel ?? null,
      accommodationName: answers.accommodation_name ?? null,
      accommodationAddress: answers.accommodation_address ?? null,
    },
    // SGAC's provider preserves these exact values as countrySpecific fields.
    answers,
  };
}

/**
 * ICA serves Long-Term Pass holders on a distinct SG Arrival Card route. Keep
 * this payload deliberately independent of the foreign-visitor registry: that
 * registry requires travel, passport, and contact fields that the resident
 * route neither asks for nor accepts.
 */
function toSgacLongTermPassPayload(
  applicationId: string,
  answers: Record<string, string>,
  idempotencyKey: string,
): SubmissionPayload {
  return {
    payloadVersion: "sgac-long-term-pass-v1",
    countryCode: "SG",
    visaType: "SG_ARRIVAL_CARD",
    applicationId,
    dryRun: false,
    idempotencyKey,
    personal: {
      fullName: fullName(answers),
      dateOfBirth: answers.date_of_birth ?? null,
      email: answers.email ?? answers.email_address ?? null,
    },
    trip: {
      destinationCountry: "Singapore",
      arrivalDate: answers.arrival_date ?? null,
    },
    countrySpecific: { ...answers },
    metadata: {
      applicantType: "long_term_pass_holder",
    },
  };
}

export const SGAC_OFFICIAL_PORTAL_URL = "https://eservices.ica.gov.sg/sgarrivalcard/";

/**
 * Applicant-visible record of where the runner stopped. The Browserbase
 * live-view URL is a bearer link: it goes only to the handoff row, never here.
 */
export function sgacHandoffStoppedResult(input: {
  applicationId: string;
  handoff: Pick<OfficialHandoffSession, "readyAt">;
  portalUrl: string;
  screenshots: string[];
  logs: string[];
}): Record<string, unknown> {
  return {
    country: "SG",
    targetCountry: "SG",
    visaType: "SG_ARRIVAL_CARD",
    provider: "sg_arrival_card_live",
    applicationId: input.applicationId,
    officialPortalUrl: SGAC_OFFICIAL_PORTAL_URL,
    portalUrl: input.portalUrl,
    handoffReadyAt: input.handoff.readyAt,
    stoppedAt: "official_review",
    artifacts: { screenshots: input.screenshots, logs: input.logs },
  };
}

/**
 * Cloud runner_job adapter for ICA SG Arrival Card.
 *
 * Product policy (2026-11): the applicant submits on ICA themselves. For
 * foreign visitors the runner fills the form inside a keepAlive Browserbase
 * session, stops on ICA's Review page with the declaration unticked, and opens
 * a runner_job-owned official applicant handoff (migrations 0243/0244). The
 * applicant ticks the declaration and clicks Submit within 15 minutes; the
 * official-handoff watcher records the DE number. VIZA never clicks Submit and
 * never solves ICA's security verification.
 */
export async function runOne(
  applicationId: string,
  jobId?: string,
  executionContext?: RunnerExecutionContext,
): Promise<DispatchOutcome> {
  const identity = requirePoolExecutionIdentity(
    executionContext,
    jobId,
    "SG Arrival Card pool execution",
  );
  const poolExecutionContext = identity.executionContext;
  const [canonicalAnswers, context] = await Promise.all([
    loadCanonicalAnswers(applicationId),
    loadCountrySubmissionContext(applicationId),
  ]);
  if (!(await hasAliasEmailForwardingConsent(context.profile.id))) {
    throw new NeedsHumanError("sgac: VIZA email forwarding consent is required");
  }
  const managedInbox = await ensureApplicationInboxAlias(applicationId, context.profile.id);
  const answers = routeSgacEmailAnswers(canonicalAnswers, managedInbox.alias);
  const isLongTermPassHolder = answers.sgac_applicant_type?.trim().toLowerCase() === "long_term_pass_holder";
  const payload = isLongTermPassHolder
    ? toSgacLongTermPassPayload(applicationId, answers, `runner-job:${identity.jobId}`)
    : (() => {
      const provider = getCountrySubmissionProvider("singapore", "SG_ARRIVAL_CARD");
      if (!provider) throw new NeedsHumanError("SGAC provider is not registered");
      const sgacApplication = toSgacApplication(applicationId, answers);
      // The registry's SGAC requirements describe ICA's foreign-visitor form.
      const validation = provider.validate(sgacApplication);
      if (!validation.ok) {
        throw new NeedsHumanError(`sgac: missing required answers: ${validation.missingRequiredFields.join(", ")}`);
      }
      return provider.mapToSubmissionPayload(sgacApplication, {
        dryRun: false,
        idempotencyKey: `runner-job:${identity.jobId}`,
      });
    })();
  try {
    const portal = await (isLongTermPassHolder
      ? runSgacLongTermPassPortalSubmission(normalizeSgacLongTermPassPortalPayload(payload), {
          headless: process.env.SGAC_PLAYWRIGHT_HEADLESS !== "false",
          executionContext: poolExecutionContext,
        })
      : runSgacPortalSubmission(normalizeSgacPortalPayload(payload), {
          headless: process.env.SGAC_PLAYWRIGHT_HEADLESS !== "false",
          executionContext: poolExecutionContext,
          applicantHandoff: true,
        }));
    const handoff = isLongTermPassHolder ? undefined : portal.applicantHandoff;
    if (handoff) {
      let opened: Awaited<ReturnType<typeof openOfficialApplicantJobHandoff>> = null;
      try {
        const screenshots = await persistFiles(identity.jobId, "screenshots", portal.screenshots, "image/png");
        poolExecutionContext.assertOwned();
        opened = await openOfficialApplicantJobHandoff(supabase, {
          jobId: identity.jobId,
          workerId: poolExecutionContext.workerId,
          applicationId,
          applicantId: context.profile.id,
          session: handoff,
          stoppedResult: sgacHandoffStoppedResult({
            applicationId,
            handoff,
            portalUrl: portal.portalUrl,
            screenshots,
            logs: portal.logs,
          }),
        });
      } finally {
        // Any failure to register the handoff must not leak the kept-alive session.
        if (!opened) await releaseBrowserbaseCloudSession(handoff.sessionId).catch(() => undefined);
      }
      if (!opened) {
        throw new RetryableRunnerError(
          "sgac: applicant handoff could not be opened; the runner lease was lost, another handoff is active, or the application changed",
        );
      }
      console.log(`[sgac] handed ICA review to applicant job=${identity.jobId} expiresAt=${opened.expiresAt}`);
      return { outcome: "halted_before_pay", reachedStep: "applicant_handoff", artefacts: [] };
    }
    if (!isLongTermPassHolder && !portal.submitted) {
      // Filled to Review but not handed over (window too short or live view
      // unavailable). The session was already released; nothing was submitted.
      throw new RetryableRunnerError("sgac: ICA review reached but the applicant handoff was unavailable");
    }
    poolExecutionContext.assertOwned();
    const screenshots = await persistFiles(identity.jobId, "screenshots", portal.screenshots, "image/png");
    const pdfs = await persistFiles(identity.jobId, "pdfs", portal.pdfs, "application/pdf");
    const result: SgArrivalCardSubmissionResult = {
      country: "SG",
      visaType: "SG_ARRIVAL_CARD",
      status: portal.submitted ? "submitted" : "official_portal_error",
      mode: "live_assisted",
      provider: "sg_arrival_card_live",
      applicationId,
      submitted: portal.submitted,
      confirmationNumber: portal.confirmationNumber ?? null,
      referenceNumber: portal.referenceNumber ?? null,
      portalUrl: portal.portalUrl,
      portalResponseSummary: portal.portalResponseSummary,
      confirmationPdfStoragePath: pdfs[0] ?? null,
      artifacts: { screenshots, pdfs, logs: portal.logs, traces: [] },
      payloadSummary: {
        arrivalDate: payload.trip.arrivalDate ?? null,
        accommodationAddressProvided: Boolean(payload.countrySpecific.accommodation_address?.trim()),
      },
    };
    poolExecutionContext.assertOwned();
    const resultStatus = portal.submitted ? "submitted" : "failed";
    await writeRunnerPoolSubmissionResult(poolExecutionContext, result, resultStatus);
    if (!portal.submitted) {
      throw new NeedsHumanError("sgac: ICA runner stopped before official confirmation");
    }
    return { outcome: "submitted_pending_pay", reachedStep: "official_confirmation", artefacts: pdfs };
  } catch (error) {
    const isAbortError = error instanceof Error && error.name === "AbortError";
    if (error instanceof RunnerJobOwnershipLostError || isAbortError || poolExecutionContext.signal.aborted) {
      const abortReason = poolExecutionContext.signal.reason;
      throw abortReason instanceof Error ? abortReason : error;
    }
    if (error instanceof SgacPortalValidationError) {
      throw new NeedsHumanError(`sgac: ${error.message}`);
    }
    if (error instanceof SgacPortalError) {
      // A refused answer needs the applicant; portal/network trouble can be retried.
      if (!error.retryable) throw new NeedsHumanError(`sgac: ${error.message}`);
      throw new RetryableRunnerError(`sgac: ${error.message}`);
    }
    throw error;
  }
}
