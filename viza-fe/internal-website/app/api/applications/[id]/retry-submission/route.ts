import { NextRequest, NextResponse } from "next/server";
import type { ManualHandoffSubmissionResult } from "@/lib/submission-result";
import { sanitizeCustomerSubmissionResult } from "@/app/api/applications/customer-submission-result";
import { resolveMx } from "node:dns/promises";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getClientSessionFromRequest } from "@/lib/client-session";
import { clientSessionOwnsApplicant } from "@/lib/application-api-auth";
import { compareFaces } from "@/lib/face/match";
import {
  wakeCloudSubmissionWorker,
  wakeDs160SubmissionWorker,
  wakeUkSubmissionWorker,
  wakeFranceSubmissionWorker,
} from "@/lib/submission-worker-wake.server";
import { isRunnerCutoverPaused } from "@/lib/runner-cutover-pause.server";
import { ensureFlyMachineStarted } from "@/lib/fly-machine-wake.server";
import { documentVersion } from "@/lib/legal/document-versions";
import {
  enqueueRunnerJob,
  enqueueRunnerPoolJob,
  enqueueSgacRunnerRetry,
} from "@/lib/queue/enqueue";
import { loadApplicationCompleteness } from "@/lib/application-completeness";
import { hasSuccessfulArrivalCardSubmission } from "@/features/arrival-cards/application-lifecycle";
import {
  resolveRunnerPoolFlow,
  resolveSubmissionQueueWakeTarget,
  shouldUseSharedRunnerPool,
} from "@/lib/queue/flows";
import {
  evaluateSgacSubmissionWindow,
  validateSgacTravelDates,
} from "@/features/sgac/date-window";
import { koreaSeoulMidnightIso } from "@/features/kr-arrival-card/date-window";
import { decidePhEtravelLiveSchedule } from "@/features/ph-etravel/retry-schedule";
import { decideKoreaEArrivalCardLiveSchedule } from "@/features/kr-arrival-card/retry-schedule";
import {
  extractKoreaEArrivalAnswers,
  KOREA_E_ARRIVAL_RETRY_ANSWER_KEYS,
} from "@/features/kr-arrival-card/answer-loader";
import { isKoreaEArrivalCardLiveEnabled } from "@/features/kr-arrival-card/config";
import {
  KOREA_E_ARRIVAL_PREFLIGHT_ANSWER_KEYS,
  validateKoreaEArrivalPreflight,
} from "@/features/kr-arrival-card/preflight";
import {
  isDs160VisaType,
  isAutomatedOnlineApplication,
  isDigitalArrivalCardApplication,
  isFreshDs160SubmissionIntent,
  isFranceVisasVisaType,
  isIndonesiaEVisaApplication,
  isJapanVisitJapanWebApplication,
  isKoreaEArrivalCardApplication,
  isMalaysiaMdacApplication,
  isPhilippinesEtravelApplication,
  isSgArrivalCardApplication,
  isTaiwanEntryPermitApplication,
  isThailandTdacApplication,
  isUkStandardVisitorApplication,
  isUkPrefillSubmissionResult,
  isVietnamEVisaApplication,
  isVietnamPrearrivalApplication,
  parseSubmissionRetryIntent,
  queueProviderForApplication,
  queueStatusForApplication,
  visaTypesReferToSameApplication,
  type SubmissionMode,
  type SubmissionQueueStatus,
  type SubmissionRetryIntent,
  type TaiwanOfficialTermsConsentInput,
} from "@/lib/submission-queue";
import { franceAnswerProblemsMessage, validateFranceOfficialAnswers } from "@/lib/france-official-answers";
import {
  isQaDryRunPurpose,
  isSyntheticQaValue,
} from "@/lib/applications/qa-safety";
import { isExampleAnswerValue } from "@/lib/applications/example-answers";
import {
  evaluateSubmissionAccess,
} from "@/lib/payments/submission-access";

type ApplicationForRetry = {
  id: string;
  applicant_id: string;
  country: string | null;
  visa_type: string | null;
  arrival_date: string | null;
  departure_date: string | null;
  purpose: string | null;
  accommodation_name: string | null;
  accommodation_address: string | null;
  submission_result: Record<string, unknown> | null;
  submission_result_status: string | null;
};

type ProfileForRetry = {
  id: string;
  auth_user_id: string | null;
  full_name: string | null;
  date_of_birth: string | null;
  place_of_birth: string | null;
  gender: string | null;
  nationality: string | null;
  passport_number: string | null;
  passport_issue_date: string | null;
  passport_expiry_date: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  inbox_alias: string | null;
};

type RetrySubmissionRequest = {
  mode: SubmissionMode | null;
  intent: SubmissionRetryIntent;
  country: string | null;
  visaType: string | null;
  answerSnapshot: Record<string, string> | null;
  answerSnapshotError: string | null;
  taiwanOfficialTermsConsent: TaiwanOfficialTermsConsentInput | null;
};

type RetryQueueInsertResult = {
  error: string | null;
  jobId: string | null;
  queueStatus: SubmissionQueueStatus | null;
  mode: SubmissionMode | null;
  provider: string | null;
  reusedExisting: boolean;
  supersededCount: number;
};

function isWakeableDs160QueueStatus(status: SubmissionQueueStatus | null): boolean {
  return status === "ds160_prefill_pending" || status === "ds160_live_assisted_pending";
}

type SgacScheduleDecision =
  | { action: "submit"; arrivalDate: string; departureDate: string }
  | {
      action: "schedule";
      arrivalDate: string;
      departureDate: string;
      earliestSubmissionDate: string;
      daysUntilOpen: number;
      result: Record<string, unknown>;
    }
  | { action: "reject"; status: number; code: string; message: string };

type VietnamRequirement = {
  key: string;
  labelZh: string;
  labelEn: string;
  condition?: { key: string; equals: string };
};

type VietnamMissingField = {
  field: string;
  labelZh: string;
  labelEn: string;
};

type ApplicationAnswerForRetry = {
  field_name: string;
  value_text: string | null;
  value_json: unknown;
};

type JapanMissingField = {
  field: string;
  labelZh: string;
};

type VietnamDocumentValidationResult =
  | { ok: true; faceScore: number }
  | { ok: false; status: number; code: string; message: string; missingFields?: VietnamMissingField[] };

const APPLICATION_DOCUMENTS_BUCKET = "application-documents";
const VIETNAM_OFFICIAL_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
const VIETNAM_FACE_MATCH_MIN_SCORE = Number(process.env.VN_FACE_MATCH_MIN_SCORE || 0.7);
const VIETNAM_PASSPORT_DOCUMENT_TYPES = ["passport_copy", "passport_bio_page", "passport_scan", "passport"] as const;
const VIETNAM_PORTRAIT_DOCUMENT_TYPES = ["photo", "applicant_photo", "portrait_photo"] as const;
const DEFAULT_MANAGED_INBOX_DOMAIN = "viza.it.com";
const LEGACY_MANAGED_INBOX_DOMAINS = new Set(["haggstorm.com"]);
// Dynamic forms preserve official values, Chinese display values, English
// review companions, and legacy aliases in one snapshot. Mature arrival-card
// applications can legitimately exceed 200 keys even though the visible form
// is much shorter. Keep a bounded ceiling while allowing that synchronized
// representation to cross the final submission boundary intact.
const MAX_SUBMISSION_ANSWER_FIELDS = 500;
const MAX_SUBMISSION_ANSWER_VALUE_LENGTH = 20_000;
const MAX_SUBMISSION_ANSWER_TOTAL_LENGTH = 500_000;

function parseSubmissionAnswerSnapshot(value: unknown): {
  answerSnapshot: Record<string, string> | null;
  answerSnapshotError: string | null;
} {
  if (value === undefined) {
    return { answerSnapshot: null, answerSnapshotError: null };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {
      answerSnapshot: null,
      answerSnapshotError: "最终答案快照格式无效。",
    };
  }

  const entries = Object.entries(value);
  if (entries.length > MAX_SUBMISSION_ANSWER_FIELDS) {
    return {
      answerSnapshot: null,
      answerSnapshotError: "最终答案字段数量超出限制。",
    };
  }

  const answerSnapshot: Record<string, string> = {};
  let totalLength = 0;
  for (const [fieldName, fieldValue] of entries) {
    if (!fieldName.trim() || fieldName.length > 160 || typeof fieldValue !== "string") {
      return {
        answerSnapshot: null,
        answerSnapshotError: "最终答案包含无效字段。",
      };
    }
    if (fieldValue.length > MAX_SUBMISSION_ANSWER_VALUE_LENGTH) {
      return {
        answerSnapshot: null,
        answerSnapshotError: "最终答案中的单项内容过长。",
      };
    }
    totalLength += fieldName.length + fieldValue.length;
    if (totalLength > MAX_SUBMISSION_ANSWER_TOTAL_LENGTH) {
      return {
        answerSnapshot: null,
        answerSnapshotError: "最终答案数据量超出限制。",
      };
    }
    answerSnapshot[fieldName] = fieldValue;
  }

  return { answerSnapshot, answerSnapshotError: null };
}

function activeManagedInboxDomain(): string {
  const configured =
    process.env.INBOX_ALIAS_DOMAIN?.trim().toLowerCase().replace(/^@/u, "") || "";
  return configured && !LEGACY_MANAGED_INBOX_DOMAINS.has(configured)
    ? configured
    : DEFAULT_MANAGED_INBOX_DOMAIN;
}

function managedInboxDomain(alias: string | null): string {
  const aliasDomain = alias?.trim().toLowerCase().split("@").at(-1);
  if (aliasDomain && LEGACY_MANAGED_INBOX_DOMAINS.has(aliasDomain)) {
    return activeManagedInboxDomain();
  }
  return aliasDomain || activeManagedInboxDomain();
}

async function rotateLegacyManagedInboxAlias(
  admin: ReturnType<typeof createAdminClient>,
  applicantId: string,
  alias: string | null,
): Promise<string | null> {
  const normalized = alias?.trim().toLowerCase() ?? null;
  if (!normalized) return null;
  const atIndex = normalized.lastIndexOf("@");
  if (atIndex <= 0) return normalized;
  const localPart = normalized.slice(0, atIndex);
  const domain = normalized.slice(atIndex + 1);
  if (!LEGACY_MANAGED_INBOX_DOMAINS.has(domain)) return normalized;

  const replacement = `${localPart}@${managedInboxDomain(normalized)}`;
  const { data: rotated, error: rotateError } = await admin
    .from("applicant_profiles")
    .update({ inbox_alias: replacement })
    .eq("id", applicantId)
    .eq("inbox_alias", alias)
    .select("inbox_alias")
    .maybeSingle();
  if (rotateError) {
    throw new Error(`Managed inbox alias rotation failed: ${rotateError.message}`);
  }
  if (rotated?.inbox_alias) return rotated.inbox_alias;

  const { data: current, error: currentError } = await admin
    .from("applicant_profiles")
    .select("inbox_alias")
    .eq("id", applicantId)
    .maybeSingle();
  if (currentError) {
    throw new Error(`Managed inbox alias refresh failed: ${currentError.message}`);
  }
  return current?.inbox_alias?.trim().toLowerCase() ?? null;
}

async function getManagedInboxRouteBlocker(alias: string | null): Promise<string | null> {
  const domain = managedInboxDomain(alias);
  try {
    const records = await resolveMx(domain);
    const hasUsableMx = records.some(
      (record) => record.exchange.trim().length > 0 && record.exchange.trim() !== ".",
    );
    if (hasUsableMx) return null;
  } catch {
    // The user-facing result below deliberately avoids exposing DNS internals.
  }
  return (
    "vn_prearrival_otp_inbox_unroutable: The VIZA managed inbox cannot currently receive " +
    "the official email verification code. Your answers are saved. Restore the official-email " +
    "route before retrying."
  );
}

