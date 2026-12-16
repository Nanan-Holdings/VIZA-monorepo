"use client";

import { memo, startTransition, useEffect, useState, useCallback, useMemo, useRef } from "react";
import { useContentAlignment } from "./use-content-alignment";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { CircleNotch as Loader2, Check, CaretDown as ChevronDown, ShieldCheck } from "@phosphor-icons/react";
import { createClient } from "@/lib/supabase/client";
import { Alert, AlertDescription, AlertIcon, AlertTitle } from "@/components/ui/alert";
import { ApplicationFormPanel } from "@/components/ui/application-form-panel";
import { ApplicationCheckbox } from "@/components/ui/application-checkbox";
import { cn } from "@/lib/utils";
import { useLocale, useTranslations } from "next-intl";
import { countries } from "country-data-list";
import { DocumentCenterClient } from "@/app/client/documents/document-center-client";
import { ClientErrorAlert } from "@/components/client/client-error-alert";
import {
  loadDocumentCenterData,
  type DocumentCenterData,
} from "@/app/client/documents/actions";
import { getVisaFormSteps } from "@/app/actions/visa-form-fields";
import { loadApplicationFormBundle } from "@/app/actions/application-form-bundle";
import { readCachedFormSteps, writeCachedFormSteps } from "@/lib/client/form-steps-cache";
import { type VisaFormFieldRow, type WizardStep } from "@/types/visa-form-fields";
import { evaluateShowIf } from "@/lib/form-utils";
import { resolveVisaFormSchemaVisaType } from "@/lib/visa-form-schema-aliases";
import { getUserVisaPackage, type UserVisaPackage } from "@/app/actions/user-package";
import {
  PersonalInfoStep,
  PassportStep,
  TravelInfoStep,
  ReviewStep,
  DynamicReviewStep,
  TeamStep,
  type PersonalInfoData,
  type PassportData,
  type TravelInfoData,
  type DocumentType,
} from "@/components/application-steps";
import {
  DynamicStepForm,
  ensureVnPrearrivalOtherFlightFlow,
} from "@/components/dynamic-step-form";
import { SmoothProgressBar } from "@/components/smooth-progress";
import { PassportOcrUpload } from "@/components/client/passport-ocr-upload";
import {
  FormFillingAssistant,
  type FormAssistantMissingField,
  type FormAssistantValidationIssue as FormAssistantDisplayValidationIssue,
} from "@/components/client/form-assistant";
import { BrandActionButton } from "@/components/client/brand-action-button";
import {
  saveDynamicAnswers,
  ensureDraftApplication,
  loadApplicationFormContext,
  loadDynamicAnswers,
} from "@/app/actions/visa-application-answers";
import { ensureDraftApplicationTracked } from "@/lib/analytics/application-draft";
import { EVENT, currentRoute, eventCode, track } from "@/lib/analytics/events";
import { persistDS160AnswerSet } from "@/app/actions/ds160-normalize";
import {
  DEFAULT_INDONESIA_VISA_TYPE,
  getCanonicalApplicationProductCountry,
  getFormVisaType,
  getVisaPackageTitle,
} from "@/lib/visa-destinations";
import { applicationIdentityMatches } from "@/lib/applications/ongoing-application";
import type {
  SubmissionResult,
  SubmissionResultStatus,
} from "@/lib/submission-result";
import type {
  FormAssistantState,
  FormAssistantTurnResponse,
  FormAssistantValidationResponse,
  FormAssistantTranscriptionResponse,
  FormAssistantMessage,
} from "@/types/form-assistant";
type FormAssistantRequestError = Error & {
  code?: string;
};
type SubmissionQueueRequestError = Error & {
  code?: string;
  missingFields?: Array<{
    field: string;
    labelZh?: string;
  }>;
};

function localizedSubmissionAccessError(
  code: string | undefined,
  rawError: string,
  isZh: boolean,
): string {
  if (code === "application_payment_review_required" || code === "application_payment_required") {
    return isZh
      ? "此申请需要进一步人工确认后才能提交，请联系客服。"
      : "This application needs attention before submission can continue. Contact support for next steps.";
  }
  if (code === "already_submitted_result_invalid") {
    return isZh
      ? "已提交申请的结果暂时无法验证，请刷新申请状态后再试。"
      : "The existing submission result could not be verified. Refresh the application status before retrying.";
  }
  if (!isZh) return rawError;
  if (code === "authentication_required" || /^unauthorized$/i.test(rawError.trim())) {
    return "登录状态已失效，请重新登录后再提交。";
  }
  return rawError;
}
import { shouldBootstrapFormAssistantDraft } from "@/lib/form-assistant/bootstrap";
import { canUseFormAssistant, isFormAssistantConfirmationField } from "@/lib/form-assistant/constants";
import {
  buildFormAssistantFieldReviewIssues,
  getBaseAnswerFieldName,
  normalizeFormAssistantValidationResponse,
} from "@/lib/form-assistant/review-issues";
import {
  FormAssistantValidationRefreshGuard,
  mergeFormAssistantIssueDraft,
} from "@/lib/form-assistant/validation-refresh";
import {
  buildMalaysiaMdacUniversalProfileAnswerPatch,
  buildUniversalProfileAnswerPatch,
  mergeUniversalProfileIntoAnswers,
  splitUniversalFullName,
  type UniversalProfileSnapshot,
} from "@/lib/universal-profile-prefill";
import { SubmissionStatusStep } from "../_components/result-cards/SubmissionStatusStep";
import { UniversalProfileSyncCard } from "@/components/application-steps/universal-profile-sync-card";
import {
  getTeamApplicationContext,
  markTeamCompanionReviewed,
} from "@/app/actions/application-group";
import {
  buildApplicationLongFormHref,
  buildApplicationFormHref,
  setRecentApplicationFormHref,
} from "@/lib/client/recent-application-form";
import { setActiveApplicationSelection } from "@/lib/client/active-application-selection";
import { readApplicationRouteParam } from "@/lib/client/application-route-params";
import {
  clearSavedApplicationDraftCache,
  readApplicationDraftCache,
  syncApplicationDraftCache,
  writeApplicationDraftCache,
  type ApplicationDraftCacheScope,
} from "@/lib/client/application-draft-cache";
import { sanitizeCustomerSubmissionResult } from "@/app/api/applications/customer-submission-result";
import {
  createOrderedDynamicSaveQueue,
  type OrderedDynamicSaveQueue,
} from "./ordered-dynamic-save";
import {
  isSubmissionTransportError,
  reconcileSubmissionStatus,
} from "./submission-reconciliation";
import {
  computeAllTabCompletion,
  getApplicationFieldErrorMessage,
  getContiguousCompletedCount,
  getMissingDynamicFormFields,
  getMissingRequiredDocumentRequirementKeys,
  getRequiredDocumentProgress,
  type MissingApplicationField,
} from "@/lib/application-tab-completion";
import { getAssistantProgress, validateApplicationAnswers } from "@/lib/form-assistant/validator";
import {
  shouldShowReviewAlongsideSubmissionStatus,
  shouldShowSubmissionStatusStep,
} from "@/lib/application-submission-display";
import {
  hasSuccessfulFormSubmission,
  isSubmissionInFlight,
  toSubmittedFormAssistantProgress,
  toSubmittedFormAssistantState,
} from "@/lib/form-assistant/submission-readonly";
import { isIgnorableRuntimeAbortError } from "@/lib/runtime-abort-errors";
import { useIdleLogoutPause } from "@/lib/client/idle-logout-pause";
import { isKoreaEArrivalCardLiveEnabled } from "@/features/kr-arrival-card/config";
import {
  canCreateKoreaArrivalCardDraft,
  validateKoreaEArrivalPreflight,
} from "@/features/kr-arrival-card/preflight";
import { isKoreaArrivalCardSchemaUnavailable } from "@/features/kr-arrival-card/schema-availability";
import {
  KoreaArrivalCardEligibilityGate,
  type KoreaArrivalCardPreflightCompletion,
} from "@/app/client/arrival-cards/south-korea/gate";
import { buildKoreaArrivalCardFormHref } from "@/features/kr-arrival-card/routes";
import {
  attemptStaleServerActionReload,
  isStaleServerActionError,
} from "@/lib/server-action-recovery";
import {
  buildApplicationStepSections,
  getDynamicStepTranslationCandidates,
  initializeExpandedSectionState,
  type ApplicationStepSection,
  type ApplicationStepSectionKey,
} from "@/lib/application-step-sections";
import { getDs160AgeVisibleStep } from "@/lib/ds160-age-gate";
import {
  buildTaiwanEntryPermitSections,
  isTaiwanEntryPermitQualificationStepSource,
  shouldShowStandaloneDocumentStep,
} from "@/lib/taiwan-entry-permit-layout";
import {
  isDs160VisaType,
  isDigitalArrivalCardApplication,
  isIndonesiaEVisaApplication,
  isJapanVisitJapanWebApplication,
  isKenyaEtaApplication,
  isKoreaEArrivalCardApplication,
  isMalaysiaMdacApplication,
  isFranceVisasVisaType,
  isPhilippinesEtravelApplication,
  isSgArrivalCardApplication,
  isThailandTdacApplication,
  isUkStandardVisitorApplication,
  isVietnamEVisaApplication,
  isVietnamPrearrivalApplication,
  type SubmissionMode,
  type SubmissionRetryIntent,
  type TaiwanOfficialTermsConsentInput,
} from "@/lib/submission-queue";
import {
  getTaiwanEntryPermitExtraRequirements,
  getTaiwanEntryPermitRequiredDocumentKeys,
  getTaiwanEntryPermitVisibleDocumentKeys,
} from "@/lib/taiwan-entry-permit-document-requirements";

// ---------------------------------------------------------------------------
// Step definitions
// ---------------------------------------------------------------------------

type StepStatus = "complete" | "in_progress" | "locked";

const DYNAMIC_AUTOSAVE_INTERVAL_MS = 30_000;
// Cross-step progress, branch visibility and the off-screen review are derived
// from the complete answer snapshot. Keep those calculations out of the
// keystroke path and publish the latest draft after the user pauses briefly.
const DYNAMIC_DERIVED_REFRESH_DEBOUNCE_MS = 300;

const EMPTY_REVIEW_COMPLETE = () => undefined;
const MemoizedDynamicReviewStep = memo(DynamicReviewStep);

function prepareFormAssistantState(
  state: FormAssistantState,
  options: { readOnly?: boolean } = {},
): FormAssistantState {
  if (options.readOnly) return toSubmittedFormAssistantState(state);
  const persistedMessages = state.messages.at(-1)?.role === "assistant"
    ? state.messages.slice(0, -1)
    : state.messages;
  return {
    ...state,
    messages: [
      ...persistedMessages,
      {
        id: `assistant-current-${state.sessionId}-${crypto.randomUUID()}`,
        role: "assistant",
        content: state.assistantMessage,
        createdAt: new Date().toISOString(),
        inputMode: "system",
      },
    ],
  };
}

function buildDraftAssistantMessage(
  missingFields: MissingApplicationField[],
  copy: {
    complete: string;
    question: (label: string, labelZh?: string) => string;
  },
): string {
  const nextField = missingFields[0];
  if (!nextField) return copy.complete;

  return copy.question(nextField.label, nextField.labelZh);
}

function buildRetryMissingFieldsMessage(
  missingFields: MissingApplicationField[],
  isZh: boolean,
): string {
  const labels = missingFields
    .map((field) => (isZh ? field.labelZh ?? field.label : field.label) || field.fieldName)
    .map((label) => label.trim())
    .filter(Boolean)
    .filter((label, index, allLabels) => allLabels.indexOf(label) === index);
  const listedFields = labels.join(isZh ? "、" : ", ");

  return isZh
    ? `请先补齐或修正以下信息：${listedFields || "申请表字段"}。`
    : `Complete or correct the following fields before retrying: ${listedFields || "the application fields"}.`;
}

function reconcileDraftFormAssistantState(
  state: FormAssistantState,
  options: {
    answers: Record<string, string>;
    dbSteps: WizardStep[];
    country: string;
    visaType: string;
    messageCopy: {
      complete: string;
      question: (label: string, labelZh?: string) => string;
    };
  },
): FormAssistantState {
  const missingFields = getMissingDynamicFormFields(options.dbSteps, options.answers, {
    country: options.country,
    visaType: options.visaType,
  });
  const progress = getAssistantProgress(options.dbSteps, options.answers);
  const assistantMessage = buildDraftAssistantMessage(missingFields, options.messageCopy);
  const currentMessage = state.messages.at(-1);
  const isCurrentAssistantMessage = currentMessage?.role === "assistant" &&
    currentMessage.id.startsWith("assistant-current-");
  const nextMessage: FormAssistantMessage = {
    id: isCurrentAssistantMessage
      ? currentMessage.id
      : `assistant-current-${state.sessionId}-${crypto.randomUUID()}`,
    role: "assistant",
    content: assistantMessage,
    createdAt: currentMessage?.createdAt ?? new Date().toISOString(),
    inputMode: "system",
  };
  const currentMissingField = state.missingFields[0];
  const nextMissingField = missingFields[0];
  const sameCurrentTarget = currentMissingField?.fieldName === nextMissingField?.fieldName &&
    currentMissingField?.reason === nextMissingField?.reason;
  const sameMissingFields = state.missingFields.length === missingFields.length &&
    state.missingFields.every((field, index) => {
      const next = missingFields[index];
      return field.fieldName === next?.fieldName && field.reason === next?.reason;
    });
  const sameProgress = state.progress.completed === progress.completed &&
    state.progress.total === progress.total;
  const nextCanRunFinalCheck = missingFields.length === 0
    ? state.canRunFinalCheck
    : false;
  // Keep a server-authored clarification/explanation whenever the first
  // missing target is unchanged. The local draft can change the remaining
  // missing-field list or progress without making that clarification stale.
  // Only a changed field/reason pair should replace the current assistant
  // message and message history.
  if (sameCurrentTarget) {
    if (sameMissingFields && sameProgress && state.canRunFinalCheck === nextCanRunFinalCheck) {
      return state;
    }
    return {
      ...state,
      missingFields,
      progress,
      canRunFinalCheck: nextCanRunFinalCheck,
    };
  }

  return {
    ...state,
    assistantMessage,
    missingFields,
    progress,
    canRunFinalCheck: nextCanRunFinalCheck,
    messages: isCurrentAssistantMessage
      ? [...state.messages.slice(0, -1), nextMessage]
      : [...state.messages, nextMessage],
  };
}

interface StepDef {
  id: number;
  name: string;
  description: string;
  sourceName?: string;
}

type StepClickHandler = (stepId: number) => void | Promise<void>;

const DS160_LIVE_ASSISTED_ENABLED =
  process.env.NEXT_PUBLIC_DS160_LIVE_ASSISTED_ENABLED === "true" &&
  process.env.NEXT_PUBLIC_DS160_SUBMISSION_MODE === "live_assisted";

const FRANCE_LIVE_ASSISTED_ENABLED =
  process.env.NEXT_PUBLIC_FRANCE_LIVE_SUBMISSION_ENABLED === "true" &&
  process.env.NEXT_PUBLIC_FRANCE_SUBMISSION_MODE === "live_assisted";

const VN_LIVE_ASSISTED_ENABLED =
  process.env.NEXT_PUBLIC_VN_LIVE_SUBMISSION_ENABLED === "true" &&
  process.env.NEXT_PUBLIC_VN_SUBMISSION_MODE === "live_assisted";

// Vietnam Pre-Arrival is a free declaration with its own runner, so it must
// not inherit the e-Visa payment-gated live configuration.
const VN_PREARRIVAL_LIVE_ASSISTED_ENABLED =
  process.env.NEXT_PUBLIC_VN_PREARRIVAL_LIVE_SUBMISSION_ENABLED !== "false";

const SGAC_LIVE_ASSISTED_ENABLED =
  process.env.NEXT_PUBLIC_SGAC_LIVE_SUBMISSION_ENABLED !== "false";

const MDAC_LIVE_ASSISTED_ENABLED =
  process.env.NEXT_PUBLIC_MDAC_LIVE_SUBMISSION_ENABLED !== "false";

const TDAC_LIVE_ASSISTED_ENABLED =
  process.env.NEXT_PUBLIC_TDAC_LIVE_SUBMISSION_ENABLED !== "false";

const PH_ETRAVEL_LIVE_ASSISTED_ENABLED =
  process.env.NEXT_PUBLIC_PH_ETRAVEL_LIVE_SUBMISSION_ENABLED !== "false";

const UK_LIVE_ASSISTED_ENABLED =
  process.env.NEXT_PUBLIC_UK_LIVE_SUBMISSION_ENABLED !== "false";

const INDONESIA_LIVE_ASSISTED_ENABLED =
  process.env.NEXT_PUBLIC_INDONESIA_LIVE_SUBMISSION_ENABLED !== "false";

const TAIWAN_LIVE_ASSISTED_ENABLED =
  process.env.NEXT_PUBLIC_TW_ENTRY_PERMIT_LIVE_SUBMISSION_ENABLED !== "false";

// Visit Japan Web terms require the traveller to operate the service unless
// delegated operation is expressly authorized. Keep this gate fail-closed;
// the portal and VIZA notice remain visible while compliance review is open.
const JP_VJW_LIVE_ASSISTED_ENABLED =
  process.env.NEXT_PUBLIC_JP_VISIT_JAPAN_WEB_LIVE_SUBMISSION_ENABLED === "true" &&
  process.env.NEXT_PUBLIC_JP_VISIT_JAPAN_WEB_COMPLIANCE_APPROVED === "true";

const KE_ETA_LIVE_ASSISTED_ENABLED =
  process.env.NEXT_PUBLIC_KE_ETA_LIVE_SUBMISSION_ENABLED === "true";

const KOREA_E_ARRIVAL_CARD_LIVE_ASSISTED_ENABLED =
  isKoreaEArrivalCardLiveEnabled({
    serverFlag: process.env.NEXT_PUBLIC_KR_E_ARRIVAL_CARD_LIVE_SUBMISSION_ENABLED,
    clientFlag: process.env.NEXT_PUBLIC_KR_E_ARRIVAL_CARD_LIVE_SUBMISSION_ENABLED,
  });

type LiveAssistedTarget =
  | "ds160"
  | "france"
  | "vietnam"
  | "vn_prearrival"
  | "sgac"
  | "mdac"
  | "tdac"
  | "kr_arrival_card"
  | "phetravel"
  | "uk"
  | "indonesia"
  | "taiwan"
  | "jp_vjw"
  | "ke_eta"
  | null;

type SubmitCheckState = "idle" | "checking" | "invalid";

interface VisibleDynamicStep {
  step: WizardStep;
  sourceIndex: number;
}

const SGAC_DYNAMIC_STEP_NAME_ZH: Record<string, string> = {
  "Traveller Information": "旅客信息",
  "Trip Information": "行程信息",
  "Passport Details": "护照信息",
  "Trip to Singapore": "新加坡行程",
  "Contact and Stay in Singapore": "在新加坡联系方式与住宿",
  "Electronic Health Declaration": "电子健康申报",
  "Official Submission Checklist": "官方提交确认",
};

const ARRIVAL_CARD_DYNAMIC_STEP_NAME_ZH: Record<string, string> = {
  ...SGAC_DYNAMIC_STEP_NAME_ZH,
  "Trip Information": "行程信息",
  "Arrival and Departure Information": "抵达和离境信息",
  "Accommodation Information": "住宿信息",
  "Stay in Malaysia": "在马来西亚停留",
  "Stay in Thailand": "在泰国停留",
  "Health Declaration": "健康申报",
  "eTravel Scope": "电子旅行申报范围",
  "Customs Declaration": "海关申报",
  "Declaration": "声明确认",
  "Personal and Passport Information": "个人与护照信息",
  "Passport and Personal Information": "护照与个人信息",
  "Arrival and Departure": "抵达和离境",
  "Stay in Korea": "在韩国停留",
  "Final Review and Declaration": "最终核对与声明",
  "Stay Information": "韩国停留信息",
  "Review": "核对信息",
};

const PH_ETRAVEL_DYNAMIC_STEP_NAME_ZH: Record<string, string> = {
  "Travel Registration": "行程登记",
  "Traveller Information": "旅客信息",
  "Travel Details - Philippine Arrival": "菲律宾入境行程",
  "Philippine Departure Details": "菲律宾出境行程",
  "Philippine Traveller Declarations": "菲律宾旅客申报",
  "Customs and Currency Declaration": "海关与货币申报",
  "Destination in the Philippines": "在菲律宾的目的地",
  "Health Declaration": "健康申报",
  "Other Travel Details": "其他行程信息",
  "Customs Declaration": "海关申报",
  "Declaration Signature": "申报签名",
};

const INDONESIA_DYNAMIC_STEP_NAME_ZH: Record<string, string> = {
  "Upload passport and photo": "上传护照和照片",
  "Application form": "申请表",
  "Review and submit": "审核并提交",
  Traveller: "旅客信息",
  "Traveller Information": "旅客信息",
  Passport: "护照",
  "Passport Details": "护照",
  Contact: "联系方式",
  "Contact Information": "联系方式",
  Trip: "行程",
  "Trip Information": "行程",
  Declarations: "声明确认",
  Declaration: "声明确认",
};

const VN_PREARRIVAL_DYNAMIC_STEP_NAME_ZH: Record<string, string> = {
  "Passenger Information": "旅客信息",
  "Trip Information": "行程信息",
  Review: "审核申请",
  Confirmation: "确认",
};

const KOREA_DYNAMIC_STEP_NAME_ZH: Record<string, string> = {
  "Official e-Form Route": "官方电子表单路线",
  "Personal Details": "个人信息",
  Passport: "护照",
  "Contact Details": "联系方式",
  "Marital & Family": "婚姻与家庭",
  "Education & Employment": "教育与就业",
  "Visit Information": "访问信息",
  "Travel History & Family": "旅行历史与家属",
  "Invitation Company": "邀请公司",
  "Expenses & Assistance": "费用与协助",
};

type StepSectionKey = ApplicationStepSectionKey;
type StepSectionDef = ApplicationStepSection<StepDef>;

function collectDraftAnswers(drafts: Record<number, Record<string, string>>): Record<string, string> {
  const merged: Record<string, string> = {};
  // Later step drafts intentionally override earlier keys without cloning the
  // whole accumulated answer map for every step.
  for (const stepDraft of Object.values(drafts)) Object.assign(merged, stepDraft);
  return merged;
}

const STEP_KEYS = ["personalInfo", "passport", "travelDetails", "documents", "team", "review"] as const;
const EMPTY_INVALID_FIELD_NAMES_BY_STEP = new Map<number, Set<string>>();
const EMPTY_INVALID_FIELD_MESSAGES_BY_STEP = new Map<number, Map<string, string>>();

function getVisibleDynamicSteps(
  steps: WizardStep[],
  answers: Record<string, string>,
  visaType?: string | null,
): VisibleDynamicStep[] {
  return steps
    .map((sourceStep, sourceIndex) => ({
      sourceStep,
      step: getDs160AgeVisibleStep(sourceStep, visaType, answers),
      sourceIndex,
    }))
    .filter(({ sourceStep, step }) => step.fields.some((field) => evaluateShowIf(field, answers, sourceStep.fields)));
}

function getNextVisibleStepId(steps: StepDef[], currentStepId: number): number | null {
  const currentIndex = steps.findIndex((step) => step.id === currentStepId);
  if (currentIndex === -1) {
    return steps[0]?.id ?? null;
  }

  return steps[currentIndex + 1]?.id ?? null;
}

function getVisibleStepIndex(steps: StepDef[], currentStepId: number): number {
  return steps.findIndex((step) => step.id === currentStepId);
}

function localizeDynamicStepName(
  stepName: string,
  options: {
    isZhInterface: boolean;
    visaType?: string | null;
    translate: ReturnType<typeof useTranslations>;
  },
): string {
  if (options.visaType === "VN_PREARRIVAL_DECLARATION") {
    return VN_PREARRIVAL_DYNAMIC_STEP_NAME_ZH[stepName] ?? stepName;
  }

  if (
    options.isZhInterface &&
    (options.visaType === "PH_ETRAVEL_ARRIVAL_CARD" || options.visaType === "PH_ETRAVEL_DEPARTURE_CARD")
  ) {
    return PH_ETRAVEL_DYNAMIC_STEP_NAME_ZH[stepName] ?? ARRIVAL_CARD_DYNAMIC_STEP_NAME_ZH[stepName] ?? stepName;
  }

  if (
    options.isZhInterface &&
    (options.visaType === "SG_ARRIVAL_CARD" ||
      options.visaType === "MY_MDAC_ARRIVAL_CARD" ||
      options.visaType === "TH_TDAC_ARRIVAL_CARD" ||
      options.visaType === "KR_E_ARRIVAL_CARD")
  ) {
    return ARRIVAL_CARD_DYNAMIC_STEP_NAME_ZH[stepName] ?? stepName;
  }

  if (
    options.isZhInterface &&
    (options.visaType === "ID_C1_TOURIST" || options.visaType === "ID_B1_EVOA")
  ) {
    return INDONESIA_DYNAMIC_STEP_NAME_ZH[stepName] ?? stepName;
  }

  if (options.isZhInterface && options.visaType === "KR_C39_SHORT_TERM_VISIT") {
    return KOREA_DYNAMIC_STEP_NAME_ZH[stepName] ?? stepName;
  }

  const translationKey = getDynamicStepTranslationCandidates(stepName)
    .find((key) => options.translate.has(key as never));
  return translationKey ? options.translate(translationKey as never) : stepName;
}

// ---------------------------------------------------------------------------
// Vertical step sidebar
// ---------------------------------------------------------------------------