const VIETNAM_REQUIRED_FIELDS: VietnamRequirement[] = [
  { key: "surname", labelZh: "姓氏 / Surname", labelEn: "Surname" },
  { key: "given_name", labelZh: "名字 / Given names", labelEn: "Given names" },
  { key: "date_of_birth", labelZh: "出生日期", labelEn: "Date of birth" },
  { key: "sex", labelZh: "性别", labelEn: "Sex" },
  { key: "nationality", labelZh: "国籍", labelEn: "Nationality" },
  { key: "email_address", labelZh: "电子邮箱地址", labelEn: "Email address" },
  { key: "re_enter_email_address", labelZh: "确认电子邮箱地址", labelEn: "Re-enter email address" },
  { key: "religion", labelZh: "宗教信仰", labelEn: "Religion" },
  { key: "place_of_birth", labelZh: "出生地点", labelEn: "Place of birth" },
  { key: "has_multiple_nationalities", labelZh: "是否拥有其他国籍", labelEn: "Other nationalities declaration" },
  { key: "other_nationality", labelZh: "其他国籍", labelEn: "Other nationality", condition: { key: "has_multiple_nationalities", equals: "yes" } },
  { key: "has_violated_vietnam_laws", labelZh: "是否曾违反越南法律", labelEn: "Vietnam law violation declaration" },
  { key: "violation_of_vietnam_laws_details", labelZh: "违反越南法律详情", labelEn: "Vietnam law violation details", condition: { key: "has_violated_vietnam_laws", equals: "yes" } },
  { key: "visa_type_requested", labelZh: "申请签证类型", labelEn: "Type of visa requested" },
  { key: "visa_valid_from", labelZh: "签证生效日期", labelEn: "E-visa valid from" },
  { key: "visa_valid_to", labelZh: "签证有效期至", labelEn: "E-visa valid to" },
  { key: "passport_number", labelZh: "护照号码", labelEn: "Passport number" },
  { key: "passport_type", labelZh: "护照类型", labelEn: "Passport type" },
  { key: "passport_issue_date", labelZh: "护照签发日期", labelEn: "Passport issue date" },
  { key: "passport_expiry_date", labelZh: "护照到期日期", labelEn: "Passport expiry date" },
  { key: "permanent_residential_address", labelZh: "永久居住地址", labelEn: "Permanent residential address" },
  { key: "contact_address", labelZh: "联系地址", labelEn: "Contact address" },
  { key: "telephone_number", labelZh: "联系电话", labelEn: "Telephone number" },
  { key: "emergency_contact_full_name", labelZh: "紧急联系人姓名", labelEn: "Emergency contact full name" },
  { key: "emergency_contact_current_address", labelZh: "紧急联系人地址", labelEn: "Emergency contact address" },
  { key: "emergency_contact_telephone", labelZh: "紧急联系人电话", labelEn: "Emergency contact telephone" },
  { key: "emergency_contact_relationship", labelZh: "紧急联系人关系", labelEn: "Emergency contact relationship" },
  { key: "purpose_of_entry", labelZh: "旅行目的 / 入境目的", labelEn: "Purpose of entry" },
  { key: "intended_date_of_entry", labelZh: "计划入境日期", labelEn: "Intended date of entry" },
  { key: "intended_length_of_stay", labelZh: "预计停留时间", labelEn: "Intended length of stay" },
  { key: "accommodation_name", labelZh: "住宿名称", labelEn: "Accommodation name" },
  { key: "residential_address_in_vietnam", labelZh: "越南境内住宿地址", labelEn: "Residential address in Viet Nam" },
  { key: "intended_province_city", labelZh: "越南拟停留省/市", labelEn: "Province/city" },
  { key: "intended_ward_commune", labelZh: "越南拟停留坊/社", labelEn: "Ward/commune" },
  { key: "intended_border_gate_of_entry", labelZh: "预计入境口岸", labelEn: "Intended border gate of entry" },
  { key: "intended_border_gate_of_exit", labelZh: "预计出境口岸", labelEn: "Intended border gate of exit" },
  { key: "declaration_temporary_residence", labelZh: "临时居住申报承诺", labelEn: "Temporary residence declaration" },
  { key: "visited_vietnam_in_last_year", labelZh: "过去一年是否到访越南", labelEn: "Previous Viet Nam visit declaration" },
  { key: "visited_vietnam_purpose_detail", labelZh: "上次到访越南详情", labelEn: "Previous Viet Nam visit details", condition: { key: "visited_vietnam_in_last_year", equals: "yes" } },
  { key: "has_relatives_in_vietnam", labelZh: "是否有亲属在越南", labelEn: "Relatives in Viet Nam declaration" },
  { key: "relative_full_name_in_vn", labelZh: "在越亲属姓名", labelEn: "Relative full name", condition: { key: "has_relatives_in_vietnam", equals: "yes" } },
  { key: "relative_date_of_birth", labelZh: "在越亲属出生日期", labelEn: "Relative date of birth", condition: { key: "has_relatives_in_vietnam", equals: "yes" } },
  { key: "relative_nationality", labelZh: "在越亲属国籍", labelEn: "Relative nationality", condition: { key: "has_relatives_in_vietnam", equals: "yes" } },
  { key: "relative_relationship", labelZh: "与在越亲属关系", labelEn: "Relative relationship", condition: { key: "has_relatives_in_vietnam", equals: "yes" } },
  { key: "relative_address_in_vn", labelZh: "在越亲属地址", labelEn: "Relative address", condition: { key: "has_relatives_in_vietnam", equals: "yes" } },
  { key: "final_declaration", labelZh: "最终声明确认", labelEn: "Final declaration" },
];

async function readRetrySubmissionRequest(request: Request): Promise<RetrySubmissionRequest> {
  try {
    const body = (await request.json()) as {
      mode?: unknown;
      intent?: unknown;
      country?: unknown;
      visaType?: unknown;
      answerSnapshot?: unknown;
      taiwanOfficialTermsConsent?: unknown;
    };
    const parsedAnswerSnapshot = parseSubmissionAnswerSnapshot(body.answerSnapshot);
    const rawTaiwanConsent =
      body.taiwanOfficialTermsConsent &&
      typeof body.taiwanOfficialTermsConsent === "object" &&
      !Array.isArray(body.taiwanOfficialTermsConsent)
        ? body.taiwanOfficialTermsConsent as Record<string, unknown>
        : null;
    return {
      mode: body.mode === "live_assisted" || body.mode === "dry_run" ? body.mode : null,
      intent: parseSubmissionRetryIntent(body.intent),
      country: typeof body.country === "string" && body.country.trim() ? body.country : null,
      visaType: typeof body.visaType === "string" && body.visaType.trim() ? body.visaType : null,
      ...parsedAnswerSnapshot,
      taiwanOfficialTermsConsent: rawTaiwanConsent
        ? {
            entryPromptAccepted: rawTaiwanConsent.entryPromptAccepted === true,
            termsModalAccepted: rawTaiwanConsent.termsModalAccepted === true,
          }
        : null,
    };
  } catch {
    return {
      mode: null,
      intent: "retry",
      country: null,
      visaType: null,
      answerSnapshot: null,
      answerSnapshotError: "无法读取最终答案快照。",
      taiwanOfficialTermsConsent: null,
    };
  }
}

async function persistSubmissionAnswerSnapshot(input: {
  admin: ReturnType<typeof createAdminClient>;
  applicationId: string;
  answerSnapshot: Record<string, string>;
  now: string;
}): Promise<string | null> {
  const rows = Object.entries(input.answerSnapshot).map(([fieldName, value]) => ({
    application_id: input.applicationId,
    field_name: fieldName,
    value_text: value,
    value_json: null,
    source: "user_form",
    source_profile_updated_at: null,
    source_metadata: null,
    updated_at: input.now,
  }));
  if (rows.length === 0) return null;

  const { error } = await input.admin
    .from("visa_application_answers")
    .upsert(rows, { onConflict: "application_id,field_name" });
  return error?.message ?? null;
}

function envEnabled(...keys: string[]): boolean {
  return keys.some((key) => process.env[key] === "true" || process.env[key] === "1");
}

function envModeLive(...keys: string[]): boolean {
  return keys.some((key) => process.env[key] === "live_assisted");
}

function isFranceCountry(country: string | null): boolean {
  const normalized = (country ?? "").trim().toLowerCase();
  return normalized === "france" || normalized === "fr" || normalized === "法国";
}

function normalizeComparable(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase().replace(/[\s/-]+/g, "_");
}

function runnerPoolAvailableAt(
  scheduledFor: string | null,
  country: string | null,
): string | undefined {
  if (!scheduledFor || !/^\d{4}-\d{2}-\d{2}$/u.test(scheduledFor)) return undefined;
  const normalized = normalizeComparable(country);
  if (normalized === "south_korea" || normalized === "korea" || normalized === "kr") {
    return koreaSeoulMidnightIso(scheduledFor);
  }
  const offset =
    normalized === "vietnam" || normalized === "vn" ||
    normalized === "thailand" || normalized === "th"
      ? "+07:00"
      : "+08:00";
  return new Date(`${scheduledFor}T00:00:00${offset}`).toISOString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasCompletedOfficialSubmission(application: ApplicationForRetry): boolean {
  if (isTaiwanEntryPermitApplication(application.country, application.visa_type)) {
    const result = application.submission_result;
    return Boolean(
      isRecord(result) &&
      result.country === "TW" &&
      result.status === "submitted" &&
      isRecord(result.officialReceipt) &&
      typeof result.officialReceipt.caseNumber === "string" &&
      result.officialReceipt.caseNumber.trim(),
    );
  }
  if (isVietnamPrearrivalApplication(application.country, application.visa_type)) {
    const result = application.submission_result;
    if (!isRecord(result) || result.submitted !== true) return false;
    const artifacts = isRecord(result.artifacts) ? result.artifacts : null;
    return Boolean(
      artifacts &&
      Array.isArray(artifacts.qrCodes) &&
      artifacts.qrCodes.some((value) => typeof value === "string" && value.trim().length > 0),
    );
  }
  if (isKoreaEArrivalCardApplication(application.country, application.visa_type)) {
    return hasSuccessfulArrivalCardSubmission({
      country: application.country,
      visaType: application.visa_type,
      submissionResult: application.submission_result,
    });
  }
  const normalizedStatus = normalizeComparable(application.submission_result_status);
  if (["completed", "complete", "submitted", "success", "done"].includes(normalizedStatus)) return true;
  const result = application.submission_result;
  return isRecord(result) && result.submitted === true;
}

function requestedValueMatchesApplication(
  requested: string | null,
  actual: string | null,
): boolean {
  if (!requested) return true;
  return normalizeComparable(requested) === normalizeComparable(actual);
}

async function validateDs160ConsularPost(
  admin: ReturnType<typeof createAdminClient>,
  applicationId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data, error } = await admin
    .from("visa_application_answers")
    .select("value_text, value_json")
    .eq("application_id", applicationId)
    .eq("field_name", "consular_post")
    .maybeSingle();

  if (error) return { ok: false, error: error.message };
  const value = (answerValueToText(data ?? {}) ?? "").trim().toUpperCase();
  if (!["BEJ", "GUZ", "SHG", "SNY", "WUH"].includes(value)) {
    return {
      ok: false,
      error:
        "请选择您计划提交 DS-160 的美国使领馆（北京、广州、上海、沈阳或武汉），然后再提交申请。",
    };
  }
  return { ok: true };
}

function isFranceLiveRetryApplication(country: string | null, visaType: string | null): boolean {
  return isFranceCountry(country) && isFranceVisasVisaType(visaType);
}

function isUkLiveRetryApplication(country: string | null, visaType: string | null): boolean {
  return isUkStandardVisitorApplication(country, visaType);
}