function VerticalStepSidebar({
  steps,
  currentStep,
  completedStepIds,
  onStepClick,
}: {
  steps: StepDef[];
  currentStep: number;
  completedStepIds: ReadonlySet<number>;
  onStepClick: StepClickHandler;
}) {
  const currentStepIndex = steps.findIndex((step) => step.id === currentStep);
  const activeStepIndex = currentStepIndex >= 0 ? currentStepIndex : 0;

  return (
    <aside className="w-[360px] shrink-0 px-4 pt-4 hidden xl:flex xl:flex-col z-10 overflow-y-auto">
      <div className="relative">
      <div
        className="absolute top-4 bottom-0 border-l-2 border-dashed border-gray-200"
        style={{ left: "calc(16px + 24px + 12px + 16px - 16px)" }}
      />
      <div className="relative flex flex-col gap-3">
        {steps.map((step, i) => {
          const status: StepStatus =
            completedStepIds.has(step.id) ? "complete" : i === activeStepIndex ? "in_progress" : "locked";
          const isSelected = i === activeStepIndex;

          return (
            <button
              type="button"
              key={step.id}
              onClick={() => {
                void onStepClick(step.id);
              }}
              className={cn(
                "application-form-panel border bg-white px-5 py-4 flex gap-4 items-center transition-all duration-200 text-left cursor-pointer",
                isSelected
                  ? "application-form-sidebar-panel-selected ring-[1.5px] ring-[#03346E] border-[#03346E] shadow-[0_2px_12px_rgba(3,52,110,0.08)]"
                  : "hover:bg-gray-50",
              )}
            >
              {/* Circle */}
              <div
                className={cn(
                  "shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-sm font-semibold border-2 transition-all duration-200",
                  status === "complete" && "bg-[#03346E] border-[#03346E] text-white",
                  status === "in_progress" && "bg-[#03346E] border-[#03346E] text-white shadow-[0_0_0_4px_rgba(3,52,110,0.12)]",
                  status === "locked" && "bg-white border-gray-200 text-gray-500"
                )}
              >
                {status === "complete" ? (
                  <Check className="size-4" weight="bold" />
                ) : (
                  i + 1
                )}
              </div>
              {/* Text */}
              <div className="flex-1 min-w-0">
                <p
                  className={cn(
                    "text-[15px]",
                    status === "in_progress" && "font-semibold text-[#03346E]",
                    status === "complete" && "font-medium text-gray-500",
                    status === "locked" && "font-medium text-gray-500"
                  )}
                >
                  {step.name}
                </p>
                <p className={cn(
                  "text-[13px] mt-0.5 leading-relaxed",
                  status === "in_progress" ? "text-[#03346E]/60" : "text-gray-400"
                )}>{step.description}</p>
              </div>
            </button>
          );
        })}
      </div>
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Mobile horizontal step bar
// ---------------------------------------------------------------------------

function MobileStepBar({
  steps,
  currentStep,
  completedStepIds,
  onStepClick,
}: {
  steps: StepDef[];
  currentStep: number;
  completedStepIds: ReadonlySet<number>;
  onStepClick: StepClickHandler;
}) {
  const t = useTranslations("application");
  const currentStepIndex = steps.findIndex((step) => step.id === currentStep);
  const activeStepIndex = currentStepIndex >= 0 ? currentStepIndex : 0;

  return (
    <div className="xl:hidden mb-6 bg-white rounded-lg border border-gray-100 shadow-sm p-4">
      <div className="flex items-center gap-1">
        {steps.map((step, i) => {
          const status: StepStatus =
            completedStepIds.has(step.id) ? "complete" : i === activeStepIndex ? "in_progress" : "locked";
          return (
            <div key={step.id} className="flex items-center gap-1 flex-1 min-w-0">
              <button
                type="button"
                onClick={() => {
                  void onStepClick(step.id);
                }}
                className={cn(
                  "shrink-0 h-6 w-6 rounded-full flex items-center justify-center text-xs font-semibold border-2 cursor-pointer",
                  status === "complete" && "bg-[#03346E] border-[#03346E] text-white",
                  status === "in_progress" && "bg-white border-[#03346E] text-[#03346E]",
                  status === "locked" && "bg-white border-gray-200 text-gray-500 hover:border-gray-300"
                )}
              >
                {status === "complete" ? (
                  <Check className="size-3" weight="bold" />
                ) : (
                  i + 1
                )}
              </button>
              {i < steps.length - 1 && (
                <div
                  className={cn(
                    "h-0.5 flex-1 rounded-full",
                    completedStepIds.has(step.id) ? "bg-[#03346E]" : "bg-gray-200"
                  )}
                />
              )}
            </div>
          );
        })}
      </div>
      <p className="text-xs text-gray-500 mt-3 font-medium">
        {t("stepOf", { current: activeStepIndex + 1, total: steps.length, name: steps[activeStepIndex]?.name })}
      </p>
    </div>
  );
}

function GroupedStepSidebar({
  sections,
  currentStep,
  completedStepIds,
  onStepClick,
}: {
  sections: StepSectionDef[];
  currentStep: number;
  completedStepIds: ReadonlySet<number>;
  onStepClick: StepClickHandler;
}) {
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({});
  const getStatus = useCallback((stepId: number): StepStatus => {
    return completedStepIds.has(stepId) ? "complete" : stepId === currentStep ? "in_progress" : "locked";
  }, [completedStepIds, currentStep]);

  useEffect(() => {
    setExpandedSections((prev) => initializeExpandedSectionState(prev, sections, currentStep));
  }, [sections, currentStep]);

  const toggleSection = useCallback((sectionId: string) => {
    setExpandedSections((prev) => ({
      ...prev,
      [sectionId]: !(prev[sectionId] ?? false),
    }));
  }, []);

  return (
    <aside className="w-[380px] shrink-0 px-4 pt-4 hidden xl:flex xl:flex-col z-10 overflow-y-auto">
      <div className="space-y-3">
        {sections.map((section, sectionIndex) => {
          if (section.steps.length === 1) {
            const step = section.steps[0];
            const status = getStatus(step.id);
            const isSelected = step.id === currentStep;

            return (
              <button
                type="button"
                key={section.id}
                onClick={() => {
                  void onStepClick(step.id);
                }}
                className={cn(
                  "application-form-panel border bg-white px-5 py-4 flex gap-4 items-center transition-all duration-200 text-left cursor-pointer w-full",
                  isSelected
                    ? "application-form-sidebar-panel-selected ring-[1.5px] ring-[#03346E] border-[#03346E] shadow-[0_2px_12px_rgba(3,52,110,0.08)]"
                    : "hover:bg-gray-50",
                )}
              >
                <div
                  className={cn(
                    "shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-sm font-semibold border-2 transition-all duration-200",
                    status === "complete" && "bg-[#03346E] border-[#03346E] text-white",
                    status === "in_progress" && "bg-[#03346E] border-[#03346E] text-white shadow-[0_0_0_4px_rgba(3,52,110,0.12)]",
                    status === "locked" && "bg-white border-gray-200 text-gray-500"
                  )}
                >
                  {status === "complete" ? <Check className="size-4" weight="bold" /> : sectionIndex + 1}
                </div>
                <div className="flex-1 min-w-0">
                  <p
                    className={cn(
                      "text-[15px]",
                      status === "in_progress" && "font-semibold text-[#03346E]",
                      status === "complete" && "font-medium text-gray-500",
                      status === "locked" && "font-medium text-gray-500"
                    )}
                  >
                    {step.name}
                  </p>
                </div>
              </button>
            );
          }

          const activeInSection = section.steps.some((step) => step.id === currentStep);
          const isExpanded = expandedSections[section.id] ?? activeInSection;
          const completedCount = section.steps.filter((step) => {
            return completedStepIds.has(step.id);
          }).length;
          const sectionComplete = completedCount === section.steps.length;

          return (
            <section
              key={section.id}
              className={cn(
                "application-form-panel border bg-white overflow-hidden transition-all duration-200",
                activeInSection
                  ? "application-form-sidebar-panel-selected ring-[1.5px] ring-[#03346E] border-[#03346E] shadow-[0_2px_12px_rgba(3,52,110,0.08)]"
                  : "hover:bg-gray-50"
              )}
            >
              <button
                type="button"
                onClick={() => toggleSection(section.id)}
                className="w-full flex items-center gap-4 px-5 py-4 text-left cursor-pointer"
              >
                {/* Circle badge — matches single-step card */}
                <div
                  className={cn(
                    "shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-sm font-semibold border-2 transition-all duration-200",
                    sectionComplete && "bg-[#03346E] border-[#03346E] text-white",
                    activeInSection && !sectionComplete && "bg-[#03346E] border-[#03346E] text-white shadow-[0_0_0_4px_rgba(3,52,110,0.12)]",
                    !sectionComplete && !activeInSection && "bg-white border-gray-200 text-gray-500"
                  )}
                >
                  {sectionComplete ? (
                    <Check className="size-4" weight="bold" />
                  ) : (
                    sectionIndex + 1
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p
                    className={cn(
                      "text-[15px] leading-tight truncate",
                      activeInSection && "font-semibold text-[#03346E]",
                      sectionComplete && !activeInSection && "font-medium text-gray-500",
                      !activeInSection && !sectionComplete && "font-medium text-gray-500"
                    )}
                  >
                    {section.title}
                  </p>
                </div>
                <ChevronDown
                  className={cn(
                    "h-4 w-4 shrink-0 text-gray-400 transition-transform duration-200",
                    isExpanded && "rotate-180 text-[#03346E]"
                  )}
                />
              </button>

              {isExpanded && (
                <div className="relative px-5 pb-3 pt-1">
                  {/* Vertical dashed connector — centered under the header circle (left-5 + 16px) */}
                  <div
                    aria-hidden
                    className="absolute left-[35px] top-3 bottom-4 w-0 border-l-2 border-dashed border-gray-200"
                  />
                  <div className="relative space-y-0.5">
                    {section.steps.map((step) => {
                      const status = getStatus(step.id);
                      const isSelected = step.id === currentStep;

                      return (
                        <button
                          type="button"
                          key={step.id}
                          onClick={() => {
                            void onStepClick(step.id);
                          }}
                          className={cn(
                            "relative w-full flex items-center gap-4 rounded-lg py-2 pr-2 text-left transition-colors cursor-pointer",
                            isSelected ? "bg-[#f5f9ff]" : "hover:bg-gray-50"
                          )}
                        >
                          {/* Child marker: substeps do not consume the main step numbers. */}
                          <span
                            className={cn(
                              "relative z-10 flex h-8 w-8 shrink-0 items-center justify-center transition-all",
                              status === "complete" && "text-[#03346E]",
                              status === "in_progress" && "rounded-full border-2 border-[#03346E] bg-white text-[#03346E] shadow-[0_0_0_3px_rgba(3,52,110,0.14)]",
                              status === "locked" && "rounded-full border-2 border-gray-200 bg-white text-gray-400"
                            )}
                          >
                            {status === "complete" ? (
                              <Check className="size-5" weight="bold" />
                            ) : status === "in_progress" ? (
                              <span className="h-2.5 w-2.5 rounded-full bg-[#03346E]" />
                            ) : (
                              <span className="h-2 w-2 rounded-full bg-gray-300" />
                            )}
                          </span>
                          <p
                            className={cn(
                              "text-[14px] leading-snug min-w-0 flex-1 truncate",
                              status === "in_progress" && "font-semibold text-[#03346E]",
                              status === "complete" && "font-medium text-gray-600",
                              status === "locked" && "font-medium text-gray-600"
                            )}
                          >
                            {step.name}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
          );
        })}
      </div>
    </aside>
  );
}

function GroupedMobileStepBar({
  sections,
  steps,
  currentStep,
  completedStepIds,
  onStepClick,
}: {
  sections: StepSectionDef[];
  steps: StepDef[];
  currentStep: number;
  completedStepIds: ReadonlySet<number>;
  onStepClick: StepClickHandler;
}) {
  const currentStepIndexById = useMemo(() => new Map(steps.map((step, index) => [step.id, index])), [steps]);
  const currentStepIndex = currentStepIndexById.get(currentStep);
  const currentSection = sections.find((section) => section.steps.some((step) => step.id === currentStep));
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({});
  const getStatus = useCallback((stepId: number): StepStatus => {
    return completedStepIds.has(stepId) ? "complete" : stepId === currentStep ? "in_progress" : "locked";
  }, [completedStepIds, currentStep]);
  const completedStepCount = steps.filter((step) => completedStepIds.has(step.id)).length;
  const progressPercent = Math.min(100, (completedStepCount / Math.max(steps.length, 1)) * 100);

  useEffect(() => {
    setExpandedSections((prev) => initializeExpandedSectionState(prev, sections, currentStep));
  }, [sections, currentStep]);

  const toggleSection = useCallback((sectionId: string) => {
    setExpandedSections((prev) => ({
      ...prev,
      [sectionId]: !(prev[sectionId] ?? false),
    }));
  }, []);

  return (
    <div className="xl:hidden mb-6 space-y-3">
      <div className="rounded-xl border border-[#efefef] bg-white p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] uppercase tracking-[0.15em] text-gray-400 font-semibold">
              {currentSection?.title ?? "Progress overview"}
            </p>
            <p className="mt-1 text-[15px] font-semibold leading-tight text-[#03346E] truncate">
              {currentStepIndex !== undefined
                ? steps[currentStepIndex]?.name
                : "Choose a step below"}
            </p>
          </div>
          <span className="shrink-0 inline-flex items-center rounded-full bg-[#03346E]/10 px-2.5 py-1 text-[12px] font-semibold tabular-nums text-[#03346E]">
            {currentStepIndex !== undefined ? `${currentStepIndex + 1} / ${steps.length}` : `— / ${steps.length}`}
          </span>
        </div>
        <SmoothProgressBar
          displayedProgress={progressPercent}
          showValue={false}
          className="mt-3"
          trackClassName="bg-gray-100"
          barClassName="bg-[#03346E]"
          size="xs"
        />
      </div>

      <div className="space-y-3">
        {sections.map((section, sectionIndex) => {
          if (section.steps.length === 1) {
            const step = section.steps[0];
            const status = getStatus(step.id);

            return (
              <button
                key={section.id}
                type="button"
                onClick={() => {
                  void onStepClick(step.id);
                }}
                className={cn(
                  "w-full rounded-xl border bg-white px-4 py-3.5 flex gap-3 items-center transition-all duration-200 text-left cursor-pointer",
                  status === "in_progress"
                    ? "ring-[1.5px] ring-[#03346E] border-[#03346E] shadow-[0_2px_12px_rgba(3,52,110,0.08)]"
                    : "border-[#efefef] active:bg-gray-50"
                )}
              >
                <div
                  className={cn(
                    "shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-sm font-semibold border-2 transition-all duration-200",
                    status === "complete" && "bg-[#03346E] border-[#03346E] text-white",
                    status === "in_progress" && "bg-[#03346E] border-[#03346E] text-white shadow-[0_0_0_4px_rgba(3,52,110,0.12)]",
                    status === "locked" && "bg-white border-gray-200 text-gray-500"
                  )}
                >
                  {status === "complete" ? <Check className="size-4" weight="bold" /> : sectionIndex + 1}
                </div>

                <div className="min-w-0 flex-1">
                  <p
                    className={cn(
                      "text-[15px] leading-tight truncate",
                      status === "in_progress" && "font-semibold text-[#03346E]",
                      status === "complete" && "font-medium text-gray-500",
                      status === "locked" && "font-medium text-gray-500"
                    )}
                  >
                    {step.name}
                  </p>
                </div>
              </button>
            );
          }

          const activeInSection = section.steps.some((step) => step.id === currentStep);
          const isExpanded = expandedSections[section.id] ?? activeInSection;
          const completedCount = section.steps.filter((step) => {
            return completedStepIds.has(step.id);
          }).length;
          const sectionComplete = completedCount === section.steps.length;

          return (
            <section
              key={section.id}
              className={cn(
                "rounded-xl border bg-white overflow-hidden transition-all duration-200",
                activeInSection
                  ? "ring-[1.5px] ring-[#03346E] border-[#03346E] shadow-[0_2px_12px_rgba(3,52,110,0.08)]"
                  : "border-[#efefef] active:bg-gray-50"
              )}
            >
              <button
                type="button"
                onClick={() => toggleSection(section.id)}
                className="w-full cursor-pointer px-4 py-3.5 flex items-center gap-3 text-left"
              >
                <div
                  className={cn(
                    "shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-sm font-semibold border-2 transition-all duration-200",
                    sectionComplete && "bg-[#03346E] border-[#03346E] text-white",
                    activeInSection && !sectionComplete && "bg-[#03346E] border-[#03346E] text-white shadow-[0_0_0_4px_rgba(3,52,110,0.12)]",
                    !sectionComplete && !activeInSection && "bg-white border-gray-200 text-gray-500"
                  )}
                >
                  {sectionComplete ? (
                    <Check className="size-4" weight="bold" />
                  ) : (
                    sectionIndex + 1
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p
                    className={cn(
                      "text-[15px] leading-tight truncate",
                      activeInSection && "font-semibold text-[#03346E]",
                      sectionComplete && !activeInSection && "font-medium text-gray-500",
                      !activeInSection && !sectionComplete && "font-medium text-gray-500"
                    )}
                  >
                    {section.title}
                  </p>
                </div>
                <ChevronDown
                  className={cn(
                    "h-4 w-4 shrink-0 text-gray-400 transition-transform duration-200",
                    isExpanded && "rotate-180 text-[#03346E]"
                  )}
                />
              </button>

              {isExpanded && (
                <div className="relative px-4 pb-3 pt-1">
                  {/* Dashed connector — centered under the 8×8 header circle (left-4 + 16px) */}
                  <div
                    aria-hidden
                    className="absolute left-[31px] top-3 bottom-4 w-0 border-l-2 border-dashed border-gray-200"
                  />
                  <div className="relative space-y-0.5">
                    {section.steps.map((step) => {
                      const status = getStatus(step.id);
                      const isSelected = step.id === currentStep;

                      return (
                        <button
                          key={step.id}
                          type="button"
                          onClick={() => {
                            void onStepClick(step.id);
                          }}
                          className={cn(
                            "relative w-full flex items-center gap-4 rounded-lg py-2 pr-2 text-left transition-colors",
                            isSelected ? "bg-[#f5f9ff]" : "active:bg-gray-50"
                          )}
                        >
                          {/* Child marker: substeps do not consume the main step numbers. */}
                          <span
                            className={cn(
                              "relative z-10 flex h-8 w-8 shrink-0 items-center justify-center transition-all",
                              status === "complete" && "text-[#03346E]",
                              status === "in_progress" && "rounded-full border-2 border-[#03346E] bg-white text-[#03346E] shadow-[0_0_0_3px_rgba(3,52,110,0.14)]",
                              status === "locked" && "rounded-full border-2 border-gray-200 bg-white text-gray-400"
                            )}
                          >
                            {status === "complete" ? (
                              <Check className="size-5" weight="bold" />
                            ) : status === "in_progress" ? (
                              <span className="h-2.5 w-2.5 rounded-full bg-[#03346E]" />
                            ) : (
                              <span className="h-2 w-2 rounded-full bg-gray-300" />
                            )}
                          </span>
                          <p
                            className={cn(
                              "text-[14px] leading-snug min-w-0 flex-1 truncate",
                              status === "in_progress" && "font-semibold text-[#03346E]",
                              status === "complete" && "font-medium text-gray-600",
                              status === "locked" && "font-medium text-gray-600"
                            )}
                          >
                            {step.name}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function FinalConfirmationPanel({
  isZh,
  liveAssistedTarget,
  liveAssistedEnabled,
  koreaPreflightTrusted,
  forceDryRun,
  missingFields,
  requirementsLoading,
  submittingMode,
  submitCheckState,
  submissionError,
  onSubmit,
}: {
  isZh: boolean;
  liveAssistedTarget: LiveAssistedTarget;
  liveAssistedEnabled: boolean;
  koreaPreflightTrusted: boolean;
  forceDryRun: boolean;
  missingFields: MissingApplicationField[];
  requirementsLoading: boolean;
  submittingMode: SubmissionMode | null;
  submitCheckState: SubmitCheckState;
  submissionError: string | null;
  onSubmit: (
    mode: SubmissionMode,
    taiwanOfficialTermsConsent?: TaiwanOfficialTermsConsentInput,
  ) => void | Promise<void>;
}) {
  const [taiwanEntryPromptAccepted, setTaiwanEntryPromptAccepted] = useState(false);
  const [taiwanTermsModalAccepted, setTaiwanTermsModalAccepted] = useState(false);
  const hasMissing = missingFields.length > 0;
  const isSubmitting = submittingMode !== null;
  const isChecking = submitCheckState === "checking";
  const hasLiveAssistedTarget = liveAssistedTarget !== null && !forceDryRun;
  const isKoreaEArrivalCard = liveAssistedTarget === "kr_arrival_card";
  const isTaiwan = liveAssistedTarget === "taiwan";
  const isJapanVjw = liveAssistedTarget === "jp_vjw";
  const liveDisabledReason = !hasLiveAssistedTarget
    ? (isZh ? "当前表单暂不支持 live assisted 官网辅助填写。" : "This form does not support live assisted official-site fill yet.")
    : isKoreaEArrivalCard && !koreaPreflightTrusted
      ? (isZh
          ? "请先从韩国 e-Arrival Card 资格预检进入此表单；直接打开表单不会创建 live 提交任务。"
          : "Complete the Korea e-Arrival Card eligibility check first. A direct form URL cannot create a live submission task.")
    : !liveAssistedEnabled
      ? isJapanVjw
        ? (isZh
            ? "日本线上入境与海关申报自动化入口正在进行合规审核；在取得数字厅认可前不会执行官网操作。"
            : "Visit Japan Web automation is under compliance review and will not access the official portal until delegated operation is authorized.")
        : (isZh
            ? "这个目的地的自动提交暂时暂停。点击“提交”后，你的申请会交给 VIZA 顾问，由顾问在官方网站为你提交。"
            : "Automatic submission for this destination is paused. When you click Submit, your application goes to a VIZA consultant, who files it on the official site for you.")
      : null;

  /* A destination whose automation is paused still submits: the server hands
     it to a VIZA consultant. Visit Japan Web is the exception, held for its
     compliance review. */
  const handOffWhilePaused = hasLiveAssistedTarget && !liveAssistedEnabled && !isJapanVjw;
  const submitMode: SubmissionMode = hasLiveAssistedTarget && liveAssistedEnabled ? "live_assisted" : "dry_run";
  // Missing answers are checked after the click so the final action never
  // becomes an unexplained dead end. Only an in-flight check/submission locks
  // the control against duplicate requests.
  const taiwanTermsReady =
    !isTaiwan || (taiwanEntryPromptAccepted && taiwanTermsModalAccepted);
  const submitDisabled = requirementsLoading || isSubmitting || isChecking || !taiwanTermsReady ||
    (isKoreaEArrivalCard && !koreaPreflightTrusted) ||
    (isJapanVjw && !liveAssistedEnabled);
  // Indonesia (migration 0209): VIZA fills the official site and the
  // applicant submits and pays there themselves.
  const isIndonesiaHandoff = liveAssistedTarget === "indonesia" && liveAssistedEnabled && !forceDryRun;
  const submitCopy = isIndonesiaHandoff
    ? isZh
      ? "点击“提交”后，VIZA 会在印尼官网填好你的申请，并按你在本页的同意勾选官方声明。最后由你本人打开官网核对、点击官方提交并缴纳官费；VIZA 不收费，也不会替你提交或付款。填写过程中可以随时取消。"
      : "When you click Submit, VIZA fills your application on the Indonesia official site and ticks the official declarations you accepted here. You then open the official site, review it, click the official Submit, and pay the government fee yourself. VIZA charges nothing and never submits or pays for you. You can cancel at any time while VIZA is filling."
    : forceDryRun
    ? isZh
      ? "这是隔离的云端演练，只验证 VIZA 与 Fly 提交链路，不会打开或填写官方 CEAC 网站。"
      : "This isolated cloud dry run verifies the VIZA-to-Fly submission path without opening or filling the official CEAC website."
    : isZh
      ? hasLiveAssistedTarget
        ? "点击“提交”后，VIZA 会创建真实官网提交任务，自动填写官方表单，并在本页显示进度和官方编号。"
        : "点击“提交”后，你的申请会交给 VIZA 顾问：顾问核对后在官方网站为你提交，并通过邮件告知进展。"
      : hasLiveAssistedTarget
        ? "Click Submit to create a real official-site submission job. VIZA fills the official form and shows progress and official evidence here."
        : "Click Submit to hand your application to a VIZA consultant, who checks it, files it on the official site for you, and emails you as it progresses.";

  return (
    <div className="space-y-6">
      <Alert variant={hasMissing ? "warning" : "info"}>
        <AlertIcon variant={hasMissing ? "warning" : "info"} />
        <AlertTitle>{isZh ? "最终确认" : "Final confirmation"}</AlertTitle>
        <AlertDescription>
          <p>
            {isChecking
              ? isZh
                ? "正在检查整份申请中的所有必填项。"
                : "Checking every required field in this application."
              : hasMissing
              ? isZh
                ? "提交前还需要补齐信息。请使用上方缺失信息分区的编辑图标返回对应步骤，保存后再回到这里提交。"
                : "Some information is still required. Use the edit icons in the missing-information sections above, save your changes, then return here to submit."
              : requirementsLoading
                ? isZh
                  ? "正在检查支持材料和当前表单状态。完成后才可以提交。"
                  : "Checking supporting documents and current form status. You can submit once this finishes."
              : submitCopy}
          </p>
          {hasMissing ? (
            <ul className="mt-3 list-disc space-y-1 pl-5">
              {missingFields.map((field) => (
                <li key={`${field.stepId}:${field.fieldName}`}>
                  {getApplicationFieldErrorMessage(field, {
                    country: isJapanVjw ? "japan" : null,
                    visaType: isJapanVjw ? "JP_VISIT_JAPAN_WEB" : null,
                    isZh,
                  })}
                </li>
              ))}
            </ul>
          ) : null}
        </AlertDescription>
      </Alert>

      {isTaiwan && (
        <div className="space-y-4 border-y border-[#d7e6fb] py-5">
          <div>
            <h3 className="text-base font-semibold text-[#0b2545]">
              {isZh ? "台湾官网条款授权" : "Taiwan official terms authorization"}
            </h3>
            <p className="mt-1 text-sm leading-relaxed text-[#3d5878]">
              {isZh
                ? "两项授权会分别记录。确认后，VIZA 会在后台填写台湾官网申请表并上传文件，然后停在最后一步：由你本人在官网输入验证码并点击「确认资料」送出。VIZA 不会替你提交或付款；取得官方申请编号后，这里才会显示已提交。"
                : "Each authorization is recorded separately. VIZA then fills the official Taiwan form and uploads your files in the background, and stops at the last step: you type the verification code and click “確認資料” on the official site yourself. VIZA never submits or pays for you; this page shows submitted only after the official application number appears."}
            </p>
          </div>
          <ApplicationCheckbox
            id="tw-entry-prompt-consent"
            name="tw-entry-prompt-consent"
            checked={taiwanEntryPromptAccepted}
            onCheckedChange={setTaiwanEntryPromptAccepted}
            required
            label={isZh
              ? "我同意 VIZA 确认台湾官网进入申请时显示的提示（蓝色 OK）。"
              : "I authorize VIZA to accept the official entry prompt (blue OK)."}
          />
          <ApplicationCheckbox
            id="tw-terms-modal-consent"
            name="tw-terms-modal-consent"
            checked={taiwanTermsModalAccepted}
            onCheckedChange={setTaiwanTermsModalAccepted}
            required
            label={isZh
              ? "我同意台湾官网条款弹窗，并授权 VIZA 勾选「同意上述条款」后点击「确定」。"
              : "I accept the official terms modal and authorize VIZA to check “Agree to the terms above” before clicking Confirm."}
          />
        </div>
      )}

      {submissionError ? (
        <Alert variant="warning">
          <AlertIcon variant="warning" />
          <AlertTitle>{isZh ? "提交未完成" : "Submission not completed"}</AlertTitle>
          <AlertDescription>
            <p>{submissionError}</p>
          </AlertDescription>
        </Alert>
      ) : null}

      <button
        type="button"
        disabled={submitDisabled}
        onClick={() => {
          const taiwanOfficialTermsConsent = isTaiwan
            ? {
                entryPromptAccepted: taiwanEntryPromptAccepted,
                termsModalAccepted: taiwanTermsModalAccepted,
              }
            : undefined;
          void Promise.resolve(onSubmit(submitMode, taiwanOfficialTermsConsent))
            .catch(() => undefined);
        }}
        className={cn(
          "flex min-h-12 w-full items-center justify-center rounded-full px-5 text-base font-semibold transition-colors",
          submitDisabled
            ? "cursor-not-allowed bg-gray-200 text-gray-500"
            : "bg-brand-500 text-white shadow-sm hover:bg-brand-600",
        )}
        title={liveDisabledReason ?? undefined}
      >
        {isChecking ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            {isZh ? "正在检查" : "Checking"}
          </>
        ) : submittingMode === submitMode ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            {isZh ? "正在提交" : "Submitting"}
          </>
        ) : (
          <>
            <ShieldCheck className="mr-2 h-4 w-4" />
            {isZh ? "提交" : "Submit"}
          </>
        )}
      </button>

      {hasLiveAssistedTarget && liveDisabledReason ? (
        <Alert variant={handOffWhilePaused ? "info" : "warning"}>
          <AlertIcon variant={handOffWhilePaused ? "info" : "warning"} />
          <AlertTitle>{handOffWhilePaused ? (isZh ? "将由顾问为你提交" : "A consultant will submit this for you") : (isZh ? "暂时无法提交" : "Cannot submit yet")}</AlertTitle>
          <AlertDescription>
            <p>{liveDisabledReason}</p>
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}



// ---------------------------------------------------------------------------
// Application data types
// ---------------------------------------------------------------------------

interface ApplicationState {
  applicationId: string | null;
  personal: Partial<PersonalInfoData>;
  passport: Partial<PassportData>;
  travel: Partial<TravelInfoData>;
  documents: Partial<Record<DocumentType, string>>;
  photo: string | null;
  confirmationNumber?: string;
  submittedAt?: string;
  submissionResult: SubmissionResult | null;
  submissionResultStatus: SubmissionResultStatus | null;
  applicationConsentPresent: boolean;
  applicationSignaturePresent: boolean;
  canadaPortalTermsConsentPresent: boolean;
}

interface SubmissionQueueJobInput {
  applicationId: string;
  country: string;
  visaType: string;
  mode: SubmissionMode;
  createdAt: string;
  locale: string;
  answerSnapshot?: Record<string, string>;
  taiwanOfficialTermsConsent?: TaiwanOfficialTermsConsentInput;
  intent?: SubmissionRetryIntent;
}

type SubmissionQueueJobResult = {
  scheduled: boolean;
  scheduledFor: string | null;
  jobId: string | null;
  queueStatus: string | null;
  provider: string | null;
  submissionResultStatus: SubmissionResultStatus;
  submissionResult: SubmissionResult | null;
};

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isVerifiedStoredSubmittedResult(
  value: unknown,
  input: Pick<SubmissionQueueJobInput, "country" | "visaType">,
): value is SubmissionResult {
  if (!isRecordValue(value)) return false;
  const status = typeof value.status === "string" ? value.status.trim().toLowerCase() : "";
  const country = typeof value.country === "string" ? value.country.trim() : "";
  if (!status || !country) return false;

  if (isDs160VisaType(input.visaType)) {
    const applicationId = value.applicationId;
    if (
      status !== "submitted" ||
      country.toUpperCase() !== "US" ||
      typeof applicationId !== "string" ||
      !applicationId.trim()
    ) {
      return false;
    }
  }

  return hasSuccessfulFormSubmission({
    country: input.country,
    visaType: input.visaType,
    submissionResultStatus: status,
    submissionResult: value,
  });
}

async function insertSubmissionQueueJob(
  input: SubmissionQueueJobInput,
): Promise<SubmissionQueueJobResult> {
  const response = await fetch(`/api/applications/${input.applicationId}/retry-submission`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mode: input.mode,
      country: input.country,
      visaType: input.visaType,
      // Keep retries on this VIZA application resumable. A fresh DS-160 uses
      // the separate new-application endpoint after a confirmed success.
      intent: input.intent ?? "retry",
      answerSnapshot: input.answerSnapshot,
      taiwanOfficialTermsConsent: input.taiwanOfficialTermsConsent,
    }),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as {
      error?: unknown;
      code?: unknown;
      missingFields?: unknown;
    } | null;
    const rawError = typeof payload?.error === "string"
      ? payload.error
      : `Submission queue creation failed with ${response.status}`;
    const koreaErrorMessagesZh: Record<string, string> = {
      kr_eac_arrival_date_required: "请填写抵达韩国的日期。",
      kr_eac_departure_date_required: "请填写离开韩国的日期。",
      kr_eac_invalid_date: "抵达和离境日期格式不正确，请重新选择日期。",
      kr_eac_departure_before_arrival: "离境日期不能早于抵达日期。",
      kr_eac_invalid_arrival_date: "抵达日期格式不正确，请重新选择日期。",
      kr_eac_arrival_date_past: "抵达日期已过期，请更新行程日期后再提交。",
      kr_eac_stay_address_required: "请重新搜索并选择韩国住宿地址，确认韩文地址、英文地址和 5 位邮编均已自动填写。",
      kr_eac_preflight_missing: "请先完成韩国 e-Arrival Card 资格确认。",
      kr_eac_preflight_not_needing_declaration: "资格确认结果显示当前无需提交韩国 e-Arrival Card。",
      kr_eac_preflight_invalid: "资格确认记录不完整，请重新完成资格确认。",
      kr_eac_preflight_load_failed: "暂时无法读取资格确认记录，请稍后重试。",
      kr_eac_date_load_failed: "暂时无法读取韩国行程信息，请稍后重试。",
      runner_cutover_paused: "真实提交服务正在短暂维护，请稍后再试。",
    };
    const isChineseKoreaSubmission = input.visaType === "KR_E_ARRIVAL_CARD"
      && input.locale.toLowerCase().startsWith("zh");
    const localizedError = isChineseKoreaSubmission
      ? koreaErrorMessagesZh[typeof payload?.code === "string" ? payload.code : ""]
        ?? (/not authenticated/i.test(rawError)
          ? "登录状态已过期，请刷新页面或重新登录后再提交。"
          : /disabled by environment configuration/i.test(rawError)
            ? "韩国 e-Arrival Card 真实提交功能暂未启用。"
            : "韩国 e-Arrival Card 提交请求未被接受，请稍后重试；你的表单内容已保存。")
      : localizedSubmissionAccessError(
          typeof payload?.code === "string" ? payload.code : undefined,
          rawError,
          input.locale.toLowerCase().startsWith("zh"),
        );
    const requestError = new Error(localizedError) as SubmissionQueueRequestError;
    requestError.code = typeof payload?.code === "string" ? payload.code : undefined;
    requestError.missingFields = Array.isArray(payload?.missingFields)
      ? payload.missingFields.flatMap((item) => {
          if (!item || typeof item !== "object" || Array.isArray(item)) return [];
          const candidate = item as Record<string, unknown>;
          if (typeof candidate.field !== "string" || !candidate.field.trim()) return [];
          return [{
            field: candidate.field,
            labelZh: typeof candidate.labelZh === "string" ? candidate.labelZh : undefined,
          }];
        })
      : undefined;
    throw requestError;
  }
  const payload = (await response.json().catch(() => null)) as {
    scheduled?: boolean;
    scheduledFor?: string | null;
    jobId?: unknown;
    queueStatus?: unknown;
    provider?: unknown;
    alreadySubmitted?: unknown;
    manual?: unknown;
    result?: SubmissionResult | null;
  } | null;
  if (payload?.alreadySubmitted === true) {
    const result = sanitizeCustomerSubmissionResult(payload.result);
    if (!isVerifiedStoredSubmittedResult(result, input)) {
      const requestError = new Error(
        localizedSubmissionAccessError(
          "already_submitted_result_invalid",
          "The existing submission result could not be verified.",
          input.locale.toLowerCase().startsWith("zh"),
        ),
      ) as SubmissionQueueRequestError;
      requestError.code = "already_submitted_result_invalid";
      throw requestError;
    }
    return {
      scheduled: false,
      scheduledFor: null,
      jobId: null,
      queueStatus: null,
      provider: typeof payload?.provider === "string" ? payload.provider : null,
      submissionResultStatus: "submitted",
      submissionResult: result,
    };
  }
  return {
    scheduled: Boolean(payload?.scheduled),
    scheduledFor: payload?.scheduledFor ?? null,
    jobId: typeof payload?.jobId === "string" ? payload.jobId : null,
    queueStatus: typeof payload?.queueStatus === "string" ? payload.queueStatus : null,
    provider: typeof payload?.provider === "string" ? payload.provider : null,
    submissionResultStatus: payload?.manual === true ? "processing" : payload?.scheduled ? "scheduled" : "waiting",
    submissionResult: payload?.result ?? null,
  };
}

async function prepareSubmissionAccess(applicationId: string, isZh: boolean): Promise<boolean> {
  const currentUrl = new URL(window.location.href);
  currentUrl.searchParams.set("applicationId", applicationId);
  currentUrl.searchParams.set("step", "review");
  currentUrl.searchParams.delete("orderId");
  const returnTo = `${currentUrl.pathname}${currentUrl.search}`;
  const response = await fetch(`/api/applications/${applicationId}/submission-access`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ returnTo }),
  });
  const payload = (await response.json().catch(() => null)) as {
    error?: unknown;
    code?: unknown;
  } | null;
  if (response.ok) return true;
  const rawError = typeof payload?.error === "string"
    ? payload.error
    : "Submission access needs attention before this application can continue.";
  throw new Error(localizedSubmissionAccessError(
    typeof payload?.code === "string" ? payload.code : undefined,
    rawError,
    isZh,
  ));
}


type LoadedApplicantProfile = UniversalProfileSnapshot & {
  id?: string | null;
  place_of_birth?: string | null;
  gender?: string | null;
};

const SGAC_NATIONALITY_PROFILE_ALIASES: Record<string, string> = {
  chn: "CHINESE",
  china: "CHINESE",
  chinese: "CHINESE",
  "people's republic of china": "CHINESE",
  "people’s republic of china": "CHINESE",
  prc: "CHINESE",
  中国: "CHINESE",
  中国籍: "CHINESE",
};

const COUNTRY_ALPHA3_TO_ALPHA2 = new Map(
  (countries.all as Array<{ alpha2: string; alpha3: string; status: string }>)
    .filter((country) => country.status !== "deleted")
    .map((country) => [country.alpha3.toLowerCase(), country.alpha2.toUpperCase()]),
);

function normalizeComparableValue(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function getFieldOptionValueMatch(field: WizardStep["fields"][number], rawValue: string): string | null {
  const normalized = normalizeComparableValue(rawValue);
  if (!normalized || !field.options) return null;

  const aliasValue =
    field.fieldName === "nationality"
      ? SGAC_NATIONALITY_PROFILE_ALIASES[normalized]
      : null;
  const candidates = new Set([normalized]);
  if (aliasValue) candidates.add(normalizeComparableValue(aliasValue));
  const alpha2 = COUNTRY_ALPHA3_TO_ALPHA2.get(normalized);
  if (alpha2) candidates.add(normalizeComparableValue(alpha2));

  for (const option of field.options) {
    if (typeof option === "string") {
      if (candidates.has(normalizeComparableValue(option))) return option;
      continue;
    }
    const optionValue = option.value;
    const optionComparables = [
      option.value,
      option.text,
      option.label_en,
      option.label_zh,
      option.official_label,
    ].filter((candidate): candidate is string => Boolean(candidate?.trim()));
    if (optionComparables.some((candidate) => candidates.has(normalizeComparableValue(candidate)))) {
      return optionValue;
    }
  }

  return null;
}

function normalizeAnswersToFieldOptions(answers: Record<string, string>, steps: WizardStep[]) {
  if (steps.length === 0) return answers;
  const next = { ...answers };
  for (const step of steps) {
    for (const field of step.fields) {
      const value = next[field.fieldName];
      if (!value?.trim()) continue;
      const matchedValue = getFieldOptionValueMatch(field, value);
      if (matchedValue) next[field.fieldName] = matchedValue;
    }
  }
  return next;
}

function applyCountrySpecificUniversalProfileAnswers(input: {
  answers: Record<string, string>;
  existingAnswers: Record<string, string>;
  profile: UniversalProfileSnapshot;
  country: string | null | undefined;
  visaType: string | null | undefined;
}) {
  if (!isMalaysiaMdacApplication(input.country, input.visaType)) return input.answers;
  if (input.existingAnswers.place_of_birth?.trim()) return input.answers;
  const profilePatch = buildMalaysiaMdacUniversalProfileAnswerPatch(input.profile);
  const stringPatch = Object.fromEntries(
    Object.entries(profilePatch).filter((entry): entry is [string, string] =>
      typeof entry[1] === "string",
    ),
  );
  return {
    ...input.answers,
    ...stringPatch,
  };
}

function recoverOrFormatServerActionError(
  error: unknown,
  fallbackMessage: string,
  stalePageMessage: string,
): string | null {
  if (attemptStaleServerActionReload(error)) return null;
  if (isStaleServerActionError(error)) return stalePageMessage;
  return error instanceof Error ? error.message : fallbackMessage;
}

function localizeApplicationAuthError(message: string, isZh: boolean): string {
  if (!/^(unauthorized|forbidden|not authenticated)$/iu.test(message.trim())) {
    return message;
  }
  return isZh
    ? "登录状态与当前申请的身份验证失败。请刷新页面后重新提交；你的表单内容已保留。"
    : "Your login session could not be verified for this application. Refresh the page and submit again; your answers have been preserved.";
}

type LoadedApplication = {
  id?: string | null;
  country?: string | null;
  visa_type?: string | null;
  status?: string | null;
  confirmation_number?: string | null;
  submitted_at?: string | null;
  submission_result?: unknown | null;
  submission_result_status?: string | null;
  application_consent_present?: boolean | null;
  application_signature_present?: boolean | null;
  canada_ircc_portal_terms_consent_present?: boolean | null;
  arrival_date?: string | null;
  departure_date?: string | null;
  port_of_entry?: string | null;
  purpose?: string | null;
  accommodation_name?: string | null;
  accommodation_address?: string | null;
};

function KoreaArrivalCardSchemaUnavailableNotice({ isZh }: { isZh: boolean }) {
  return (
    <main
      className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6"
      data-testid="korea-arrival-schema-unavailable"
    >
      <div className="rounded-2xl border border-[#e7edf5] bg-white p-6 shadow-[0_18px_45px_rgba(15,23,42,0.06)] sm:p-8">
        <h1 className="font-heading text-[28px] font-medium leading-tight tracking-[-0.7px] text-[#2f2f2f] sm:text-[34px]">
          {isZh ? "韩国 e-Arrival Card 表单暂不可用" : "Korea e-Arrival Card form is unavailable"}
        </h1>
        <p className="mt-4 text-[15px] leading-7 text-[#667085]">
          {isZh
            ? "当前环境没有加载韩国 e-Arrival Card 官方字段 schema。请先应用数据库 migration 和字段 seed，再重新打开此页面。"
            : "The Korea e-Arrival Card official field schema is not available in this environment. Apply the database migration and field seed, then reopen this page."}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/client/arrival-cards/south-korea"
            className="inline-flex items-center rounded-full bg-[#03346E] px-4 py-2.5 text-[14px] font-semibold text-white transition hover:bg-[#022754]"
          >
            {isZh ? "返回资格预检" : "Back to eligibility check"}
          </Link>
          <Link
            href="/client/destinations/south-korea"
            className="inline-flex items-center rounded-full border border-[#dce5f0] bg-white px-4 py-2.5 text-[14px] font-semibold text-[#03346E] transition hover:border-[#03346E]"
          >
            {isZh ? "返回韩国产品" : "Back to Korea products"}
          </Link>
        </div>
      </div>
    </main>
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

export default function ApplicationPage() {
  const router = useRouter();
  const t = useTranslations("application");
  const locale = useLocale();
  const draftAssistantMessageCopy = useMemo(
    () => ({
      complete: t("formAssistant.draftComplete"),
      question: (label: string, labelZh?: string) => t("formAssistant.draftQuestion", {
        label: locale.toLowerCase().startsWith("zh") ? (labelZh ?? label) : label,
      }),
    }),
    [locale, t],
  );
  const searchParams = useSearchParams();
  const jumpToReview = searchParams.get("step") === "review";
  const jumpToTeam = searchParams.get("step") === "team";
  const jumpToConfirmation = ["confirmation", "confirm", "status"].includes(searchParams.get("step") ?? "");
  const explicitApplicationId = searchParams.get("applicationId")?.trim() || null;
  const returnToParam = searchParams.get("returnTo")?.trim() || null;
  const isCompanionFlow = Boolean(explicitApplicationId && returnToParam);
  const teamNotice = searchParams.get("teamNotice");
  const explicitCountry =
    readApplicationRouteParam(searchParams, "country")?.toLowerCase() ?? null;
  const requestedVisaType =
    readApplicationRouteParam(searchParams, "visaType", "visa_type");
  const explicitVisaType = requestedVisaType
    ? resolveVisaFormSchemaVisaType(requestedVisaType, explicitCountry)
    : null;
  const explicitProductCountry = explicitVisaType
    ? getCanonicalApplicationProductCountry(
        explicitCountry ?? "",
        explicitVisaType,
      ) || explicitCountry
    : explicitCountry;
  const preferExplicitPackage = Boolean(explicitCountry || explicitVisaType);
  const isExplicitStatusView = Boolean(explicitApplicationId && jumpToConfirmation);
  // A link that names the application but not its visa would otherwise open
  // the applicant's current package (another country's form) around this
  // application's answers. Look the visa up and reopen the full link instead.
  const needsApplicationVisaRoute = Boolean(
    explicitApplicationId && !explicitVisaType && !isExplicitStatusView,
  );

  // DB-driven steps (loaded from visa_form_fields table)
  // Falls back to hardcoded STEPS if DB returns empty
  const [dbSteps, setDbSteps] = useState<WizardStep[]>([]);
  const [visaPackage, setVisaPackage] = useState<UserVisaPackage | null>(null);
  const [packageLoaded, setPackageLoaded] = useState(false);

  // When the URL names the application and visa, its context, saved answers
  // and documents depend only on that ID. Next.js runs a page's server actions
  // one at a time, so load all three in one action (parallel on the server)
  // as soon as the page opens, queued before the schema refresh. loadData and
  // the documents effect then use these in-flight results.
  const explicitPrefetchCountry = explicitVisaType
    ? getCanonicalApplicationProductCountry(explicitProductCountry ?? "indonesia", explicitVisaType)
    : null;
  const explicitPrefetchKey = explicitApplicationId && explicitVisaType && !isExplicitStatusView
    ? `${explicitApplicationId}|${explicitPrefetchCountry}|${explicitVisaType}`
    : null;
  const explicitPrefetchRef = useRef<{
    key: string;
    startedAt: number;
    context: ReturnType<typeof getTeamApplicationContext> | null;
    answers: ReturnType<typeof loadDynamicAnswers> | null;
    documents: ReturnType<typeof loadDocumentCenterData> | null;
  } | null>(null);
  useEffect(() => {
    if (!explicitApplicationId || !explicitPrefetchKey || !explicitVisaType || !explicitPrefetchCountry) return;
    if (explicitPrefetchRef.current?.key === explicitPrefetchKey) return;
    // Callers await these later; a rejection is handled there, not here.
    const tracked = <T,>(promise: Promise<T>): Promise<T> => {
      promise.catch(() => undefined);
      return promise;
    };
    const documentParams = { country: explicitPrefetchCountry, visaType: explicitVisaType };
    const bundle = loadApplicationFormBundle(explicitApplicationId, documentParams);
    // If the combined call fails, each part falls back to its own action.
    explicitPrefetchRef.current = {
      key: explicitPrefetchKey,
      startedAt: Date.now(),
      context: tracked(bundle.then(
        (result) => result.context,
        () => getTeamApplicationContext(explicitApplicationId),
      )),
      answers: tracked(bundle.then(
        (result) => result.answers,
        () => loadDynamicAnswers(explicitApplicationId),
      )),
      documents: tracked(bundle.then(
        (result) => result.documents,
        () => loadDocumentCenterData({
          applicationId: explicitApplicationId,
          ...documentParams,
          reuseProfileDocuments: true,
        }),
      )),
    };
  }, [explicitApplicationId, explicitPrefetchCountry, explicitPrefetchKey, explicitVisaType]);
  /** The prefetched context/answers for this exact application, used once. */
  const takePrefetched = useCallback(<K extends "context" | "answers">(
    kind: K,
    applicationId: string,
  ) => {
    const prefetch = explicitPrefetchRef.current;
    if (!prefetch || !prefetch.key.startsWith(`${applicationId}|`)) return null;
    const promise = prefetch[kind];
    prefetch[kind] = null;
    return promise as NonNullable<(typeof prefetch)[K]> | null;
  }, []);
  /** The prefetched documents for this application, shared while still fresh. */
  const prefetchedDocuments = useCallback((key: string) => {
    const prefetch = explicitPrefetchRef.current;
    if (!prefetch || prefetch.key !== key || Date.now() - prefetch.startedAt > 15_000) return null;
    return prefetch.documents;
  }, []);

  // Resolves once the first application-data load has finished (loading false).
  const initialFormDataGateRef = useRef<{ promise: Promise<void>; resolve: () => void } | null>(null);
  const waitForInitialFormData = useCallback((): Promise<void> => {
    if (!initialFormDataGateRef.current) {
      let resolve: () => void = () => undefined;
      const promise = new Promise<void>((settle) => { resolve = settle; });
      initialFormDataGateRef.current = { promise, resolve };
    }
    return initialFormDataGateRef.current.promise;
  }, []);

  useEffect(() => {
    if (!needsApplicationVisaRoute || !explicitApplicationId) return;
    let cancelled = false;
    void getTeamApplicationContext(explicitApplicationId)
      .then((context) => {
        if (cancelled) return;
        const country = context.ok ? context.application?.country : null;
        const visaType = context.ok ? context.application?.visa_type : null;
        if (country && visaType) {
          const query = new URLSearchParams(searchParams.toString());
          query.set("country", country);
          query.set("visaType", visaType);
          router.replace(`/client/application/long-form?${query.toString()}`);
        } else {
          setError(context.ok ? t("errors.noApplicationFound") : context.reason ?? t("errors.noApplicationFound"));
          setPackageLoaded(true);
          setLoading(false);
        }
      })
      .catch((error) => {
        attemptStaleServerActionReload(error);
      });
    return () => {
      cancelled = true;
    };
  }, [explicitApplicationId, needsApplicationVisaRoute, router, searchParams, t]);

  useEffect(() => {
    if (needsApplicationVisaRoute) return;
    let cancelled = false;
    let packageLookupFailed = false;
    setPackageLoaded(false);
    setDbSteps([]);
    const packagePromise: Promise<UserVisaPackage | null> =
      explicitVisaType || isExplicitStatusView
        ? Promise.resolve(null)
        : getUserVisaPackage().catch((error) => {
            attemptStaleServerActionReload(error);
            packageLookupFailed = true;
            return null;
          });
    if (!explicitVisaType && !isExplicitStatusView) {
      void packagePromise.then((pkg) => {
        if (cancelled) return;
        if (pkg) {
          setVisaPackage(pkg);
          return;
        }
        /* No destination chosen yet: send the applicant to the picker instead
           of opening an Indonesia C1 form they never asked for. */
        if (!packageLookupFailed && !explicitApplicationId) router.replace("/client/home");
      });
    }

    // A persisted submission/payment status view does not need the complete
    // form schema. Loading that schema can be slow (or temporarily unavailable)
    // for older packages such as Indonesia C1, and must not prevent the user
    // from seeing a terminal result or starting an explicit payment retry.
    if (isExplicitStatusView) {
      setDbSteps([]);
      setPackageLoaded(true);
      return () => {
        cancelled = true;
      };
    }

    // A single failed or empty schema response (a transient network/session
    // blip, or a deploy switching over) would otherwise mark the page loaded
    // with no form. Retry twice before giving up.
    const loadStepsWithRetry = async (
      visaType: string,
      country: string | null,
    ): Promise<WizardStep[]> => {
      const delaysMs = [700, 2000];
      for (let attempt = 0; ; attempt += 1) {
        try {
          const steps = await getVisaFormSteps(visaType, { country });
          if (steps.length > 0 || attempt >= delaysMs.length) return steps;
        } catch (error) {
          if (attempt >= delaysMs.length) throw error;
        }
        await new Promise((resolve) => window.setTimeout(resolve, delaysMs[attempt]));
        if (cancelled) return [];
      }
    };

    // Render a returning applicant's form from the browser copy of the schema
    // right away; the server copy below replaces it only if it changed.
    const cachedSteps = explicitVisaType
      ? readCachedFormSteps(explicitVisaType, explicitProductCountry)
      : null;
    if (cachedSteps) {
      setDbSteps(ensureVnPrearrivalOtherFlightFlow(cachedSteps));
      setPackageLoaded(true);
    }

    // Next.js runs a page's server actions one at a time. With a browser copy
    // the refresh is not urgent, so let the application data load first
    // (or wait at most 8s) instead of queueing it behind the refresh.
    const refreshAfterInitialData = (): Promise<void> =>
      Promise.race([
        waitForInitialFormData(),
        new Promise<void>((resolve) => window.setTimeout(resolve, 8_000)),
      ]);
    const stepsPromise = explicitVisaType
      ? (cachedSteps ? refreshAfterInitialData() : Promise.resolve())
          .then(() => loadStepsWithRetry(explicitVisaType, explicitProductCountry))
      : packagePromise.then((pkg) => loadStepsWithRetry(
          pkg?.visa_type ?? DEFAULT_INDONESIA_VISA_TYPE,
          pkg?.country ?? null,
        ));

    void stepsPromise
      .then((steps) => {
        if (cancelled || steps.length === 0) return;
        if (explicitVisaType) writeCachedFormSteps(explicitVisaType, explicitProductCountry, steps);
        if (cachedSteps && JSON.stringify(cachedSteps) === JSON.stringify(steps)) return;
        setDbSteps(ensureVnPrearrivalOtherFlightFlow(steps));
      })
      .catch((error) => {
        attemptStaleServerActionReload(error);
        // Silent fallback to hardcoded steps
      })
      .finally(() => {
        if (!cancelled) setPackageLoaded(true);
      });

    return () => {
      cancelled = true;
    };
  }, [
    explicitApplicationId,
    explicitProductCountry,
    explicitVisaType,
    isExplicitStatusView,
    needsApplicationVisaRoute,
    router,
    waitForInitialFormData,
  ]);

  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!loading) {
      waitForInitialFormData();
      initialFormDataGateRef.current?.resolve();
    }
  }, [loading, waitForInitialFormData]);
  const [currentStep, setCurrentStep] = useState(0);
  const [_completedUpTo, setCompletedUpTo] = useState(0);
  const [appState, setAppState] = useState<ApplicationState>({
    applicationId: null,
    personal: {},
    passport: {},
    travel: {},
    documents: {},
    photo: null,
    submissionResult: null,
    submissionResultStatus: null,
    applicationConsentPresent: false,
    applicationSignaturePresent: false,
    canadaPortalTermsConsentPresent: false,
  });
  const [saving, setSaving] = useState(false);
  const [autosaving, setAutosaving] = useState(false);
  const [autosaveFailed, setAutosaveFailed] = useState(false);
  const [submittingMode, setSubmittingMode] = useState<SubmissionMode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitMissingFields, setSubmitMissingFields] = useState<MissingApplicationField[]>([]);
  const [submitCheckState, setSubmitCheckState] = useState<SubmitCheckState>("idle");
  const [forceDryRun, setForceDryRun] = useState(false);
  const [koreaPreflightTrusted, setKoreaPreflightTrusted] = useState(false);
  // Dynamic form answers keyed by field_name
  const [dynamicAnswers, setDynamicAnswers] = useState<Record<string, string>>({});
  const [externalAnswerRevision, setExternalAnswerRevision] = useState(0);
  const [formAssistantState, setFormAssistantState] = useState<FormAssistantState | null>(null);
  const [formAssistantBusy, setFormAssistantBusy] = useState(false);
  const [formAssistantReloadKey, setFormAssistantReloadKey] = useState(0);
  const [formAssistantValidation, setFormAssistantValidation] = useState<FormAssistantValidationResponse | null>(null);
  const [formAssistantValidationDirty, setFormAssistantValidationDirty] = useState(false);
  const [formAssistantAnswerRevision, setFormAssistantAnswerRevision] = useState(0);
  const [formAssistantUnavailable, setFormAssistantUnavailable] = useState(false);
  const [aiFilledFieldNames, setAiFilledFieldNames] = useState<string[]>([]);
  const aiFilledFieldNameSet = useMemo(
    () => new Set(aiFilledFieldNames),
    [aiFilledFieldNames],
  );
  const [draftVersion, setDraftVersion] = useState(0);
  const [autosaveVersion, setAutosaveVersion] = useState(0);
  const [documentCenterData, setDocumentCenterData] = useState<DocumentCenterData | null>(null);
  const [documentCenterError, setDocumentCenterError] = useState<string | null>(null);
  const [documentCenterLoaded, setDocumentCenterLoaded] = useState(false);
  const [localPassportBioPageName, setLocalPassportBioPageName] = useState<string | null>(null);
  const initialStepResolvedRef = useRef(false);
  const loadDataRequestRef = useRef(0);
  const formAssistantDraftBootstrapRef = useRef<{
    key: string;
    promise: ReturnType<typeof ensureDraftApplication>;
  } | null>(null);
  const formAssistantHasValidatedRef = useRef(false);
  const formAssistantValidationInFlightRef = useRef(false);
  // One answer edit is enough to invalidate the current validation snapshot.
  // Additional keystrokes must not schedule a page render for every character;
  // the next validation request resets this latch before taking its snapshot.
  const formAssistantAnswersMarkedDirtyRef = useRef(false);
  const formAssistantValidationRefreshGuardRef = useRef(new FormAssistantValidationRefreshGuard());
  const formAssistantValidateRef = useRef<(() => Promise<FormAssistantValidationResponse>) | null>(null);
  const formAssistantDraftSyncPendingRef = useRef(false);
  const formAssistantRetryRef = useRef<{
    applicationId: string;
    text: string;
    idempotencyKey: string;
  } | null>(null);
  const profileIdRef = useRef<string | null>(null);
  const dynamicPersistedAnswersRef = useRef<Record<string, string>>({});
  const dynamicAnswersRef = useRef(dynamicAnswers);
  dynamicAnswersRef.current = dynamicAnswers;
  const dynamicDraftRef = useRef<Record<number, Record<string, string>>>({});
  const submittedReadOnlyRef = useRef(false);
  const externalDraftProtectionRef = useRef<{ fieldNames: Set<string>; expiresAt: number } | null>(null);
  const draftVersionTimerRef = useRef<number | null>(null);
  const autosaveTimerRef = useRef<number | null>(null);
  const lastAutosaveVersionRef = useRef(0);
  const autosaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const orderedDynamicSaveQueueRef = useRef<OrderedDynamicSaveQueue | null>(null);
  const autosaveRequestRef = useRef(0);
  const navigationSaveInFlightRef = useRef(false);
  const submitCheckInFlightRef = useRef(false);
  const hasLiveSaveActivityRef = useRef(false);
  const applicationContentRef = useRef<HTMLElement | null>(null);
  const contentAlignment = useContentAlignment(applicationContentRef);
  const formAssistantRef = useRef<HTMLDivElement | null>(null);
  const stepPanelRefs = useRef(new Map<number, HTMLDivElement>());
  const documentRequirementNavigationRef = useRef(0);

  if (orderedDynamicSaveQueueRef.current === null) {
    orderedDynamicSaveQueueRef.current = createOrderedDynamicSaveQueue(undefined, autosaveQueueRef);
  }

  const draftCacheContextRef = useRef({
    applicationId: appState.applicationId || explicitApplicationId,
    visaType: explicitVisaType ?? visaPackage?.visa_type ?? DEFAULT_INDONESIA_VISA_TYPE,
    country: explicitProductCountry ?? visaPackage?.country ?? "indonesia",
  });
  draftCacheContextRef.current = {
    applicationId: appState.applicationId || explicitApplicationId,
    visaType: explicitVisaType ?? visaPackage?.visa_type ?? DEFAULT_INDONESIA_VISA_TYPE,
    country: explicitProductCountry ?? visaPackage?.country ?? "indonesia",
  };
  const getApplicationDraftCacheScope = useCallback((applicationId?: string | null): ApplicationDraftCacheScope | null => {
    const context = draftCacheContextRef.current;
    const resolvedApplicationId = applicationId?.trim() || context.applicationId;
    if (!resolvedApplicationId) return null;
    return {
      applicationId: resolvedApplicationId,
      profileId: profileIdRef.current,
      country: getCanonicalApplicationProductCountry(context.country, context.visaType),
      visaType: context.visaType,
    };
  }, []);

  const markLiveSaveActivity = useCallback(() => {
    hasLiveSaveActivityRef.current = true;
  }, []);

  const scheduleDynamicDerivedRefresh = useCallback(() => {
    if (draftVersionTimerRef.current !== null) {
      window.clearTimeout(draftVersionTimerRef.current);
    }
    draftVersionTimerRef.current = window.setTimeout(() => {
      draftVersionTimerRef.current = null;
      startTransition(() => setDraftVersion((version) => version + 1));
    }, DYNAMIC_DERIVED_REFRESH_DEBOUNCE_MS);
  }, []);

  const markFormAssistantAnswersChanged = useCallback(() => {
    // A user can edit while the first validation request is still in flight.
    // Treat that edit as a new answer snapshot too, otherwise the response
    // captured before the edit would still pass the refresh guard.
    if (
      !formAssistantHasValidatedRef.current &&
      !formAssistantValidationInFlightRef.current
    ) return;
    if (formAssistantAnswersMarkedDirtyRef.current) return;
    formAssistantAnswersMarkedDirtyRef.current = true;
    const revision = formAssistantValidationRefreshGuardRef.current.markAnswersChanged();
    setFormAssistantAnswerRevision(revision);
    setFormAssistantValidationDirty(true);
  }, []);

  useEffect(() => {
    const hasActiveSave = saving || autosaving || autosaveFailed;
    if (!hasLiveSaveActivityRef.current) return;

    window.dispatchEvent(new CustomEvent("viza:live-save-status", {
      detail: {
        status: hasActiveSave ? "saving" : "saved",
      },
    }));
  }, [autosaveFailed, autosaving, saving]);

  useEffect(() => {
    const resetLiveSaveStatus = () => {
      hasLiveSaveActivityRef.current = false;
      window.dispatchEvent(new CustomEvent("viza:live-save-status", {
        detail: { status: "idle" },
      }));
    };

    resetLiveSaveStatus();
    return resetLiveSaveStatus;
  }, [explicitApplicationId, explicitCountry, explicitVisaType]);

  const setStepPanelRef = useCallback((stepId: number, node: HTMLDivElement | null) => {
    if (node) {
      stepPanelRefs.current.set(stepId, node);
    } else {
      stepPanelRefs.current.delete(stepId);
    }
  }, []);

  const scrollToStepPanel = useCallback((stepId: number, behavior: ScrollBehavior = "smooth") => {
    setCurrentStep(stepId);

    // The target may have just become visible because a conditional step was
    // added. Waiting one frame lets React commit it before we scroll.
    window.requestAnimationFrame(() => {
      const target = stepPanelRefs.current.get(stepId);
      if (!target) return;

      const firstPanel = Array.from(stepPanelRefs.current.values())
        .sort((left, right) => left.offsetTop - right.offsetTop)[0];
      if (target === firstPanel) {
        if (window.matchMedia("(min-width: 1024px)").matches && applicationContentRef.current) {
          applicationContentRef.current.scrollTo({ top: 0, behavior });
        } else {
          window.scrollTo({ top: 0, behavior });
        }
        return;
      }

      target.scrollIntoView({ behavior, block: "start" });
    });
  }, []);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(min-width: 1024px)");
    const originalHtmlOverflow = document.documentElement.style.overflow;
    const originalBodyOverflow = document.body.style.overflow;

    const syncPageScrollLock = () => {
      if (mediaQuery.matches) {
        document.documentElement.style.overflow = "hidden";
        document.body.style.overflow = "hidden";
        window.scrollTo({ top: 0 });
      } else {
        document.documentElement.style.overflow = originalHtmlOverflow;
        document.body.style.overflow = originalBodyOverflow;
      }
    };

    const keepWindowAtTop = () => {
      if (mediaQuery.matches && window.scrollY !== 0) {
        window.scrollTo({ top: 0 });
      }
    };

    syncPageScrollLock();
    mediaQuery.addEventListener("change", syncPageScrollLock);
    window.addEventListener("resize", syncPageScrollLock);
    window.addEventListener("scroll", keepWindowAtTop, { passive: true });

    return () => {
      mediaQuery.removeEventListener("change", syncPageScrollLock);
      window.removeEventListener("resize", syncPageScrollLock);
      window.removeEventListener("scroll", keepWindowAtTop);
      document.documentElement.style.overflow = originalHtmlOverflow;
      document.body.style.overflow = originalBodyOverflow;
    };
  }, []);

  const handleDynamicDraftChange = useCallback((
    stepId: number,
    data: Record<string, string>,
    options?: { merge?: boolean },
  ) => {
    if (submittedReadOnlyRef.current) return;
    const protection = externalDraftProtectionRef.current;
    let nextData = options?.merge
      ? mergeFormAssistantIssueDraft(dynamicDraftRef.current[stepId], data)
      : data;
    if (protection && protection.expiresAt >= Date.now()) {
      nextData = { ...nextData };
      for (const fieldName of protection.fieldNames) delete nextData[fieldName];
    } else if (protection) {
      externalDraftProtectionRef.current = null;
    }
    const previousDraft = dynamicDraftRef.current[stepId];
    const hasDraftChanged = !previousDraft
      || Object.keys(previousDraft).length !== Object.keys(nextData).length
      || Object.entries(nextData).some(([key, value]) => previousDraft[key] !== value);
    dynamicDraftRef.current[stepId] = nextData;
    const cacheScope = getApplicationDraftCacheScope();
    const pendingCache = cacheScope
      ? syncApplicationDraftCache(cacheScope, nextData, dynamicPersistedAnswersRef.current)
      : null;
    // Returning to the saved value still changes the visible branch. Compare
    // with the previous draft here; the persisted baseline only decides save work.
    if (hasDraftChanged) {
      formAssistantDraftSyncPendingRef.current = true;
      scheduleDynamicDerivedRefresh();
    }
    const manuallyChangedAiFields = new Set(
      Object.entries(nextData)
        .filter(([fieldName, value]) =>
          aiFilledFieldNames.includes(fieldName) && (dynamicAnswersRef.current[fieldName] ?? "") !== value,
        )
        .map(([fieldName]) => fieldName),
    );
    if (manuallyChangedAiFields.size > 0) {
      setAiFilledFieldNames((current) => current.filter((fieldName) => !manuallyChangedAiFields.has(fieldName)));
    }
    const hasChangedValue = Object.entries(nextData).some(
      ([fieldName, value]) => (dynamicAnswersRef.current[fieldName] ?? "") !== value,
    );
    if (hasChangedValue) {
      markFormAssistantAnswersChanged();
      setAutosaveFailed(false);
      // A server-side validation error describes the prior answer snapshot.
      // Once the applicant edits any field, remove that stale message; a new
      // submit attempt will surface a fresh, localized error if it still fails.
      setError(null);
    }
    if (hasChangedValue || pendingCache) {
      // The first unsaved change starts one 30-second flush window; later
      // edits join that same batch instead of resetting the timer.
      if (autosaveTimerRef.current === null) {
        autosaveTimerRef.current = window.setTimeout(() => {
          autosaveTimerRef.current = null;
          setAutosaveVersion((version) => version + 1);
        }, DYNAMIC_AUTOSAVE_INTERVAL_MS);
      }
    }
    setSubmitMissingFields((current) => current.length === 0 ? current : []);
  }, [
    aiFilledFieldNames,
    getApplicationDraftCacheScope,
    markFormAssistantAnswersChanged,
    scheduleDynamicDerivedRefresh,
  ]);

  useEffect(() => () => {
    if (draftVersionTimerRef.current !== null) window.clearTimeout(draftVersionTimerRef.current);
    if (autosaveTimerRef.current !== null) window.clearTimeout(autosaveTimerRef.current);
  }, []);

  const resolvedVisaType = explicitVisaType ?? visaPackage?.visa_type ?? DEFAULT_INDONESIA_VISA_TYPE;
  const resolvedCountry = getCanonicalApplicationProductCountry(
    explicitProductCountry ?? visaPackage?.country ?? "indonesia",
    resolvedVisaType,
  );
  const isTaiwanEntryPermit = resolvedVisaType === "TW_ENTRY_PERMIT";
  const isArrivalCardApplication = isDigitalArrivalCardApplication(resolvedCountry, resolvedVisaType);
  const isPhilippinesEtravel = isPhilippinesEtravelApplication(resolvedCountry, resolvedVisaType);
  const showDocumentStep = !isArrivalCardApplication || isPhilippinesEtravel;
  const showStandaloneDocumentStep = shouldShowStandaloneDocumentStep(showDocumentStep, resolvedVisaType);
  // Companion questions required by an official visa schema remain regular
  // dynamic form steps. The standalone VIZA Team workflow is deferred.
  const showTeamStep = false;
  const STEPS = useMemo<StepDef[]>(
    () => STEP_KEYS
      .filter((key) => showTeamStep || key !== "team")
      .map((key, id) => ({
        id,
        name: t(`steps.${key}.name`),
        description: t(`steps.${key}.description`),
        sourceName: key,
      })),
    [showTeamStep, t],
  );
  const isDs160Application = isDs160VisaType(resolvedVisaType);
  const normalizedCountryForLive = resolvedCountry.trim().toLowerCase();
  const isFranceSchengenApplication =
    isFranceVisasVisaType(resolvedVisaType) &&
    ["france", "fr", "法国"].includes(normalizedCountryForLive);
  const isVietnamEVisa = isVietnamEVisaApplication(resolvedCountry, resolvedVisaType);
  const isVietnamPrearrival = isVietnamPrearrivalApplication(resolvedCountry, resolvedVisaType);
  const isSgArrivalCard = isSgArrivalCardApplication(resolvedCountry, resolvedVisaType);
  const isKoreaEArrivalCard = isKoreaEArrivalCardApplication(resolvedCountry, resolvedVisaType);
  const isJapanVjwApplication = isJapanVisitJapanWebApplication(resolvedCountry, resolvedVisaType);
  const isKenyaEtaProduct = isKenyaEtaApplication(resolvedCountry, resolvedVisaType);
  const koreaSchemaFieldNames = dbSteps.flatMap((step) => step.fields.map((field) => field.fieldName));
  const koreaSchemaUnavailable = isKoreaArrivalCardSchemaUnavailable({
    isKoreaArrivalCard: isKoreaEArrivalCard,
    schemaLoadComplete: packageLoaded,
    schemaFieldNames: koreaSchemaFieldNames,
  });

  const formAssistantSchemaFieldCount = dbSteps.reduce((count, step) => count + step.fields.length, 0);
  const formAssistantReadOnly = hasSuccessfulFormSubmission({
    country: resolvedCountry,
    visaType: resolvedVisaType,
    submissionResultStatus: appState.submissionResultStatus,
    submissionResult: appState.submissionResult,
  });
  submittedReadOnlyRef.current = formAssistantReadOnly;
  // While a submission job is queued or running, answers must not change under it.
  const submissionInFlight = isSubmissionInFlight({
    submissionResultStatus: appState.submissionResultStatus,
    submissionResult: appState.submissionResult,
  });
  const answersLocked = formAssistantReadOnly || submissionInFlight;
  // A submission can run for many minutes; never sign the user out under it.
  useIdleLogoutPause(submissionInFlight || (saving && submittingMode !== null));
  const handlePolledSubmissionResult = useCallback((update: {
    status: SubmissionResultStatus | null;
    result: SubmissionResult;
  }) => {
    // Polling remains available when Realtime disconnects. Its verified result
    // must lock the form as well as update the result card.
    setAppState((previous) => previous.submissionResult === update.result &&
      previous.submissionResultStatus === update.status
      ? previous
      : {
          ...previous,
          submissionResult: update.result,
          submissionResultStatus: update.status,
        });
  }, []);
  const formAssistantEligible =
    !koreaSchemaUnavailable &&
    (!isKoreaEArrivalCard || koreaPreflightTrusted || formAssistantReadOnly) &&
    canUseFormAssistant({
      applicationId: appState.applicationId,
      visaType: resolvedVisaType,
      schemaFieldCount: formAssistantSchemaFieldCount,
    });
  const showFormFillingAssistant = formAssistantEligible && !formAssistantUnavailable;

  useEffect(() => {
    const applicationId = appState.applicationId;
    if (!formAssistantEligible || !applicationId) {
      setFormAssistantState(null);
      setAiFilledFieldNames([]);
      setFormAssistantUnavailable(false);
      return;
    }
    const controller = new AbortController();
    setFormAssistantUnavailable(false);
    setFormAssistantBusy(true);
    fetch(`/api/applications/${applicationId}/form-assistant?locale=${encodeURIComponent(locale)}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Form assistant returned ${response.status}`);
        return response.json() as Promise<FormAssistantState>;
      })
      .then((state) => {
        if (controller.signal.aborted) return;
        const preparedState = prepareFormAssistantState(state, { readOnly: formAssistantReadOnly });
        if (formAssistantReadOnly) {
          setFormAssistantState(preparedState);
        } else {
          // The server's current prompt can lag behind a saved/manual draft
          // after a refresh. Reconcile it against the same schema and answer
          // snapshot rendered by this page before exposing it to the user.
          const draftAnswers = {
            ...dynamicAnswersRef.current,
            ...collectDraftAnswers(dynamicDraftRef.current),
          };
          setFormAssistantState(reconcileDraftFormAssistantState(preparedState, {
            answers: draftAnswers,
            dbSteps,
            country: resolvedCountry,
            visaType: resolvedVisaType,
            messageCopy: draftAssistantMessageCopy,
          }));
        }
        setAiFilledFieldNames(state.aiFilledFieldNames);
      })
      .catch((assistantError) => {
        if (!controller.signal.aborted) {
          console.warn("Unable to load form assistant", assistantError);
          setFormAssistantUnavailable(true);
          setFormAssistantState(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setFormAssistantBusy(false);
      });
    return () => controller.abort();
  }, [
    appState.applicationId,
    dbSteps,
    formAssistantEligible,
    formAssistantReadOnly,
    formAssistantReloadKey,
    draftAssistantMessageCopy,
    locale,
    resolvedCountry,
    resolvedVisaType,
  ]);

  // A concurrent Server Action refresh can remount the client subtree after a
  // successful assistant request and leave the card in its empty 0 / 0 shell.
  // Recover that state automatically instead of asking the applicant to reload.
  useEffect(() => {
    if (
      !formAssistantEligible ||
      !appState.applicationId ||
      formAssistantBusy ||
      formAssistantUnavailable ||
      formAssistantState
    ) return;
    const retryTimer = window.setTimeout(() => {
      setFormAssistantReloadKey((key) => key + 1);
    }, 1_500);
    return () => window.clearTimeout(retryTimer);
  }, [
    appState.applicationId,
    formAssistantBusy,
    formAssistantEligible,
    formAssistantState,
    formAssistantUnavailable,
  ]);
  const isMalaysiaMdac = isMalaysiaMdacApplication(resolvedCountry, resolvedVisaType);
  const isThailandTdac = isThailandTdacApplication(resolvedCountry, resolvedVisaType);
  const isUkStandardVisitor = isUkStandardVisitorApplication(resolvedCountry, resolvedVisaType);
  const isIndonesiaEVisa = isIndonesiaEVisaApplication(resolvedCountry, resolvedVisaType);
  const preserveIndonesiaReview =
    isIndonesiaEVisa || isIndonesiaEVisaApplication(explicitCountry, requestedVisaType);
  const liveAssistedTarget: LiveAssistedTarget = isDs160Application
    ? "ds160"
    : isFranceSchengenApplication
      ? "france"
      : isUkStandardVisitor
        ? "uk"
      : isVietnamEVisa
        ? "vietnam"
        : isVietnamPrearrival
          ? "vn_prearrival"
        : isSgArrivalCard
          ? "sgac"
        : isKoreaEArrivalCard
          ? "kr_arrival_card"
          : isMalaysiaMdac
            ? "mdac"
            : isThailandTdac
              ? "tdac"
              : isPhilippinesEtravel
                ? "phetravel"
                : isIndonesiaEVisa
                  ? "indonesia"
                  : isTaiwanEntryPermit
                    ? "taiwan"
                  : isJapanVjwApplication
                    ? "jp_vjw"
                  : isKenyaEtaProduct
                    ? "ke_eta"
                  : null;
  const liveAssistedEnabled = liveAssistedTarget === "ds160"
    ? DS160_LIVE_ASSISTED_ENABLED
    : liveAssistedTarget === "france"
      ? FRANCE_LIVE_ASSISTED_ENABLED
      : liveAssistedTarget === "uk"
        ? UK_LIVE_ASSISTED_ENABLED
      : liveAssistedTarget === "vietnam"
        ? VN_LIVE_ASSISTED_ENABLED
        : liveAssistedTarget === "vn_prearrival"
          ? VN_PREARRIVAL_LIVE_ASSISTED_ENABLED
        : liveAssistedTarget === "sgac"
          ? SGAC_LIVE_ASSISTED_ENABLED
        : liveAssistedTarget === "kr_arrival_card"
          ? KOREA_E_ARRIVAL_CARD_LIVE_ASSISTED_ENABLED
          : liveAssistedTarget === "mdac"
            ? MDAC_LIVE_ASSISTED_ENABLED
            : liveAssistedTarget === "tdac"
              ? TDAC_LIVE_ASSISTED_ENABLED
              : liveAssistedTarget === "phetravel"
                ? PH_ETRAVEL_LIVE_ASSISTED_ENABLED
                : liveAssistedTarget === "indonesia"
                  ? INDONESIA_LIVE_ASSISTED_ENABLED
                  : liveAssistedTarget === "taiwan"
                    ? TAIWAN_LIVE_ASSISTED_ENABLED
                  : liveAssistedTarget === "jp_vjw"
                    ? JP_VJW_LIVE_ASSISTED_ENABLED
                  : liveAssistedTarget === "ke_eta"
                    ? KE_ETA_LIVE_ASSISTED_ENABLED
                  : false;

  useEffect(() => {
    const href = buildApplicationFormHref(
      "/client/application/long-form",
      searchParams.toString(),
      {
        country: resolvedCountry,
        visaType: getFormVisaType(resolvedVisaType),
      },
    );
    if (href) setRecentApplicationFormHref(href);
  }, [
    resolvedCountry,
    resolvedVisaType,
    searchParams,
  ]);

  // Use DB-driven steps when available, otherwise fall back to hardcoded
  const useDynamic = dbSteps.length > 0;
  const tDyn = useTranslations("application.dynamicSteps");
  const tApp = useTranslations("application");
  const isZhInterface = locale.toLowerCase().startsWith("zh");
  // Indices for the extra steps appended after DB-driven form steps
  const documentStepIndex = dbSteps.length;
  const teamStepIndex = dbSteps.length + (showStandaloneDocumentStep ? 1 : 0);
  const reviewStepIndex = teamStepIndex + (showTeamStep ? 1 : 0);
  const statusStepIndex = reviewStepIndex;
  const fallbackTeamStepIndex = 4;
  const fallbackReviewStepIndex = showTeamStep ? 5 : 4;
  const fallbackStatusStepIndex = fallbackReviewStepIndex;

  const pendingDynamicDrafts = useMemo(
    () => {
      void draftVersion;
      return collectDraftAnswers(dynamicDraftRef.current);
    },
    [draftVersion],
  );
  const dynamicAnswerSnapshot = useMemo(
    () => ({ ...dynamicAnswers, ...pendingDynamicDrafts }),
    [dynamicAnswers, pendingDynamicDrafts],
  );
  useEffect(() => {
    if (!useDynamic || formAssistantReadOnly || formAssistantBusy || !formAssistantDraftSyncPendingRef.current) return;

    // Manual edits are intentionally reconciled on the existing draft
    // debounce cadence. Updating the assistant on every keystroke would
    // recreate its message list and make the large form feel sluggish.
    const draftAnswers = {
      ...dynamicAnswersRef.current,
      ...collectDraftAnswers(dynamicDraftRef.current),
    };
    formAssistantDraftSyncPendingRef.current = false;
    setFormAssistantState((current) => {
      if (!current) return current;
      return reconcileDraftFormAssistantState(current, {
        answers: draftAnswers,
        dbSteps,
        country: resolvedCountry,
        visaType: resolvedVisaType,
        messageCopy: draftAssistantMessageCopy,
      });
    });
  }, [
    dbSteps,
    draftAssistantMessageCopy,
    draftVersion,
    formAssistantBusy,
    formAssistantReadOnly,
    resolvedCountry,
    resolvedVisaType,
    useDynamic,
  ]);
  // Cross-section gates must see the current draft, not the 30-second save
  // snapshot. Restrict the override to structural DS-160 inputs so ordinary
  // typing keeps sibling DynamicStepForm props stable.
  const ds160CrossStepSignature = useMemo(() => {
    if (!isDs160VisaType(resolvedVisaType)) return "{}";
    return JSON.stringify(Object.fromEntries(Object.entries(dynamicAnswerSnapshot)
      .filter(([key]) => /^(?:nationality_country|nationality|current_nationality|other_nationality|other_nationality_country(?:__\d+)?|date_of_birth|dateOfBirth|marital_status|has_specific_plans|has_specific_travel_plans|intended_length_of_stay_units?)$/.test(key))
      .sort(([left], [right]) => left.localeCompare(right))));
  }, [dynamicAnswerSnapshot, resolvedVisaType]);
  const dynamicFormPrefill = useMemo(() => {
    if (ds160CrossStepSignature === "{}") return dynamicAnswers;
    const currentControllers = JSON.parse(ds160CrossStepSignature) as Record<string, string>;
    return { ...dynamicAnswers, ...currentControllers };
  }, [dynamicAnswers, ds160CrossStepSignature]);
  const visibleDynamicSteps = useMemo(
    () => (useDynamic ? getVisibleDynamicSteps(dbSteps, dynamicAnswerSnapshot, resolvedVisaType) : []),
    [dbSteps, dynamicAnswerSnapshot, resolvedVisaType, useDynamic],
  );
  // Draft answers change on the typing cadence, but most edits do not change
  // which schema steps are visible. Keep the step list reference stable until
  // that visibility set (or the schema itself) actually changes so downstream
  // navigation effects do not rebind on every draft snapshot.
  const visibleDynamicStepKey = useMemo(
    () => visibleDynamicSteps.map(({ sourceIndex }) => sourceIndex).join(","),
    [visibleDynamicSteps],
  );
  // The signature intentionally replaces the array dependency: answer edits
  // can recreate the same visible-step list without changing navigation.
  const stableVisibleDynamicSteps = useMemo(
    () => visibleDynamicSteps,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dbSteps, useDynamic, visibleDynamicStepKey],
  );
  const firstFormStepId = useDynamic ? (stableVisibleDynamicSteps[0]?.sourceIndex ?? 0) : 0;
  const passportBioPageDocument = useMemo(
    () =>
      documentCenterData?.documents.find((document) =>
        document.documentType === "passport_copy" ||
        document.requirementKey === "passport_copy"
      ) ?? null,
    [documentCenterData],
  );
  const hasUniversalPassportPrefill = Boolean(
    appState.passport.passportNumber ||
    dynamicAnswers.passport_number ||
    dynamicAnswers.passportNumber ||
    dynamicAnswers.travel_document_number,
  );
  const passportOcrInitialFileName =
    localPassportBioPageName ??
    passportBioPageDocument?.filename ??
    null;
  const passportOcrInitialUploaded = Boolean(
    localPassportBioPageName ||
    passportBioPageDocument,
  );
  const hasPassportUploadField = Boolean(
    useDynamic &&
      dbSteps[firstFormStepId]?.fields?.some((field) => field.fieldName === "passport_upload"),
  );
  const showPassportOcrUpload =
    hasPassportUploadField || !hasUniversalPassportPrefill || passportOcrInitialUploaded;

  // Steps in DB source order — used only to build the grouped sections.
  // The displayed/navigated list (`effectiveSteps` below) is reordered to
  // match the grouped section order so the sidebar numbers stay sequential
  // (1, 2, 3, 4…) instead of jumping (e.g. 1, 2, 5, 3, 4).
  const sourceOrderedSteps = useMemo<StepDef[]>(
    () =>
      useDynamic
        ? [
          ...stableVisibleDynamicSteps.map(({ step, sourceIndex }) => ({
          id: sourceIndex,
          sourceName: step.stepName,
          name: localizeDynamicStepName(step.stepName, {
            isZhInterface,
            visaType: resolvedVisaType,
            translate: tDyn,
          }),
          description: tApp("dynamicStepDescription", { count: step.fields.length }),
        })),
        ...(showStandaloneDocumentStep
          ? [
              {
                id: documentStepIndex,
                sourceName: "Supporting Documents",
                name: isPhilippinesEtravel && isZhInterface
                  ? "附加材料"
                  : tDyn.has("Supporting Documents") ? tDyn("Supporting Documents" as never) : isZhInterface ? "材料" : "Documents",
                description: tApp.has("documentsStepDescription") ? tApp("documentsStepDescription" as never) : "Upload required and optional supporting documents",
              },
            ]
          : []),
        ...(showTeamStep
          ? [
              {
                id: teamStepIndex,
                sourceName: "Team",
                name: tApp.has("steps.team.name") ? tApp("steps.team.name" as never) : "Team",
                description: tApp.has("teamStepDescription") ? tApp("teamStepDescription" as never) : "Add or review companions",
              },
            ]
          : []),
        {
          id: reviewStepIndex,
          sourceName: "Review",
          name: resolvedVisaType === "VN_PREARRIVAL_DECLARATION"
            ? VN_PREARRIVAL_DYNAMIC_STEP_NAME_ZH.Review
            : isPhilippinesEtravel && isZhInterface
              ? "核对信息"
            : tDyn.has("Review") ? tDyn("Review" as never) : isZhInterface ? "审核申请" : "Review Application",
          description: tApp.has("reviewStepDescription") ? tApp("reviewStepDescription" as never) : "Review, confirm, and submit your details",
        },
      ]
        : [...STEPS],
    [
      documentStepIndex,
      reviewStepIndex,
      showStandaloneDocumentStep,
      showTeamStep,
      STEPS,
      teamStepIndex,
      resolvedVisaType,
      isPhilippinesEtravel,
      isZhInterface,
      tApp,
      tDyn,
      useDynamic,
      stableVisibleDynamicSteps,
    ],
  );

  const dynamicSectionTitles = useMemo(
    () => ({
      personal: tApp.has("dynamicSections.personal") ? tApp("dynamicSections.personal" as never) : "Personal",
      travel: tApp.has("dynamicSections.travel") ? tApp("dynamicSections.travel" as never) : "Travel",
      stay: tApp.has("dynamicSections.stay") ? tApp("dynamicSections.stay" as never) : isZhInterface ? "停留信息" : "Stay",
      travelCompanions: tApp.has("dynamicSections.travelCompanions") ? tApp("dynamicSections.travelCompanions" as never) : "Travel Companions",
      previousTravel: tApp.has("dynamicSections.previousTravel") ? tApp("dynamicSections.previousTravel" as never) : "Previous U.S. Travel",
      addressAndPhone: tApp.has("dynamicSections.addressAndPhone") ? tApp("dynamicSections.addressAndPhone" as never) : "Address and Phone",
      passport: tApp.has("dynamicSections.passport") ? tApp("dynamicSections.passport" as never) : "Passport",
      usContact: tApp.has("dynamicSections.usContact") ? tApp("dynamicSections.usContact" as never) : "U.S. Contact",
      family: tApp.has("dynamicSections.family") ? tApp("dynamicSections.family" as never) : "Family",
      workEducationTraining: tApp.has("dynamicSections.workEducationTraining") ? tApp("dynamicSections.workEducationTraining" as never) : "Work / Education / Training",
      securityAndBackground: tApp.has("dynamicSections.securityAndBackground") ? tApp("dynamicSections.securityAndBackground" as never) : "Security and Background",
      documents: tApp.has("dynamicSections.documents") ? tApp("dynamicSections.documents" as never) : isZhInterface ? "材料" : "Documents",
      photo: tApp.has("dynamicSections.photo") ? tApp("dynamicSections.photo" as never) : "Upload Photo",
      review: tApp.has("dynamicSections.review") ? tApp("dynamicSections.review" as never) : "Review",
      team: tApp.has("dynamicSections.team") ? tApp("dynamicSections.team" as never) : "Team",
      confirmation: tApp.has("dynamicSections.confirmation") ? tApp("dynamicSections.confirmation" as never) : "Confirmation",
    } satisfies Record<StepSectionKey, string>),
    [isZhInterface, tApp],
  );

  const groupedSections = useMemo(
    () => {
      if (!useDynamic) return [];
      if (isTaiwanEntryPermit) return buildTaiwanEntryPermitSections(sourceOrderedSteps);
      const sections = buildApplicationStepSections(sourceOrderedSteps, dynamicSectionTitles);
      if (isPhilippinesEtravel) {
        return sections.map((section) =>
          section.steps.some((step) =>
            step.sourceName === "Customs Declaration" || step.sourceName === "Declaration Signature",
          )
            ? { ...section, title: isZhInterface ? "海关申报与签名" : "Customs Declaration and Signature" }
            : section,
        );
      }
      if (!isIndonesiaEVisa) return sections;

      return sections.map((section, index) =>
        index === 0 && section.key === "review"
          ? { ...section, title: isZhInterface ? "申请" : "Apply" }
          : section,
      );
    },
    [dynamicSectionTitles, isIndonesiaEVisa, isPhilippinesEtravel, isTaiwanEntryPermit, isZhInterface, sourceOrderedSteps, useDynamic],
  );

  // Final list of steps in display order: flattened from grouped sections so
  // the sidebar index matches navigation order. Falls back to source order
  // for the hardcoded (non-DB) flow.
  const effectiveSteps = useMemo<StepDef[]>(
    () => useDynamic
      ? groupedSections.flatMap((section) => section.steps)
      : sourceOrderedSteps,
    [groupedSections, sourceOrderedSteps, useDynamic],
  );

  // The displayed step list intentionally waits for the debounced draft
  // snapshot. Submission is an explicit boundary, though, so a branch toggle
  // made immediately before clicking Submit must still be reflected in the
  // synchronous completeness walk. Rebuild only the dynamic step definitions
  // here; the static document/review steps already have stable ids.
  const getCurrentEffectiveSteps = useCallback((answers: Record<string, string>) => {
    if (!useDynamic) return effectiveSteps;

    const currentVisibleDynamicSteps = getVisibleDynamicSteps(dbSteps, answers, resolvedVisaType);
    const currentVisibleDynamicStepKey = currentVisibleDynamicSteps
      .map(({ sourceIndex }) => sourceIndex)
      .join(",");
    if (currentVisibleDynamicStepKey === visibleDynamicStepKey) return effectiveSteps;

    const sourceStepsById = new Map(sourceOrderedSteps.map((step) => [step.id, step]));
    const currentDynamicSteps = currentVisibleDynamicSteps.map(({ step, sourceIndex }) =>
      sourceStepsById.get(sourceIndex) ?? {
        id: sourceIndex,
        sourceName: step.stepName,
        name: localizeDynamicStepName(step.stepName, {
          isZhInterface,
          visaType: resolvedVisaType,
          translate: tDyn,
        }),
        description: tApp("dynamicStepDescription", { count: step.fields.length }),
      },
    );
    const staticSteps = effectiveSteps.filter((step) => step.id >= documentStepIndex);
    return [...currentDynamicSteps, ...staticSteps];
  }, [
    dbSteps,
    documentStepIndex,
    effectiveSteps,
    isZhInterface,
    resolvedVisaType,
    sourceOrderedSteps,
    tApp,
    tDyn,
    useDynamic,
    visibleDynamicStepKey,
  ]);

  const tabCompletion = useMemo(
    () => computeAllTabCompletion({
      dbSteps,
      effectiveSteps,
      answers: dynamicAnswerSnapshot,
      documentCenterData,
      documentsLoaded: documentCenterLoaded,
      submittedAt: appState.submittedAt,
      submissionResultStatus: appState.submissionResultStatus,
      applicationConsentPresent: appState.applicationConsentPresent,
      applicationSignaturePresent: appState.applicationSignaturePresent,
      canadaPortalTermsConsentPresent: appState.canadaPortalTermsConsentPresent,
      country: resolvedCountry,
      visaType: resolvedVisaType,
      documentStepId: documentStepIndex,
      reviewStepId: reviewStepIndex,
      teamStepId: teamStepIndex,
      confirmationStepId: statusStepIndex,
      showDocumentStep: showStandaloneDocumentStep,
      showTeamStep,
    }),
    [
      appState.submissionResultStatus,
      appState.submittedAt,
      appState.applicationConsentPresent,
      appState.applicationSignaturePresent,
      appState.canadaPortalTermsConsentPresent,
      dbSteps,
      documentCenterData,
      documentCenterLoaded,
      documentStepIndex,
      dynamicAnswerSnapshot,
      effectiveSteps,
      resolvedCountry,
      resolvedVisaType,
      reviewStepIndex,
      showStandaloneDocumentStep,
      showTeamStep,
      statusStepIndex,
      teamStepIndex,
    ],
  );
  const completedStepIds = useMemo(
    () => new Set(tabCompletion.completedStepIds),
    [tabCompletion.completedStepIds],
  );
  const visibleMissingFields = submitMissingFields.length > 0
    ? submitMissingFields
    : tabCompletion.missingFields;
  const confirmationMissingFields = forceDryRun
    ? visibleMissingFields.filter((item) => item.stepId !== documentStepIndex)
    : visibleMissingFields;
  const automaticPastDateValidation = useMemo(() => {
    if (!useDynamic) return null;
    const result = validateApplicationAnswers({
      steps: dbSteps,
      answers: dynamicAnswerSnapshot,
      visaType: resolvedVisaType,
      locale,
      submittedAt: appState.submittedAt,
    });
    const errors = result.errors.filter((issue) => issue.code === "date_before_today");
    if (errors.length === 0) return null;
    return {
      ...result,
      errors,
      warnings: [],
      canReview: false,
      validationId: "automatic-past-travel-date-review",
    } satisfies FormAssistantValidationResponse;
  }, [appState.submittedAt, dbSteps, dynamicAnswerSnapshot, locale, resolvedVisaType, useDynamic]);
  const reviewValidation = useMemo<FormAssistantValidationResponse | null>(() => {
    if (!automaticPastDateValidation) return formAssistantValidation;
    if (!formAssistantValidation) return automaticPastDateValidation;
    return {
      ...formAssistantValidation,
      errors: [
        ...automaticPastDateValidation.errors,
        ...formAssistantValidation.errors,
      ],
      canReview: false,
    };
  }, [automaticPastDateValidation, formAssistantValidation]);
  const formAssistantFieldReviewIssues = useMemo(
    () => buildFormAssistantFieldReviewIssues(
      formAssistantValidationDirty ? null : reviewValidation,
      stableVisibleDynamicSteps.map(({ step }) => step),
    ),
    [formAssistantValidationDirty, reviewValidation, stableVisibleDynamicSteps],
  );
  const formAssistantFieldReviewIssueMap = useMemo(
    () => new Map(formAssistantFieldReviewIssues.map((issue) => [issue.fieldName, issue])),
    [formAssistantFieldReviewIssues],
  );
  const formAssistantFieldLocations = useMemo(() => {
    const locations = new Map<string, { field: VisaFormFieldRow; step: WizardStep; stepIndex: number }>();
    dbSteps.forEach((step, stepIndex) => {
      step.fields.forEach((field) => locations.set(field.fieldName, { field, step, stepIndex }));
    });
    return locations;
  }, [dbSteps]);
  const formAssistantDisplayValidation = useMemo(() => {
    if (!formAssistantValidation || formAssistantValidationDirty) return null;
    const expand = (
      issues: FormAssistantValidationResponse["errors"],
      severity: "error" | "warning",
    ): FormAssistantDisplayValidationIssue[] => issues.flatMap((issue) => {
      const fieldNames = issue.fieldNames ?? [];
      return fieldNames.length > 0
        ? fieldNames.map((fieldName) => ({
            id: `${issue.code}:${fieldName}`,
            fieldName,
            message: issue.message,
            severity,
          }))
        : [{ id: issue.code, message: issue.message, severity }];
    });
    return {
      errors: expand(formAssistantValidation.errors, "error"),
      warnings: expand(formAssistantValidation.warnings, "warning"),
      warningsAcknowledged: formAssistantValidation.canReview,
      dirty: false,
    };
  }, [formAssistantValidation, formAssistantValidationDirty]);
  const formFieldsComplete = useMemo(
    () => tabCompletion.missingFields.every((item) => item.stepId >= documentStepIndex),
    [documentStepIndex, tabCompletion.missingFields],
  );
  const formAssistantReadinessProgress = useMemo(() => {
    const formProgress = getAssistantProgress(dbSteps, dynamicAnswerSnapshot);
    // A durable submission is historical evidence. Do not re-grade it against
    // today's date or later profile/schema changes, which can make a completed
    // application appear incomplete after the fact.
    if (formAssistantReadOnly) {
      return { completed: formProgress.total, total: formProgress.total };
    }
    // Required-field progress must not count a non-empty value that final
    // validation already rejects (for example an incomplete Japan address).
    // Otherwise the assistant can show 100% while Submit immediately returns
    // the applicant to the form.
    const invalidAnsweredCount = tabCompletion.missingFields.filter((item) =>
      item.reason === "invalid" && Boolean(dynamicAnswerSnapshot[item.fieldName]?.trim()),
    ).length;
    const validatedFormProgress = {
      completed: Math.max(0, formProgress.completed - invalidAnsweredCount),
      total: formProgress.total,
    };
    if (!showStandaloneDocumentStep) return validatedFormProgress;
    const documentProgress = getRequiredDocumentProgress(documentCenterData);
    return {
      completed: validatedFormProgress.completed + documentProgress.completed,
      total: validatedFormProgress.total + documentProgress.total,
    };
  }, [
    dbSteps,
    documentCenterData,
    dynamicAnswerSnapshot,
    formAssistantReadOnly,
    showStandaloneDocumentStep,
    tabCompletion.missingFields,
  ]);
  const formAssistantDisplayProgress = formAssistantReadOnly
    ? toSubmittedFormAssistantProgress(formAssistantReadinessProgress)
    : formAssistantReadinessProgress;
  const missingRequiredDocumentKeys = useMemo(
    () => showStandaloneDocumentStep
      ? getMissingRequiredDocumentRequirementKeys(documentCenterData)
      : [],
    [documentCenterData, showStandaloneDocumentStep],
  );
  const applicationReadyForAssistantReview =
    (!showStandaloneDocumentStep || documentCenterLoaded) &&
    tabCompletion.missingFields.length === 0;
  const lastVisibleFormStepId = stableVisibleDynamicSteps.at(-1)?.sourceIndex ?? null;
  const invalidFieldNamesByStep = useMemo(() => {
    if (submitCheckState !== "invalid") return EMPTY_INVALID_FIELD_NAMES_BY_STEP;
    const fieldsByStep = new Map<number, Set<string>>();

    for (const item of confirmationMissingFields) {
      const fieldNames = fieldsByStep.get(item.stepId) ?? new Set<string>();
      fieldNames.add(item.fieldName);
      fieldsByStep.set(item.stepId, fieldNames);
    }
    return fieldsByStep;
  }, [confirmationMissingFields, submitCheckState]);
  const invalidFieldMessagesByStep = useMemo(() => {
    if (submitCheckState !== "invalid") return EMPTY_INVALID_FIELD_MESSAGES_BY_STEP;
    const messagesByStep = new Map<number, Map<string, string>>();

    for (const item of confirmationMissingFields) {
      const fieldMessages = messagesByStep.get(item.stepId) ?? new Map<string, string>();
      fieldMessages.set(item.fieldName, getApplicationFieldErrorMessage(item, {
        country: resolvedCountry,
        visaType: resolvedVisaType,
        isZh: isZhInterface,
      }));
      messagesByStep.set(item.stepId, fieldMessages);
    }
    return messagesByStep;
  }, [
    confirmationMissingFields,
    isZhInterface,
    resolvedCountry,
    resolvedVisaType,
    submitCheckState,
  ]);
  const showSubmissionStatusStep = shouldShowSubmissionStatusStep({
    submittedAt: appState.submittedAt,
    submissionResultStatus: appState.submissionResultStatus,
    submissionResult: appState.submissionResult,
  });
  // A submission/status card must never replace the saved application review.
  // This applies uniformly to pending, payment, handoff, success, retry, and
  // failure states across every long-form country workflow.
  const showReviewAlongsideSubmissionStatus = shouldShowReviewAlongsideSubmissionStatus();

  useEffect(() => {
    if (loading || effectiveSteps.length === 0) return;
    setCompletedUpTo(getContiguousCompletedCount(effectiveSteps, completedStepIds));
  }, [completedStepIds, effectiveSteps, loading]);

  useEffect(() => {
    loadDataRequestRef.current += 1;
    setLoading(true);
    setError(null);
    setCurrentStep(0);
    setCompletedUpTo(0);
    profileIdRef.current = null;
    dynamicPersistedAnswersRef.current = {};
    dynamicAnswersRef.current = {};
    dynamicDraftRef.current = {};
    formAssistantDraftSyncPendingRef.current = false;
    setDynamicAnswers({});
    if (draftVersionTimerRef.current !== null) {
      window.clearTimeout(draftVersionTimerRef.current);
      draftVersionTimerRef.current = null;
    }
    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    lastAutosaveVersionRef.current = 0;
    setKoreaPreflightTrusted(!isKoreaEArrivalCard);
    setSubmitCheckState("idle");
    setSubmitMissingFields([]);
    setFormAssistantValidation(null);
    setFormAssistantValidationDirty(false);
    setFormAssistantAnswerRevision(0);
    setFormAssistantBusy(false);
    formAssistantHasValidatedRef.current = false;
    formAssistantValidationInFlightRef.current = false;
    formAssistantAnswersMarkedDirtyRef.current = false;
    formAssistantValidationRefreshGuardRef.current.reset();
    initialStepResolvedRef.current = false;
    setAppState((prev) => ({
      ...prev,
      applicationId: null,
      confirmationNumber: undefined,
      submittedAt: undefined,
      submissionResult: null,
      submissionResultStatus: null,
      applicationConsentPresent: false,
      applicationSignaturePresent: false,
      canadaPortalTermsConsentPresent: false,
    }));
  }, [explicitApplicationId, isKoreaEArrivalCard, resolvedCountry, resolvedVisaType]);

  const loadData = useCallback(async () => {
    const requestId = ++loadDataRequestRef.current;
    const isLatestRequest = () => loadDataRequestRef.current === requestId;

    try {
      let profile: LoadedApplicantProfile | null = null;
      let application: LoadedApplication | null = null;
      let preloadedAnswers: {
        applicationId: string;
        answers: Record<string, string>;
      } | null = null;

      if (explicitApplicationId) {
        const context = await (
          takePrefetched("context", explicitApplicationId) ??
          getTeamApplicationContext(explicitApplicationId)
        );
        if (!context.ok || !context.application || !context.profile) {
          if (isLatestRequest()) {
            setError(context.reason ?? t("errors.noApplicationFound"));
          }
          return;
        }
        profile = context.profile as LoadedApplicantProfile;
        application = context.application as LoadedApplication;
      } else {
        const context = await loadApplicationFormContext(resolvedCountry, resolvedVisaType, {
          preferExplicit: preferExplicitPackage,
        });
        if (context.error) {
          if (isLatestRequest()) setError(context.error);
          return;
        }
        profile = (context.profile as LoadedApplicantProfile | null) ?? null;
        application = (context.application as LoadedApplication | null) ?? null;
        if (context.answersApplicationId && context.answers) {
          preloadedAnswers = {
            applicationId: context.answersApplicationId,
            answers: context.answers,
          };
        }
      }

      if (
        !koreaSchemaUnavailable &&
        canCreateKoreaArrivalCardDraft({
          isKoreaArrivalCard: isKoreaEArrivalCard,
          preflightTrusted: koreaPreflightTrusted,
          explicitApplicationId: Boolean(explicitApplicationId),
        }) &&
        shouldBootstrapFormAssistantDraft({
          applicationId: application?.id,
          country: resolvedCountry,
          visaType: resolvedVisaType,
          hasFormSchema: dbSteps.some((step) => step.fields.length > 0),
        })
      ) {
        const bootstrapKey = `${resolvedCountry}:${resolvedVisaType}`;
        if (formAssistantDraftBootstrapRef.current?.key !== bootstrapKey) {
          formAssistantDraftBootstrapRef.current = {
            key: bootstrapKey,
            promise: ensureDraftApplicationTracked(resolvedCountry, resolvedVisaType, {
              preferExplicit: preferExplicitPackage,
            }),
          };
        }
        const draftResult = await formAssistantDraftBootstrapRef.current.promise;
        if (draftResult.error || !draftResult.applicationId) {
          formAssistantDraftBootstrapRef.current = null;
          throw new Error(draftResult.error ?? t("errors.noApplicationFound"));
        }
        application = {
          ...(application ?? {}),
          id: draftResult.applicationId,
          country: resolvedCountry,
          visa_type: resolvedVisaType,
          status: "draft",
        };
      }

      if (application?.id && preferExplicitPackage) {
        if (!applicationIdentityMatches(application, resolvedCountry, resolvedVisaType)) {
          if (isLatestRequest()) {
            setError(
              isZhInterface
                ? "当前申请与页面国家不一致。为避免提交到错误的官网，系统已停止本次操作，请从“我的申请”重新打开正确申请。"
                : "This application does not match the country shown on the page. Submission was stopped to prevent filing with the wrong official portal. Reopen the correct application from My Applications.",
            );
          }
          return;
        }
      }

      if (!isLatestRequest()) return;
      // Pin the Indonesia application this page resolved, so a refresh or a
      // later save keeps editing the same row (and its uploaded documents)
      // instead of re-resolving to a sibling application.
      if (
        !explicitApplicationId &&
        application?.id &&
        isIndonesiaEVisaApplication(resolvedCountry, resolvedVisaType)
      ) {
        const pinned = new URLSearchParams(window.location.search);
        pinned.set("applicationId", application.id);
        window.history.replaceState(window.history.state, "", `?${pinned.toString()}`);
      }
      profileIdRef.current = profile?.id ?? null;
      setForceDryRun(application?.purpose === "VIZA_PLACEHOLDER_DRY_RUN");

      if (profile) {
        // Load DS-160 answers from visa_application_answers first (the source of truth)
        let ds160Answers: Record<string, string> = {};
        if (application?.id) {
          if (preloadedAnswers?.applicationId === application.id) {
            ds160Answers = preloadedAnswers.answers;
          } else {
            const { answers } = await (
              takePrefetched("answers", application.id) ??
              loadDynamicAnswers(application.id)
            );
            ds160Answers = answers;
          }
          if (
            isLatestRequest() &&
            isKoreaEArrivalCard &&
            validateKoreaEArrivalPreflight(ds160Answers).ok
          ) {
            setKoreaPreflightTrusted(true);
          }
        }
        const serverAnswers = { ...ds160Answers };
        const cacheScope = getApplicationDraftCacheScope(application?.id);
        const cachedDraft = cacheScope ? readApplicationDraftCache(cacheScope) : null;
        const hydratedAnswers = cachedDraft
          ? { ...serverAnswers, ...cachedDraft.answers }
          : serverAnswers;
        if (cachedDraft) {
          // The cache contains only edits that were not confirmed by the
          // server. Overlay it before both dynamic and hardcoded hydration so
          // a refresh cannot show a mixed old/new application.
          ds160Answers = hydratedAnswers;
        }
        const serverUniversalDynamicAnswers = applyCountrySpecificUniversalProfileAnswers({
          answers: mergeUniversalProfileIntoAnswers(serverAnswers, profile),
          existingAnswers: serverAnswers,
          profile,
          country: resolvedCountry,
          visaType: resolvedVisaType,
        });
        const persistedDynamicAnswers = normalizeAnswersToFieldOptions(
          serverUniversalDynamicAnswers,
          dbSteps,
        );
        const universalDynamicAnswers = applyCountrySpecificUniversalProfileAnswers({
          answers: mergeUniversalProfileIntoAnswers(hydratedAnswers, profile),
          existingAnswers: hydratedAnswers,
          profile,
          country: resolvedCountry,
          visaType: resolvedVisaType,
        });
        const mergedDynamicAnswers = normalizeAnswersToFieldOptions(universalDynamicAnswers, dbSteps);
        const profileFallback = profile;

        if (!isLatestRequest()) return;

        // Hydrate hardcoded steps from DS-160 answers first, falling back to profile/application
        const a = ds160Answers;
        setAppState((prev) => ({
          ...prev,
          applicationId: application?.id ?? prev.applicationId,
          personal: {
            surname: a.surname || profileFallback?.full_name?.split(" ").slice(-1)[0] || "",
            givenNames: a.given_names || profileFallback?.full_name?.split(" ").slice(0, -1).join(" ") || "",
            fullNameNativeAlphabet: a.full_name_native_alphabet || "",
            sex: a.sex || profileFallback?.gender || "",
            maritalStatus: a.marital_status || "",
            dateOfBirth: a.date_of_birth || profileFallback?.date_of_birth || "",
            cityOfBirth: a.city_of_birth || profileFallback?.place_of_birth || "",
            stateOfBirth: a.state_of_birth || "",
            countryOfBirth: a.country_of_birth || "",
            nationality: a.nationality_country || profileFallback?.nationality || "",
          },
          passport: {
            passportDocumentType: a.passport_document_type || "",
            passportNumber: a.passport_number || profileFallback?.passport_number || "",
            passportBookNumber: a.passport_book_number || "",
            passportIssuingCountry: a.passport_issuing_country || profileFallback?.passport_issuing_country || "",
            passportIssuanceCity: a.passport_issuance_city || "",
            passportIssuanceDate: a.passport_issuance_date || profileFallback?.passport_issue_date || "",
            passportExpirationDate: a.passport_expiration_date || profileFallback?.passport_expiry_date || "",
          },
          travel: {
            purposeOfTrip: a.purpose_of_trip || application?.purpose || "",
            arrivalDate: application?.arrival_date || "",
            departureDate: application?.departure_date || "",
            arrivalCity: a.arrival_city || application?.port_of_entry || "",
            accommodationName: a.planned_location || application?.accommodation_name || "",
            usAddressStreet1: a.us_address_street1 || application?.accommodation_address || "",
            usAddressCity: a.us_address_city || "",
            usAddressState: a.us_address_state || "",
            usAddressZip: a.us_address_zip || "",
          },
          confirmationNumber: application?.confirmation_number ?? undefined,
          submittedAt: application?.submitted_at ?? prev.submittedAt,
          submissionResult:
            (sanitizeCustomerSubmissionResult(application?.submission_result) as
              | SubmissionResult
              | null) ?? prev.submissionResult,
          submissionResultStatus:
            (application?.submission_result_status as SubmissionResultStatus | null) ??
            prev.submissionResultStatus,
          applicationConsentPresent: Boolean(application?.application_consent_present),
          applicationSignaturePresent: Boolean(application?.application_signature_present),
          canadaPortalTermsConsentPresent: Boolean(
            application?.canada_ircc_portal_terms_consent_present,
          ),
        }));

        if (!initialStepResolvedRef.current) {
          const shouldOpenConfirmation = shouldShowSubmissionStatusStep({
            submittedAt: application?.submitted_at ?? null,
            submissionResultStatus:
              (application?.submission_result_status as SubmissionResultStatus | null) ?? null,
            submissionResult:
              (sanitizeCustomerSubmissionResult(application?.submission_result) as
                | SubmissionResult
                | null) ?? null,
          });
          scrollToStepPanel(shouldOpenConfirmation ? statusStepIndex : 0, "auto");
          initialStepResolvedRef.current = true;
        }

        // Set dynamic answers for the dynamic form steps
        if (Object.keys(mergedDynamicAnswers).length > 0) {
          dynamicPersistedAnswersRef.current = persistedDynamicAnswers;
          dynamicAnswersRef.current = mergedDynamicAnswers;
          setDynamicAnswers(mergedDynamicAnswers);
          if (cachedDraft && Object.keys(cachedDraft.answers).length > 0 && autosaveTimerRef.current === null) {
            autosaveTimerRef.current = window.setTimeout(() => {
              autosaveTimerRef.current = null;
              setAutosaveVersion((version) => version + 1);
            }, DYNAMIC_AUTOSAVE_INTERVAL_MS);
          }
          if (ds160Answers["photo_path"]) {
            setAppState((prev) => ({ ...prev, photo: ds160Answers["photo_path"] }));
          }
        }
      }
    } catch (err) {
      console.error("Failed to load application data", err);
      const message = recoverOrFormatServerActionError(
        err,
        t("errors.noApplicationFound"),
        t("errors.stalePage"),
      );
      if (message && isLatestRequest()) setError(message);
    } finally {
      if (isLatestRequest()) setLoading(false);
    }
  }, [
    dbSteps,
    explicitApplicationId,
    isKoreaEArrivalCard,
    isZhInterface,
    koreaSchemaUnavailable,
    koreaPreflightTrusted,
    preferExplicitPackage,
    resolvedCountry,
    resolvedVisaType,
    getApplicationDraftCacheScope,
    scrollToStepPanel,
    statusStepIndex,
    t,
    takePrefetched,
  ]);

  useEffect(() => {
    if (!packageLoaded || isExplicitStatusView) return;
    void loadData();
  }, [isExplicitStatusView, loadData, packageLoaded]);

  // Honor deep links from redirects: once steps + any prefilled answers have
  // loaded, jump directly to the requested Review/Team/Confirmation step.
  const [reviewJumpHandled, setReviewJumpHandled] = useState(false);
  useEffect(() => {
    if ((!jumpToReview && !jumpToTeam && !jumpToConfirmation) || reviewJumpHandled || loading) return;
    const targetId = jumpToConfirmation
      ? (useDynamic
          ? (effectiveSteps.find((s) => s.sourceName === "Confirmation")?.id ?? statusStepIndex)
          : fallbackStatusStepIndex)
      : jumpToTeam && showTeamStep
      ? (useDynamic
          ? (effectiveSteps.find((s) => s.sourceName === "Team")?.id ?? teamStepIndex)
          : fallbackTeamStepIndex)
      : useDynamic
        ? (effectiveSteps.find((s) => s.sourceName === "Review")?.id ?? reviewStepIndex)
        : fallbackReviewStepIndex;
    scrollToStepPanel(targetId, "auto");
    setCompletedUpTo((c) => Math.max(c, targetId));
    setReviewJumpHandled(true);
  }, [
    effectiveSteps,
    jumpToReview,
    jumpToTeam,
    loading,
    reviewJumpHandled,
    reviewStepIndex,
    showTeamStep,
    fallbackReviewStepIndex,
    fallbackStatusStepIndex,
    fallbackTeamStepIndex,
    jumpToConfirmation,
    teamStepIndex,
    statusStepIndex,
    scrollToStepPanel,
    useDynamic,
  ]);

  useEffect(() => {
    if (!useDynamic || effectiveSteps.length === 0) return;
    if (effectiveSteps.some((step) => step.id === currentStep)) return;

    const fallbackStep = [...effectiveSteps].reverse().find((step) => step.id < currentStep) ?? effectiveSteps[0];
    if (fallbackStep && fallbackStep.id !== currentStep) {
      scrollToStepPanel(fallbackStep.id, "auto");
      const fallbackIndex = effectiveSteps.findIndex((step) => step.id === fallbackStep.id);
      if (fallbackIndex >= 0) {
        setCompletedUpTo((current) => Math.min(current, fallbackIndex));
      }
    }
  }, [currentStep, effectiveSteps, scrollToStepPanel, useDynamic]);

  // Merge only submission fields from Realtime updates. Re-fetching the whole
  // application on every runner stage update remounts the large form tree and
  // makes the submission progress UI appear to restart.
  useEffect(() => {
    const applicationId = appState.applicationId;
    if (!applicationId) return;

    const supabase = createClient();

    const channel = supabase
      .channel(`application-page-realtime:${applicationId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "applications",
          filter: `id=eq.${applicationId}`,
        },
        (payload) => {
          const updated = payload.new as LoadedApplication;
          if (updated.id && updated.id !== applicationId) return;

          setAppState((previous) => {
            const nextApplicationId = updated.id ?? previous.applicationId;
            const nextConfirmationNumber =
              updated.confirmation_number ?? previous.confirmationNumber;
            const nextSubmittedAt = updated.submitted_at ?? previous.submittedAt;
            const nextSubmissionResultStatus =
              (updated.submission_result_status as SubmissionResultStatus | null | undefined) ??
              previous.submissionResultStatus;
            const submissionMetadataChanged =
              nextConfirmationNumber !== previous.confirmationNumber ||
              nextSubmittedAt !== previous.submittedAt ||
              nextSubmissionResultStatus !== previous.submissionResultStatus;
            const incomingSubmissionResult = sanitizeCustomerSubmissionResult(
              updated.submission_result,
            ) as
              | SubmissionResult
              | null
              | undefined;
            const nextSubmissionResult =
              incomingSubmissionResult &&
              (previous.submissionResult === null || submissionMetadataChanged)
                ? incomingSubmissionResult
                : previous.submissionResult;

            if (
              nextApplicationId === previous.applicationId &&
              nextConfirmationNumber === previous.confirmationNumber &&
              nextSubmittedAt === previous.submittedAt &&
              nextSubmissionResultStatus === previous.submissionResultStatus &&
              nextSubmissionResult === previous.submissionResult
            ) {
              return previous;
            }

            return {
              ...previous,
              applicationId: nextApplicationId,
              confirmationNumber: nextConfirmationNumber,
              submittedAt: nextSubmittedAt,
              submissionResult: nextSubmissionResult,
              submissionResultStatus: nextSubmissionResultStatus,
            };
          });
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [appState.applicationId]);

  const ensureWritableApplicationId = useCallback(async () => {
    let applicationId = appState.applicationId;

    if (koreaSchemaUnavailable) {
      throw new Error(
        locale.toLowerCase().startsWith("zh")
          ? "韩国 e-Arrival Card 表单 schema 暂不可用，请先应用数据库 migration 和字段 seed。"
          : "The Korea e-Arrival Card schema is unavailable. Apply the database migration and field seed before continuing.",
      );
    }

    if (!canCreateKoreaArrivalCardDraft({
      isKoreaArrivalCard: isKoreaEArrivalCard,
      preflightTrusted: koreaPreflightTrusted,
      explicitApplicationId: Boolean(explicitApplicationId),
    })) {
      throw new Error(
        locale.toLowerCase().startsWith("zh")
          ? "请先完成韩国 e-Arrival Card 资格预检；直接打开表单不会创建申请。"
          : "Complete the Korea e-Arrival Card eligibility check before creating an application.",
      );
    }

    // Non-team flows should always save to the current user's draft for the
    // active package. Local state can be stale after package/country switches.
    if (!explicitApplicationId) {
      const result = await ensureDraftApplicationTracked(resolvedCountry, resolvedVisaType, {
        preferExplicit: preferExplicitPackage,
      });
      if (result.error || !result.applicationId) {
        throw new Error(result.error ?? t("errors.noApplicationFound"));
      }
      applicationId = result.applicationId;
      setAppState((prev) => prev.applicationId === applicationId
        ? prev
        : {
            ...prev,
            applicationId,
            confirmationNumber: undefined,
            submittedAt: undefined,
            submissionResultStatus: null,
            submissionResult: null,
          });
    } else if (!applicationId) {
      throw new Error(t("errors.noApplicationFound"));
    }

    if (!applicationId) {
      throw new Error(t("errors.noApplicationFound"));
    }

    return applicationId;
  }, [
    appState.applicationId,
    explicitApplicationId,
    preferExplicitPackage,
    resolvedCountry,
    resolvedVisaType,
    isKoreaEArrivalCard,
    koreaSchemaUnavailable,
    koreaPreflightTrusted,
    locale,
    t,
  ]);

  // The application state may briefly retain the previous route's draft ID.
  // Keep route context in the join key, just as draft resolution does below.
  const dynamicSaveScope = JSON.stringify([
    appState.applicationId,
    explicitApplicationId,
    resolvedCountry,
    resolvedVisaType,
    preferExplicitPackage,
  ]);
  const enqueueDynamicAnswerSave = useCallback(
    (patch: Record<string, string>, applicationIdOverride?: string, force = false) => {
      if (submittedReadOnlyRef.current) return Promise.resolve();
      const queue = orderedDynamicSaveQueueRef.current;
      if (!queue) return Promise.reject(new Error("Dynamic answer save queue is unavailable"));
      const applicationScope = applicationIdOverride ?? dynamicSaveScope;
      let cacheScope = getApplicationDraftCacheScope(applicationIdOverride);
      let queuedCacheEntry = cacheScope
        ? writeApplicationDraftCache(cacheScope, patch)
        : null;
      return queue.enqueue(applicationScope, patch, async (snapshot) => {
        const applicationId = applicationIdOverride ?? await ensureWritableApplicationId();
        if (submittedReadOnlyRef.current) return;
        if (!cacheScope) {
          cacheScope = getApplicationDraftCacheScope(applicationId);
          queuedCacheEntry = cacheScope
            ? writeApplicationDraftCache(cacheScope, patch)
            : null;
        }
        const saveResult = await saveDynamicAnswers(applicationId, snapshot);
        if (saveResult.error) throw new Error(saveResult.error);
        dynamicPersistedAnswersRef.current = {
          ...dynamicPersistedAnswersRef.current,
          ...snapshot,
        };
        if (cacheScope) {
          clearSavedApplicationDraftCache(cacheScope, snapshot, queuedCacheEntry?.revision);
        }
      }, { deduplicate: !force });
    },
    [dynamicSaveScope, ensureWritableApplicationId, getApplicationDraftCacheScope],
  );

  const saveAllDynamicDrafts = useCallback(async () => {
    const cacheScope = getApplicationDraftCacheScope();
    const cachedDraft = cacheScope ? readApplicationDraftCache(cacheScope) : null;
    const mergedDraft = {
      ...(cachedDraft?.answers ?? {}),
      ...collectDraftAnswers(dynamicDraftRef.current),
    };
    const draftEntries = Object.entries(mergedDraft);
    if (draftEntries.length === 0) return;

    const hasChangedValue = draftEntries.some(
      ([fieldName, value]) => Boolean(cachedDraft && Object.prototype.hasOwnProperty.call(cachedDraft.answers, fieldName))
        || (dynamicAnswersRef.current[fieldName] ?? "") !== value,
    );
    if (!hasChangedValue) return;

    const changedDraft = Object.fromEntries(
      draftEntries.filter(
        ([fieldName, value]) => Boolean(cachedDraft && Object.prototype.hasOwnProperty.call(cachedDraft.answers, fieldName))
          || (dynamicAnswersRef.current[fieldName] ?? "") !== value,
      ),
    );
    if (Object.keys(changedDraft).length === 0) return;

    const requestId = ++autosaveRequestRef.current;
    try {
      await enqueueDynamicAnswerSave(changedDraft);
    } catch (saveError) {
      if (requestId === autosaveRequestRef.current) {
        setAutosaving(false);
        setAutosaveFailed(true);
      }
      throw saveError;
    }

    const latestDraft = collectDraftAnswers(dynamicDraftRef.current);
    const visiblePatch = { ...changedDraft, ...latestDraft };
    dynamicAnswersRef.current = { ...dynamicAnswersRef.current, ...visiblePatch };
    setDynamicAnswers((prev) => ({ ...prev, ...visiblePatch }));
    setSubmitMissingFields([]);
    if (requestId === autosaveRequestRef.current) {
      setAutosaving(false);
      setAutosaveFailed(false);
    }
  }, [enqueueDynamicAnswerSave, getApplicationDraftCacheScope]);

  const handleReviewOfficialValueSave = useCallback(async (answerPatch: Record<string, string>) => {
    if (submittedReadOnlyRef.current) return;
    const answerEntries = Object.entries(answerPatch);
    if (answerEntries.length === 0) return;

    markLiveSaveActivity();
    await enqueueDynamicAnswerSave(answerPatch);

    const fieldNames = new Set(answerEntries.map(([fieldName]) => fieldName));
    autosaveRequestRef.current += 1;
    externalDraftProtectionRef.current = {
      fieldNames,
      expiresAt: Date.now() + 5_000,
    };
    for (const [stepIndexText, draft] of Object.entries(dynamicDraftRef.current)) {
      const nextDraft = { ...draft };
      let changed = false;
      for (const fieldName of fieldNames) {
        if (!Object.prototype.hasOwnProperty.call(nextDraft, fieldName)) continue;
        delete nextDraft[fieldName];
        changed = true;
      }
      if (changed) dynamicDraftRef.current[Number(stepIndexText)] = nextDraft;
    }

    dynamicAnswersRef.current = { ...dynamicAnswersRef.current, ...answerPatch };
    setDynamicAnswers((current) => ({ ...current, ...answerPatch }));
    setAiFilledFieldNames((current) => current.filter((fieldName) => !fieldNames.has(fieldName)));
    setSubmitMissingFields([]);
    setDraftVersion((current) => current + 1);
    setExternalAnswerRevision((current) => current + 1);
    markFormAssistantAnswersChanged();
  }, [
    enqueueDynamicAnswerSave,
    markFormAssistantAnswersChanged,
    markLiveSaveActivity,
  ]);

  const handleFormAssistantSend = useCallback(async (
    text: string,
    options: {
      inputMode?: "text" | "confirmation";
      displayContent?: string;
    } = {},
  ) => {
    const applicationId = appState.applicationId;
    if (!applicationId) throw new Error(t("errors.noApplicationFound"));
    const inputMode = options.inputMode ?? "text";
    const displayContent = options.displayContent ?? text;
    const priorAttempt = formAssistantRetryRef.current;
    const idempotencyKey = priorAttempt?.applicationId === applicationId && priorAttempt.text === text
      ? priorAttempt.idempotencyKey
      : crypto.randomUUID();
    formAssistantRetryRef.current = { applicationId, text, idempotencyKey };
    const optimisticMessageId = `user-pending-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    setFormAssistantBusy(true);
    setFormAssistantState((current) => current ? {
      ...current,
      messages: [
        ...current.messages,
        {
          id: optimisticMessageId,
          role: "user",
          content: displayContent,
          createdAt: now,
          inputMode,
        },
      ],
    } : current);
    try {
      await saveAllDynamicDrafts();
      const response = await fetch(`/api/applications/${applicationId}/form-assistant/turn`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          locale,
          inputMode,
          idempotencyKey,
        }),
      });
      const payload = await response.json() as FormAssistantTurnResponse & {
        error?: string;
        code?: string;
      };
      if (!response.ok) {
        const requestError = new Error(payload.error ?? "Form assistant request failed") as FormAssistantRequestError;
        requestError.code = payload.code;
        throw requestError;
      }
      formAssistantRetryRef.current = null;

      if (payload.appliedPatches.length > 0) {
        const patch = Object.fromEntries(payload.appliedPatches.map((item) => [item.fieldName, item.value]));
        for (const item of payload.appliedPatches) {
          // Assistant values are persisted in the schema's official value.
          // Remove stale bilingual draft aliases so a prior manual `_zh` or
          // `_en` value cannot visually override the correction on reload.
          delete patch[`${item.fieldName}_zh`];
          delete patch[`${item.fieldName}_en`];
          const patchBaseFieldName = getBaseAnswerFieldName(item.fieldName);
          const stepIndex = dbSteps.findIndex((step) =>
            step.fields.some((field) => getBaseAnswerFieldName(field.fieldName) === patchBaseFieldName),
          );
          if (stepIndex >= 0) {
            // The assistant route already persisted this patch with
            // `source=form_assistant`. Do not leave a duplicate local draft:
            // the autosave path labels drafts as `user_form`, which would
            // otherwise erase provenance and make a later chat correction look
            // like a conflict with manual input.
            const existingDraft = dynamicDraftRef.current[stepIndex];
            if (existingDraft && Object.prototype.hasOwnProperty.call(existingDraft, item.fieldName)) {
              const {
                [item.fieldName]: _assistantPatchedField,
                [`${item.fieldName}_zh`]: _assistantPatchedFieldZh,
                [`${item.fieldName}_en`]: _assistantPatchedFieldEn,
                ...remainingDraft
              } = existingDraft;
              dynamicDraftRef.current[stepIndex] = remainingDraft;
            }
          }
        }
        externalDraftProtectionRef.current = {
          fieldNames: new Set(payload.appliedPatches.flatMap((item) => [
            item.fieldName,
            `${item.fieldName}_zh`,
            `${item.fieldName}_en`,
          ])),
          expiresAt: Date.now() + 5_000,
        };
        const nextAnswers = { ...dynamicAnswersRef.current };
        for (const item of payload.appliedPatches) {
          delete nextAnswers[`${item.fieldName}_zh`];
          delete nextAnswers[`${item.fieldName}_en`];
        }
        Object.assign(nextAnswers, patch);
        dynamicAnswersRef.current = nextAnswers;
        setDynamicAnswers((current) => {
          const next = { ...current };
          for (const item of payload.appliedPatches) {
            delete next[`${item.fieldName}_zh`];
            delete next[`${item.fieldName}_en`];
          }
          return { ...next, ...patch };
        });
        setExternalAnswerRevision((current) => current + 1);
        setAiFilledFieldNames((current) => Array.from(new Set([
          ...current,
          ...payload.appliedPatches.map((item) => item.fieldName),
        ])));
        markFormAssistantAnswersChanged();
      }
      setFormAssistantState((current) => current ? {
        ...current,
        ...payload,
        messages: [
          ...current.messages,
          {
            id: `assistant-${crypto.randomUUID()}`,
            role: "assistant",
            content: payload.assistantMessage,
            createdAt: now,
            inputMode: "system",
          },
        ],
        aiFilledFieldNames: Array.from(new Set([
          ...current.aiFilledFieldNames,
          ...payload.appliedPatches.map((item) => item.fieldName),
        ])),
      } : current);
    } catch (sendError) {
      setFormAssistantState((current) => current ? {
        ...current,
        messages: current.messages.filter((message) => message.id !== optimisticMessageId),
      } : current);
      throw sendError;
    } finally {
      setFormAssistantBusy(false);
    }
  }, [appState.applicationId, dbSteps, locale, markFormAssistantAnswersChanged, saveAllDynamicDrafts, t]);

  const handleFormAssistantConfirm = useCallback((field: FormAssistantMissingField) => {
    const scrollContainer = window.matchMedia("(min-width: 1024px)").matches
      ? applicationContentRef.current
      : null;
    const scrollTop = scrollContainer?.scrollTop ?? window.scrollY;
    const assistant = formAssistantRef.current;
    const restoreViewport = () => {
      // Confirmation replaces the live checkbox with its persisted state and
      // advances the conversation. Browsers can move the outer scroll viewport
      // while reconciling the focused checkbox, even when the next section is
      // not the bottom of the page. Keep the application exactly where the user
      // clicked instead of only correcting exact-bottom jumps.
      if (!assistant?.isConnected || formAssistantRef.current !== assistant) return;
      if (scrollContainer?.isConnected) {
        if (Math.abs(scrollContainer.scrollTop - scrollTop) > 1) {
          scrollContainer.scrollTo({ top: scrollTop, behavior: "auto" });
        }
        return;
      }
      if (Math.abs(window.scrollY - scrollTop) > 1) {
        window.scrollTo({ top: scrollTop, behavior: "auto" });
      }
    };
    const response = isZhInterface
      ? `我已阅读并同意“${field.label}”。`
      : `I have read and agree to "${field.label}".`;
    window.requestAnimationFrame(restoreViewport);
    return handleFormAssistantSend(response, {
      inputMode: "confirmation",
      displayContent: field.label,
    }).finally(() => {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          restoreViewport();
          window.setTimeout(restoreViewport, 100);
        });
      });
    });
  }, [handleFormAssistantSend, isZhInterface]);

  const handleFormAssistantTranscribe = useCallback(async (file: File): Promise<FormAssistantTranscriptionResponse> => {
    const applicationId = appState.applicationId;
    if (!applicationId) throw new Error(t("errors.noApplicationFound"));
    const formData = new FormData();
    formData.append("audio", file);
    formData.append("language", locale);
    const response = await fetch(`/api/applications/${applicationId}/form-assistant/transcribe`, {
      method: "POST",
      body: formData,
    });
    const payload = await response.json() as FormAssistantTranscriptionResponse & { error?: string };
    if (!response.ok) throw new Error(payload.error ?? "Transcription failed");
    return payload;
  }, [appState.applicationId, locale, t]);

  const navigateFormAssistantToReview = useCallback(() => {
    const targetStepId = useDynamic
      ? (effectiveSteps.find((step) => step.sourceName === "Review")?.id ?? reviewStepIndex)
      : fallbackReviewStepIndex;
    const next = new URLSearchParams(searchParams.toString());
    next.set("step", "review");
    scrollToStepPanel(targetStepId);
    setCompletedUpTo((current) => Math.max(current, getVisibleStepIndex(effectiveSteps, targetStepId) + 1));
    router.replace(`?${next.toString()}`, { scroll: false });
  }, [effectiveSteps, fallbackReviewStepIndex, reviewStepIndex, router, scrollToStepPanel, searchParams, useDynamic]);

  const scrollToFormAssistant = useCallback(() => {
    formAssistantRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    window.requestAnimationFrame(() => {
      const assistant = formAssistantRef.current;
      const conversation = assistant?.querySelector<HTMLElement>("[role='log']");
      if (conversation) {
        conversation.scrollTo({ top: conversation.scrollHeight, behavior: "smooth" });
      }
      assistant
        ?.querySelector<HTMLElement>("[data-testid='form-assistant-review-action'] button")
        ?.focus({ preventScroll: true });
    });
  }, []);

  const scrollToApplicationField = useCallback((fieldName: string, fallbackStepIndex?: number) => {
    const baseFieldName = getBaseAnswerFieldName(fieldName);
    const location = formAssistantFieldLocations.get(baseFieldName);
    const targetStepIndex = location?.stepIndex ?? fallbackStepIndex;
    if (targetStepIndex === undefined) return;

    setCurrentStep(targetStepIndex);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const panel = stepPanelRefs.current.get(targetStepIndex);
        const target = Array.from(
          panel?.querySelectorAll<HTMLElement>("[data-application-field-name]") ?? [],
        ).find((element) =>
          element.dataset.applicationFieldName === fieldName ||
          element.dataset.applicationFieldName === baseFieldName,
        );
        if (!target) {
          scrollToStepPanel(targetStepIndex);
          return;
        }
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        target.querySelector<HTMLElement>(
          'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), button:not([data-copilot-trigger]):not([disabled]), [role="combobox"]',
        )?.focus({ preventScroll: true });
      });
    });
  }, [formAssistantFieldLocations, scrollToStepPanel]);

  const scrollToDocumentRequirement = useCallback((requirementKey: string, fallbackStepIndex: number) => {
    const requestId = ++documentRequirementNavigationRef.current;
    const findTarget = () => {
      for (const [stepId, panel] of stepPanelRefs.current.entries()) {
        const target = Array.from(
          panel.querySelectorAll<HTMLElement>("[data-requirement-key]"),
        ).find((element) => element.dataset.requirementKey === requirementKey);
        if (target) return { stepId, target };
      }
      return null;
    };

    setCurrentStep(fallbackStepIndex);
    const revealTarget = (attempt: number) => {
      if (documentRequirementNavigationRef.current !== requestId) return;
      const located = findTarget();
      if (!located) {
        if (attempt < 20) {
          window.setTimeout(() => revealTarget(attempt + 1), 100);
        } else {
          scrollToStepPanel(fallbackStepIndex);
        }
        return;
      }

      setCurrentStep(located.stepId);
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          if (documentRequirementNavigationRef.current !== requestId) return;
          const target = findTarget()?.target;
          if (!target) {
            revealTarget(attempt + 1);
            return;
          }
          target.scrollIntoView({ behavior: "smooth", block: "center" });
          target.querySelector<HTMLElement>(
            'input:not([type="hidden"]):not([disabled]), button:not([disabled]), [role="button"]',
          )?.focus({ preventScroll: true });
        });
      });
    };
    revealTarget(0);
  }, [scrollToStepPanel]);

  const handleNavigateReviewIssue = useCallback((targetFieldName: string | null) => {
    if (targetFieldName) {
      scrollToApplicationField(targetFieldName);
      return;
    }
    scrollToFormAssistant();
  }, [scrollToApplicationField, scrollToFormAssistant]);

  const handleDynamicReviewEdit = useCallback(
    (stepIndex: number, fieldName: string) => scrollToApplicationField(fieldName, stepIndex),
    [scrollToApplicationField],
  );
  const handleDynamicReviewPhotoEdit = useCallback(
    () => scrollToDocumentRequirement(
      "photo",
      showStandaloneDocumentStep ? documentStepIndex : firstFormStepId,
    ),
    [documentStepIndex, firstFormStepId, scrollToDocumentRequirement, showStandaloneDocumentStep],
  );

  const renderFormAssistantIssueField = useCallback((issue: FormAssistantDisplayValidationIssue) => {
    if (!issue.fieldName) return null;
    const location = formAssistantFieldLocations.get(getBaseAnswerFieldName(issue.fieldName));
    if (!location) return null;
    const issueStep: WizardStep = {
      ...location.step,
      fields: [location.field],
    };
    return (
      <div className="rounded-lg border border-gray-200 bg-white p-3" data-testid={`assistant-issue-editor-${issue.fieldName}`}>
        <DynamicStepForm
          key={`${formAssistantValidation?.validationId ?? "validation"}:${issue.fieldName}`}
          step={issueStep}
          prefill={dynamicAnswerSnapshot}
          onComplete={(data) => handleDynamicDraftChange(location.stepIndex, data, { merge: true })}
          onDraftChange={(data) => handleDynamicDraftChange(location.stepIndex, data, { merge: true })}
          onUserChange={markLiveSaveActivity}
          saving={saving}
          showContinueButton={false}
          country={resolvedCountry}
          visaType={resolvedVisaType}
          invalidFieldNames={issue.severity === "error" ? new Set([issue.fieldName]) : undefined}
          aiFilledFieldNames={aiFilledFieldNameSet}
        />
      </div>
    );
  }, [
    aiFilledFieldNameSet,
    dynamicAnswerSnapshot,
    formAssistantFieldLocations,
    formAssistantValidation?.validationId,
    handleDynamicDraftChange,
    markLiveSaveActivity,
    resolvedCountry,
    resolvedVisaType,
    saving,
  ]);

  const handleFormAssistantValidate = useCallback(async (): Promise<FormAssistantValidationResponse> => {
    const applicationId = appState.applicationId;
    if (!applicationId) throw new Error(t("errors.noApplicationFound"));
    // The guard revision is captured after the latest draft has been flushed.
    // Allow the next edit to invalidate this new request exactly once.
    formAssistantAnswersMarkedDirtyRef.current = false;
    const requestToken = formAssistantValidationRefreshGuardRef.current.startRequest();
    formAssistantValidationInFlightRef.current = true;
    setFormAssistantBusy(true);
    try {
      await saveAllDynamicDrafts();
      const response = await fetch(`/api/applications/${applicationId}/form-assistant/validate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale }),
      });
      const rawPayload = await response.json() as unknown;
      const responseError = rawPayload && typeof rawPayload === "object" && "error" in rawPayload &&
        typeof (rawPayload as { error?: unknown }).error === "string"
        ? (rawPayload as { error: string }).error
        : null;
      if (!response.ok) throw new Error(responseError ?? "Validation failed");
      const payload = normalizeFormAssistantValidationResponse(rawPayload);
      if (!payload) throw new Error("Invalid validation response");
      if (formAssistantValidationRefreshGuardRef.current.isCurrent(requestToken)) {
        formAssistantHasValidatedRef.current = true;
        setFormAssistantValidation(payload);
        setFormAssistantValidationDirty(false);
        formAssistantAnswersMarkedDirtyRef.current = false;
        setFormAssistantState((current) => current ? {
          ...current,
          progress: payload.progress,
          missingFields: payload.missingFields ?? current.missingFields,
          canRunFinalCheck: payload.errors.length === 0,
        } : current);
        setError((current) => current === t("formAssistant.errors.reviewFailed") ? null : current);
      }
      return payload;
    } finally {
      if (formAssistantValidationRefreshGuardRef.current.isLatestRequest(requestToken)) {
        setFormAssistantBusy(false);
        formAssistantAnswersMarkedDirtyRef.current = false;
        formAssistantValidationInFlightRef.current = false;
      }
    }
  }, [appState.applicationId, locale, saveAllDynamicDrafts, t]);

  useEffect(() => {
    formAssistantValidateRef.current = handleFormAssistantValidate;
  }, [handleFormAssistantValidate]);

  useEffect(() => {
    if (!formAssistantValidationDirty || formAssistantAnswerRevision === 0) return;

    const timeoutId = window.setTimeout(() => {
      const validate = formAssistantValidateRef.current;
      if (!validate) return;
      void validate().catch(() => {
        setError(t("formAssistant.errors.reviewFailed"));
      });
    }, 700);

    return () => window.clearTimeout(timeoutId);
  }, [formAssistantAnswerRevision, formAssistantValidationDirty, t]);

  const handleFormAssistantAcknowledgeWarnings = useCallback(async () => {
    const applicationId = appState.applicationId;
    if (!applicationId || !formAssistantValidation) return;
    setFormAssistantBusy(true);
    try {
      const response = await fetch(`/api/applications/${applicationId}/form-assistant/acknowledge-warnings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          validationId: formAssistantValidation.validationId,
          warningCodes: formAssistantValidation.warnings.map((warning) => warning.code),
        }),
      });
      const payload = await response.json() as { canReview?: boolean; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Warning acknowledgement failed");
      setFormAssistantValidation((current) => current ? { ...current, canReview: true } : current);
    } finally {
      setFormAssistantBusy(false);
    }
  }, [appState.applicationId, formAssistantValidation]);

  const handleFormAssistantGoToReview = useCallback(() => {
    if (!formAssistantValidation?.canReview || formAssistantValidationDirty) return;
    navigateFormAssistantToReview();
  }, [formAssistantValidation?.canReview, formAssistantValidationDirty, navigateFormAssistantToReview]);

  useEffect(() => {
    if (!useDynamic || loading || answersLocked || autosaveVersion === 0) return;
    if (lastAutosaveVersionRef.current === autosaveVersion) return;
    lastAutosaveVersionRef.current = autosaveVersion;

    if (saving) {
      setAutosaving(false);
      return;
    }

    const cacheScope = getApplicationDraftCacheScope();
    const cachedDraft = cacheScope ? readApplicationDraftCache(cacheScope) : null;
    const pendingDraft = {
      ...(cachedDraft?.answers ?? {}),
      ...collectDraftAnswers(dynamicDraftRef.current),
    };
    const hasChangedValue = Object.entries(pendingDraft).some(
      ([fieldName, value]) => Boolean(cachedDraft && Object.prototype.hasOwnProperty.call(cachedDraft.answers, fieldName))
        || (dynamicAnswersRef.current[fieldName] ?? "") !== value,
    );

    if (!hasChangedValue) {
      setAutosaveFailed(false);
      setAutosaving(false);
      return;
    }

    const requestId = ++autosaveRequestRef.current;
    setAutosaving(true);

    const changedDraft = Object.fromEntries(
      Object.entries(pendingDraft).filter(
        ([fieldName, value]) => Boolean(cachedDraft && Object.prototype.hasOwnProperty.call(cachedDraft.answers, fieldName))
          || (dynamicAnswersRef.current[fieldName] ?? "") !== value,
      ),
    );
    if (Object.keys(changedDraft).length === 0) {
      setAutosaveFailed(false);
      setAutosaving(false);
      return;
    }
    const runAutosave = enqueueDynamicAnswerSave(changedDraft);

    void runAutosave.then(
      () => {
        if (requestId !== autosaveRequestRef.current) return;
        // The successful request confirms its snapshot, but edits made while
        // it was in flight must remain visible and pending for the next save.
        const latestDraft = collectDraftAnswers(dynamicDraftRef.current);
        const visiblePatch = { ...changedDraft, ...latestDraft };
        dynamicAnswersRef.current = { ...dynamicAnswersRef.current, ...visiblePatch };
        setDynamicAnswers((previous) => ({ ...previous, ...visiblePatch }));
        setAutosaveFailed(false);
        setAutosaving(false);
      },
      (err: unknown) => {
        if (requestId !== autosaveRequestRef.current) return;
        const message = recoverOrFormatServerActionError(
          err,
          t("errors.failedToSave"),
          t("errors.stalePage"),
        );
        if (message) setError(message);
        setAutosaveFailed(true);
        setAutosaving(false);
      },
    );
  }, [
    answersLocked,
    autosaveVersion,
    enqueueDynamicAnswerSave,
    getApplicationDraftCacheScope,
    loading,
    saving,
    t,
    useDynamic,
  ]);

  useEffect(() => () => {
    autosaveRequestRef.current += 1;
  }, []);

  const handleStepNavigation = useCallback(async (targetStepId: number) => {
    if (navigationSaveInFlightRef.current) return;

    // Jump immediately, then persist the section the user just left. The save
    // is important, but it should never make sidebar navigation feel blocked.
    scrollToStepPanel(targetStepId);

    // Scroll/IntersectionObserver updates currentStep asynchronously, so the
    // value captured by this callback can point at a different panel than the
    // one the user edited. Flush the complete dirty draft instead of guessing
    // which step was left. The helper computes the changed patch and the
    // page-owned queue preserves save ordering without adding per-keystroke IO.
    if (!useDynamic) {
      return;
    }

    navigationSaveInFlightRef.current = true;
    setSaving(true);
    setError(null);

    try {
      await saveAllDynamicDrafts();
      // Saving can reveal or hide conditional fields above the destination.
      // Re-anchor after that layout change so the requested panel stays put.
      scrollToStepPanel(targetStepId);
    } catch (err) {
      const message = recoverOrFormatServerActionError(
        err,
        t("errors.failedToSave"),
        t("errors.stalePage"),
      );
      if (message) setError(message);
    } finally {
      navigationSaveInFlightRef.current = false;
      setSaving(false);
    }
  }, [saveAllDynamicDrafts, scrollToStepPanel, t, useDynamic]);

  const handlePersonalComplete = async (data: PersonalInfoData) => {
    setSaving(true);
    setError(null);
    try {
      let applicationId = appState.applicationId;
      if (!applicationId) {
        if (!canCreateKoreaArrivalCardDraft({
          isKoreaArrivalCard: isKoreaEArrivalCard,
          preflightTrusted: koreaPreflightTrusted,
          explicitApplicationId: Boolean(explicitApplicationId),
        })) {
          throw new Error(
            isZhInterface
              ? "请先完成韩国 e-Arrival Card 资格预检；直接打开表单不会创建申请。"
              : "Complete the Korea e-Arrival Card eligibility check before creating an application.",
          );
        }
        const result = await ensureDraftApplicationTracked(resolvedCountry, resolvedVisaType, {
          preferExplicit: true,
        });
        if (result.error || !result.applicationId) {
          throw new Error(result.error ?? t("errors.noApplicationFound"));
        }
        applicationId = result.applicationId;
      }

      const answerPatch: Record<string, string> = {
        surname: data.surname,
        last_name: data.surname,
        family_name: data.surname,
        given_names: data.givenNames,
        givenNames: data.givenNames,
        given_name: data.givenNames,
        first_name: data.givenNames,
        full_name: `${data.givenNames} ${data.surname}`.trim(),
        fullName: `${data.givenNames} ${data.surname}`.trim(),
        date_of_birth: data.dateOfBirth,
        dob: data.dateOfBirth,
        birth_date: data.dateOfBirth,
        place_of_birth: data.cityOfBirth,
        city_of_birth: data.cityOfBirth,
        birth_city: data.cityOfBirth,
        gender: data.sex,
        sex: data.sex,
        nationality: data.nationality,
        nationality_country: data.nationality,
      };
      await enqueueDynamicAnswerSave(answerPatch, applicationId);

      setAppState((prev) => ({ ...prev, applicationId, personal: data }));
      setCompletedUpTo((c) => Math.max(c, 1));
      scrollToStepPanel(1);
    } catch (err) {
      const message = recoverOrFormatServerActionError(
        err,
        t("errors.failedToSave"),
        t("errors.stalePage"),
      );
      if (message) setError(message);
    } finally {
      setSaving(false);
    }
  };

  const handlePassportComplete = async (data: PassportData) => {
    setSaving(true);
    setError(null);
    try {
      let applicationId = appState.applicationId;
      if (!applicationId) {
        if (!canCreateKoreaArrivalCardDraft({
          isKoreaArrivalCard: isKoreaEArrivalCard,
          preflightTrusted: koreaPreflightTrusted,
          explicitApplicationId: Boolean(explicitApplicationId),
        })) {
          throw new Error(
            isZhInterface
              ? "请先完成韩国 e-Arrival Card 资格预检；直接打开表单不会创建申请。"
              : "Complete the Korea e-Arrival Card eligibility check before creating an application.",
          );
        }
        const result = await ensureDraftApplicationTracked(resolvedCountry, resolvedVisaType, {
          preferExplicit: true,
        });
        if (result.error || !result.applicationId) {
          throw new Error(result.error ?? t("errors.noApplicationFound"));
        }
        applicationId = result.applicationId;
      }

      await enqueueDynamicAnswerSave({
        passport_number: data.passportNumber,
        passportNumber: data.passportNumber,
        travel_document_number: data.passportNumber,
        passport_issue_date: data.passportIssuanceDate,
        passport_issuance_date: data.passportIssuanceDate,
        date_of_issue: data.passportIssuanceDate,
        passport_expiry_date: data.passportExpirationDate,
        passport_expiration_date: data.passportExpirationDate,
        valid_until: data.passportExpirationDate,
        passport_issuing_country: data.passportIssuingCountry,
        passport_issuance_country: data.passportIssuingCountry,
        passport_country_of_issue: data.passportIssuingCountry,
      }, applicationId);

      setAppState((prev) => ({ ...prev, applicationId, passport: data }));
      setCompletedUpTo((c) => Math.max(c, 2));
      scrollToStepPanel(2);
    } catch (err) {
      const message = recoverOrFormatServerActionError(
        err,
        t("errors.failedToSave"),
        t("errors.stalePage"),
      );
      if (message) setError(message);
    } finally {
      setSaving(false);
    }
  };

  const handleTravelComplete = async (data: TravelInfoData) => {
    setSaving(true);
    setError(null);
    try {
      const supabase = createClient();

      let applicationId = appState.applicationId;
      if (!applicationId) {
        if (!canCreateKoreaArrivalCardDraft({
          isKoreaArrivalCard: isKoreaEArrivalCard,
          preflightTrusted: koreaPreflightTrusted,
          explicitApplicationId: Boolean(explicitApplicationId),
        })) {
          throw new Error(
            isZhInterface
              ? "请先完成韩国 e-Arrival Card 资格预检；直接打开表单不会创建申请。"
              : "Complete the Korea e-Arrival Card eligibility check before creating an application.",
          );
        }
        const result = await ensureDraftApplicationTracked(resolvedCountry, resolvedVisaType, {
          preferExplicit: true,
        });
        if (result.error || !result.applicationId) {
          throw new Error(result.error ?? t("errors.noApplicationFound"));
        }
        applicationId = result.applicationId;
      }

      const { error: appError } = await supabase.from("applications").update({
        arrival_date: data.arrivalDate || null,
        departure_date: data.departureDate || null,
        port_of_entry: data.arrivalCity || null,
        purpose: data.purposeOfTrip || null,
        accommodation_name: data.accommodationName || null,
        accommodation_address: data.usAddressStreet1 || null,
      }).eq("id", applicationId);
      if (appError) throw appError;

      setAppState((prev) => ({ ...prev, travel: data, applicationId }));
      setCompletedUpTo((c) => Math.max(c, 3));
      scrollToStepPanel(3);
    } catch (err) {
      const message = recoverOrFormatServerActionError(
        err,
        t("errors.failedToSave"),
        t("errors.stalePage"),
      );
      if (message) setError(message);
    } finally {
      setSaving(false);
    }
  };

  const handleDynamicStepComplete = useCallback(async (stepIndex: number, data: Record<string, string>) => {
    if (submittedReadOnlyRef.current) return;
    setSaving(true);
    setError(null);
    try {
      if (explicitApplicationId && !appState.applicationId) {
        throw new Error(t("errors.noApplicationFound"));
      }

      // Resolve the non-team draft inside the queue, preserving call order
      // even when that identity lookup is slower than a subsequent save.
      await enqueueDynamicAnswerSave(data, explicitApplicationId ? appState.applicationId ?? undefined : undefined);

      // Update local state
      dynamicAnswersRef.current = { ...dynamicAnswersRef.current, ...data };
      setDynamicAnswers((prev) => ({ ...prev, ...data }));
      setSubmitMissingFields([]);
      const currentStepPosition = getVisibleStepIndex(effectiveSteps, stepIndex);
      const nextStepId = getNextVisibleStepId(effectiveSteps, stepIndex);
      setCompletedUpTo((c) => Math.max(c, currentStepPosition + 1));
      scrollToStepPanel(nextStepId ?? stepIndex);
    } catch (err) {
      const message = recoverOrFormatServerActionError(
        err,
        t("errors.failedToSave"),
        t("errors.stalePage"),
      );
      if (message) setError(message);
    } finally {
      setSaving(false);
    }
  }, [appState.applicationId, enqueueDynamicAnswerSave, effectiveSteps, explicitApplicationId, scrollToStepPanel, t]);

  // DynamicStepForm keeps its own field state, so these handlers only need to
  // change when the page-level save context changes. Keeping one handler per
  // step avoids defeating child memoization on every draft-version render.
  const dynamicStepCompleteHandlers = useMemo(() => {
    const handlers = new Map<number, (data: Record<string, string>) => void | Promise<void>>();
    for (const step of effectiveSteps) {
      if (step.id >= documentStepIndex) continue;
      handlers.set(step.id, (data) => handleDynamicStepComplete(step.id, data));
    }
    return handlers;
  }, [documentStepIndex, effectiveSteps, handleDynamicStepComplete]);
  const dynamicStepDraftHandlers = useMemo(() => {
    const handlers = new Map<number, (data: Record<string, string>) => void>();
    for (const step of effectiveSteps) {
      if (step.id >= documentStepIndex) continue;
      handlers.set(step.id, (data) => handleDynamicDraftChange(step.id, data));
    }
    return handlers;
  }, [documentStepIndex, effectiveSteps, handleDynamicDraftChange]);

  const returnToTeam = useCallback(() => {
    const target = new URL(returnToParam ?? "/client/application/long-form", window.location.origin);
    target.searchParams.set("step", "team");
    target.searchParams.set("teamNotice", "companion_added");
    router.push(target.toString().replace(window.location.origin, ""));
  }, [returnToParam, router]);

  const handleCompanionReviewComplete = useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      if (!appState.applicationId) throw new Error(t("errors.noApplicationFound"));

      const normalizeResult = await persistDS160AnswerSet(
        appState.applicationId,
        appState.personal,
        appState.passport,
        appState.travel,
      );
      if (normalizeResult.error) throw new Error(normalizeResult.error);

      const reviewedResult = await markTeamCompanionReviewed(appState.applicationId);
      if (!reviewedResult.ok) throw new Error(reviewedResult.reason ?? t("errors.failedToSave"));

      returnToTeam();
    } catch (err) {
      const message = recoverOrFormatServerActionError(
        err,
        t("errors.failedToSave"),
        t("errors.stalePage"),
      );
      if (message) setError(message);
    } finally {
      setSaving(false);
    }
  }, [appState.applicationId, appState.passport, appState.personal, appState.travel, returnToTeam, t]);

  const buildCurrentAnswerSnapshot = useCallback(
    () => ({ ...dynamicAnswersRef.current, ...collectDraftAnswers(dynamicDraftRef.current) }),
    [],
  );

  const getCurrentSubmitMissingFields = useCallback(
    (
      answers: Record<string, string>,
      currentEffectiveSteps: StepDef[] = effectiveSteps,
    ) => computeAllTabCompletion({
      dbSteps,
      effectiveSteps: currentEffectiveSteps,
      answers,
      documentCenterData,
      documentsLoaded: documentCenterLoaded,
      submittedAt: appState.submittedAt,
      submissionResultStatus: appState.submissionResultStatus,
      applicationConsentPresent: appState.applicationConsentPresent,
      applicationSignaturePresent: appState.applicationSignaturePresent,
      canadaPortalTermsConsentPresent: appState.canadaPortalTermsConsentPresent,
      country: resolvedCountry,
      visaType: resolvedVisaType,
      documentStepId: documentStepIndex,
      reviewStepId: reviewStepIndex,
      teamStepId: teamStepIndex,
      confirmationStepId: statusStepIndex,
      showDocumentStep,
      showTeamStep,
    }).missingFields,
    [
      appState.submissionResultStatus,
      appState.submittedAt,
      appState.applicationConsentPresent,
      appState.applicationSignaturePresent,
      appState.canadaPortalTermsConsentPresent,
      dbSteps,
      documentCenterData,
      documentCenterLoaded,
      documentStepIndex,
      effectiveSteps,
      resolvedCountry,
      resolvedVisaType,
      reviewStepIndex,
      showDocumentStep,
      showTeamStep,
      statusStepIndex,
      teamStepIndex,
    ],
  );

  const persistCurrentDynamicAnswersForSubmission = useCallback(async (
    applicationId: string,
  ): Promise<Record<string, string>> => {
    // A step can update the in-memory answer state before its autosave has
    // durably committed. The retry API validates persisted answers, so always
    // serialize the exact snapshot that passed the client-side final check.
    await orderedDynamicSaveQueueRef.current?.drain();
    const snapshot = buildCurrentAnswerSnapshot();
    if (Object.keys(snapshot).length === 0) return snapshot;
    await enqueueDynamicAnswerSave(snapshot, applicationId, true);
    dynamicAnswersRef.current = { ...dynamicAnswersRef.current, ...snapshot };
    setDynamicAnswers((current) => ({ ...current, ...snapshot }));
    return snapshot;
  }, [buildCurrentAnswerSnapshot, enqueueDynamicAnswerSave]);

  const handleTeamConfirm = useCallback(async () => {
    setSaving(true);
    setError(null);
    setSubmitMissingFields([]);
    try {
      await saveAllDynamicDrafts();
      const targetTeamStepIndex = useDynamic ? teamStepIndex : fallbackTeamStepIndex;
      const targetStatusStepIndex = useDynamic ? statusStepIndex : fallbackStatusStepIndex;
      const teamStepPosition = getVisibleStepIndex(effectiveSteps, targetTeamStepIndex);
      setCompletedUpTo((c) => Math.max(c, teamStepPosition + 1));
      scrollToStepPanel(targetStatusStepIndex);
    } catch (err) {
      const message = recoverOrFormatServerActionError(
        err,
        t("errors.failedToSave"),
        t("errors.stalePage"),
      );
      if (message) setError(message);
    } finally {
      setSaving(false);
    }
  }, [
    effectiveSteps,
    fallbackStatusStepIndex,
    fallbackTeamStepIndex,
    saveAllDynamicDrafts,
    scrollToStepPanel,
    statusStepIndex,
    t,
    teamStepIndex,
    useDynamic,
  ]);
  // ── Dynamic-mode review complete handler ────────────────────────────
  const handleDynamicReviewComplete = async (
    mode: SubmissionMode = "dry_run",
    taiwanOfficialTermsConsent?: TaiwanOfficialTermsConsentInput,
    submissionIntent?: SubmissionRetryIntent,
  ) => {
    if (submittedReadOnlyRef.current) return;
    setSaving(true);
    setSubmittingMode(mode);
    setError(null);
    const isJpTourist = resolvedVisaType === "JP_TOURIST";
    const isKrC39 = resolvedVisaType === "KR_C39_SHORT_TERM_VISIT";
    let queueAccepted = false;
    let submissionRequestStarted = false;
    let applicationId = appState.applicationId;
    try {
      if (mode === "live_assisted" && !liveAssistedTarget) {
        throw new Error(isZhInterface ? "当前表单暂不支持 live assisted 官网辅助填写。" : "This form does not support live assisted official-site fill yet.");
      }
      if (mode === "live_assisted" && isKoreaEArrivalCard && !koreaPreflightTrusted) {
        throw new Error(
          isZhInterface
            ? "请先完成韩国 e-Arrival Card 资格预检。"
            : "Complete the Korea e-Arrival Card eligibility check before starting live submission.",
        );
      }
      if (mode === "live_assisted" && !liveAssistedEnabled) {
        throw new Error(isZhInterface ? "本地 live assisted 环境未启用。" : "Live assisted mode is not enabled locally.");
      }
      const supabase = createClient();
      if (!explicitApplicationId) {
        if (isKoreaEArrivalCard) {
          applicationId = await ensureWritableApplicationId();
        } else {
          const result = await ensureDraftApplicationTracked(resolvedCountry, resolvedVisaType, {
            preferExplicit: preferExplicitPackage,
          });
          if (result.error) throw new Error(result.error);
          applicationId = result.applicationId!;
        }
        setAppState((prev) => ({ ...prev, applicationId }));
      }
      if (!applicationId) throw new Error(t("errors.noApplicationFound"));

      await saveAllDynamicDrafts();
      const submissionAnswerSnapshot = await persistCurrentDynamicAnswersForSubmission(applicationId);
      const missing = getCurrentSubmitMissingFields(
        submissionAnswerSnapshot,
        getCurrentEffectiveSteps(submissionAnswerSnapshot),
      ).filter(
        (item) => !forceDryRun || item.stepId !== documentStepIndex,
      );
      setSubmitMissingFields(missing);
      if (missing.length > 0) {
        scrollToStepPanel(statusStepIndex);
        throw new Error(
          submissionIntent === "retry"
            ? buildRetryMissingFieldsMessage(missing, isZhInterface)
            : isZhInterface
              ? "请先补齐审核申请页末尾列出的缺失信息。"
              : "Please complete the missing information listed at the end of Review Application.",
        );
      }
      if (!isJpTourist && !isKrC39) {
        // Standard automated-submission countries enqueue a job for the
        // submission-service worker to drive the per-country portal.
        submissionRequestStarted = true;
        const queueJob = await insertSubmissionQueueJob({
          applicationId,
          country: resolvedCountry,
          visaType: resolvedVisaType,
          mode,
          createdAt: new Date().toISOString(),
          locale,
          // Japan must validate and enqueue the exact snapshot visible
          // on final review. The API durably writes this snapshot before
          // it reads answers or creates a runner job, eliminating the
          // autosave/outbox race at the submission boundary.
          answerSnapshot: isJapanVjwApplication
            ? submissionAnswerSnapshot
            : undefined,
          taiwanOfficialTermsConsent,
          intent: submissionIntent,
        });
        const submittedAt = new Date().toISOString();
        queueAccepted = true;
        // The route has now returned a durable queue/job result. Only at this
        // point switch to the submission status UI; doing so before the POST
        // completed caused the page to flash "waiting" and then jump back to
        // the review form whenever server validation rejected the request.
        setAppState((prev) => ({
          ...prev,
          submittedAt:
            mode === "live_assisted" && isTaiwanEntryPermit
              ? undefined
              : (prev.submittedAt ?? submittedAt),
          submissionResultStatus:
            queueJob.submissionResultStatus === "waiting" &&
            isUkStandardVisitor &&
            prev.submissionResult
              ? (prev.submissionResultStatus ?? "action_required")
              : queueJob.submissionResultStatus,
          submissionResult: queueJob.submissionResult,
        }));
      }

      if (isJpTourist) {
        const submittedAt = new Date().toISOString();
        const { error: submitError } = await supabase.from("applications").update({
          status: "submitted",
          submitted_at: submittedAt,
        }).eq("id", applicationId);
        if (submitError) throw new Error(submitError.message);
        // JP_TOURIST has no automation pipeline. Synthesize the terminal
        // result client-side so the StatusStep can render JpResultCard with
        // the MOFA Form A download CTA.
        const jpResult: SubmissionResult = {
          country: "JP",
          status: "form_ready_for_agency",
          applicationId,
          formAPdfUrl: `/api/applications/${applicationId}/jp-form-a-pdf`,
        };
        setAppState((prev) => ({
          ...prev,
          submittedAt: new Date().toISOString(),
          submissionResultStatus: "form_ready_for_agency",
          submissionResult: jpResult,
        }));
      }
      if (isKrC39) {
        const submittedAt = new Date().toISOString();
        const krResult: SubmissionResult = {
          country: "KR",
          status: "form_ready_for_kvac",
          applicationId,
          annex17PdfUrl: null,
          officialEformPortalUrl: "https://www.visa.go.kr/openPage.do?MENU_ID=10204",
          officialEformStatus: "not_started",
        };
        const { error: submitError } = await supabase.from("applications").update({
          status: "submitted",
          submitted_at: submittedAt,
          submission_result_status: "form_ready_for_kvac",
          submission_result: krResult,
          submission_result_updated_at: submittedAt,
        }).eq("id", applicationId);
        if (submitError) throw new Error(submitError.message);
        setAppState((prev) => ({
          ...prev,
          submittedAt,
          submissionResultStatus: "form_ready_for_kvac",
          submissionResult: krResult,
        }));
      }
      track(EVENT.application_submitted, {
        destination_country: eventCode(resolvedCountry),
        visa_type: eventCode(resolvedVisaType),
        mode,
        intent: submissionIntent ?? "initial",
        source: currentRoute(),
      });
      setSubmitMissingFields([]);
      const completionPosition = getVisibleStepIndex(effectiveSteps, reviewStepIndex);
      setCompletedUpTo((c) => Math.max(c, completionPosition + 1));
    } catch (err) {
      if (isIgnorableRuntimeAbortError(err)) {
        // Supabase/Next can abort the client request after the queue write has
        // already committed. Keep a recoverable waiting state and let the
        // status endpoint reconcile the durable queue instead of showing the
        // raw AbortSignal implementation message.
        const submittedAt = new Date().toISOString();
        setAppState((prev) => ({
          ...prev,
          submittedAt: prev.submittedAt ?? submittedAt,
          submissionResultStatus: prev.submissionResultStatus ?? "waiting",
        }));
        setError(null);
        return;
      }
      if (
        !queueAccepted &&
        submissionRequestStarted &&
        applicationId &&
        // Official-portal runs (DS-160, France-Visas) must never be queued
        // twice, so a lost response is confirmed against the status endpoint.
        (isDs160VisaType(resolvedVisaType) || isFranceSchengenApplication) &&
        isSubmissionTransportError(err)
      ) {
        const reconciliation = await reconcileSubmissionStatus(applicationId);
        if (reconciliation.kind === "accepted") {
          const submittedAt = new Date().toISOString();
          setAppState((prev) => ({
            ...prev,
            submittedAt:
              mode === "live_assisted" && isTaiwanEntryPermit
                ? undefined
                : (prev.submittedAt ?? submittedAt),
            submissionResultStatus: reconciliation.submissionResultStatus,
            submissionResult: reconciliation.submissionResult,
          }));
          track(EVENT.application_submitted, {
            destination_country: eventCode(resolvedCountry),
            visa_type: eventCode(resolvedVisaType),
            mode,
            intent: submissionIntent ?? "initial",
            source: currentRoute(),
          });
          setSubmitMissingFields([]);
          const completionPosition = getVisibleStepIndex(effectiveSteps, reviewStepIndex);
          setCompletedUpTo((c) => Math.max(c, completionPosition + 1));
          setError(null);
          return;
        }
        setError(
          reconciliation.kind === "not_accepted"
            ? isZhInterface
              ? "未发现已接受的提交任务，本次请求未自动重复提交，请重试。"
              : "No accepted submission task was found. The request was not resubmitted automatically; please try again."
            : isZhInterface
              ? "提交结果暂时无法确认，请刷新查看申请状态。系统未自动重复提交。"
              : "The submission result could not be confirmed. Refresh the application status; the request was not resubmitted automatically.",
        );
        return;
      }
      const submissionError = err instanceof Error ? err : new Error(t("errors.failedToSubmit"));
      const message = recoverOrFormatServerActionError(
        submissionError,
        t("errors.failedToSubmit"),
        t("errors.stalePage"),
      );
      if (!message) return;
      setError(localizeApplicationAuthError(message, isZhInterface));
      // If the queue endpoint succeeded but the follow-up application refresh
      // failed, keep the status panel visible. The server-side queue is the
      // authoritative side effect and reverting to the form would invite a
      // duplicate retry.
      if (queueAccepted) return;
      throw submissionError;
    } finally {
      setSaving(false);
      setSubmittingMode(null);
    }
  };

  const handleReviewComplete = async (
    mode: SubmissionMode = "dry_run",
    taiwanOfficialTermsConsent?: TaiwanOfficialTermsConsentInput,
    submissionIntent?: SubmissionRetryIntent,
  ) => {
    setSaving(true);
    setSubmittingMode(mode);
    setError(null);
    let previousSubmissionState = {
      submittedAt: appState.submittedAt,
      submissionResultStatus: appState.submissionResultStatus,
      submissionResult: appState.submissionResult,
      confirmationNumber: appState.confirmationNumber,
    };
    const optimisticSubmittedAt = new Date().toISOString();
    setAppState((prev) => ({
      ...prev,
      submittedAt: prev.submittedAt ?? optimisticSubmittedAt,
      submissionResultStatus: "waiting",
      submissionResult: null,
    }));
    try {
      if (mode === "live_assisted" && !liveAssistedTarget) {
        throw new Error(isZhInterface ? "当前表单暂不支持 live assisted 官网辅助填写。" : "This form does not support live assisted official-site fill yet.");
      }
      if (mode === "live_assisted" && isKoreaEArrivalCard && !koreaPreflightTrusted) {
        throw new Error(
          isZhInterface
            ? "请先完成韩国 e-Arrival Card 资格预检。"
            : "Complete the Korea e-Arrival Card eligibility check before starting live submission.",
        );
      }
      if (mode === "live_assisted" && !liveAssistedEnabled) {
        throw new Error(isZhInterface ? "本地 live assisted 环境未启用。" : "Live assisted mode is not enabled locally.");
      }
      let applicationId = appState.applicationId;
      if (!explicitApplicationId) {
        if (isKoreaEArrivalCard) {
          applicationId = await ensureWritableApplicationId();
          if (applicationId !== appState.applicationId) {
            previousSubmissionState = {
              submittedAt: undefined,
              submissionResultStatus: null,
              submissionResult: null,
              confirmationNumber: undefined,
            };
          }
        } else {
          const result = await ensureDraftApplicationTracked(resolvedCountry, resolvedVisaType, {
            preferExplicit: preferExplicitPackage,
          });
          if (result.error) throw new Error(result.error);
          applicationId = result.applicationId!;
        }
        setAppState((prev) => ({ ...prev, applicationId }));
      }
      if (!applicationId) throw new Error(t("errors.noApplicationFound"));

      await saveAllDynamicDrafts();
      const currentAnswerSnapshot = buildCurrentAnswerSnapshot();
      const missing = useDynamic
        ? getCurrentSubmitMissingFields(
            currentAnswerSnapshot,
            getCurrentEffectiveSteps(currentAnswerSnapshot),
          )
        : [];
      setSubmitMissingFields(missing);
      if (missing.length > 0) {
        scrollToStepPanel(fallbackStatusStepIndex);
        throw new Error(
          submissionIntent === "retry"
            ? buildRetryMissingFieldsMessage(missing, isZhInterface)
            : isZhInterface
              ? "请先补齐审核申请页末尾列出的缺失信息。"
              : "Please complete the missing information listed at the end of Review Application.",
        );
      }
      // Persist the complete DS-160 answer set from hardcoded steps
      const normalizeResult = await persistDS160AnswerSet(
        applicationId,
        appState.personal,
        appState.passport,
        appState.travel,
      );
      if (normalizeResult.error) throw new Error(normalizeResult.error);

      const queueJob = await insertSubmissionQueueJob({
        applicationId,
        country: resolvedCountry,
        visaType: resolvedVisaType,
        mode,
        createdAt: new Date().toISOString(),
        locale,
        taiwanOfficialTermsConsent,
        intent: submissionIntent,
      });

      const submittedAt = new Date().toISOString();
      setAppState((prev) => ({
        ...prev,
        submittedAt:
          mode === "live_assisted" && isTaiwanEntryPermit
            ? undefined
            : (prev.submittedAt ?? submittedAt),
        submissionResultStatus: queueJob.submissionResultStatus,
        submissionResult: queueJob.submissionResult,
      }));
      track(EVENT.application_submitted, {
        destination_country: eventCode(resolvedCountry),
        visa_type: eventCode(resolvedVisaType),
        mode,
        intent: submissionIntent ?? "initial",
        source: currentRoute(),
      });
      setSubmitMissingFields([]);
      const completionPosition = getVisibleStepIndex(effectiveSteps, fallbackReviewStepIndex);
      setCompletedUpTo((c) => Math.max(c, completionPosition + 1));
    } catch (err) {
      if (isIgnorableRuntimeAbortError(err)) {
        setError(null);
        return;
      }
      setAppState((prev) => ({
        ...prev,
        ...previousSubmissionState,
      }));
      const submissionError = err instanceof Error ? err : new Error(t("errors.failedToSubmit"));
      const message = recoverOrFormatServerActionError(
        submissionError,
        t("errors.failedToSubmit"),
        t("errors.stalePage"),
      );
      if (!message) return;
      setError(localizeApplicationAuthError(message, isZhInterface));
      throw submissionError;
    } finally {
      setSaving(false);
      setSubmittingMode(null);
    }
  };

  const focusFirstMissingField = (missingFields: MissingApplicationField[]) => {
    const firstMissing = missingFields[0];
    if (!firstMissing) return;

    setCurrentStep(firstMissing.stepId);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const target = Array.from(
          document.querySelectorAll<HTMLElement>("[data-application-field-name]"),
        ).find((element) => element.dataset.applicationFieldName === firstMissing.fieldName);

        if (!target) {
          scrollToStepPanel(firstMissing.stepId);
          return;
        }

        target.scrollIntoView({ behavior: "smooth", block: "center" });
        const focusTarget = target.querySelector<HTMLElement>(
          'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), button:not([data-copilot-trigger]):not([disabled]), [role="combobox"]',
        );
        focusTarget?.focus({ preventScroll: true });
      });
    });
  };

  const checkAndSubmit = async (
    submit: (
      mode: SubmissionMode,
      taiwanOfficialTermsConsent?: TaiwanOfficialTermsConsentInput,
    ) => void | Promise<void>,
    mode: SubmissionMode,
    taiwanOfficialTermsConsent?: TaiwanOfficialTermsConsentInput,
  ) => {
    if (saving || submitCheckInFlightRef.current || submitCheckState === "checking") return;
    submitCheckInFlightRef.current = true;

    try {
      setSubmitCheckState("checking");
      setError(null);

      // Give React one paint to expose the page-wide checking state before the
      // synchronous schema walk. No validation state is written to storage, so
      // a refresh naturally returns the page to its normal state.
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));

      if (showDocumentStep && appState.applicationId && !documentCenterLoaded) {
        setSubmitCheckState("idle");
        return;
      }

      const currentAnswerSnapshot = buildCurrentAnswerSnapshot();
      const missing = useDynamic
        ? getCurrentSubmitMissingFields(
            currentAnswerSnapshot,
            getCurrentEffectiveSteps(currentAnswerSnapshot),
          ).filter(
            (item) => !forceDryRun || item.stepId !== documentStepIndex,
          )
        : [];

      setSubmitMissingFields(missing);
      if (missing.length > 0) {
        setSubmitCheckState("invalid");
        focusFirstMissingField(missing);
        return;
      }

      if (!appState.applicationId) {
        setSubmitCheckState("invalid");
        setError("Application must be saved before submission.");
        return;
      }
      try {
        const ready = await prepareSubmissionAccess(appState.applicationId, isZhInterface);
        if (!ready) {
          setSubmitCheckState("idle");
          return;
        }
        setSubmitCheckState("idle");
        await submit(mode, taiwanOfficialTermsConsent);
      } catch (submitAccessError) {
        setSubmitCheckState("invalid");
        const requestError = submitAccessError as SubmissionQueueRequestError;
        if (Array.isArray(requestError.missingFields) && requestError.missingFields.length > 0) {
          const serverMissingFields = requestError.missingFields.map((missingField) => {
            const stepIndex = dbSteps.findIndex((step) =>
              step.fields.some((field) => field.fieldName === missingField.field));
            const field = stepIndex >= 0
              ? dbSteps[stepIndex]?.fields.find((candidate) => candidate.fieldName === missingField.field)
              : undefined;
            return {
              stepId: stepIndex >= 0 ? stepIndex : reviewStepIndex,
              stepName: stepIndex >= 0
                ? dbSteps[stepIndex]?.stepName ?? `Step ${stepIndex + 1}`
                : "Review Application",
              fieldName: missingField.field,
              label: field?.label ?? missingField.labelZh ?? missingField.field,
              reason: "invalid" as const,
            };
          });
          setSubmitMissingFields(serverMissingFields);
          focusFirstMissingField(serverMissingFields);
        }
        setError(
          submitAccessError instanceof Error
            ? localizeApplicationAuthError(submitAccessError.message, isZhInterface)
            : "Submission access needs attention before this application can continue.",
        );
      }
    } finally {
      submitCheckInFlightRef.current = false;
    }
  };

  const activeCountry = resolvedCountry;
  const activeVisaType = resolvedVisaType;
  const handleKoreaPreflightComplete = useCallback(
    async (completion: KoreaArrivalCardPreflightCompletion) => {
      setKoreaPreflightTrusted(true);
      dynamicAnswersRef.current = { ...dynamicAnswersRef.current, ...completion.answers };
      setDynamicAnswers((current) => ({
        ...current,
        ...completion.answers,
      }));
      setAppState((current) => ({
        ...current,
        applicationId: completion.applicationId,
        personal: {
          ...current.personal,
          dateOfBirth: completion.answers.date_of_birth ?? current.personal.dateOfBirth,
        },
      }));
      router.replace(
        buildKoreaArrivalCardFormHref({
          adultRepresentative: completion.marker.adultRepresentative,
          applicationId: completion.applicationId,
        }),
        { scroll: false },
      );
    },
    [router],
  );

  useEffect(() => {
    if (isExplicitStatusView || !appState.applicationId) return;
    setActiveApplicationSelection({
      applicationId: appState.applicationId,
      packageId: null,
      country: activeCountry,
      visaType: activeVisaType,
      href: buildApplicationLongFormHref({
        applicationId: appState.applicationId,
        country: activeCountry,
        visaType: activeVisaType,
      }),
    });
  }, [activeCountry, activeVisaType, appState.applicationId, isExplicitStatusView]);
  const teamReturnToParams = new URLSearchParams({
    step: "team",
    country: activeCountry,
    visaType: activeVisaType,
  });
  if (appState.applicationId) {
    teamReturnToParams.set("applicationId", appState.applicationId);
  }
  const teamReturnTo = `/client/application/long-form?${teamReturnToParams.toString()}`;
  const initialTeamNotice = teamNotice === "companion_added"
    ? { tone: "success" as const, message: t("team.addedSuccess") }
    : null;

  const ensurePassportOcrApplication = useCallback(async () => {
    if (appState.applicationId) return appState.applicationId;
    // A requested application loads through loadData. When it cannot be
    // opened (another applicant's, or missing), never fall back to creating
    // the user's own draft: that would also archive their older application.
    if (explicitApplicationId) return null;
    if (koreaSchemaUnavailable) return null;
    if (!canCreateKoreaArrivalCardDraft({
      isKoreaArrivalCard: isKoreaEArrivalCard,
      preflightTrusted: koreaPreflightTrusted,
      explicitApplicationId: Boolean(explicitApplicationId),
    })) {
      return null;
    }
    const result = await ensureDraftApplicationTracked(activeCountry, activeVisaType, {
      preferExplicit: preferExplicitPackage,
    });
    if (result.error || !result.applicationId) {
      setError(result.error ?? t("errors.noApplicationFound"));
      return null;
    }
    setAppState((prev) => ({ ...prev, applicationId: result.applicationId ?? prev.applicationId }));
    return result.applicationId;
  }, [
    activeCountry,
    activeVisaType,
    appState.applicationId,
    explicitApplicationId,
    isKoreaEArrivalCard,
    koreaSchemaUnavailable,
    koreaPreflightTrusted,
    preferExplicitPackage,
    t,
  ]);

  useEffect(() => {
    if (loading || !packageLoaded || appState.applicationId) return;
    void ensurePassportOcrApplication();
  }, [appState.applicationId, ensurePassportOcrApplication, loading, packageLoaded]);

  useEffect(() => {
    const applicationId = appState.applicationId;
    if (loading || !packageLoaded || !applicationId) return;

    let cancelled = false;
    setDocumentCenterData((current) =>
      current?.selectedApplication?.id === applicationId ? current : null
    );
    setDocumentCenterError(null);
    setDocumentCenterLoaded(false);

    (
      prefetchedDocuments(`${applicationId}|${resolvedCountry}|${resolvedVisaType}`) ??
      loadDocumentCenterData({
        applicationId,
        country: resolvedCountry,
        visaType: resolvedVisaType,
        reuseProfileDocuments: true,
      })
    )
      .then((result) => {
        if (cancelled) return;
        if (result.ok) {
          setDocumentCenterData(result.data);
          setDocumentCenterError(null);
        } else {
          setDocumentCenterData(null);
          setDocumentCenterError(result.error);
        }
        setDocumentCenterLoaded(true);
      })
      .catch((err) => {
        if (!cancelled) {
          setDocumentCenterData(null);
          const message = recoverOrFormatServerActionError(
            err,
            t("errors.failedToSave"),
            t("errors.stalePage"),
          );
          if (message) setDocumentCenterError(message);
          setDocumentCenterLoaded(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [appState.applicationId, loading, packageLoaded, prefetchedDocuments, resolvedCountry, resolvedVisaType, t]);

  const handlePassportOcrFieldsApplied = useCallback((
    fields: UniversalProfileSnapshot,
    appliedFieldNames?: string[],
  ) => {
    const answerPatch = buildUniversalProfileAnswerPatch(fields);
    const appliedFieldNameSet = appliedFieldNames ? new Set(appliedFieldNames) : null;
    const safeAnswerPatch = Object.fromEntries(
      Object.entries(answerPatch).filter(([fieldName, value]) => {
        if (!value || (appliedFieldNameSet && !appliedFieldNameSet.has(fieldName))) return false;
        // A locally edited value can exist before its autosave reaches the
        // server. Preserve it just like a persisted manual answer.
        return !(dynamicAnswersRef.current[fieldName] ?? "").trim();
      }),
    );
    const { givenNames, surname } = splitUniversalFullName(fields.full_name);

    autosaveRequestRef.current += 1;
    externalDraftProtectionRef.current = {
      fieldNames: new Set(Object.keys(safeAnswerPatch)),
      expiresAt: Date.now() + 5_000,
    };
    for (const [stepIndexText, draft] of Object.entries(dynamicDraftRef.current)) {
      const nextDraft = { ...draft };
      let changed = false;
      for (const fieldName of Object.keys(safeAnswerPatch)) {
        if (!Object.prototype.hasOwnProperty.call(nextDraft, fieldName)) continue;
        delete nextDraft[fieldName];
        changed = true;
      }
      if (changed) dynamicDraftRef.current[Number(stepIndexText)] = nextDraft;
    }
    dynamicAnswersRef.current = { ...dynamicAnswersRef.current, ...safeAnswerPatch };
    setDynamicAnswers((prev) => ({ ...prev, ...safeAnswerPatch }));
    if (Object.keys(safeAnswerPatch).length > 0) {
      // Remount the current DB-driven step so its local controlled values are
      // rebuilt from the confirmed OCR patch instead of emitting an older
      // blank draft after confirmation.
      setExternalAnswerRevision((current) => current + 1);
      markFormAssistantAnswersChanged();
    }
    setAppState((prev) => ({
      ...prev,
      personal: {
        ...prev.personal,
        givenNames: prev.personal.givenNames || givenNames,
        surname: prev.personal.surname || surname,
        dateOfBirth: prev.personal.dateOfBirth || fields.date_of_birth || undefined,
        sex: prev.personal.sex || fields.gender || undefined,
        nationality: prev.personal.nationality || fields.nationality || undefined,
      },
      passport: {
        ...prev.passport,
        passportNumber: prev.passport.passportNumber || fields.passport_number || undefined,
        passportIssuingCountry: prev.passport.passportIssuingCountry || fields.passport_issuing_country || undefined,
        passportIssuanceDate: prev.passport.passportIssuanceDate || fields.passport_issue_date || undefined,
        passportExpirationDate: prev.passport.passportExpirationDate || fields.passport_expiry_date || undefined,
      },
    }));
  }, [markFormAssistantAnswersChanged]);

  // When the first form step has a dedicated passport-upload field (e.g. the UK
  // "Passport Upload" step), the passport OCR card above the form is the real
  // uploader. Hide that field from the form body and satisfy its required
  // validation from the upload state instead.
  const passportUploadHandledFields = useMemo(
    () => (hasPassportUploadField ? ["passport_upload"] : []),
    [hasPassportUploadField],
  );
  const renderedDynamicSteps = useMemo(() => {
    const steps = new Map<number, WizardStep>();
    dbSteps.forEach((step, index) => {
      const ageVisibleStep = getDs160AgeVisibleStep(step, resolvedVisaType, dynamicAnswerSnapshot);
      steps.set(
        index,
        isTaiwanEntryPermit
          ? { ...ageVisibleStep, fields: ageVisibleStep.fields.filter((field) => field.fieldName !== "household_revoked") }
          : ageVisibleStep,
      );
    });
    return steps;
  }, [dbSteps, dynamicAnswerSnapshot, isTaiwanEntryPermit, resolvedVisaType]);

  const handlePassportBioUploaded = useCallback(
    (fileName: string) => {
      setLocalPassportBioPageName(fileName);
      if (!hasPassportUploadField) return;
      dynamicAnswersRef.current = {
        ...dynamicAnswersRef.current,
        passport_upload: fileName,
      };
      setDynamicAnswers((prev) =>
        prev.passport_upload === fileName ? prev : { ...prev, passport_upload: fileName },
      );
    },
    [hasPassportUploadField],
  );

  useEffect(() => {
    if (!hasPassportUploadField || !passportOcrInitialUploaded) return;
    const name = passportOcrInitialFileName ?? "uploaded";
    if (dynamicAnswersRef.current.passport_upload) return;
    dynamicAnswersRef.current = { ...dynamicAnswersRef.current, passport_upload: name };
    setDynamicAnswers((prev) =>
      prev.passport_upload ? prev : { ...prev, passport_upload: name },
    );
  }, [hasPassportUploadField, passportOcrInitialUploaded, passportOcrInitialFileName]);

  useEffect(() => {
    if (isExplicitStatusView || loading || !packageLoaded || effectiveSteps.length === 0) return;

    const main = applicationContentRef.current;
    let frame: number | null = null;

    const syncCurrentStepToScroll = () => {
      frame = null;
      const isDesktopScroll = window.matchMedia("(min-width: 1024px)").matches && Boolean(main);
      const anchorTop = isDesktopScroll && main
        ? main.getBoundingClientRect().top + 24
        : 112;
      const panels = effectiveSteps
        .map((step) => ({ id: step.id, node: stepPanelRefs.current.get(step.id) }))
        .filter((panel): panel is { id: number; node: HTMLDivElement } => Boolean(panel.node));

      if (panels.length === 0) return;

      const remainingScroll = isDesktopScroll && main
        ? main.scrollHeight - main.scrollTop - main.clientHeight
        : document.documentElement.scrollHeight - window.scrollY - window.innerHeight;
      let visibleStepId = panels[0].id;

      if (remainingScroll <= 24) {
        visibleStepId = panels[panels.length - 1].id;
      } else {
        for (const panel of panels) {
          if (panel.node.getBoundingClientRect().top <= anchorTop) {
            visibleStepId = panel.id;
          } else {
            break;
          }
        }
      }

      setCurrentStep((previous) => previous === visibleStepId ? previous : visibleStepId);
    };

    const scheduleSync = () => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(syncCurrentStepToScroll);
    };

    main?.addEventListener("scroll", scheduleSync, { passive: true });
    window.addEventListener("scroll", scheduleSync, { passive: true });
    window.addEventListener("resize", scheduleSync);
    scheduleSync();

    return () => {
      main?.removeEventListener("scroll", scheduleSync);
      window.removeEventListener("scroll", scheduleSync);
      window.removeEventListener("resize", scheduleSync);
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [effectiveSteps, isExplicitStatusView, loading, packageLoaded]);

  if (isExplicitStatusView) {
    return (
      <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <SubmissionStatusStep
          applicationId={explicitApplicationId}
          country={activeCountry}
          visaType={activeVisaType}
          status={null}
          result={null}
        />
      </main>
    );
  }

  if (loading || !packageLoaded) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-[#03346E]" />
      </div>
    );
  }

  if (isDs160Application && !useDynamic) {
    // A generic intake cannot represent DS-160 fields or their branches.
    // Use the existing error boundary instead of accepting unrelated answers.
    throw new Error("DS-160 form schema is unavailable. Please reload the application.");
  }

  if (koreaSchemaUnavailable) {
    return <KoreaArrivalCardSchemaUnavailableNotice isZh={isZhInterface} />;
  }

  if (isKoreaEArrivalCard && !koreaPreflightTrusted) {
    return (
      <KoreaArrivalCardEligibilityGate
        applicationId={explicitApplicationId ?? appState.applicationId}
        onComplete={handleKoreaPreflightComplete}
      />
    );
  }

  const hasResolvedPackage = Boolean(explicitCountry || explicitVisaType || visaPackage);
  const pageTitle = hasResolvedPackage
    ? getVisaPackageTitle(resolvedCountry, resolvedVisaType, locale)
    : t("title");
  const taiwanEntryPermitRequiredDocumentKeys = isTaiwanEntryPermit
    ? getTaiwanEntryPermitRequiredDocumentKeys(dynamicAnswerSnapshot)
    : undefined;
  const taiwanEntryPermitVisibleDocumentKeys = isTaiwanEntryPermit
    ? getTaiwanEntryPermitVisibleDocumentKeys(dynamicAnswerSnapshot)
    : undefined;
  const taiwanEntryPermitExtraRequirements = isTaiwanEntryPermit
    ? getTaiwanEntryPermitExtraRequirements(dynamicAnswerSnapshot)
    : undefined;

  return (
    <div
      className="flex min-h-screen flex-col pt-3 lg:h-[calc(100dvh-8rem)] lg:min-h-0 lg:overflow-hidden lg:overscroll-none xl:-mt-5 xl:h-[calc(100dvh-108px)] xl:pt-0"
      data-submit-check-state={submitCheckState}
    >
      <div className="flex min-h-0 flex-1 lg:overflow-hidden lg:overscroll-none">
        {/* Left sidebar - desktop only */}
        {useDynamic ? (
          <GroupedStepSidebar
            sections={groupedSections}
            currentStep={currentStep}
            completedStepIds={completedStepIds}
            onStepClick={handleStepNavigation}
          />
        ) : (
          <VerticalStepSidebar steps={effectiveSteps} currentStep={currentStep} completedStepIds={completedStepIds} onStepClick={handleStepNavigation} />
        )}

        {/* Main content area */}
        <main
          ref={applicationContentRef}
          className="min-w-0 flex-1 pt-0 pb-6 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain xl:pt-4"
        >
        <div
          className="w-full max-w-xl sm:max-w-2xl md:max-w-3xl"
          style={{ marginLeft: `${contentAlignment}px` }}
        >
          <header className="mb-4 w-full sm:mb-5">
            <h1 className="font-heading text-[28px] font-medium leading-[1.15] tracking-[-1px] text-[#3d3d3d] sm:text-[34px] sm:tracking-[-1.2px]">
              {pageTitle}
            </h1>
          </header>

          {showFormFillingAssistant ? (
            <div ref={formAssistantRef} className="scroll-mt-4">
              <FormFillingAssistant
                key={appState.applicationId}
                applicationId={appState.applicationId!}
                locale={locale}
                isZh={isZhInterface}
                progress={formAssistantDisplayProgress}
                messages={formAssistantState?.messages ?? []}
                missingFields={(formAssistantState?.missingFields ?? []).map((field) => {
                  const schemaField = dbSteps
                    .flatMap((step) => step.fields)
                    .find((candidate) => candidate.fieldName === field.fieldName);
                  return {
                    fieldName: field.fieldName,
                    label: field.label,
                    fieldType: schemaField?.fieldType,
                    requiresConfirmation: schemaField
                      ? isFormAssistantConfirmationField(schemaField)
                      : false,
                    required: true,
                    section: field.stepName,
                  };
                })}
                loading={formAssistantBusy}
                readOnly={answersLocked}
                readOnlyReason={formAssistantReadOnly ? "submitted" : "submitting"}
                validationResult={formAssistantDisplayValidation}
                showReviewAction={applicationReadyForAssistantReview}
                onSend={handleFormAssistantSend}
                onConfirm={handleFormAssistantConfirm}
                onTranscribe={handleFormAssistantTranscribe}
                onValidate={handleFormAssistantValidate}
                onAcknowledgeWarnings={handleFormAssistantAcknowledgeWarnings}
                onGoToReview={handleFormAssistantGoToReview}
                requiredDocumentUploader={
                  documentCenterLoaded &&
                  appState.applicationId &&
                  missingRequiredDocumentKeys.length > 0
                    ? (
                        <DocumentCenterClient
                          initialData={documentCenterData}
                          initialError={documentCenterError}
                          applicationId={appState.applicationId}
                          country={activeCountry}
                          visaType={activeVisaType}
                          embedded
                          onlyRequirementKeys={missingRequiredDocumentKeys}
                          hideOptionalDocuments
                          onDataChange={setDocumentCenterData}
                          parentLoading={!documentCenterLoaded}
                        />
                      )
                    : null
                }
                renderIssueField={renderFormAssistantIssueField}
                onJumpToIssue={scrollToApplicationField}
                className="mb-5"
              />
            </div>
          ) : null}

          {/* Mobile step indicator */}
          {useDynamic ? (
            <GroupedMobileStepBar
              sections={groupedSections}
              steps={effectiveSteps}
              currentStep={currentStep}
              completedStepIds={completedStepIds}
              onStepClick={handleStepNavigation}
            />
          ) : (
            <MobileStepBar steps={effectiveSteps} currentStep={currentStep} completedStepIds={completedStepIds} onStepClick={handleStepNavigation} />
          )}
          {error &&
            !(
              showSubmissionStatusStep &&
              (currentStep === statusStepIndex || currentStep === fallbackStatusStepIndex)
            ) && (
            <ClientErrorAlert className="mb-6" message={error} />
          )}

          {saving && (
            <div className="flex items-center gap-2 text-sm text-gray-500 mb-6">
              <Loader2 className="h-4 w-4 animate-spin text-[#03346E]" /> {t("saving")}
            </div>
          )}

          {/* Step cards */}
          <div className="flex flex-col gap-5 sm:gap-6">
            {effectiveSteps.map((step) => {
              const dynamicStep = renderedDynamicSteps.get(step.id);
              const dynamicStepCompleteHandler = dynamicStepCompleteHandlers.get(step.id);
              const dynamicStepDraftHandler = dynamicStepDraftHandlers.get(step.id);
              return (
                <div
                  key={step.id}
                  id={`application-step-${step.id}`}
                  ref={(node) => setStepPanelRef(step.id, node)}
                  className="flex scroll-mt-28 flex-col gap-2 lg:scroll-mt-4"
                >
                  {/* Panel card */}
                  <fieldset
                    disabled={answersLocked && step.id !== (useDynamic ? reviewStepIndex : fallbackReviewStepIndex)}
                    className="m-0 min-w-0 border-0 p-0"
                    aria-labelledby={`application-step-heading-${step.id}`}
                  >
                  <ApplicationFormPanel className="w-full p-4 sm:p-6 md:p-8">
                    <h2 id={`application-step-heading-${step.id}`} className="mb-5 font-heading text-[20px] font-medium tracking-[-0.5px] text-[#3d3d3d] sm:text-[24px] sm:tracking-[-0.7px] md:text-[28px]">
                      {step.name}
                    </h2>
                    {showPassportOcrUpload && step.id === firstFormStepId && activeVisaType !== "VN_PREARRIVAL_DECLARATION" && (
                      <PassportOcrUpload
                        applicationId={appState.applicationId}
                        className="mb-6"
                        initialFileName={passportOcrInitialFileName}
                        initialUploaded={passportOcrInitialUploaded}
                        country={activeCountry}
                        visaType={activeVisaType}
                        onFieldsApplied={handlePassportOcrFieldsApplied}
                        onUploaded={handlePassportBioUploaded}
                      />
                    )}
                    {useDynamic ? (
                      /* Dynamic DB-driven form + photo/review/status steps */
                      <>
                        {/* DB-driven form steps */}
                        {step.id < documentStepIndex && dynamicStep && dynamicStepCompleteHandler && dynamicStepDraftHandler && (
                          <>
                            {isTaiwanEntryPermit && isTaiwanEntryPermitQualificationStepSource(step.sourceName) && appState.applicationId ? (
                              <DocumentCenterClient
                                initialData={documentCenterData}
                                initialError={documentCenterError}
                                applicationId={appState.applicationId}
                                country={activeCountry}
                                visaType={activeVisaType}
                                embedded
                                onlyRequirementKeys={["photo"]}
                                onDataChange={setDocumentCenterData}
                          parentLoading={!documentCenterLoaded}
                              />
                            ) : null}
                            <DynamicStepForm
                              key={`${step.id}:${externalAnswerRevision}`}
                              step={dynamicStep}
                              prefill={dynamicFormPrefill}
                              onComplete={dynamicStepCompleteHandler}
                              onDraftChange={dynamicStepDraftHandler}
                              onUserChange={markLiveSaveActivity}
                              saving={saving}
                              showContinueButton={false}
                              country={activeCountry}
                              visaType={activeVisaType}
                              externallyHandledFieldNames={passportUploadHandledFields}
                              invalidFieldNames={invalidFieldNamesByStep.get(step.id)}
                              invalidFieldMessages={invalidFieldMessagesByStep.get(step.id)}
                              aiFilledFieldNames={aiFilledFieldNameSet}
                              reviewIssues={formAssistantFieldReviewIssueMap}
                              onNavigateReviewIssue={handleNavigateReviewIssue}
                            />
                            {isTaiwanEntryPermit && isTaiwanEntryPermitQualificationStepSource(step.sourceName) && appState.applicationId ? (
                              <div className="mt-8 border-t border-[#e8e8e8] pt-7">
                                <h3 className="mb-4 font-heading text-[20px] font-medium text-[#3d3d3d]">应检附文件</h3>
                                <DocumentCenterClient
                                  initialData={documentCenterData}
                                  initialError={documentCenterError}
                                  applicationId={appState.applicationId}
                                  country={activeCountry}
                                  visaType={activeVisaType}
                                  embedded
                                  onlyRequirementKeys={taiwanEntryPermitVisibleDocumentKeys}
                                  excludeRequirementKeys={["photo"]}
                                  extraRequirements={taiwanEntryPermitExtraRequirements}
                                  hideOptionalDocuments
                                  forceRequiredRequirementKeys={taiwanEntryPermitRequiredDocumentKeys}
                                  presentation="taiwan-inline"
                                  onDataChange={setDocumentCenterData}
                          parentLoading={!documentCenterLoaded}
                                />
                              </div>
                            ) : null}
                          </>
                        )}
                        {showFormFillingAssistant &&
                        !formAssistantReadOnly &&
                        formFieldsComplete &&
                        step.id === lastVisibleFormStepId ? (
                          <BrandActionButton
                            type="button"
                            variant="secondary"
                            className="mt-5"
                            onClick={scrollToFormAssistant}
                          >
                            {tApp("formAssistant.reviewRepair.reviewWithAssistant")}
                          </BrandActionButton>
                        ) : null}

                        {/* Supporting documents step */}
                        {showStandaloneDocumentStep && step.id === documentStepIndex && (
                          appState.applicationId ? (
                            <DocumentCenterClient
                              initialData={documentCenterData}
                              initialError={documentCenterError}
                              applicationId={appState.applicationId}
                              country={activeCountry}
                              visaType={activeVisaType}
                              embedded
                              onDataChange={setDocumentCenterData}
                          parentLoading={!documentCenterLoaded}
                            />
                          ) : (
                            <div className="flex min-h-[240px] items-center justify-center">
                              <Loader2 className="h-8 w-8 animate-spin text-[#03346E]" />
                            </div>
                          )
                        )}

                        {/* Dynamic review step */}
                        {step.id === reviewStepIndex && appState.applicationId && (
                          showSubmissionStatusStep ? (
                            <div
                              className="flex flex-col gap-6"
                              data-testid={preserveIndonesiaReview ? "indonesia-review-status-stack" : undefined}
                            >
                              {submissionInFlight ? (
                                <p className="rounded-xl border border-[#03346E]/15 bg-[#03346E]/[0.04] px-4 py-3 text-sm text-[#03346E]">
                                  {isZhInterface
                                    ? "正在提交，资料暂时不能修改。如需修改，请先暂停或取消本次提交。"
                                    : "Submission in progress, so your answers are locked. To change them, pause or cancel this submission first."}
                                </p>
                              ) : null}
                              {showReviewAlongsideSubmissionStatus ? (
                                <MemoizedDynamicReviewStep
                                  readOnly={answersLocked}
                                  applicationId={appState.applicationId}
                                  dynamicAnswers={dynamicAnswerSnapshot}
                                  dbSteps={dbSteps}
                                  visaType={resolvedVisaType}
                                  photoPath={appState.photo}
                                  onEdit={handleDynamicReviewEdit}
                                  onPhotoEdit={handleDynamicReviewPhotoEdit}
                                  onSaveOfficialValue={answersLocked ? undefined : handleReviewOfficialValueSave}
                                  onComplete={EMPTY_REVIEW_COMPLETE}
                                  mode="continue"
                                  showAction={false}
                                  reviewIssues={formAssistantFieldReviewIssueMap}
                                />
                              ) : null}
                              {error ? <ClientErrorAlert message={error} /> : null}
                              <SubmissionStatusStep
                                onSubmissionResult={handlePolledSubmissionResult}
                                applicationId={appState.applicationId}
                                country={activeCountry}
                                visaType={activeVisaType}
                                status={appState.submissionResultStatus}
                                result={appState.submissionResult}
                                submissionStarting={saving && submittingMode !== null}
                                onResubmit={handleDynamicReviewComplete}
                              />
                            </div>
                          ) : (
                            <div className="flex flex-col gap-6">
                                <MemoizedDynamicReviewStep
                                readOnly={formAssistantReadOnly}
                                applicationId={appState.applicationId}
                                dynamicAnswers={dynamicAnswerSnapshot}
                                dbSteps={dbSteps}
                                visaType={resolvedVisaType}
                                photoPath={appState.photo}
                                onEdit={handleDynamicReviewEdit}
                                onPhotoEdit={handleDynamicReviewPhotoEdit}
                                onSaveOfficialValue={handleReviewOfficialValueSave}
                                onComplete={isCompanionFlow ? handleCompanionReviewComplete : EMPTY_REVIEW_COMPLETE}
                                mode="continue"
                                continueLabel={isCompanionFlow ? t("team.confirmCompanion") : undefined}
                                showAction={isCompanionFlow}
                                reviewIssues={formAssistantFieldReviewIssueMap}
                              />
                              {!isCompanionFlow ? (
                                <UniversalProfileSyncCard applicationId={appState.applicationId} />
                              ) : null}
                              {!isCompanionFlow ? (
                                <FinalConfirmationPanel
                                  isZh={isZhInterface}
                                  liveAssistedTarget={liveAssistedTarget}
                                  liveAssistedEnabled={liveAssistedEnabled}
                                  koreaPreflightTrusted={koreaPreflightTrusted}
                                  forceDryRun={forceDryRun}
                                  missingFields={confirmationMissingFields}
                                  requirementsLoading={!documentCenterLoaded && Boolean(appState.applicationId)}
                                  submittingMode={saving ? submittingMode ?? "dry_run" : null}
                                  submitCheckState={submitCheckState}
                                  submissionError={error}
                                  onSubmit={(mode, taiwanConsent) =>
                                    checkAndSubmit(handleDynamicReviewComplete, mode, taiwanConsent)}
                                />
                              ) : null}
                            </div>
                          )
                        )}

                        {/* Team management and final submit step */}
                        {step.id === teamStepIndex && showTeamStep && (
                          <TeamStep
                            applicationId={appState.applicationId}
                            country={activeCountry}
                            visaType={activeVisaType}
                            returnTo={teamReturnTo}
                            submitLabel={t.has("team.confirmTeam" as never) ? t("team.confirmTeam" as never) : isZhInterface ? "确认团队信息" : "Confirm team"}
                            submitting={saving}
                            onSubmit={handleTeamConfirm}
                            initialNotice={initialTeamNotice ?? undefined}
                          />
                        )}

                      </>
                    ) : (
                      /* Hardcoded Indonesia C1 steps */
                      <>
                        {step.id === 0 && (
                          <PersonalInfoStep
                            country={activeCountry}
                            visaType={activeVisaType}
                            prefill={appState.personal}
                            onComplete={handlePersonalComplete}
                          />
                        )}
                        {step.id === 1 && (
                          <PassportStep
                            country={activeCountry}
                            visaType={activeVisaType}
                            prefill={appState.passport}
                            onComplete={handlePassportComplete}
                          />
                        )}
                        {step.id === 2 && (
                          <TravelInfoStep
                            country={activeCountry}
                            visaType={activeVisaType}
                            prefill={appState.travel}
                            onComplete={handleTravelComplete}
                          />
                        )}
                        {step.id === 3 && (
                          appState.applicationId ? (
                            <DocumentCenterClient
                              initialData={documentCenterData}
                              initialError={documentCenterError}
                              applicationId={appState.applicationId}
                              country={activeCountry}
                              visaType={activeVisaType}
                              embedded
                              onDataChange={setDocumentCenterData}
                          parentLoading={!documentCenterLoaded}
                            />
                          ) : (
                            <div className="flex min-h-[240px] items-center justify-center">
                              <Loader2 className="h-8 w-8 animate-spin text-[#03346E]" />
                            </div>
                          )
                        )}
                        {step.id === fallbackTeamStepIndex && showTeamStep && (
                          <TeamStep
                            applicationId={appState.applicationId}
                            country={activeCountry}
                            visaType={activeVisaType}
                            returnTo={teamReturnTo}
                            submitLabel={t.has("team.confirmTeam" as never) ? t("team.confirmTeam" as never) : isZhInterface ? "确认团队信息" : "Confirm team"}
                            submitting={saving}
                            onSubmit={handleTeamConfirm}
                            initialNotice={initialTeamNotice ?? undefined}
                          />
                        )}
                        {step.id === fallbackReviewStepIndex && (
                          showSubmissionStatusStep ? (
                            <div
                              className="flex flex-col gap-6"
                              data-testid={preserveIndonesiaReview ? "indonesia-review-status-stack" : undefined}
                            >
                              {showReviewAlongsideSubmissionStatus ? (
                                <ReviewStep
                                  applicationId={appState.applicationId ?? ""}
                                  data={appState}
                                  onEdit={(section, fieldName) => {
                                    const sectionMap: Record<string, number> = {
                                      personal: 0, passport: 1, travel: 2, documents: 3,
                                    };
                                    scrollToApplicationField(fieldName, sectionMap[section] ?? 0);
                                  }}
                                  onComplete={() => undefined}
                                  mode="continue"
                                  showAction={false}
                                />
                              ) : null}
                              {error ? <ClientErrorAlert message={error} /> : null}
                              <SubmissionStatusStep
                                onSubmissionResult={handlePolledSubmissionResult}
                                applicationId={appState.applicationId}
                                country={activeCountry}
                                visaType={activeVisaType}
                                status={appState.submissionResultStatus}
                                result={appState.submissionResult}
                                submissionStarting={saving && submittingMode !== null}
                                onResubmit={handleReviewComplete}
                              />
                            </div>
                          ) : (
                            <div className="flex flex-col gap-6">
                              <ReviewStep
                                applicationId={appState.applicationId ?? ""}
                                data={appState}
                                onEdit={(section, fieldName) => {
                                  const sectionMap: Record<string, number> = {
                                    personal: 0, passport: 1, travel: 2, documents: 3,
                                  };
                                  scrollToApplicationField(fieldName, sectionMap[section] ?? 0);
                                }}
                                onComplete={isCompanionFlow ? handleCompanionReviewComplete : () => undefined}
                                mode="continue"
                                continueLabel={isCompanionFlow ? t("team.confirmCompanion") : undefined}
                                showAction={isCompanionFlow}
                              />
                              {!isCompanionFlow && appState.applicationId ? (
                                <UniversalProfileSyncCard applicationId={appState.applicationId} />
                              ) : null}
                              {!isCompanionFlow ? (
                                <FinalConfirmationPanel
                                  isZh={isZhInterface}
                                  liveAssistedTarget={liveAssistedTarget}
                                  liveAssistedEnabled={liveAssistedEnabled}
                                  koreaPreflightTrusted={koreaPreflightTrusted}
                                  forceDryRun={forceDryRun}
                                  missingFields={confirmationMissingFields}
                                  requirementsLoading={!documentCenterLoaded && Boolean(appState.applicationId)}
                                  submittingMode={saving ? submittingMode ?? "dry_run" : null}
                                  submitCheckState={submitCheckState}
                                  submissionError={error}
                                  onSubmit={(mode, taiwanConsent) =>
                                    checkAndSubmit(handleReviewComplete, mode, taiwanConsent)}
                                />
                              ) : null}
                            </div>
                          )
                        )}
                      </>
                    )}
                  </ApplicationFormPanel>
                  </fieldset>
                </div>
              );
            })}
          </div>
        </div>
        </main>
      </div>
    </div>
  );
}