function liveRetryEnabledForApplication(country: string | null, visaType: string | null): boolean {
  if (isJapanVisitJapanWebApplication(country, visaType)) {
    return (
      envEnabled(
        "JP_VISIT_JAPAN_WEB_LIVE_SUBMISSION_ENABLED",
        "NEXT_PUBLIC_JP_VISIT_JAPAN_WEB_LIVE_SUBMISSION_ENABLED",
      ) &&
      envEnabled(
        "JP_VISIT_JAPAN_WEB_COMPLIANCE_APPROVED",
        "NEXT_PUBLIC_JP_VISIT_JAPAN_WEB_COMPLIANCE_APPROVED",
      )
    );
  }
  if (isVietnamPrearrivalApplication(country, visaType)) {
    return (
      process.env.VN_PREARRIVAL_LIVE_SUBMISSION_ENABLED !== "false" &&
      process.env.NEXT_PUBLIC_VN_PREARRIVAL_LIVE_SUBMISSION_ENABLED !== "false"
    );
  }
  if (isVietnamEVisaApplication(country, visaType)) {
    return (
      envEnabled("VN_LIVE_SUBMISSION_ENABLED", "NEXT_PUBLIC_VN_LIVE_SUBMISSION_ENABLED") &&
      envModeLive("VN_SUBMISSION_MODE", "NEXT_PUBLIC_VN_SUBMISSION_MODE")
    );
  }
  if (isFranceLiveRetryApplication(country, visaType)) {
    return (
      envEnabled("FRANCE_LIVE_SUBMISSION_ENABLED", "NEXT_PUBLIC_FRANCE_LIVE_SUBMISSION_ENABLED") &&
      envModeLive("FRANCE_SUBMISSION_MODE", "NEXT_PUBLIC_FRANCE_SUBMISSION_MODE")
    );
  }
  if (isUkLiveRetryApplication(country, visaType)) {
    return process.env.NEXT_PUBLIC_UK_LIVE_SUBMISSION_ENABLED !== "false";
  }
  if (isDs160VisaType(visaType)) {
    return (
      envEnabled(
        "DS160_LIVE_SUBMISSION_ENABLED",
        "DS160_LIVE_ASSISTED_ENABLED",
        "NEXT_PUBLIC_DS160_LIVE_ASSISTED_ENABLED",
      ) &&
      envModeLive("DS160_SUBMISSION_MODE", "NEXT_PUBLIC_DS160_SUBMISSION_MODE")
    );
  }
  if (isSgArrivalCardApplication(country, visaType)) {
    return process.env.SGAC_LIVE_SUBMISSION_ENABLED !== "false" &&
      process.env.NEXT_PUBLIC_SGAC_LIVE_SUBMISSION_ENABLED !== "false";
  }
  if (isMalaysiaMdacApplication(country, visaType)) {
    return process.env.MDAC_LIVE_SUBMISSION_ENABLED !== "false" &&
      process.env.NEXT_PUBLIC_MDAC_LIVE_SUBMISSION_ENABLED !== "false";
  }
  if (isThailandTdacApplication(country, visaType)) {
    return process.env.TDAC_LIVE_SUBMISSION_ENABLED !== "false" &&
      process.env.NEXT_PUBLIC_TDAC_LIVE_SUBMISSION_ENABLED !== "false";
  }
  if (isPhilippinesEtravelApplication(country, visaType)) {
    return process.env.PH_ETRAVEL_LIVE_SUBMISSION_ENABLED !== "false" &&
      process.env.NEXT_PUBLIC_PH_ETRAVEL_LIVE_SUBMISSION_ENABLED !== "false";
  }
  if (isKoreaEArrivalCardApplication(country, visaType)) {
    return isKoreaEArrivalCardLiveEnabled({
      serverFlag: process.env.KR_E_ARRIVAL_CARD_LIVE_SUBMISSION_ENABLED,
      clientFlag: process.env.NEXT_PUBLIC_KR_E_ARRIVAL_CARD_LIVE_SUBMISSION_ENABLED,
    });
  }
  if (isTaiwanEntryPermitApplication(country, visaType)) {
    return process.env.TW_ENTRY_PERMIT_LIVE_SUBMISSION_ENABLED === "true";
  }
  if (isIndonesiaEVisaApplication(country, visaType)) {
    return process.env.INDONESIA_LIVE_SUBMISSION_ENABLED !== "false" &&
      process.env.NEXT_PUBLIC_INDONESIA_LIVE_SUBMISSION_ENABLED !== "false";
  }
  return false;
}

function manualHandoffResult(
  application: Pick<ApplicationForRetry, "country" | "visa_type">,
  now: string,
): ManualHandoffSubmissionResult {
  return {
    country: "MANUAL",
    status: "handed_to_team",
    handedAt: now,
    destinationCountry: application.country ?? null,
    visaType: application.visa_type ?? null,
  };
}

async function ensureApplicationAuthorisationConsent(input: {
  admin: ReturnType<typeof createAdminClient>;
  applicationId: string;
  applicantId: string;
  userId: string | null;
  request: NextRequest;
}): Promise<{ error: string | null }> {
  const docVersion = documentVersion("application_authorisation");
  const { data: existing, error: lookupError } = await input.admin
    .from("consent_event")
    .select("id")
    .eq("application_id", input.applicationId)
    .eq("doc_kind", "application_authorisation")
    .eq("doc_version", docVersion)
    .limit(1)
    .maybeSingle();
  if (lookupError) return { error: lookupError.message };
  if (existing) return { error: null };

  const forwardedFor = input.request.headers.get("x-forwarded-for")
    ?.split(",")[0]
    ?.trim();
  const { error: insertError } = await input.admin
    .from("consent_event")
    .insert({
      user_id: input.userId,
      applicant_id: input.applicantId,
      application_id: input.applicationId,
      email: null,
      doc_kind: "application_authorisation",
      doc_version: docVersion,
      ip:
        input.request.headers.get("cf-connecting-ip") ??
        forwardedFor ??
        input.request.headers.get("x-real-ip") ??
        null,
      ua: input.request.headers.get("user-agent"),
    });
  return { error: insertError?.message ?? null };
}

async function getActiveTaiwanRunnerJob(
  admin: ReturnType<typeof createAdminClient>,
  applicationId: string,
): Promise<{ id: string; status: string } | null> {
  const { data, error } = await admin
    .from("runner_job")
    .select("id, status")
    .eq("application_id", applicationId)
    .eq("country", "taiwan")
    .in("status", ["queued", "running", "needs_human", "paused"])
    .order("enqueued_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`taiwan active-job guard: ${error.message}`);
  return data as { id: string; status: string } | null;
}

async function insertTaiwanRunnerJob(input: {
  applicationId: string;
  now: string;
  consent: TaiwanOfficialTermsConsentInput;
}): Promise<RetryQueueInsertResult> {
  const result = await enqueueRunnerJob(input.applicationId, "taiwan", {
    correlationId: `tw-entry-permit:${input.applicationId}:${input.now}`,
    maxAttempts: 1,
    metadata: {
      source: "retry-submission",
      visaType: "TW_ENTRY_PERMIT",
      mode: "live_assisted",
      queuedStage: "queued_for_tw_entry_permit_submit",
      taiwanOfficialTermsConsent: {
        version: "tw_official_terms_v1",
        entryPromptAccepted: input.consent.entryPromptAccepted,
        termsModalAccepted: input.consent.termsModalAccepted,
        recordedAt: input.now,
        source: "viza_final_confirmation",
      },
    },
  });
  return {
    error: null,
    jobId: result.id,
    queueStatus: "tw_live_assisted_pending",
    mode: "live_assisted",
    provider: "taiwan_overseas_cn_entry_permit_live",
    reusedExisting: !result.created,
    supersededCount: 0,
  };
}

function isMissingVietnamLiveSchemaError(error: { message?: string; code?: string }): boolean {
  const message = (error.message ?? "").toLowerCase();
  return (
    error.code === "PGRST204" ||
    message.includes("could not find the") ||
    message.includes("schema cache") ||
    message.includes("does not exist") ||
    message.includes("submission_queue.current_stage") ||
    message.includes("submission_queue.heartbeat_at") ||
    message.includes("submission_queue.vn_result_payload") ||
    message.includes("submission_queue.official_portal_url") ||
    message.includes("submission_queue.official_trace_url") ||
    message.includes("submission_queue.error_code") ||
    message.includes("submission_queue.error_message") ||
    message.includes("vietnam_live_manual_actions")
  );
}

function isMissingFranceLiveSchemaError(error: { message?: string; code?: string }): boolean {
  const message = (error.message ?? "").toLowerCase();
  return (
    error.code === "PGRST204" ||
    message.includes("could not find the") ||
    message.includes("schema cache") ||
    message.includes("does not exist") ||
    message.includes("submission_queue.mode") ||
    message.includes("submission_queue.provider") ||
    message.includes("submission_queue.manual_action_status") ||
    message.includes("submission_queue.review_diff_status") ||
    message.includes("submission_queue.official_application_reference_encrypted") ||
    message.includes("submission_manual_actions") ||
    message.includes("fv_accounts")
  );
}

async function getVietnamLiveSchemaBlocker(
  admin: ReturnType<typeof createAdminClient>,
): Promise<string | null> {
  const { error: queueError } = await admin
    .from("submission_queue")
    .select(
      "id,current_stage,heartbeat_at,vn_result_payload,official_portal_url,official_trace_url,error_code,error_message",
    )
    .limit(1);

  if (queueError) {
    if (isMissingVietnamLiveSchemaError(queueError)) {
      return "Vietnam live assisted is not ready: database migration 0096_vietnam_live_assisted_controls.sql has not been applied to submission_queue.";
    }
    return queueError.message;
  }

  const { error: manualActionError } = await admin
    .from("vietnam_live_manual_actions")
    .select("id")
    .limit(1);

  if (manualActionError) {
    if (isMissingVietnamLiveSchemaError(manualActionError)) {
      return "Vietnam live assisted is not ready: vietnam_live_manual_actions is missing. Apply migration 0096_vietnam_live_assisted_controls.sql before starting live assisted.";
    }
    return manualActionError.message;
  }

  return null;
}

async function getFranceLiveSchemaBlocker(
  admin: ReturnType<typeof createAdminClient>,
): Promise<string | null> {
  const { error: queueError } = await admin
    .from("submission_queue")
    .select(
      "id,mode,provider,manual_action_status,review_diff_status,official_application_reference_encrypted",
    )
    .limit(1);

  if (queueError) {
    if (isMissingFranceLiveSchemaError(queueError)) {
      return "France live assisted is not ready: submission_queue live columns are missing. Apply the targeted France live schema before starting live assisted.";
    }
    return queueError.message;
  }

  const { error: accountError } = await admin
    .from("fv_accounts")
    .select("id")
    .limit(1);

  if (accountError) {
    if (isMissingFranceLiveSchemaError(accountError)) {
      return "France live assisted is not ready: fv_accounts is missing. Apply the targeted France live schema before starting live assisted.";
    }
    return accountError.message;
  }

  const { error: manualActionError } = await admin
    .from("submission_manual_actions")
    .select("id")
    .limit(1);

  if (manualActionError) {
    if (isMissingFranceLiveSchemaError(manualActionError)) {
      return "France live assisted is not ready: submission_manual_actions is missing. Apply the targeted manual action bridge schema before starting live assisted.";
    }
    return manualActionError.message;
  }

  return null;
}

function firstText(values: Array<string | null | undefined>): string | null {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

function answerValueToText(row: { value_text?: unknown; value_json?: unknown }): string | null {
  if (typeof row.value_text === "string" && row.value_text.trim()) return row.value_text.trim();
  const value = row.value_json;
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

function validateJapanLiveAnswers(input: {
  rows: ApplicationAnswerForRetry[];
  application: ApplicationForRetry;
  profile: ProfileForRetry;
}): JapanMissingField[] {
  const answers = new Map(
    input.rows.map((row) => [row.field_name, answerValueToText(row)]),
  );
  const valueFor = (field: string, fallbacks: Array<string | null> = []): string =>
    firstText([answers.get(field) ?? null, ...fallbacks]) ?? "";
  const requirements = [
    {
      field: "residence_country",
      labelZh: "居住国家/地区",
      value: valueFor("residence_country", [input.profile.nationality]),
      minimum: 2,
    },
    {
      field: "accommodation_name",
      labelZh: "日本住宿设施名称",
      value: valueFor("accommodation_name", [input.application.accommodation_name]),
      minimum: 2,
    },
    {
      field: "accommodation_prefecture",
      labelZh: "日本住宿所在都道府县",
      value: valueFor("accommodation_prefecture"),
      minimum: 2,
    },
    {
      field: "accommodation_city",
      labelZh: "日本住宿所在市区町村",
      value: valueFor("accommodation_city"),
      minimum: 2,
    },
    {
      field: "accommodation_address",
      labelZh: "日本住宿完整地址",
      value: valueFor("accommodation_address", [input.application.accommodation_address]),
      minimum: 3,
    },
  ] as const;

  return requirements
    .filter((requirement) => requirement.value.trim().length < requirement.minimum)
    .map(({ field, labelZh }) => ({ field, labelZh }));
}

function setAnswerIfMissing(
  answers: Record<string, string>,
  key: string,
  values: Array<string | null | undefined>,
): void {
  if (answers[key]?.trim()) return;
  const value = firstText(values);
  if (value) answers[key] = value;
}

function splitProfileName(fullName: string | null | undefined): {
  givenNames: string | null;
  surname: string | null;
} {
  const parts = fullName?.trim().split(/\s+/).filter(Boolean) ?? [];
  if (parts.length === 0) return { givenNames: null, surname: null };
  if (parts.length === 1) return { givenNames: null, surname: parts[0] ?? null };
  return {
    givenNames: parts.slice(0, -1).join(" "),
    surname: parts.at(-1) ?? null,
  };
}

function dayDiffInclusive(start: string | null | undefined, end: string | null | undefined): string | null {
  if (!start || !end) return null;
  const startTime = Date.parse(start);
  const endTime = Date.parse(end);
  if (Number.isNaN(startTime) || Number.isNaN(endTime) || endTime < startTime) return null;
  return String(Math.max(1, Math.round((endTime - startTime) / 86_400_000) + 1));
}

function normalizeRequirementValue(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase().replace(/[\s_-]+/g, "_");
}

function parseVietnamAnswerDate(value: string | null | undefined): Date | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;

  const isoDate = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? new Date(`${trimmed}T00:00:00Z`) : null;
  if (isoDate && !Number.isNaN(isoDate.getTime())) return isoDate;

  const ddMmYyyy = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (ddMmYyyy) {
    const day = Number(ddMmYyyy[1]);
    const month = Number(ddMmYyyy[2]);
    const year = Number(ddMmYyyy[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    ) {
      return date;
    }
  }

  return null;
}

function addUtcDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

function collectVietnamAnswerValidationIssues(answers: Record<string, string>): VietnamMissingField[] {
  const issues: VietnamMissingField[] = [];
  const visaValidFrom = parseVietnamAnswerDate(answers.visa_valid_from);
  const visaValidTo = parseVietnamAnswerDate(answers.visa_valid_to);
  const passportExpiry = parseVietnamAnswerDate(answers.passport_expiry_date);

  if (visaValidFrom) {
    const today = new Date();
    const todayUtc = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
    if (visaValidFrom < todayUtc) {
      issues.push({
        field: "visa_valid_from",
        labelZh: "签证生效日期不能早于今天",
        labelEn: "E-visa valid from cannot be earlier than today",
      });
    }
  }

  if (visaValidFrom && visaValidTo && visaValidTo <= visaValidFrom) {
    issues.push({
      field: "visa_valid_to",
      labelZh: "签证结束日期必须至少晚于生效日期 1 天",
      labelEn: "E-visa valid to must be at least 1 day after valid from",
    });
  }

  if (visaValidFrom && passportExpiry && passportExpiry < addUtcDays(visaValidFrom, 30)) {
    issues.push({
      field: "passport_expiry_date",
      labelZh: "护照到期日必须至少晚于签证生效日 30 天",
      labelEn: "Passport expiry must be at least 30 days after the e-Visa start date",
    });
  }

  return issues;
}

function applyVietnamRetryAliases(
  answers: Record<string, string>,
  profile: ProfileForRetry,
  application: ApplicationForRetry,
): Record<string, string> {
  const profileName = splitProfileName(profile.full_name);
  const arrivalDate = firstText([
    answers.intended_date_of_entry,
    application.arrival_date,
    answers.intended_arrival_date,
    answers.arrival_date,
    answers.planned_arrival_date,
    answers.trip_start_date,
  ]);
  const departureDate = firstText([
    answers.visa_valid_to,
    application.departure_date,
    answers.intended_departure_date,
    answers.departure_date,
    answers.planned_departure_date,
    answers.trip_end_date,
  ]);
  const purpose = firstText([
    answers.purpose_of_entry,
    application.purpose,
    answers.purpose_of_journey,
    answers.main_purpose_of_journey,
    answers.purpose_of_stay,
    answers.purpose_of_visit,
    answers.visit_purpose,
    answers.main_purpose_of_visit,
    answers.purpose_of_trip,
  ]);
  const accommodationName = firstText([
    answers.accommodation_name,
    application.accommodation_name,
    answers.hotel_name,
    answers.hotel_or_accommodation_name,
    answers.host_name,
    answers.business_company_name,
    answers.residential_address_in_vietnam,
  ]);
  const accommodationAddress = firstText([
    answers.residential_address_in_vietnam,
    application.accommodation_address,
    answers.accommodation_address_line_1,
    answers.accommodation_address,
    answers.hotel_address,
    answers.host_address,
  ]);
  const email = firstText([answers.email_address, profile.email, answers.email, answers.contact_email]);
  const phone = firstText([answers.telephone_number, profile.phone, answers.phone, answers.phone_number, answers.mobile_phone]);
  const address = firstText([
    answers.permanent_residential_address,
    profile.address,
    answers.home_address_line_1,
    answers.residential_address_line_1,
    answers.contact_address,
  ]);

  setAnswerIfMissing(answers, "surname", [answers.family_name, answers.last_name, profileName.surname]);
  setAnswerIfMissing(answers, "given_name", [answers.given_names, answers.givenNames, answers.first_name, profileName.givenNames]);
  setAnswerIfMissing(answers, "date_of_birth", [profile.date_of_birth, answers.dob, answers.birth_date]);
  setAnswerIfMissing(answers, "sex", [answers.gender, profile.gender]);
  setAnswerIfMissing(answers, "nationality", [answers.nationality_country, answers.current_nationality, profile.nationality]);
  setAnswerIfMissing(answers, "email_address", [email]);
  setAnswerIfMissing(answers, "re_enter_email_address", [answers.email_address, email]);
  setAnswerIfMissing(answers, "place_of_birth", [profile.place_of_birth, answers.city_of_birth, answers.birth_city]);
  setAnswerIfMissing(answers, "purpose_of_entry", [purpose]);
  setAnswerIfMissing(answers, "visa_valid_from", [answers.intended_date_of_entry, arrivalDate]);
  setAnswerIfMissing(answers, "visa_valid_to", [departureDate]);
  setAnswerIfMissing(answers, "passport_number", [profile.passport_number, answers.travel_document_number]);
  setAnswerIfMissing(answers, "passport_type", [answers.passport_document_type, answers.travel_document_type]);
  setAnswerIfMissing(answers, "passport_issue_date", [profile.passport_issue_date, answers.passport_issuance_date, answers.date_of_issue]);
  setAnswerIfMissing(answers, "passport_expiry_date", [profile.passport_expiry_date, answers.passport_expiration_date, answers.valid_until]);
  setAnswerIfMissing(answers, "permanent_residential_address", [address]);
  setAnswerIfMissing(answers, "contact_address", [answers.mailing_address, address]);
  setAnswerIfMissing(answers, "telephone_number", [phone]);
  setAnswerIfMissing(answers, "intended_date_of_entry", [arrivalDate]);
  setAnswerIfMissing(answers, "intended_length_of_stay", [
    answers.intended_length_of_stay_value,
    dayDiffInclusive(arrivalDate, departureDate),
  ]);
  setAnswerIfMissing(answers, "residential_address_in_vietnam", [accommodationAddress]);
  setAnswerIfMissing(answers, "accommodation_name", [accommodationName]);

  return answers;
}

async function validateVietnamRetryAnswers(input: {
  admin: ReturnType<typeof createAdminClient>;
  applicationId: string;
  profile: ProfileForRetry;
  application: ApplicationForRetry;
}): Promise<VietnamMissingField[] | { error: string }> {
  const { data, error } = await input.admin
    .from("visa_application_answers")
    .select("field_name, value_text, value_json")
    .eq("application_id", input.applicationId);

  if (error) return { error: error.message };

  const answers: Record<string, string> = {};
  for (const row of (data ?? []) as Array<{ field_name?: unknown; value_text?: unknown; value_json?: unknown }>) {
    if (typeof row.field_name !== "string") continue;
    const value = answerValueToText(row);
    if (value) answers[row.field_name] = value;
  }

  applyVietnamRetryAliases(answers, input.profile, input.application);

  const missing = VIETNAM_REQUIRED_FIELDS
    .filter((field) => {
      if (!field.condition) return true;
      return normalizeRequirementValue(answers[field.condition.key]) === normalizeRequirementValue(field.condition.equals);
    })
    .filter((field) => !answers[field.key]?.trim())
    .map((field) => ({
      field: field.key,
      labelZh: field.labelZh,
      labelEn: field.labelEn,
    }));
  return [...missing, ...collectVietnamAnswerValidationIssues(answers)];
}

function vietnamValidationMessage(mode: SubmissionMode, missing: VietnamMissingField[]): string {
  const prefix = mode === "live_assisted" ? "Live-assisted validation failed" : "Dry-run validation failed";
  const labels = missing.slice(0, 12).map((field) => field.labelZh).join(", ");
  const suffix = missing.length > 12 ? `, +${missing.length - 12} more` : "";
  return `${prefix}: missing ${labels}${suffix}. 请先返回表单补全这些越南 e-Visa 必填信息。`;
}

function vietnamImageValidationMessage(message: string): string {
  return `${message} 请先返回材料上传区重新上传越南 e-Visa 所需的证件照和护照资料页。`;
}

async function loadLatestDocumentByType(
  admin: ReturnType<typeof createAdminClient>,
  applicationId: string,
  documentTypes: readonly string[],
): Promise<{ storagePath: string; documentType: string } | null> {
  const { data, error } = await admin
    .from("application_documents")
    .select("storage_path, document_type")
    .eq("application_id", applicationId)
    .in("document_type", [...documentTypes])
    .order("updated_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();

  if (error || !data?.storage_path || typeof data.storage_path !== "string") return null;
  return {
    storagePath: data.storage_path,
    documentType: typeof data.document_type === "string" ? data.document_type : documentTypes[0] ?? "document",
  };
}

async function downloadVietnamDocumentBuffer(
  admin: ReturnType<typeof createAdminClient>,
  storagePath: string,
): Promise<{ buffer: Buffer; size: number; contentType: string | null } | { error: string }> {
  const { data: blob, error } = await admin.storage.from(APPLICATION_DOCUMENTS_BUCKET).download(storagePath);
  if (error || !blob) return { error: error?.message || "Document download failed" };
  return {
    buffer: Buffer.from(await blob.arrayBuffer()),
    size: blob.size,
    contentType: blob.type || null,
  };
}

function vietnamFaceMatchThreshold(): number {
  return Number.isFinite(VIETNAM_FACE_MATCH_MIN_SCORE) && VIETNAM_FACE_MATCH_MIN_SCORE > 0
    ? Math.min(1, VIETNAM_FACE_MATCH_MIN_SCORE)
    : 0.7;
}

async function validateVietnamDocumentsAndFaceMatch(input: {
  admin: ReturnType<typeof createAdminClient>;
  application: ApplicationForRetry;
}): Promise<VietnamDocumentValidationResult> {
  const passport = await loadLatestDocumentByType(
    input.admin,
    input.application.id,
    VIETNAM_PASSPORT_DOCUMENT_TYPES,
  );
  const portrait = await loadLatestDocumentByType(
    input.admin,
    input.application.id,
    VIETNAM_PORTRAIT_DOCUMENT_TYPES,
  );

  const missingFields: VietnamMissingField[] = [];
  if (!passport) {
    missingFields.push({
      field: "passport_copy",
      labelZh: "护照资料页图片",
      labelEn: "Passport data page image",
    });
  }
  if (!portrait) {
    missingFields.push({
      field: "photo",
      labelZh: "本人证件照片",
      labelEn: "Portrait photo",
    });
  }
  if (missingFields.length > 0) {
    return {
      ok: false,
      status: 422,
      code: "vietnam_documents_missing",
      message: vietnamValidationMessage("live_assisted", missingFields),
      missingFields,
    };
  }

  const passportDocument = passport;
  const portraitDocument = portrait;
  if (!passportDocument || !portraitDocument) {
    return {
      ok: false,
      status: 422,
      code: "vietnam_documents_missing",
      message: vietnamValidationMessage("live_assisted", missingFields),
      missingFields,
    };
  }

  const passportDownload = await downloadVietnamDocumentBuffer(input.admin, passportDocument.storagePath);
  if ("error" in passportDownload) {
    return {
      ok: false,
      status: 422,
      code: "vietnam_passport_image_unavailable",
      message: vietnamImageValidationMessage(`护照资料页图片无法读取：${passportDownload.error}`),
    };
  }
  const portraitDownload = await downloadVietnamDocumentBuffer(input.admin, portraitDocument.storagePath);
  if ("error" in portraitDownload) {
    return {
      ok: false,
      status: 422,
      code: "vietnam_portrait_image_unavailable",
      message: vietnamImageValidationMessage(`本人证件照片无法读取：${portraitDownload.error}`),
    };
  }

  if (passportDownload.size > VIETNAM_OFFICIAL_IMAGE_MAX_BYTES || portraitDownload.size > VIETNAM_OFFICIAL_IMAGE_MAX_BYTES) {
    return {
      ok: false,
      status: 422,
      code: "vietnam_image_too_large",
      message: vietnamImageValidationMessage("越南 e-Visa 官网要求证件照和护照资料页图片都小于 2MB。"),
    };
  }

  let faceResult: Awaited<ReturnType<typeof compareFaces>>;
  try {
    faceResult = await compareFaces(passportDownload.buffer, portraitDownload.buffer);
  } catch (error) {
    return {
      ok: false,
      status: 503,
      code: "vietnam_face_match_unavailable",
      message:
        error instanceof Error
          ? `证件照与护照页人脸匹配暂时不可用：${error.message}`
          : "证件照与护照页人脸匹配暂时不可用。",
    };
  }

  const threshold = vietnamFaceMatchThreshold();
  await input.admin.from("face_match_audit").insert({
    applicant_id: input.application.applicant_id,
    application_id: input.application.id,
    provider: faceResult.provider,
    score: faceResult.score.toFixed(4),
    threshold: threshold.toFixed(4),
    decision: faceResult.score >= threshold ? "auto_approve" : "reject",
    passport_storage_path: passportDocument.storagePath,
    applicant_storage_path: portraitDocument.storagePath,
  }).then(() => undefined);

  if (faceResult.score < threshold) {
    return {
      ok: false,
      status: 422,
      code: "vietnam_face_match_failed",
      message: vietnamImageValidationMessage(
        `证件照与护照资料页人脸相似度为 ${(faceResult.score * 100).toFixed(1)}%，低于 ${(threshold * 100).toFixed(0)}% 的最低要求。`,
      ),
    };
  }

  return { ok: true, faceScore: faceResult.score };
}

async function insertRetryQueueRow(
  admin: ReturnType<typeof createAdminClient>,
  input: {
    applicationId: string;
    queueStatus: SubmissionQueueStatus;
    mode: SubmissionMode;
    provider: string | null;
    now: string;
    currentStage?: string | null;
  },
): Promise<RetryQueueInsertResult> {
  const { data, error } = await admin.rpc("enqueue_submission_retry", {
    p_application_id: input.applicationId,
    p_status: input.queueStatus,
    p_mode: input.mode,
    p_provider: input.provider,
    p_current_stage: input.currentStage ?? null,
    p_now: input.now,
  });
  if (error) {
    return {
      error: error.message,
      jobId: null,
      queueStatus: null,
      mode: null,
      provider: null,
      reusedExisting: false,
      supersededCount: 0,
    };
  }

  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
  const jobId = typeof row?.queue_id === "string" ? row.queue_id : null;
  const queueStatus = typeof row?.queue_status === "string"
    ? row.queue_status as SubmissionQueueStatus
    : null;
  const queueMode = row?.queue_mode === "dry_run" || row?.queue_mode === "live_assisted"
    ? row.queue_mode
    : null;
  if (!jobId || !queueStatus) {
    return {
      error: "Submission retry queue RPC returned no job.",
      jobId: null,
      queueStatus: null,
      mode: null,
      provider: null,
      reusedExisting: false,
      supersededCount: 0,
    };
  }

  return {
    error: null,
    jobId,
    queueStatus,
    mode: queueMode,
    provider: typeof row?.queue_provider === "string" ? row.queue_provider : null,
    reusedExisting: row?.reused_existing === true,
    supersededCount:
      typeof row?.superseded_count === "number"
        ? row.superseded_count
        : Number(row?.superseded_count ?? 0),
  };
}

async function readSgacDateAnswers(
  admin: ReturnType<typeof createAdminClient>,
  applicationId: string,
  application: ApplicationForRetry,
): Promise<{
  arrivalDate: string | null;
  departureDate: string | null;
  transportType: string | null;
  error: string | null;
}> {
  const { data, error } = await admin
    .from("visa_application_answers")
    .select("field_name, value_text, value_json")
    .eq("application_id", applicationId)
    .in("field_name", [
      "arrival_date",
      "flight_arrival_date",
      "intended_arrival_date",
      "planned_arrival_date",
      "voyage_arrival_date",
      "departure_date",
      "flight_departure_date",
      "intended_departure_date",
      "planned_departure_date",
      "voyage_departure_date",
      "transport_type",
    ]);

  if (error) {
    return {
      arrivalDate: null,
      departureDate: null,
      transportType: null,
      error: error.message,
    };
  }

  const answers: Record<string, string> = {};
  for (const row of (data ?? []) as Array<{ field_name?: unknown; value_text?: unknown; value_json?: unknown }>) {
    if (typeof row.field_name !== "string") continue;
    const value = answerValueToText(row);
    if (value) answers[row.field_name] = value;
  }

  const transportType = firstText([answers.transport_type])?.toUpperCase() ?? null;
  const usesVoyageDates = transportType === "SEA";

  return {
    arrivalDate: firstText([
      usesVoyageDates ? answers.voyage_arrival_date : answers.flight_arrival_date,
      answers.arrival_date,
      answers.intended_arrival_date,
      answers.planned_arrival_date,
      application.arrival_date,
    ]),
    departureDate: firstText([
      usesVoyageDates ? answers.voyage_departure_date : answers.flight_departure_date,
      answers.departure_date,
      answers.intended_departure_date,
      answers.planned_departure_date,
      application.departure_date,
    ]),
    transportType,
    error: null,
  };
}

async function readKoreaEArrivalAnswers(
  admin: ReturnType<typeof createAdminClient>,
  applicationId: string,
  application: ApplicationForRetry,
): Promise<{
  arrivalDate: string | null;
  departureDate: string | null;
  arrivalMode: string | null;
  stayAddressProvided: boolean;
  error: string | null;
}> {
  const { data, error } = await admin
    .from("visa_application_answers")
    .select("field_name, value_text, value_json")
    .eq("application_id", applicationId)
    .in("field_name", [...KOREA_E_ARRIVAL_RETRY_ANSWER_KEYS]);

  if (error) {
    return {
      arrivalDate: null,
      departureDate: null,
      arrivalMode: null,
      stayAddressProvided: false,
      error: error.message,
    };
  }

  const snapshot = extractKoreaEArrivalAnswers(
    (data ?? []) as Array<{ field_name?: unknown; value_text?: unknown; value_json?: unknown }>,
    {
      arrival_date: application.arrival_date,
      departure_date: application.departure_date,
      accommodation_address: application.accommodation_address,
    },
  );
  return { ...snapshot, error: null };
}

async function readKoreaEArrivalPreflight(
  admin: ReturnType<typeof createAdminClient>,
  applicationId: string,
): Promise<ReturnType<typeof validateKoreaEArrivalPreflight> | { ok: false; code: "load_failed"; message: string }> {
  const { data, error } = await admin
    .from("visa_application_answers")
    .select("field_name, value_text, value_json")
    .eq("application_id", applicationId)
    .in("field_name", [...KOREA_E_ARRIVAL_PREFLIGHT_ANSWER_KEYS]);
  if (error) return { ok: false, code: "load_failed", message: error.message };

  const answers: Record<string, string> = {};
  for (const row of (data ?? []) as Array<{ field_name?: unknown; value_text?: unknown; value_json?: unknown }>) {
    if (typeof row.field_name !== "string") continue;
    const value = answerValueToText(row);
    if (value) answers[row.field_name] = value;
  }
  return validateKoreaEArrivalPreflight(answers);
}

async function decideSgacLiveSchedule(input: {
  admin: ReturnType<typeof createAdminClient>;
  applicationId: string;
  application: ApplicationForRetry;
  now: string;
}): Promise<SgacScheduleDecision> {
  const dates = await readSgacDateAnswers(input.admin, input.applicationId, input.application);
  if (dates.error) {
    return { action: "reject", status: 500, code: "sgac_date_load_failed", message: dates.error };
  }

  const travelDates = validateSgacTravelDates(dates.arrivalDate, dates.departureDate);
  if (!travelDates.ok) {
    return {
      action: "reject",
      status: 422,
      code: `sgac_${travelDates.code}`,
      message: travelDates.message,
    };
  }

  const window = evaluateSgacSubmissionWindow(travelDates.arrivalDate, new Date(input.now));
  if (window.status === "invalid") {
    return {
      action: "reject",
      status: 422,
      code: "sgac_invalid_arrival_date",
      message: "SGAC arrival date must use YYYY-MM-DD.",
    };
  }
  if (window.status === "past") {
    return {
      action: "reject",
      status: 422,
      code: "sgac_arrival_date_past",
      message: "SGAC arrival date is already in the past. Please update the travel dates before submitting.",
    };
  }
  if (window.status === "scheduled") {
    const result = {
      country: "SG",
      visaType: "SG_ARRIVAL_CARD",
      status: "scheduled",
      mode: "live_assisted",
      provider: "sg_arrival_card_live",
      applicationId: input.applicationId,
      submitted: false,
      confirmationNumber: null,
      referenceNumber: null,
      portalUrl: "https://eservices.ica.gov.sg/sgarrivalcard/fvipa",
      portalResponseSummary:
        `ICA accepts SG Arrival Card submissions within three days including arrival day. This application is scheduled for ${window.earliestSubmissionDate}.`,
      scheduledFor: window.earliestSubmissionDate,
      arrivalDate: travelDates.arrivalDate,
      departureDate: travelDates.departureDate,
      artifacts: { screenshots: [], pdfs: [], logs: [], traces: [] },
      payloadSummary: {
        arrivalDate: travelDates.arrivalDate,
        purposeOfTravel: null,
        modeOfTravel: null,
        transportNumber: null,
        accommodationAddressProvided: false,
      },
    };
    return {
      action: "schedule",
      arrivalDate: travelDates.arrivalDate,
      departureDate: travelDates.departureDate,
      earliestSubmissionDate: window.earliestSubmissionDate,
      daysUntilOpen: window.daysUntilOpen,
      result,
    };
  }

  return {
    action: "submit",
    arrivalDate: travelDates.arrivalDate,
    departureDate: travelDates.departureDate,
  };
}

async function decideMdacLiveSchedule(input: {
  admin: ReturnType<typeof createAdminClient>;
  applicationId: string;
  application: ApplicationForRetry;
  now: string;
}): Promise<SgacScheduleDecision> {
  const dates = await readSgacDateAnswers(input.admin, input.applicationId, input.application);
  if (dates.error) {
    return { action: "reject", status: 500, code: "mdac_date_load_failed", message: dates.error };
  }

  const travelDates = validateSgacTravelDates(dates.arrivalDate, dates.departureDate);
  if (!travelDates.ok) {
    return {
      action: "reject",
      status: 422,
      code: `mdac_${travelDates.code}`,
      message: travelDates.message.replaceAll("SGAC", "MDAC"),
    };
  }

  const window = evaluateSgacSubmissionWindow(travelDates.arrivalDate, new Date(input.now));
  if (window.status === "invalid") {
    return {
      action: "reject",
      status: 422,
      code: "mdac_invalid_arrival_date",
      message: "MDAC 抵达日期必须使用 YYYY-MM-DD 格式。",
    };
  }
  if (window.status === "past") {
    return {
      action: "reject",
      status: 422,
      code: "mdac_arrival_date_past",
      message: "MDAC 抵达日期不能早于今天。请更新旅行日期后再提交。",
    };
  }
  if (window.status === "scheduled") {
    const result = {
      country: "MY",
      visaType: "MY_MDAC_ARRIVAL_CARD",
      status: "scheduled",
      mode: "live_assisted",
      provider: "malaysia_mdac_live",
      applicationId: input.applicationId,
      submitted: false,
      confirmationNumber: null,
      referenceNumber: null,
      portalUrl: "https://imigresen-online.imi.gov.my/mdac/main",
      portalResponseSummary:
        `MDAC 只允许在抵达前三天内提交。此申请已排队，将在 ${window.earliestSubmissionDate} 自动提交。`,
      scheduledFor: window.earliestSubmissionDate,
      arrivalDate: travelDates.arrivalDate,
      departureDate: travelDates.departureDate,
      artifacts: { screenshots: [], pdfs: [], logs: [], traces: [] },
      payloadSummary: {
        arrivalDate: travelDates.arrivalDate,
        departureDate: travelDates.departureDate,
        modeOfTravel: null,
        transportNumber: null,
        accommodationAddressProvided: false,
      },
    };
    return {
      action: "schedule",
      arrivalDate: travelDates.arrivalDate,
      departureDate: travelDates.departureDate,
      earliestSubmissionDate: window.earliestSubmissionDate,
      daysUntilOpen: window.daysUntilOpen,
      result,
    };
  }

  return {
    action: "submit",
    arrivalDate: travelDates.arrivalDate,
    departureDate: travelDates.departureDate,
  };
}

async function decideTdacLiveSchedule(input: {
  admin: ReturnType<typeof createAdminClient>;
  applicationId: string;
  application: ApplicationForRetry;
  now: string;
}): Promise<SgacScheduleDecision> {
  const dates = await readSgacDateAnswers(input.admin, input.applicationId, input.application);
  if (dates.error) {
    return { action: "reject", status: 500, code: "tdac_date_load_failed", message: dates.error };
  }

  const travelDates = validateSgacTravelDates(dates.arrivalDate, dates.departureDate);
  if (!travelDates.ok) {
    return {
      action: "reject",
      status: 422,
      code: `tdac_${travelDates.code}`,
      message: travelDates.message.replaceAll("SGAC", "TDAC"),
    };
  }

  const window = evaluateSgacSubmissionWindow(travelDates.arrivalDate, new Date(input.now));
  if (window.status === "invalid") {
    return {
      action: "reject",
      status: 422,
      code: "tdac_invalid_arrival_date",
      message: "TDAC 抵达日期必须使用 YYYY-MM-DD 格式。",
    };
  }
  if (window.status === "past") {
    return {
      action: "reject",
      status: 422,
      code: "tdac_arrival_date_past",
      message: "TDAC 抵达日期不能早于今天。请更新旅行日期后再提交。",
    };
  }
  if (window.status === "scheduled") {
    const result = {
      country: "TH",
      visaType: "TH_TDAC_ARRIVAL_CARD",
      status: "scheduled",
      mode: "live_assisted",
      provider: "thailand_tdac_live",
      applicationId: input.applicationId,
      submitted: false,
      confirmationNumber: null,
      referenceNumber: null,
      portalUrl: "https://tdac.immigration.go.th",
      portalResponseSummary:
        `TDAC 只允许在抵达前三天内提交。此申请已排队，将在 ${window.earliestSubmissionDate} 自动提交。`,
      scheduledFor: window.earliestSubmissionDate,
      arrivalDate: travelDates.arrivalDate,
      departureDate: travelDates.departureDate,
      artifacts: { screenshots: [], pdfs: [], logs: [], traces: [] },
      payloadSummary: {
        arrivalDate: travelDates.arrivalDate,
        departureDate: travelDates.departureDate,
        modeOfTravel: null,
        transportNumber: null,
        accommodationAddressProvided: false,
      },
    };
    return {
      action: "schedule",
      arrivalDate: travelDates.arrivalDate,
      departureDate: travelDates.departureDate,
      earliestSubmissionDate: window.earliestSubmissionDate,
      daysUntilOpen: window.daysUntilOpen,
      result,
    };
  }

  return {
    action: "submit",
    arrivalDate: travelDates.arrivalDate,
    departureDate: travelDates.departureDate,
  };
}

/** Live providers where the applicant submits on the official site themselves. */
const OFFICIAL_APPLICANT_HANDOFF_PROVIDERS: ReadonlySet<string> = new Set([
  "indonesia_b1_evoa_live",
  "indonesia_c1_live",
  "vietnam_evisa_live",
]);

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id: applicationId } = await context.params;
  if (!applicationId) {
    return NextResponse.json({ error: "Missing application id" }, { status: 400 });
  }

  const legacySession = await getClientSessionFromRequest(request);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const authUserId = user?.id ?? null;
  if (!legacySession && !authUserId) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: application, error: applicationError } = await admin
    .from("applications")
    .select("id, applicant_id, country, visa_type, arrival_date, departure_date, purpose, accommodation_name, accommodation_address, submission_result, submission_result_status")
    .eq("id", applicationId)
    .maybeSingle();

  if (applicationError) {
    return NextResponse.json({ error: applicationError.message }, { status: 500 });
  }
  const ownedApplication = application as ApplicationForRetry | null;
  if (!ownedApplication) {
    return NextResponse.json({ error: "Application not found" }, { status: 404 });
  }

  // Load the target application's owner first, then let either independently
  // valid login session prove ownership. Selecting a profile from whichever
  // credential happened to be checked first caused mixed legacy/Supabase
  // sessions to reject an application that the same page had just loaded.
  const { data: profile, error: profileError } = await admin
    .from("applicant_profiles")
    .select("id, auth_user_id, full_name, date_of_birth, place_of_birth, gender, nationality, passport_number, passport_issue_date, passport_expiry_date, email, phone, address, inbox_alias")
    .eq("id", ownedApplication.applicant_id)
    .maybeSingle();

  if (profileError) {
    return NextResponse.json({ error: profileError.message }, { status: 500 });
  }
  if (!profile) {
    return NextResponse.json({ error: "Applicant profile not found" }, { status: 404 });
  }

  const ownedProfile = profile as ProfileForRetry;
  const legacyOwnsApplication = Boolean(
    legacySession && clientSessionOwnsApplicant(ownedProfile, legacySession),
  );
  const supabaseOwnsApplication = Boolean(
    authUserId && ownedProfile.auth_user_id === authUserId,
  );
  if (!legacyOwnsApplication && !supabaseOwnsApplication) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  /* The login that proved ownership acts for the applicant. Preferring the
     legacy session whenever one existed broke a browser that still carried a
     legacy cookie for another account: the payer check then saw the wrong
     user and every submit answered 503. */
  const actingAuthUserId = supabaseOwnsApplication
    ? authUserId
    : legacySession?.authUserId ?? ownedProfile.auth_user_id;

  const now = new Date().toISOString();
  const requestedSubmission = await readRetrySubmissionRequest(request);
  if (requestedSubmission.answerSnapshotError) {
    return NextResponse.json(
      {
        error: requestedSubmission.answerSnapshotError,
        code: "invalid_submission_answer_snapshot",
      },
      { status: 400 },
    );
  }
  const requestedMode = requestedSubmission.mode;
  if (!requestedMode) {
    return NextResponse.json(
      { error: "Submission retry mode is required. Choose dry_run or live_assisted." },
      { status: 400 },
    );
  }
  // This marker is reserved for the isolated production smoke application.
  // Never allow a client retry button to upgrade its synthetic answers into a
  // live CEAC task, even if an older failure card requests live_assisted.
  const mode: SubmissionMode =
    isQaDryRunPurpose(ownedApplication.purpose)
      ? "dry_run"
      : requestedMode;

  /* No automation for this product, or its automation is switched off: hand
     it to the VIZA team.

     A dry run used to be the only outcome for a product without automation,
     and it showed real applicants a "Dry-run submission complete" card with a
     mock confirmation number; a product whose live automation was switched off
     on the server answered 400 or 403 and left the applicant stuck. A dry run
     is now reserved for the isolated QA smoke application. Everyone else's
     application goes to a consultant, who files it on the official site and
     records the outcome from the admin work queue. */
  const handOffToTeam = async (): Promise<Response> => {
    if (isJapanVisitJapanWebApplication(ownedApplication.country, ownedApplication.visa_type)) {
      return NextResponse.json(
        { error: "Visit Japan Web submission is paused for a compliance review.", code: "jp_vjw_paused" },
        { status: 403 },
      );
    }
    const consent = await ensureApplicationAuthorisationConsent({
      admin,
      applicationId,
      applicantId: ownedProfile.id,
      userId: actingAuthUserId ?? ownedProfile.auth_user_id,
      request,
    });
    if (consent.error) {
      return NextResponse.json(
        { error: "Unable to record the final application authorisation.", code: "application_authorisation_record_failed" },
        { status: 500 },
      );
    }
    const handoff = manualHandoffResult(ownedApplication, now);
    const { error: handoffError } = await admin
      .from("applications")
      .update({
        status: "staff_action_required",
        submitted_at: now,
        submission_result_status: "processing",
        submission_result: handoff,
        confirmation_number: null,
        submission_result_updated_at: now,
        updated_at: now,
      })
      .eq("id", applicationId);
    if (handoffError) {
      return NextResponse.json({ error: handoffError.message }, { status: 500 });
    }
    const { error: workItemError } = await admin.from("admin_work_items").upsert(
      {
        application_id: applicationId,
        applicant_id: ownedProfile.id,
        source_type: "application",
        source_id: applicationId,
        dedupe_key: `manual-submission:${applicationId}`,
        kind: "manual_submission",
        title: `File ${ownedApplication.visa_type ?? "visa"} for ${ownedApplication.country ?? "destination"} on the official site`,
        description: "The applicant submitted a complete application for a product without automated submission. Check the answers and documents, file it on the official site, then record the reference or outcome.",
        status: "open",
        priority: "p1",
        owning_team: "operations",
        metadata_redacted: { country: ownedApplication.country, visaType: ownedApplication.visa_type, handedAt: now },
      },
      { onConflict: "dedupe_key" },
    );
    if (workItemError) {
      console.error("[retry-submission] manual hand-off work item not created", {
        applicationId: applicationId.slice(0, 8),
        reason: workItemError.message,
      });
    }
    return NextResponse.json({
      ok: true,
      applicationId,
      jobId: null,
      queueStatus: null,
      mode: "manual",
      provider: "viza_team",
      manual: true,
      scheduled: false,
      scheduledFor: null,
      result: handoff,
      submissionResultStatus: "processing",
      workerTriggered: false,
    });
  };

  if (
    !isQaDryRunPurpose(ownedApplication.purpose) &&
    isAutomatedOnlineApplication(ownedApplication.country, ownedApplication.visa_type) &&
    liveRetryEnabledForApplication(ownedApplication.country, ownedApplication.visa_type) &&
    mode !== "live_assisted"
  ) {
    return NextResponse.json(
      {
        error: "当前页面版本已过期。请刷新页面后重新点击提交；日本入境申报和肯尼亚 eTA 只能创建真实官网提交任务。",
        code: "official_live_mode_required",
      },
      { status: 409 },
    );
  }

  if (!requestedValueMatchesApplication(requestedSubmission.country, ownedApplication.country)) {
    return NextResponse.json(
      { error: "Requested country does not match the application country." },
      { status: 400 },
    );
  }
  if (!visaTypesReferToSameApplication(requestedSubmission.visaType, ownedApplication.visa_type)) {
    return NextResponse.json(
      { error: "Requested visa type does not match the application visa type." },
      { status: 400 },
    );
  }

  if (
    isJapanVisitJapanWebApplication(ownedApplication.country, ownedApplication.visa_type) &&
    requestedSubmission.answerSnapshot
  ) {
    const unsafeSnapshotField = Object.entries(requestedSubmission.answerSnapshot).find(
      ([, value]) => isSyntheticQaValue(value) || isExampleAnswerValue(value),
    );
    if (unsafeSnapshotField) {
      return NextResponse.json(
        {
          error: `Application contains synthetic QA data in ${unsafeSnapshotField[0]}. Clear it and enter the applicant's real information before submission.`,
          code: "synthetic_submission_answer",
        },
        { status: 409 },
      );
    }
    const persistError = await persistSubmissionAnswerSnapshot({
      admin,
      applicationId,
      answerSnapshot: requestedSubmission.answerSnapshot,
      now,
    });
    if (persistError) {
      return NextResponse.json(
        {
          error: "最终答案暂时无法保存，请稍后重试；系统尚未创建官网提交任务。",
          code: "submission_answer_snapshot_save_failed",
        },
        { status: 503 },
      );
    }
  }

  let persistedAnswerRows: ApplicationAnswerForRetry[] = [];
  if (!isQaDryRunPurpose(ownedApplication.purpose)) {
    const { data: answerRows, error: answerError } = await admin
      .from("visa_application_answers")
      .select("field_name, value_text, value_json")
      .eq("application_id", applicationId);
    if (answerError) {
      return NextResponse.json({ error: answerError.message }, { status: 500 });
    }
    persistedAnswerRows = (answerRows ?? []) as ApplicationAnswerForRetry[];
    const unsafeAnswer = persistedAnswerRows.find(
      (answer) =>
        isSyntheticQaValue(answer.value_text) ||
        isSyntheticQaValue(JSON.stringify(answer.value_json ?? null)),
    );
    if (unsafeAnswer) {
      return NextResponse.json(
        {
          error: `Application contains synthetic QA data in ${unsafeAnswer.field_name}. Clear it and enter the applicant's real information before submission.`,
        },
        { status: 409 },
      );
    }
    const sampleAnswer = persistedAnswerRows.find((answer) =>
      isExampleAnswerValue(answer.value_text),
    );
    if (sampleAnswer) {
      return NextResponse.json(
        {
          error: `Application contains a form sample value in ${sampleAnswer.field_name}. Enter the applicant's real information before submission.`,
          code: "example_submission_answer",
        },
        { status: 409 },
      );
    }
  }

  const freshDs160Submission = isFreshDs160SubmissionIntent(
    requestedSubmission.intent,
    ownedApplication.visa_type,
  );
  if (requestedSubmission.intent === "new_application" && !freshDs160Submission) {
    return NextResponse.json(
      { error: "Starting a new application is only supported for DS-160 submissions." },
      { status: 400 },
    );
  }

  if (hasCompletedOfficialSubmission(ownedApplication) && !freshDs160Submission) {
    return NextResponse.json({
      ok: true,
      applicationId,
      jobId: null,
      queueStatus: null,
      mode,
      provider: queueProviderForApplication(
        ownedApplication.country,
        ownedApplication.visa_type,
        mode,
      ),
      alreadySubmitted: true,
      result: sanitizeCustomerSubmissionResult(ownedApplication.submission_result),
    });
  }

  try {
    const returnTo = `/client/application/long-form?applicationId=${encodeURIComponent(applicationId)}&step=review`;
    await evaluateSubmissionAccess(admin, applicationId, {
      payerAuthUserId: actingAuthUserId ?? ownedProfile.auth_user_id,
      returnTo,
    });
  } catch (error) {
    console.error("[retry-submission] submission access unavailable", {
      applicationId: applicationId.slice(0, 8),
      message: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json(
      {
        error: "Submission access is temporarily unavailable.",
        code: "submission_access_unavailable",
      },
      { status: 503 },
    );
  }

  if (isRunnerCutoverPaused()) {
    return NextResponse.json(
      {
        error: "Submission retries are temporarily paused for a controlled runner cutover.",
        code: "runner_cutover_paused",
      },
      { status: 503 },
    );
  }

  if (isDs160VisaType(ownedApplication.visa_type)) {
    const postValidation = await validateDs160ConsularPost(admin, applicationId);
    if (!postValidation.ok) {
      return NextResponse.json(
        {
          error: postValidation.error,
          code: "ds160_consular_post_required",
        },
        { status: 422 },
      );
    }
  }

  let queueStatus = queueStatusForApplication(
    ownedApplication.country,
    ownedApplication.visa_type,
    mode,
  );
  const provider = queueProviderForApplication(
    ownedApplication.country,
    ownedApplication.visa_type,
    mode,
  );

  let scheduledResult: Record<string, unknown> | null = null;
  let scheduledFor: string | null = null;

  if (mode === "live_assisted") {
    const supportsLiveAssisted =
      isDs160VisaType(ownedApplication.visa_type) ||
      isFranceLiveRetryApplication(ownedApplication.country, ownedApplication.visa_type) ||
      isUkLiveRetryApplication(ownedApplication.country, ownedApplication.visa_type) ||
      isVietnamEVisaApplication(ownedApplication.country, ownedApplication.visa_type) ||
      isDigitalArrivalCardApplication(ownedApplication.country, ownedApplication.visa_type) ||
      isTaiwanEntryPermitApplication(ownedApplication.country, ownedApplication.visa_type) ||
      isIndonesiaEVisaApplication(ownedApplication.country, ownedApplication.visa_type);
    /* Visit Japan Web stays refused while its compliance review is open: a
       consultant filing it by hand would be the same delegated operation. */
    if (
      isJapanVisitJapanWebApplication(ownedApplication.country, ownedApplication.visa_type) &&
      !liveRetryEnabledForApplication(ownedApplication.country, ownedApplication.visa_type)
    ) {
      return NextResponse.json(
        { error: "Live assisted retry is disabled by environment configuration." },
        { status: 403 },
      );
    }
    if (!provider || !supportsLiveAssisted || !liveRetryEnabledForApplication(ownedApplication.country, ownedApplication.visa_type)) {
      return handOffToTeam();
    }
    if (isJapanVisitJapanWebApplication(ownedApplication.country, ownedApplication.visa_type)) {
      const missingFields = validateJapanLiveAnswers({
        rows: persistedAnswerRows,
        application: ownedApplication,
        profile: ownedProfile,
      });
      if (missingFields.length > 0) {
        return NextResponse.json(
          {
            error: `请先补充或修正以下真实信息：${missingFields.map((field) => field.labelZh).join("、")}。请使用 Visit Japan Web 官网可接受的英文名称或选项。`,
            code: "jp_vjw_validation_failed",
            missingFields,
          },
          { status: 422 },
        );
      }
    }
    if (isTaiwanEntryPermitApplication(ownedApplication.country, ownedApplication.visa_type)) {
      const consent = requestedSubmission.taiwanOfficialTermsConsent;
      if (!consent?.entryPromptAccepted || !consent.termsModalAccepted) {
        return NextResponse.json(
          {
            error: "请分别确认台湾官网进入提示与条款弹窗授权后再提交。",
            code: "tw_official_terms_consent_required",
          },
          { status: 422 },
        );
      }
      try {
        const activeJob = await getActiveTaiwanRunnerJob(admin, applicationId);
        if (activeJob) {
          return NextResponse.json(
            {
              error: "A Taiwan submission job is already active.",
              code: "tw_active_job_exists",
              jobId: activeJob.id,
              jobStatus: activeJob.status,
            },
            { status: 409 },
          );
        }
      } catch (error) {
        return NextResponse.json(
          {
            error: error instanceof Error ? error.message : String(error),
            code: "query_failed",
          },
          { status: 500 },
        );
      }
      const completeness = await loadApplicationCompleteness({
        admin,
        application: ownedApplication,
      });
      if (!completeness.complete) {
        return NextResponse.json(
          {
            error: "请先补齐台湾申请的必填信息和材料。",
            code: "application_incomplete",
            completeness,
          },
          { status: 422 },
        );
      }
    }
    if (isVietnamPrearrivalApplication(ownedApplication.country, ownedApplication.visa_type)) {
      try {
        ownedProfile.inbox_alias = await rotateLegacyManagedInboxAlias(
          admin,
          ownedProfile.id,
          ownedProfile.inbox_alias,
        );
      } catch (error) {
        return NextResponse.json(
          {
            error: error instanceof Error ? error.message : "Managed inbox alias rotation failed.",
            code: "vn_prearrival_otp_alias_rotation_failed",
          },
          { status: 500 },
        );
      }
      const inboxRouteBlocker = await getManagedInboxRouteBlocker(ownedProfile.inbox_alias);
      if (inboxRouteBlocker) {
        return NextResponse.json(
          {
            error: inboxRouteBlocker,
            code: "vn_prearrival_otp_inbox_unroutable",
          },
          { status: 503 },
        );
      }
    }
    if (isVietnamEVisaApplication(ownedApplication.country, ownedApplication.visa_type)) {
      const schemaBlocker = await getVietnamLiveSchemaBlocker(admin);
      if (schemaBlocker) {
        return NextResponse.json(
          {
            error: schemaBlocker,
            code: "vietnam_live_schema_not_ready",
          },
          { status: 503 },
        );
      }

      const missing = await validateVietnamRetryAnswers({
        admin,
        applicationId,
        profile: ownedProfile,
        application: ownedApplication,
      });
      if (!Array.isArray(missing)) {
        return NextResponse.json({ error: missing.error }, { status: 500 });
      }
      if (missing.length > 0) {
        return NextResponse.json(
          {
            error: vietnamValidationMessage(mode, missing),
            code: "vietnam_validation_failed",
            missingFields: missing,
          },
          { status: 422 },
        );
      }

      const documentValidation = await validateVietnamDocumentsAndFaceMatch({
        admin,
        application: ownedApplication,
      });
      if (!documentValidation.ok) {
        return NextResponse.json(
          {
            error: documentValidation.message,
            code: documentValidation.code,
            missingFields: documentValidation.missingFields,
          },
          { status: documentValidation.status },
        );
      }
    }
    if (isFranceLiveRetryApplication(ownedApplication.country, ownedApplication.visa_type)) {
      // The official form only receives the applicant's own Latin-script
      // values; list what to fix instead of queueing a run that would fail.
      const franceProblems = validateFranceOfficialAnswers(
        Object.fromEntries(persistedAnswerRows.map((row) => [row.field_name, answerValueToText(row)])),
      );
      if (franceProblems.length > 0) {
        return NextResponse.json(
          {
            error: franceAnswerProblemsMessage(franceProblems),
            code: "fr_validation_failed",
            missingFields: franceProblems.map(({ field, labelZh }) => ({ field, labelZh })),
          },
          { status: 422 },
        );
      }
      const schemaBlocker = await getFranceLiveSchemaBlocker(admin);
      if (schemaBlocker) {
        return NextResponse.json(
          {
            error: schemaBlocker,
            code: "france_live_schema_not_ready",
          },
          { status: 503 },
        );
      }
    }
    if (isSgArrivalCardApplication(ownedApplication.country, ownedApplication.visa_type)) {
      const scheduleDecision = await decideSgacLiveSchedule({
        admin,
        applicationId,
        application: ownedApplication,
        now,
      });
      if (scheduleDecision.action === "reject") {
        return NextResponse.json(
          {
            error: scheduleDecision.message,
            code: scheduleDecision.code,
          },
          { status: scheduleDecision.status },
        );
      }
      if (scheduleDecision.action === "schedule") {
        queueStatus = "sgac_live_assisted_scheduled";
        scheduledResult = scheduleDecision.result;
        scheduledFor = scheduleDecision.earliestSubmissionDate;
      }
    }
    if (isMalaysiaMdacApplication(ownedApplication.country, ownedApplication.visa_type)) {
      const scheduleDecision = await decideMdacLiveSchedule({
        admin,
        applicationId,
        application: ownedApplication,
        now,
      });
      if (scheduleDecision.action === "reject") {
        return NextResponse.json(
          {
            error: scheduleDecision.message,
            code: scheduleDecision.code,
          },
          { status: scheduleDecision.status },
        );
      }
      if (scheduleDecision.action === "schedule") {
        queueStatus = "mdac_live_assisted_scheduled";
        scheduledResult = scheduleDecision.result;
        scheduledFor = scheduleDecision.earliestSubmissionDate;
      }
    }
    if (isThailandTdacApplication(ownedApplication.country, ownedApplication.visa_type)) {
      const scheduleDecision = await decideTdacLiveSchedule({
        admin,
        applicationId,
        application: ownedApplication,
        now,
      });
      if (scheduleDecision.action === "reject") {
        return NextResponse.json(
          {
            error: scheduleDecision.message,
            code: scheduleDecision.code,
          },
          { status: scheduleDecision.status },
        );
      }
      if (scheduleDecision.action === "schedule") {
        queueStatus = "tdac_live_assisted_scheduled";
        scheduledResult = scheduleDecision.result;
        scheduledFor = scheduleDecision.earliestSubmissionDate;
      }
    }
    if (isPhilippinesEtravelApplication(ownedApplication.country, ownedApplication.visa_type)) {
      const scheduleDecision = await decidePhEtravelLiveSchedule({
        admin,
        applicationId,
        application: ownedApplication,
        now,
      });
      if (scheduleDecision.action === "reject") {
        return NextResponse.json(
          {
            error: scheduleDecision.message,
            code: scheduleDecision.code,
          },
          { status: scheduleDecision.status },
        );
      }
      if (scheduleDecision.action === "schedule") {
        queueStatus = "phetravel_live_assisted_scheduled";
        scheduledResult = scheduleDecision.result;
        scheduledFor = scheduleDecision.earliestSubmissionDate;
      }
    }
    if (isKoreaEArrivalCardApplication(ownedApplication.country, ownedApplication.visa_type)) {
      const preflight = await readKoreaEArrivalPreflight(admin, applicationId);
      if (!preflight.ok) {
        return NextResponse.json(
          {
            error: preflight.message,
            code: preflight.code === "load_failed"
              ? "kr_eac_preflight_load_failed"
              : `kr_eac_preflight_${preflight.code}`,
          },
          { status: preflight.code === "load_failed" ? 500 : 422 },
        );
      }
      const dates = await readKoreaEArrivalAnswers(admin, applicationId, ownedApplication);
      if (dates.error) {
        return NextResponse.json(
          { error: dates.error, code: "kr_eac_date_load_failed" },
          { status: 500 },
        );
      }
      const scheduleDecision = decideKoreaEArrivalCardLiveSchedule({
        applicationId,
        arrivalDate: dates.arrivalDate,
        departureDate: dates.departureDate,
        transportType: dates.arrivalMode,
        accommodationAddressProvided: dates.stayAddressProvided,
        now: new Date(now),
      });
      if (scheduleDecision.action === "reject") {
        return NextResponse.json(
          {
            error: scheduleDecision.message,
            code: scheduleDecision.code,
          },
          { status: scheduleDecision.status },
        );
      }
      if (scheduleDecision.action === "schedule") {
        queueStatus = "kr_eac_live_assisted_scheduled";
        scheduledResult = scheduleDecision.result;
        scheduledFor = scheduleDecision.earliestSubmissionDate;
      }
    }
  }

  if (mode === "dry_run" && !isQaDryRunPurpose(ownedApplication.purpose)) {
    return handOffToTeam();
  }

  const poolFlow = resolveRunnerPoolFlow(
    ownedApplication.country,
    ownedApplication.visa_type,
  );
  const useRunnerPool =
    mode === "live_assisted" &&
    poolFlow !== null &&
    shouldUseSharedRunnerPool(
      poolFlow,
      process.env.RUNNER_POOL_MIGRATION_ENABLED === "true",
    );

  // Keep the pre-pool Singapore migration available as a rollback path. When
  // the shared pool is enabled it is authoritative; never enqueue the same
  // application through both transports in one retry request.
  const useSgacCountryRunner =
    !useRunnerPool &&
    mode === "live_assisted" &&
    !scheduledResult &&
    isSgArrivalCardApplication(ownedApplication.country, ownedApplication.visa_type) &&
    process.env.SGAC_RUNNER_JOB_MIGRATION_ENABLED !== "false";

  if (
    mode === "live_assisted" &&
    isJapanVisitJapanWebApplication(ownedApplication.country, ownedApplication.visa_type)
  ) {
    const consent = await ensureApplicationAuthorisationConsent({
      admin,
      applicationId,
      applicantId: ownedProfile.id,
      userId: actingAuthUserId ?? ownedProfile.auth_user_id,
      request,
    });
    if (consent.error) {
      return NextResponse.json(
        {
          error: "Unable to record the final application authorisation.",
          code: "application_authorisation_record_failed",
        },
        { status: 500 },
      );
    }
  }

  if (useSgacCountryRunner) {
    try {
      const countryQueue = await enqueueSgacRunnerRetry(applicationId, {
        correlationId: `retry:${applicationId}:${now}`,
        metadata: {
          source: "retry_submission",
          mode,
          provider,
        },
      });

      if (countryQueue.route === "runner_job") {
        const { error: appUpdateError } = await admin
          .from("applications")
          .update({
            status: "submitted",
            submitted_at: now,
            submission_result_status: "waiting",
            submission_result: null,
            confirmation_number: null,
            submission_result_updated_at: now,
            updated_at: now,
          })
          .eq("id", applicationId);
        if (appUpdateError) {
          return NextResponse.json({ error: appUpdateError.message }, { status: 500 });
        }

        return NextResponse.json({
          ok: true,
          applicationId,
          jobId: countryQueue.id,
          queueStatus: "sgac_live_assisted_pending",
          queueTransport: "runner_job",
          mode,
          provider,
          alreadyQueued: !countryQueue.created,
          newApplication: freshDs160Submission,
          supersededCount: 0,
          scheduled: false,
          scheduledFor: null,
          result: null,
          workerTriggered: countryQueue.workerTriggered,
        });
      }
      // A legacy row is already scheduled or processing. Continue through the
      // established legacy enqueue RPC, which atomically reuses that row.
    } catch (error) {
      // Migration safety valve: if the RPC is unavailable or the country wake
      // fails before a job is returned, preserve the established legacy path.
      console.warn("[retry-submission] SGAC country runner unavailable; using legacy queue.", {
        applicationId: applicationId.slice(0, 8),
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const isTaiwanFormalSubmit =
    mode === "live_assisted" &&
    isTaiwanEntryPermitApplication(ownedApplication.country, ownedApplication.visa_type);
  const taiwanQueueResult = isTaiwanFormalSubmit
    ? await insertTaiwanRunnerJob({
        applicationId,
        now,
        consent: requestedSubmission.taiwanOfficialTermsConsent!,
      })
    : null;
  const poolEnqueue = !isTaiwanFormalSubmit && useRunnerPool
    ? await enqueueRunnerPoolJob(
        applicationId,
        ownedApplication.country ?? "",
        poolFlow,
        {
          metadata: { retryIntent: requestedSubmission.intent },
          availableAt: runnerPoolAvailableAt(
            scheduledFor,
            ownedApplication.country,
          ),
        },
      )
    : null;
  const queueResult: RetryQueueInsertResult = taiwanQueueResult ?? (poolEnqueue
    ? {
        error: null,
        jobId: poolEnqueue.id,
        queueStatus:
          poolEnqueue.transport === "submission_queue"
            ? (poolEnqueue.status as SubmissionQueueStatus | null)
            : queueStatus,
        mode,
        provider,
        reusedExisting: !poolEnqueue.created,
        supersededCount: 0,
      }
    : await insertRetryQueueRow(admin, {
        applicationId,
        queueStatus,
        mode,
        provider,
        now,
        currentStage:
          queueStatus === "sgac_live_assisted_scheduled"
            ? "scheduled_for_ica_window"
            : queueStatus === "mdac_live_assisted_scheduled"
              ? "scheduled_for_mdac_window"
              : queueStatus === "tdac_live_assisted_scheduled"
                ? "scheduled_for_tdac_window"
                : queueStatus === "phetravel_live_assisted_scheduled"
                  ? "scheduled_for_phetravel_window"
                  : queueStatus === "kr_eac_live_assisted_scheduled"
                    ? "scheduled_for_kr_e_arrival_window"
                  : null,
      }));
  if (queueResult.error) {
    return NextResponse.json({ error: queueResult.error }, { status: 500 });
  }
  if (queueResult.reusedExisting) {
    if (freshDs160Submission) {
      const { error: appUpdateError } = await admin
        .from("applications")
        .update({
          status: "submitted",
          submitted_at: now,
          submission_result_status: "waiting",
          submission_result: null,
          confirmation_number: null,
          submission_result_updated_at: now,
          updated_at: now,
        })
        .eq("id", applicationId);
      if (appUpdateError) {
        return NextResponse.json({ error: appUpdateError.message }, { status: 500 });
      }
    }
    const stickyWake = isIndonesiaEVisaApplication(
      ownedApplication.country,
      ownedApplication.visa_type,
    )
      ? await ensureFlyMachineStarted("indonesia")
      : null;
    const ds160Wake =
      isDs160VisaType(ownedApplication.visa_type) &&
      isWakeableDs160QueueStatus(queueResult.queueStatus) &&
      queueResult.jobId
        ? await wakeDs160SubmissionWorker(queueResult.jobId)
        : null;
    const ukWake =
      isUkStandardVisitorApplication(ownedApplication.country, ownedApplication.visa_type) &&
      (queueResult.queueStatus === "uk_prefill_pending" || queueResult.queueStatus === "uk_live_assisted_pending") &&
      queueResult.jobId
        ? await wakeUkSubmissionWorker(queueResult.jobId)
        : null;
    // A France job waiting for its next attempt is only picked up when the
    // legacy worker is awake; resubmitting must wake it, not just echo the job.
    const franceWake =
      isFranceLiveRetryApplication(ownedApplication.country, ownedApplication.visa_type) &&
      queueResult.jobId
        ? await wakeFranceSubmissionWorker(queueResult.jobId)
        : null;
    return NextResponse.json({
      ok: true,
      applicationId,
      jobId: queueResult.jobId,
      queueStatus: queueResult.queueStatus,
      mode: queueResult.mode ?? mode,
      provider: queueResult.provider ?? provider,
      alreadyQueued: true,
      newApplication: freshDs160Submission,
      supersededCount: queueResult.supersededCount,
      result: sanitizeCustomerSubmissionResult(ownedApplication.submission_result),
      queueTransport: isTaiwanFormalSubmit ? "runner_job" : poolEnqueue?.transport ?? "submission_queue",
      queueBackend: isTaiwanFormalSubmit ? "runner_job" : undefined,
      workerTriggered: poolEnqueue?.workerTriggered ?? stickyWake?.ok ?? ds160Wake?.ok ?? ukWake?.ok ?? franceWake?.ok ?? false,
      ...(ukWake ? { workerWakeStatus: ukWake.ok ? "accepted" : "pending" } : {}),
    });
  }

  const preservePortalPrefillResult =
    mode === "live_assisted" &&
    !scheduledResult &&
    (isUkLiveRetryApplication(ownedApplication.country, ownedApplication.visa_type) ||
      isFranceLiveRetryApplication(ownedApplication.country, ownedApplication.visa_type)) &&
    ownedApplication.submission_result != null &&
    (isUkPrefillSubmissionResult(ownedApplication.submission_result) ||
      (typeof ownedApplication.submission_result === "object" &&
        ownedApplication.submission_result !== null &&
        (ownedApplication.submission_result as { country?: unknown }).country === "FR"));

  const nextSubmissionResult = scheduledResult
    ?? (preservePortalPrefillResult ? ownedApplication.submission_result : null);
  const nextSubmissionResultStatus = scheduledResult
    ? "scheduled"
    : preservePortalPrefillResult
      ? (ownedApplication.submission_result_status === "action_required"
          ? "action_required"
          : "waiting")
      : "waiting";

  // Applicant-final-submit routes: VIZA only fills the official form, so the
  // application is not submitted until the handoff settles as submitted
  // (settle_official_applicant_handoff sets status/submitted_at then).
  const awaitsApplicantFinalSubmit =
    mode === "live_assisted" && provider !== null && OFFICIAL_APPLICANT_HANDOFF_PROVIDERS.has(provider);
  const notYetSubmitted =
    isTaiwanFormalSubmit ||
    awaitsApplicantFinalSubmit ||
    isUkStandardVisitorApplication(ownedApplication.country, ownedApplication.visa_type);
  const { error: appUpdateError } = await admin
    .from("applications")
    .update({
      status: notYetSubmitted ? "processing" : "submitted",
      submitted_at: notYetSubmitted ? null : now,
      submission_result_status: nextSubmissionResultStatus,
      submission_result: nextSubmissionResult,
      confirmation_number: null,
      submission_result_updated_at: now,
      updated_at: now,
    })
    .eq("id", applicationId);

  if (appUpdateError) {
    return NextResponse.json({ error: appUpdateError.message }, { status: 500 });
  }

  const workerTriggered = scheduledResult
    ? false
    : poolEnqueue
      ? poolEnqueue.workerTriggered
      : isDs160VisaType(ownedApplication.visa_type)
        ? (await wakeDs160SubmissionWorker(queueResult.jobId)).ok
        : isUkStandardVisitorApplication(ownedApplication.country, ownedApplication.visa_type)
          ? (await wakeUkSubmissionWorker(queueResult.jobId)).ok
        : isFranceLiveRetryApplication(ownedApplication.country, ownedApplication.visa_type)
          ? (await wakeFranceSubmissionWorker(queueResult.jobId)).ok
        : isIndonesiaEVisaApplication(
            ownedApplication.country,
            ownedApplication.visa_type,
          )
          ? (await ensureFlyMachineStarted("indonesia")).ok
          : (await wakeCloudSubmissionWorker(queueResult.jobId, {
              target: resolveSubmissionQueueWakeTarget(
                ownedApplication.country,
                ownedApplication.visa_type,
              ),
            })).ok;

  return NextResponse.json({
    ok: true,
    applicationId,
    jobId: queueResult.jobId,
    queueStatus,
    mode,
    provider,
    queueBackend: isTaiwanFormalSubmit ? "runner_job" : undefined,
    newApplication: freshDs160Submission,
    supersededCount: queueResult.supersededCount,
    scheduled: Boolean(scheduledResult),
    scheduledFor,
    result: sanitizeCustomerSubmissionResult(nextSubmissionResult),
    workerTriggered,
    ...(isUkStandardVisitorApplication(ownedApplication.country, ownedApplication.visa_type)
      ? { workerWakeStatus: workerTriggered ? "accepted" : "pending" }
      : {}),
    queueTransport: isTaiwanFormalSubmit ? "runner_job" : poolEnqueue?.transport ?? "submission_queue",
  });
}
