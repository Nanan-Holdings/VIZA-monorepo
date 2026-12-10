"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { useConfirmDialog } from "@/components/client/use-confirm-dialog";
import {
  Warning as AlertTriangle,
  Clock,
  Download,
  ArrowSquareOut as ExternalLink,
  Flask as FlaskConical,
  CircleNotch as Loader2,
  Plus,
  ArrowClockwise as RotateCw,
  ShieldCheck,
} from "@phosphor-icons/react";
import type {
  DigitalArrivalCardSubmissionResult,
  GenericEvisaSubmissionResult,
  GenericSubmissionResult,
  ManualHandoffSubmissionResult,
  SubmissionResult,
  SubmissionResultStatus,
  TwSubmissionResult,
  UkSubmissionResult,
} from "@/lib/submission-result";
import type { ApplicationCompletenessResult } from "@/lib/application-completeness";
import {
  createPhEtravelStoredResultRecoveryPresentation,
  createPhEtravelUserStatusMessage,
} from "@/features/ph-etravel/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ClientErrorAlert } from "@/components/client/client-error-alert";
import { isChineseLocale } from "@/lib/i18n/locale";
import { getDs160PhotoSubmissionErrorMessage } from "@/lib/ds160-photo-contract";
import { hasDurableTerminalSubmissionResult } from "@/lib/application-submission-display";
import { hasSuccessfulFormSubmission } from "@/lib/form-assistant/submission-readonly";
import { hasSuccessfulArrivalCardSubmission } from "@/features/arrival-cards/application-lifecycle";
import {
  WaitingCard,
  type SubmissionVisualStage,
  type SubmissionVisualStatus,
} from "./WaitingCard";
import { FailureCard } from "./FailureCard";
import { ManualHandoffResultCard } from "./ManualHandoffResultCard";
import { PostSubmissionInfoPanel } from "./PostSubmissionInfoPanel";
import { UsResultCard } from "./UsResultCard";
import { FrResultCard } from "./FrResultCard";
import { UkResultCard } from "./UkResultCard";
import { VnResultCard } from "./VnResultCard";
import { AuResultCard } from "./AuResultCard";
import { JpResultCard } from "./JpResultCard";
import { normalizeTwStatus, TwResultCard } from "./TwResultCard";
import { KrResultCard } from "./KrResultCard";
import {
  AutomatedOnlineResultCard,
  isAutomatedOnlineResult,
} from "./AutomatedOnlineResultCard";
import {
  isDs160VisaType,
  isKoreaEArrivalCardApplication,
  isMalaysiaMdacApplication,
  isFranceVisasVisaType,
  isPhilippinesEtravelApplication,
  isSgArrivalCardApplication,
  isThailandTdacApplication,
  isUkStandardVisitorApplication,
  isUkMisroutedDryRunError,
  isUkPrefillSubmissionResult,
  isVietnamPrearrivalApplication,
  isVietnamEVisaApplication,
  isIndonesiaEVisaApplication,
  isAutomatedOnlineApplication,
  type SubmissionMode,
  type SubmissionRetryIntent,
  type TaiwanOfficialTermsConsentInput,
} from "@/lib/submission-queue";
import { GenericEvisaResultCard } from "./GenericEvisaResultCard";
import { isOfficialHandoffResult, OfficialHandoffResultCard } from "./OfficialHandoffResultCard";
import { SgArrivalCardResultCard } from "@/features/sgac/SgArrivalCardResultCard";
import { buildKoreaArrivalCardGateHref } from "@/features/kr-arrival-card/routes";
import { normalizeKoreaIssueNumber } from "@/features/kr-arrival-card/official-reference";
import {
  getSubmissionStatusPollDelay,
  isRetryableSubmissionStatusResponse,
  shouldPreferDurableTerminalProps,
  shouldStopSubmissionStatusPolling,
} from "./submission-status-poll";

export const SUBMISSION_STATUS_REQUEST_TIMEOUT_MS = 30_000;

class ClientRequestTimeoutError extends Error {
  constructor() {
    super("Client request timed out");
    this.name = "ClientRequestTimeoutError";
  }
}

function createRequestAbortError(): Error {
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
}

async function requestJsonWithTimeout<T>(
  input: RequestInfo | URL,
  init: RequestInit,
  options: {
    signal?: AbortSignal;
    readBodyOnError?: boolean;
    tolerateInvalidJson?: boolean;
  } = {},
): Promise<{ response: Response; payload: T | null }> {
  const controller = new AbortController();
  const upstreamSignal = options.signal;
  let timedOut = false;
  let upstreamAborted = false;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let rejectUpstreamAbort: ((reason?: unknown) => void) | null = null;

  const abortFromUpstream = () => {
    upstreamAborted = true;
    controller.abort();
    rejectUpstreamAbort?.(createRequestAbortError());
  };
  if (upstreamSignal?.aborted) {
    abortFromUpstream();
  } else {
    upstreamSignal?.addEventListener("abort", abortFromUpstream, { once: true });
  }

  const request = (async () => {
    const response = await fetch(input, {
      ...init,
      signal: controller.signal,
    });
    let payload: T | null = null;
    if (response.ok || options.readBodyOnError) {
      try {
        payload = await response.json() as T;
      } catch (error) {
        if (timedOut || upstreamAborted || !options.tolerateInvalidJson) throw error;
      }
    }
    return { response, payload };
  })();
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      reject(new ClientRequestTimeoutError());
      controller.abort();
    }, SUBMISSION_STATUS_REQUEST_TIMEOUT_MS);
  });
  const upstreamAbort = upstreamSignal
    ? new Promise<never>((_, reject) => {
        rejectUpstreamAbort = reject;
        if (upstreamSignal.aborted) {
          reject(createRequestAbortError());
        }
      })
    : null;

  try {
    return await Promise.race(
      upstreamAbort ? [request, timeout, upstreamAbort] : [request, timeout],
    );
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
    upstreamSignal?.removeEventListener("abort", abortFromUpstream);
    if (timedOut || upstreamAborted) controller.abort();
  }
}

interface SubmissionStatusStepProps {
  applicationId: string | null;
  country: string | null;
  visaType: string | null;
  status: SubmissionResultStatus | null;
  result: SubmissionResult | null;
  submissionStarting?: boolean;
  onSubmissionResult?: (update: {
    status: SubmissionResultStatus | null;
    result: SubmissionResult;
  }) => void;
  onResubmit?: (
    mode: SubmissionMode,
    taiwanOfficialTermsConsent?: TaiwanOfficialTermsConsentInput,
    intent?: SubmissionRetryIntent,
  ) => Promise<void> | void;
}

interface SubmissionStatusSnapshot {
  status: SubmissionVisualStatus;
  stage: SubmissionVisualStage;
  progress: number;
  message: string | null;
  result: SubmissionResult | null;
  error: string | null;
  updatedAt: string | null;
  applicationStatus: SubmissionResultStatus | null;
  country: string | null;
  visaType: string | null;
  queue: {
    id: string;
    status: string;
    mode: string | null;
    provider: string | null;
    currentStage?: string | null;
    heartbeatAt?: string | null;
    fieldFallbacks?: unknown[];
    createdAt?: string | null;
    updatedAt?: string | null;
  } | null;
}

interface RetryQueueBaseline {
  id: string | null;
  createdAtMs: number | null;
  startedAtMs: number | null;
}

function submissionProgressPersistenceKey(queueId: string | null | undefined): string | null {
  const normalizedQueueId = queueId?.trim();
  return normalizedQueueId ? `submission-run:${normalizedQueueId}` : null;
}

type ManualAction = {
  id: string;
  actionType: string;
  status: string;
  instruction: string | null;
  screenshotUrl: string | null;
};

function isManualAction(value: unknown): value is ManualAction {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.actionType === "string" &&
    typeof value.status === "string" &&
    (value.instruction === null || typeof value.instruction === "string") &&
    (value.screenshotUrl === null || typeof value.screenshotUrl === "string")
  );
}

/**
 * `portal_action_required` is also used for portal gates and runtime stops.
 * Keep form-validation copy separate from the ordinary retry copy so the
 * applicant still knows when answers need correction. Retrieve identity
 * failures remain behind the existing manual/recovery safeguards.
 */
function hasDs160FormValidationEvidence(result: GenericSubmissionResult): boolean {
  const text = [result.actionInstructions, result.message]
    .filter((value): value is string => typeof value === "string")
    .join(" ");
  if (!text) return false;
  if (
    /\bCEAC\s+Retrieve\b|\bretrieval\s+(?:form|identity)\b/i.test(text) ||
    /\b(?:captcha|cloudflare|waf|anti[- ]?bot|security verification|manual action|gate detected)\b/i.test(text)
  ) {
    return false;
  }
  return (
    /\bCEAC\s+(?:next|back)\s+rejected on page\b/i.test(text) ||
    /\b(?:CEAC|official)\s+(?:form|portal)\s+validation\b/i.test(text) ||
    /\b(?:required|missing)\s+(?:fields?|information)\b/i.test(text)
  );
}

function hasDs160RetrievalIdentityFailure(result: GenericSubmissionResult): boolean {
  const text = [result.actionInstructions, result.message]
    .filter((value): value is string => typeof value === "string")
    .join(" ");
  return /\bCEAC\s+Retrieve\b|\bretrieval\s+(?:form|identity)\b/i.test(text);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOfficialVietnamPrearrivalReference(value: string | null | undefined): value is string {
  if (!value) return false;
  const normalized = value.trim().toUpperCase();
  return /^(?:DE|VN|PAI|QR)[A-Z0-9-]{6,}$/.test(normalized) && /\d/.test(normalized);
}

function getVietnamPrearrivalQrPath(
  result: DigitalArrivalCardSubmissionResult,
): string | null {
  return (
    result.artifacts?.qrCodes?.[0] ??
    result.artifacts?.screenshots?.find((path) =>
      /(?:^|[-_/])qr(?:[-_.]|$)|confirmation-qr/i.test(path),
    ) ??
    null
  );
}

function isVietnamPrearrivalAwaitingQr(
  result: SubmissionResult | null,
): result is DigitalArrivalCardSubmissionResult {
  if (!result || !isDigitalArrivalCardResult(result)) return false;
  return (
    result.country === "VN" &&
    result.submitted &&
    result.status === "submitted" &&
    !getVietnamPrearrivalQrPath(result)
  );
}

function isVietnamNeedsAttentionResult(result: SubmissionResult | null): boolean {
  if (!result || result.country !== "VN") return false;
  if (isDigitalArrivalCardResult(result)) return false;
  const record = result as Extract<SubmissionResult, { country: "VN" }>;
  return (
    record.status === "stopped_at_pay" ||
    record.checkpoint === "payment_page_visible" ||
    record.manualAction?.type === "payment_required" ||
    Boolean(record.registrationCode)
  );
}

export function DigitalArrivalCardResultCard({ result }: { result: DigitalArrivalCardSubmissionResult }) {
  const isZh = isChineseLocale(useLocale());
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [startingAgain, setStartingAgain] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const scheduled = result.status === "scheduled";
  const rawReferenceNumber = result.issueNumber ?? result.referenceNumber ?? result.confirmationNumber;
  const referenceNumber = result.country === "KR"
    ? normalizeKoreaIssueNumber(result.issueNumber)
    : result.country === "VN" && !isOfficialVietnamPrearrivalReference(rawReferenceNumber)
      ? null
      : rawReferenceNumber;
  const koreaIssueNumberMissing = result.country === "KR" && !referenceNumber && !scheduled;
  const storedPdfPath = result.confirmationPdfStoragePath ?? result.artifacts?.pdfs?.[0] ?? null;
  const qrPath = result.artifacts?.qrCodes?.[0] ??
    (result.country === "VN" ? getVietnamPrearrivalQrPath(result) : null);
  const confirmationScreenshotPath = result.country === "PH"
    ? result.artifacts?.screenshots?.at(-1) ?? null
    : null;
  const vietnamFinalizing =
    result.country === "VN" &&
    result.submitted &&
    result.status === "submitted" &&
    !qrPath;
  const phRecovery = result.country === "PH"
    ? createPhEtravelStoredResultRecoveryPresentation(result)
    : null;
  const successful = result.country === "PH"
    ? phRecovery?.state === "submitted_candidate"
    : result.country === "KR"
      ? hasSuccessfulArrivalCardSubmission({
          country: "south_korea",
          visaType: result.visaType,
          submissionResult: result,
        })
      : result.submitted && result.status === "submitted" && !vietnamFinalizing;
  const hasOfficialPdfDownload =
    successful &&
    (result.country === "KR" || result.country === "TH" || result.country === "VN") &&
    Boolean(storedPdfPath) &&
    (
      Boolean(result.confirmationPdfStoragePath) ||
      (result.country === "KR" && (result.artifacts?.pdfs?.length ?? 0) > 0) ||
      result.artifacts?.logs?.some((log) =>
        log.includes("tdac_pdf_downloaded") ||
        log.includes("tdac_confirmation_page_pdf_saved") ||
        log.includes("vn_prearrival_pdf_downloaded") ||
        log.includes("vn_prearrival_confirmation_page_pdf_saved") ||
        log.includes("korea_e_arrival_card_pdf_downloaded") ||
        log.includes("kr_eac_pdf_downloaded"),
      ) === true
    );
  const pdfPath = hasOfficialPdfDownload ? storedPdfPath : null;
  const arrivalCardMeta =
    result.country === "MY"
      ? { labelEn: "MDAC", labelZh: "MDAC", countryParam: "malaysia" }
      : result.country === "TH"
        ? { labelEn: "TDAC", labelZh: "TDAC", countryParam: "thailand" }
        : result.country === "VN"
          ? { labelEn: "Vietnam Pre-Arrival", labelZh: "Vietnam Pre-Arrival", countryParam: "vietnam" }
          : result.country === "KR"
            ? { labelEn: "Korea e-Arrival Card", labelZh: "韩国电子入境卡", countryParam: "south_korea" }
          : { labelEn: "eTravel", labelZh: "eTravel", countryParam: "philippines" };
  const countryLabel = isZh ? arrivalCardMeta.labelZh : arrivalCardMeta.labelEn;
  const countryFileLabel = arrivalCardMeta.labelEn;
  const countryParam = arrivalCardMeta.countryParam;
  const pdfUrl = pdfPath
    ? `/api/applications/${encodeURIComponent(result.applicationId)}/submission-artifact?path=${encodeURIComponent(pdfPath)}&download=${encodeURIComponent(`${countryFileLabel.toLowerCase()}-${referenceNumber ?? result.applicationId}.pdf`)}`
    : null;
  const qrUrl = qrPath
    ? `/api/applications/${encodeURIComponent(result.applicationId)}/submission-artifact?path=${encodeURIComponent(qrPath)}&inline=1&download=${encodeURIComponent(`${countryFileLabel.toLowerCase()}-${referenceNumber ?? result.applicationId}-qr.png`)}`
    : null;
  const confirmationScreenshotUrl = confirmationScreenshotPath
    ? `/api/applications/${encodeURIComponent(result.applicationId)}/submission-artifact?path=${encodeURIComponent(confirmationScreenshotPath)}&inline=1&download=${encodeURIComponent(`${countryFileLabel.toLowerCase()}-${referenceNumber ?? result.applicationId}-confirmation.png`)}`
    : null;
  const confirmationScreenshotDownloadUrl = confirmationScreenshotPath
    ? `/api/applications/${encodeURIComponent(result.applicationId)}/submission-artifact?path=${encodeURIComponent(confirmationScreenshotPath)}&download=${encodeURIComponent(`${countryFileLabel.toLowerCase()}-${referenceNumber ?? result.applicationId}-confirmation.png`)}`
    : null;

  const downloadPdf = useCallback(async () => {
    if (!successful || !pdfUrl) return;
    setDownloadingPdf(true);
    setDownloadError(null);
    try {
      const response = await fetch(pdfUrl, { credentials: "include" });
      if (!response.ok) throw new Error(`PDF download failed with ${response.status}`);
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = `${countryFileLabel.toLowerCase()}-${referenceNumber ?? result.applicationId}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
    } catch (error) {
      setDownloadError(error instanceof Error ? error.message : String(error));
    } finally {
      setDownloadingPdf(false);
    }
  }, [countryFileLabel, pdfUrl, referenceNumber, result.applicationId, successful]);

  const startAgain = useCallback(async () => {
    setStartingAgain(true);
    setDownloadError(null);
    try {
      const response = await fetch(`/api/applications/${result.applicationId}/arrival-card-new-application`, {
        method: "POST",
      });
      const body = (await response.json().catch(() => null)) as { applicationId?: string; error?: string } | null;
      if (!response.ok || !body?.applicationId) {
        throw new Error(body?.error || `Could not create a new application (${response.status})`);
      }
      window.location.href = result.country === "KR"
        ? buildKoreaArrivalCardGateHref(body.applicationId)
        : `/client/application/long-form?country=${countryParam}&visaType=${result.visaType}&applicationId=${encodeURIComponent(body.applicationId)}`;
    } catch (error) {
      setDownloadError(error instanceof Error ? error.message : String(error));
      setStartingAgain(false);
    }
  }, [countryParam, result.applicationId, result.country, result.visaType]);

  return (
    <Card className="rounded-lg border-input">
      <CardHeader>
        <CardTitle className="flex items-center gap-3">
          {successful ? (
            <ShieldCheck className="h-6 w-6 text-emerald-600" />
          ) : scheduled || vietnamFinalizing ? (
            <Clock className="h-6 w-6 text-blue-700" />
          ) : (
            <AlertTriangle className="h-6 w-6 text-amber-600" />
          )}
          {successful
            ? isZh ? `${countryLabel} 提交成功` : `${countryLabel} submitted`
            : vietnamFinalizing
              ? isZh ? "正在等待官网返回二维码" : "Waiting for the official QR code"
            : scheduled
              ? isZh ? `${countryLabel} 已排队，等待自动提交` : `${countryLabel} scheduled for automatic submission`
            : isZh ? `${countryLabel} 未完成` : `${countryLabel} not completed`}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {successful ? (
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem] sm:items-center">
            <div className="border-l-2 border-emerald-600 pl-3">
              <div className="text-xs text-muted-foreground">
                {result.country === "VN"
                  ? (isZh ? "官方申报编号 / 参考号" : "Official declaration reference")
                  : (isZh ? "申请编号 / 参考号" : "Reference number")}
              </div>
              <div className="mt-1 font-mono text-lg font-semibold">
                {referenceNumber ?? (isZh ? "官网确认已保存" : "Official confirmation saved")}
              </div>
              {result.country === "VN" ? (
                <p className="mt-2 text-xs leading-5 text-muted-foreground">
                  {isZh
                    ? "请在入境时出示此二维码或下载的官方确认文件。"
                    : "Present this QR code or the official confirmation file when entering Vietnam."}
                </p>
              ) : null}
            </div>
            {qrUrl ? (
              <a
                className="block justify-self-start rounded-md border bg-white p-2 shadow-sm"
                href={qrUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={isZh ? "查看官方二维码" : "View official QR code"}
              >
                <img
                  src={qrUrl}
                  alt={
                    result.country === "VN"
                      ? isZh
                        ? "越南入境前申报官方二维码"
                        : "Vietnam Pre-Arrival official QR code"
                      : isZh
                        ? `${countryLabel} 官方二维码`
                        : `${countryLabel} official QR code`
                  }
                  className="h-36 w-36 object-contain"
                />
              </a>
            ) : null}
          </div>
        ) : referenceNumber ? (
          <div className="border-l-2 border-emerald-600 pl-3">
            <div className="text-xs text-muted-foreground">{isZh ? "申请编号 / 参考号" : "Reference number"}</div>
            <div className="mt-1 font-mono text-lg font-semibold">{referenceNumber}</div>
          </div>
        ) : null}
        <p className="text-sm text-muted-foreground">
          {successful
            ? result.country === "KR"
              ? (isZh
                ? "韩国电子入境卡已在官网成功提交，官方确认页和申请编号已保存。"
                : result.portalResponseSummary)
            : result.country === "MY"
              ? isZh
                ? "马来西亚 MDAC 官网已确认收到你的入境卡。"
                : "The Malaysia MDAC portal confirmed it received your arrival card."
            : result.country === "PH"
              ? isZh
                ? "菲律宾 eTravel 官网已确认提交。请保存下方官方确认页截图；如果本次记录包含独立 QR，二维码会优先显示在参考号旁。"
                : "The Philippines eTravel portal confirmed the submission. Save the official confirmation screenshot below; when a standalone QR is available, it appears beside the reference number."
              : result.portalResponseSummary
            : vietnamFinalizing
              ? isZh
                ? "官网已接收申报并完成邮箱验证。系统会持续检查最终二维码；请勿重复提交，二维码返回后本页面会自动显示成功和下载按钮。"
                : "The official portal has received the declaration and verified the email. VIZA keeps checking for the final QR code. Do not submit again; this page will show success and the download automatically."
            : koreaIssueNumberMissing
              ? isZh
                ? "官网确认信息未完整返回，不能视为提交成功"
                : "Official confirmation information was incomplete; the submission is not considered successful."
            : scheduled
              ? result.portalResponseSummary
            : result.country === "PH"
              ? createPhEtravelUserStatusMessage(
                  phRecovery?.state === "recovery_required" ? "recovery_required" : "action_required",
                  isZh,
                )
              : result.errorDetails?.message || result.portalResponseSummary}
        </p>
        {successful && result.country === "MY" ? (
          <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 text-sm">
            <p className="font-semibold text-foreground">
              {isZh ? "接下来请检查确认邮件" : "Next: check your confirmation email"}
            </p>
            <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
              <li>
                {isZh
                  ? "马来西亚移民局会把 MDAC 确认邮件发到你填写的邮箱，通常几分钟内到达，也请看看垃圾邮件文件夹。"
                  : "Malaysia Immigration emails the MDAC confirmation to the address you entered. It usually arrives within minutes; check your spam folder too."}
              </li>
              <li>
                {isZh
                  ? "打开邮件，核对姓名、护照号码、入境日期和航班信息是否与护照及行程一致。"
                  : "Open it and check that your name, passport number, arrival date and flight match your passport and trip."}
              </li>
              <li>
                {isZh
                  ? "如果 30 分钟后仍未收到，或内容有误，请点下方“再次提交”重新填写，或在帮助中心联系我们。"
                  : "If nothing arrives within 30 minutes, or something is wrong, use “Submit again” below to redo it, or contact us from the Help Center."}
              </li>
            </ol>
            <a href="/client/help" className="inline-block text-xs font-medium text-primary underline underline-offset-2">
              {isZh ? "打开帮助中心" : "Open the Help Center"}
            </a>
          </div>
        ) : null}
        {result.country === "PH" ? (
          <p className="text-xs leading-5 text-muted-foreground">
            {isZh
              ? "菲律宾 eTravel 免费，不是签证，也不保证边检准入。"
              : "Philippines eTravel is free, is not a visa, and does not guarantee admission at border control."}
          </p>
        ) : null}
        {successful && confirmationScreenshotUrl ? (
          <div className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50/40 p-3">
            <div>
              <p className="text-sm font-semibold text-foreground">
                {isZh ? "菲律宾 eTravel 官网确认页" : "Philippines eTravel official confirmation"}
              </p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {isZh
                  ? "这是提交时保存的官网原始凭证截图，可能包含二维码、参考号和入境提示。点击图片可查看原图。"
                  : "This is the original official-portal evidence saved at submission and may contain the QR, reference number, and entry instructions. Select the image to view it at full size."}
              </p>
            </div>
            <a
              href={confirmationScreenshotUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={isZh ? "查看菲律宾 eTravel 官网确认页原图" : "View the Philippines eTravel confirmation image"}
              className="block overflow-hidden rounded-md border bg-white"
            >
              <img
                src={confirmationScreenshotUrl}
                alt={isZh ? "菲律宾 eTravel 官网确认页截图" : "Philippines eTravel official confirmation screenshot"}
                className="max-h-[34rem] w-full object-contain"
              />
            </a>
          </div>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          {pdfUrl ? (
            <Button type="button" onClick={downloadPdf} disabled={downloadingPdf}>
              {downloadingPdf ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
              {isZh ? "下载确认文件" : "Download confirmation"}
            </Button>
          ) : null}
          {successful && qrUrl ? (
            <Button asChild type="button" variant={pdfUrl ? "outline" : "default"}>
              <a href={qrUrl} download={`${countryLabel.toLowerCase()}-${referenceNumber ?? result.applicationId}-qr.png`}>
                <Download className="mr-2 h-4 w-4" />
                {isZh ? "下载官方二维码" : "Download official QR code"}
              </a>
            </Button>
          ) : null}
          {successful && confirmationScreenshotDownloadUrl ? (
            <Button asChild type="button" variant="outline">
              <a href={confirmationScreenshotDownloadUrl}>
                <Download className="mr-2 h-4 w-4" />
                {isZh ? "下载官网确认截图" : "Download confirmation image"}
              </a>
            </Button>
          ) : null}
          {!vietnamFinalizing && result.country !== "PH" ? (
            <Button type="button" variant={pdfUrl ? "outline" : "default"} onClick={startAgain} disabled={startingAgain}>
              {startingAgain ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
              {isZh ? "再次提交" : `Submit another ${countryLabel}`}
            </Button>
          ) : null}
        </div>
        {!pdfUrl && successful ? (
          <p className="text-xs text-muted-foreground">
            {result.country === "MY"
              ? isZh
                ? "马来西亚 MDAC 官网当前只返回提交确认，不提供可下载确认 PDF。"
                : "The Malaysia MDAC portal currently returns a submission confirmation but does not provide an official downloadable PDF."
              : result.country === "PH"
                ? isZh
                  ? confirmationScreenshotUrl
                    ? "菲律宾 eTravel 本次没有官方 PDF；官网确认页截图已在上方提供查看和下载。"
                    : "菲律宾 eTravel 通常返回 QR code / 参考号；当前记录没有可下载的官方 PDF 或确认截图。"
                  : confirmationScreenshotUrl
                    ? "No official PDF was provided for this eTravel submission; the official confirmation image is available above."
                    : "The Philippines eTravel portal usually returns a QR code/reference; this record has no downloadable PDF or confirmation image."
                : result.country === "VN"
                  ? isZh
                    ? "越南入境前申报通常返回 QR code，并在官网提供 PDF 下载；当前这次提交没有可下载的 PDF artifact。"
                    : "Vietnam Pre-Arrival usually returns a QR code and an official PDF download; no downloadable PDF artifact is available for this submission."
              : isZh
                ? "当前没有可下载的官方确认 PDF。"
                : "No official downloadable confirmation PDF is available for this submission."}
          </p>
        ) : null}
        {downloadError ? <ClientErrorAlert message={downloadError} /> : null}
        <Button asChild variant="ghost" className="w-full">
          <a href={result.portalUrl} target="_blank" rel="noopener noreferrer">
            {result.country === "KR"
              ? (isZh ? "打开韩国电子入境卡查询/修改官网" : "Open Korea e-Arrival Card Check/Edit")
              : (isZh ? "打开官方入境卡网站" : "Open official arrival card website")}
            <ExternalLink className="ml-2 h-4 w-4" />
          </a>
        </Button>
      </CardContent>
    </Card>
  );
}

function isDigitalArrivalCardResult(result: SubmissionResult): result is DigitalArrivalCardSubmissionResult {
  return (
    (result.country === "MY" && "visaType" in result && result.visaType === "MY_MDAC_ARRIVAL_CARD") ||
    (result.country === "TH" && "visaType" in result && result.visaType === "TH_TDAC_ARRIVAL_CARD") ||
    (result.country === "PH" && "visaType" in result &&
      (result.visaType === "PH_ETRAVEL_ARRIVAL_CARD" || result.visaType === "PH_ETRAVEL_DEPARTURE_CARD")) ||
    (result.country === "VN" && "visaType" in result && result.visaType === "VN_PREARRIVAL_DECLARATION")
    || (result.country === "KR" && "visaType" in result && result.visaType === "KR_E_ARRIVAL_CARD")
  );
}

function isGenericEvisaResult(result: SubmissionResult): result is GenericEvisaSubmissionResult {
  return (
    ["ID", "EG", "SA", "MY", "TH", "AE", "CA", "TR", "IT", "IN"].includes(result.country) &&
    !isDigitalArrivalCardResult(result)
  );
}

function isVietnamNeedsAttentionError(error: string | null | undefined): boolean {
  const normalized = (error ?? "").toLowerCase();
  return (
    normalized.includes("official vietnam e-visa portal reached payment") ||
    normalized.includes("payment_page_visible")
  );
}

function normalizeStatus(status: string | null | undefined): string {
  return (status ?? "").trim().toLowerCase();
}

function visualStatusFromApplication(status: SubmissionResultStatus | null): SubmissionVisualStatus {
  const normalized = normalizeStatus(status);
  if (!normalized || normalized === "waiting") return "queued";
  if (normalized === "scheduled") return "scheduled";
  if (normalized === "processing") return "running";
  if (normalized === "failed") return "failed";
  // A cancelled official submission ends like a failed one: show the
  // "you cancelled" message with Submit again, never a running card.
  if (normalized === "cancelled") return "failed";
  if (normalized === "stalled") return "stalled";
  if (normalized === "needs_attention") return "needs_user_action";
  if (normalized === "rejected") return "failed";
  if (normalized === "qr_ready" || normalized === "approved" || normalized === "submitted") return "completed";
  if (
    normalized === "needs_user_action" ||
    normalized === "action_required" ||
    normalized === "stopped_at_sign" ||
    normalized === "stopped_at_pay" ||
    normalized === "stopped_at_review" ||
    normalized === "blocked" ||
    normalized === "unsupported"
  ) {
    return "needs_user_action";
  }
  return "completed";
}

function isArrivalCardTarget(country: string | null | undefined, visaType: string | null | undefined): boolean {
  return (
    isSgArrivalCardApplication(country, visaType) ||
    isKoreaEArrivalCardApplication(country, visaType) ||
    isMalaysiaMdacApplication(country, visaType) ||
    isThailandTdacApplication(country, visaType) ||
    isPhilippinesEtravelApplication(country, visaType) ||
    isVietnamPrearrivalApplication(country, visaType)
  );
}

function fallbackProgressForStatus(
  status: SubmissionVisualStatus,
  country: string | null | undefined,
  visaType: string | null | undefined,
): number {
  switch (status) {
    case "scheduled":
      return 0;
    case "completed":
      return 100;
    case "needs_user_action":
    case "stalled":
      return 99;
    case "running":
      return 67;
    case "queued":
      if (isArrivalCardTarget(country, visaType)) return 52;
      return 12;
    case "failed":
      return 0;
    default:
      return 0;
  }
}

function extractError(result: SubmissionResult | null, fallback?: string | null): string | undefined {
  if (isRecord(result) && typeof result.error === "string" && result.error.trim()) {
    return result.error.trim();
  }
  return fallback?.trim() || undefined;
}

const ANSI_ESCAPE_SEQUENCE = new RegExp(
  `${String.fromCharCode(27)}\\[[0-?]*[ -/]*[@-~]`,
  "gu",
);

export function userFacingSubmissionRuntimeMessage(
  message: string | null | undefined,
  isZh: boolean,
): string | undefined {
  const normalized = message
    ?.replace(ANSI_ESCAPE_SEQUENCE, "")
    .replace(/\r\n?/gu, "\n")
    .trim();
  if (!normalized) return undefined;

  const photoPreflightMessage = getDs160PhotoSubmissionErrorMessage(normalized, isZh);
  if (photoPreflightMessage) return photoPreflightMessage;

  // Supabase/PostgREST and schema-cache failures are VIZA data-service
  // failures. They can include the word "timeout", but they are unrelated to
  // Playwright filling the official form and must not be presented as a portal
  // form timeout.
  if (
    /could not query the database|schema cache|\b(?:supabase|postgrest)\b|database\s+(?:query|connection|request)|(?:database|db)\s+(?:timeout|timed out)|DS[- ]?160\s+audit\s+evidence\s+storage\s+(?:deadline\s+expired|remained\s+unavailable\s+after\s+bounded\s+retries)/i.test(
      normalized,
    )
  ) {
    return isZh
      ? "VIZA 数据服务暂时不可用，申请结果尚未确认。请稍后查看状态。"
      : "VIZA's data service is temporarily unavailable. The application result has not been confirmed; please check the status later.";
  }

  if (isZh) {
    const automatedProductMessagesZh: Record<string, string> = {
      "Visit Japan Web QR evidence is not available yet.": "日本官方入境与海关申报二维码凭证暂不可用。",
      "Official QR evidence is missing.": "缺少官方二维码凭证。",
      "Visit Japan Web QR code is ready.": "日本入境与海关申报二维码已准备好。",
      "Kenya eTA approval evidence is not available yet.": "肯尼亚电子旅行授权批准凭证暂不可用。",
      "Official approval PDF is missing.": "缺少官方批准文件。",
      "Kenya eTA approval is ready.": "肯尼亚电子旅行授权批准文件已准备好。",
      "Visit Japan Web is scheduled for automatic submission after the compliance gate is cleared.": "日本入境与海关申报已进入自动提交计划，将在合规开关允许后执行。",
      "Kenya eTA is scheduled for automatic submission.": "肯尼亚电子旅行授权已进入自动提交计划。",
    };
    const localizedAutomatedProductMessage = automatedProductMessagesZh[normalized];
    if (localizedAutomatedProductMessage) return localizedAutomatedProductMessage;
  }

  if (
    /browserType\.launch|Browser logs:|Missing X server|XServer|Executable doesn't exist|Failed to launch/i.test(
      normalized,
    )
  ) {
    return isZh
      ? "云端浏览器启动失败，VIZA 已停止本次执行以保护申请数据。请重试；如果问题持续出现，请联系支持。"
      : "The cloud browser could not start, so VIZA stopped this run to protect the application data. Retry the submission; contact support if the problem continues.";
  }

  if (/IdentixPhotoServiceError|IDENTIX_PHOTO_SERVICE_ERROR|official (?:Identix )?photo service (?:returned an error|is unavailable)|Upload Photo flow did not return to CEAC/i.test(normalized)) {
    return isZh
      ? "官网照片上传服务未能完成处理，申请尚未提交。此错误不代表照片不合格，请稍后重试。"
      : "The official photo upload service did not finish processing, so the application has not been submitted. This error does not establish that the photo was rejected. Retry later.";
  }

  if (/Target page, context or browser has been closed/i.test(normalized)) {
    return isZh
      ? "与官网页面的连接中断，VIZA 已暂停本次执行以保护申请数据。请稍后重试；如果问题持续出现，请联系支持。"
      : "The connection to the official page was interrupted, so VIZA paused this run to protect the application data. Retry later; contact support if the problem continues.";
  }

  if (
    /Call log:|TimeoutError|timed out|waiting for (?:locator|selector)|locator\(|\.(?:setChecked|check|click|fill|selectOption)\(/i.test(
      normalized,
    )
  ) {
    return isZh
      ? "官网填写步骤超时，VIZA 已暂停本次执行以保护申请数据。请稍后重试；如果问题持续出现，请联系支持。"
      : "The official form-filling step timed out, so VIZA paused this run to protect the application data. Retry later; contact support if the problem continues.";
  }

  return normalized;
}

/**
 * An active queue can briefly carry the diagnostic written by the attempt that
 * preceded it. That diagnostic is useful on a terminal card, but it is
 * misleading while a newer run is visibly processing: it tells the applicant
 * that the run is paused even though the worker is alive. Keep ordinary stage
 * messages (including data-service status messages) visible and suppress only
 * messages that explicitly describe a stopped/failed portal attempt.
 */
function isTerminalDiagnosticForActiveSubmission(message: string | null | undefined): boolean {
  const normalized = message?.trim();
  if (!normalized) return false;
  return /(?:官网填写步骤超时|official\s+form[- ]filling\s+step\s+timed\s+out|VIZA\s*(?:已暂停|暂停了)|VIZA\s+(?:paused|stopped)|(?:cloud\s+browser|云端浏览器).*(?:could not start|启动失败)|(?:official page|官网页面).*(?:connection|连接).*(?:interrupted|中断)|(?:please\s+)?retry(?:\s+the\s+submission|\s+later)?|请稍后重试|official portal needs a human action|官网需要完成必要操作|submission failed|官网提交未完成)/i.test(
    normalized,
  );
}

function isSnapshot(value: unknown): value is SubmissionStatusSnapshot {
  if (!isRecord(value)) return false;
  return (
    typeof value.status === "string" &&
    typeof value.stage === "string" &&
    typeof value.progress === "number"
  );
}

function isFranceCountry(country: string | null | undefined): boolean {
  const normalized = (country ?? "").trim().toLowerCase();
  return normalized === "france" || normalized === "fr" || normalized === "法国";
}

function isTaiwanEntryPermitApplication(
  country: string | null | undefined,
  visaType: string | null | undefined,
): boolean {
  const normalizedCountry = (country ?? "").trim().toLowerCase();
  const normalizedVisaType = (visaType ?? "").trim().toUpperCase();
  return (
    ["taiwan", "tw", "中国台湾", "台湾"].includes(normalizedCountry) &&
    normalizedVisaType === "TW_ENTRY_PERMIT"
  );
}

function localizeActionText(value: string | null | undefined, isZh: boolean): string | null {
  if (!value) return null;
  const normalized = value.trim();
  if (/payment|official[_ -]?fee|card|bank|3ds|otp/i.test(normalized)) {
    return isZh
      ? "官网流程需要进一步核对，VIZA 会在状态确认后更新申请。"
      : "The official portal needs further review. VIZA will update the application status after it is confirmed.";
  }
  if (!isZh) return value;

  if (normalized === "managed_account_required") {
    return "VIZA 正在后台准备托管官网账号";
  }

  if (normalized === "managed_account_alias_unavailable") {
    return "正在准备专属邮箱 alias";
  }

  if (normalized === "live_portal_recon_required") {
    return "等待官网自动化验证";
  }

  if (normalized === "official_account_automation_required") {
    return "正在自动处理官网账号";
  }

  if (normalized === "official_form_reached") {
    return "已进入官网表单";
  }

  if (normalized === "captcha_required") {
    return "正在处理官网验证码";
  }

  if (normalized === "official_portal_error") {
    return "官网访问异常";
  }

  if (
    /managed Indonesia eVisa account/i.test(normalized) ||
    /VIZA-managed Indonesia official portal account/i.test(normalized)
  ) {
    return "VIZA 会使用托管的印尼官网账号和专属邮箱 alias 继续申请。当前需要先完成官网账号准备；邮箱验证应由 email worker 自动读取并继续，不需要用户手动处理。";
  }

  return value;
}

function supportsLiveRetry(country: string | null | undefined, visaType: string | null | undefined): boolean {
  return (
    isDs160VisaType(visaType) ||
    (isFranceCountry(country) && isFranceVisasVisaType(visaType)) ||
    isVietnamEVisaApplication(country, visaType) ||
    isIndonesiaEVisaApplication(country, visaType) ||
    isSgArrivalCardApplication(country, visaType) ||
    isKoreaEArrivalCardApplication(country, visaType) ||
    isMalaysiaMdacApplication(country, visaType) ||
    isThailandTdacApplication(country, visaType) ||
    isPhilippinesEtravelApplication(country, visaType) ||
    isVietnamPrearrivalApplication(country, visaType) ||
    isTaiwanEntryPermitApplication(country, visaType) ||
    isAutomatedOnlineApplication(country, visaType)
  );
}

function isActiveSnapshot(snapshot: SubmissionStatusSnapshot | null): boolean {
  return snapshot?.status === "scheduled" || snapshot?.status === "queued" || snapshot?.status === "running";
}

function isApplicationCompletenessResult(value: unknown): value is ApplicationCompletenessResult {
  if (!isRecord(value)) return false;
  return (
    typeof value.complete === "boolean" &&
    typeof value.missingInfoCount === "number" &&
    typeof value.missingDocumentCount === "number" &&
    Array.isArray(value.missingInfo) &&
    Array.isArray(value.missingDocuments)
  );
}

function buildTwResultFromStatus(input: {
  result: SubmissionResult | null;
  snapshot: SubmissionStatusSnapshot | null;
  status: SubmissionVisualStatus | null;
  error?: string | null;
}): TwSubmissionResult {
  if (isActiveSnapshot(input.snapshot)) {
    return {
      country: "TW",
      status: normalizeTwStatus(input.status ?? input.snapshot?.status, input.snapshot?.queue?.currentStage),
      currentStage: input.snapshot?.queue?.currentStage ?? null,
    };
  }

  if (input.result && isRecord(input.result) && input.result.country === "TW") {
    const existing = input.result as TwSubmissionResult;
    return {
      ...existing,
      status: normalizeTwStatus(existing.status, existing.currentStage ?? input.snapshot?.queue?.currentStage),
      currentStage: existing.currentStage ?? input.snapshot?.queue?.currentStage ?? null,
      error: existing.error ?? input.error ?? input.snapshot?.error ?? undefined,
    };
  }

  const status = normalizeTwStatus(input.status, input.snapshot?.queue?.currentStage);
  return {
    country: "TW",
    status,
    currentStage: input.snapshot?.queue?.currentStage ?? null,
    error: status === "failed" ? input.error ?? input.snapshot?.error ?? undefined : undefined,
  };
}

export function GenericResultCard({
  applicationId,
  applicationCountry,
  applicationVisaType,
  jobId,
  result,
  onResubmit,
}: {
  applicationId: string | null;
  applicationCountry: string | null;
  applicationVisaType: string | null;
  jobId: string | null;
  result: GenericSubmissionResult;
  onResubmit?: (
    mode: SubmissionMode,
    taiwanOfficialTermsConsent?: TaiwanOfficialTermsConsentInput,
    intent?: SubmissionRetryIntent,
  ) => Promise<void> | void;
}) {
  const isZh = isChineseLocale(useLocale());
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const [startingLive, setStartingLive] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [resumingDs160, setResumingDs160] = useState(false);
  const [ds160RecoveryError, setDs160RecoveryError] = useState<string | null>(null);
  const [manualAction, setManualAction] = useState<ManualAction | null>(null);
  const [manualActionReadComplete, setManualActionReadComplete] = useState(false);
  const [manualActionReadKey, setManualActionReadKey] = useState<string | null>(null);
  const [manualActionError, setManualActionError] = useState<string | null>(null);
  const [completingManualAction, setCompletingManualAction] = useState(false);
  const unsupported = result.status === "unsupported";
  const actionRequired = result.status === "action_required";
  const isDs160Action =
    actionRequired &&
    result.mode === "live_assisted" &&
    isDs160VisaType(applicationVisaType ?? result.visaType);
  const isFranceAction =
    actionRequired &&
    result.mode === "live_assisted" &&
    isFranceCountry(applicationCountry ?? result.targetCountry) &&
    isFranceVisasVisaType(applicationVisaType ?? result.visaType);
  const isIndonesiaAction =
    actionRequired &&
    result.mode === "live_assisted" &&
    isIndonesiaEVisaApplication(applicationCountry ?? result.targetCountry, applicationVisaType ?? result.visaType);
  const officialManualAction = isDs160Action || isFranceAction;
  const isDs160FinalSubmissionRecovery =
    isDs160Action && result.actionType?.trim().toLowerCase() === "final_submission_recovery";
  const isDs160PortalActionRequired =
    isDs160Action && result.actionType?.trim().toLowerCase() === "portal_action_required";
  const requiresOfficialManualAction = officialManualAction && !isDs160FinalSubmissionRecovery;
  const manualActionQueryKey = `${jobId ?? ""}:${result.actionType?.trim().toLowerCase() ?? ""}`;
  const isDs160FormValidationFailure =
    isDs160PortalActionRequired && hasDs160FormValidationEvidence(result);
  const ds160ValidationRetryAvailable =
    isDs160FormValidationFailure &&
    manualActionReadComplete &&
    manualActionReadKey === manualActionQueryKey &&
    !manualAction &&
    !manualActionError;
  const ds160PortalRetryAvailable =
    isDs160PortalActionRequired &&
    !hasDs160RetrievalIdentityFailure(result) &&
    manualActionReadComplete &&
    manualActionReadKey === manualActionQueryKey &&
    !manualAction &&
    !manualActionError;
  const franceLiveEnabled =
    process.env.NEXT_PUBLIC_FRANCE_LIVE_SUBMISSION_ENABLED === "true" &&
    process.env.NEXT_PUBLIC_FRANCE_SUBMISSION_MODE === "live_assisted";
  const canStartDs160Live =
    Boolean(applicationId) &&
    result.status === "submitted_mock" &&
    result.mode === "dry_run" &&
    isDs160VisaType(applicationVisaType ?? result.visaType);
  const canStartFranceLive =
    Boolean(applicationId) &&
    result.status === "submitted_mock" &&
    result.mode === "dry_run" &&
    franceLiveEnabled &&
    isFranceCountry(applicationCountry) &&
    isFranceVisasVisaType(applicationVisaType ?? result.visaType);
  const canStartUkPrefill =
    Boolean(applicationId) &&
    result.status === "submitted_mock" &&
    result.mode === "dry_run" &&
    isUkStandardVisitorApplication(applicationCountry, applicationVisaType ?? result.visaType);
  const canContinueIndonesiaLive = Boolean(applicationId) && isIndonesiaAction;
  const liveTarget = canStartDs160Live ? "ds160" : canStartFranceLive ? "france" : canContinueIndonesiaLive ? "indonesia" : null;
  const Icon = unsupported || actionRequired ? AlertTriangle : FlaskConical;
  const title = isDs160FinalSubmissionRecovery
      ? (isZh ? "DS-160 提交已暂停" : "DS-160 submission paused")
    : ds160ValidationRetryAvailable
      ? (isZh ? "DS-160 需要修改" : "DS-160 needs corrections")
    : isDs160PortalActionRequired
      ? (isZh ? "DS-160 提交已暂停" : "DS-160 submission paused")
    : actionRequired
      ? (isZh ? "需要人工操作" : "Manual action required")
    : unsupported
      ? (isZh ? "暂不支持自动提交" : "Automated submission unavailable")
      : (isZh ? "Dry-run 已完成" : "Dry-run submission complete");
  const badge = isDs160FinalSubmissionRecovery || ds160PortalRetryAvailable
      ? (isZh ? "可重试" : "Retry available")
    : actionRequired
      ? (isZh ? "需操作" : "Action required")
    : unsupported
      ? (isZh ? "暂不支持" : "Unsupported")
      : "Dry run";
  const body = unsupported
    ? (isZh
        ? "自动提交暂未支持该国家，我们可以先帮你整理材料和生成申请草稿。"
        : "Automated submission is not available for this country yet. We can still organize documents and prepare the draft.")
    : isDs160FinalSubmissionRecovery
      ? (isZh
          ? "已保存这份申请的官网草稿。点击重试后，系统会核对提交记录，并继续可恢复的草稿。"
          : "The official draft for this application is saved. Click retry to check the submission record and continue the recoverable draft.")
    : ds160PortalRetryAvailable && !ds160ValidationRetryAvailable
      ? (isZh
          ? "本次提交未完成，已保留当前草稿。你可以重试；若仍失败，页面会显示具体原因。"
          : "This submission did not complete, and the current draft was preserved. You can retry; if it fails again, the page will show the reason.")
    : actionRequired
      ? (localizeActionText(result.actionInstructions, isZh) ??
          localizeActionText(result.message, isZh) ??
          result.actionInstructions ??
          result.message)
      : result.message;

  useEffect(() => {
    if (!jobId || !requiresOfficialManualAction) {
      setManualAction(null);
      setManualActionReadComplete(false);
      setManualActionReadKey(null);
      setManualActionError(null);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setManualAction(null);
    setManualActionReadComplete(false);
    setManualActionReadKey(null);
    setManualActionError(null);

    const loadManualActions = async () => {
      try {
        const { response, payload } = await requestJsonWithTimeout<{
          error?: unknown;
          manualActions?: ManualAction[];
        }>(
          `/api/submissions/${jobId}/manual-actions`,
          { cache: "no-store" },
          {
            signal: controller.signal,
            readBodyOnError: true,
            tolerateInvalidJson: true,
          },
        );
        if (!response.ok) {
          throw new Error(
            typeof payload?.error === "string"
              ? payload.error
              : `Manual actions returned ${response.status}`,
          );
        }
        if (
          !Array.isArray(payload?.manualActions) ||
          !payload.manualActions.every(isManualAction)
        ) {
          throw new Error(isZh
            ? "无法读取官网操作状态，请刷新后重试。"
            : "Could not read the official action status. Refresh and try again.");
        }
        const pending = payload.manualActions.find((action) => action.status === "pending") ?? null;
        if (!cancelled) {
          setManualAction(pending);
          setManualActionError(null);
          setManualActionReadComplete(true);
          setManualActionReadKey(manualActionQueryKey);
        }
      } catch (error) {
        if (!cancelled) {
          setManualActionReadComplete(false);
          setManualActionReadKey(null);
          setManualActionError(
            error instanceof ClientRequestTimeoutError
              ? (isZh
                  ? "无法读取官网操作状态，请刷新后重试。"
                  : "Could not read the official action status. Refresh and try again.")
              : error instanceof Error
                ? error.message
                : String(error),
          );
        }
      }
    };

    void loadManualActions();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [isZh, jobId, manualActionQueryKey, requiresOfficialManualAction, result.actionType]);

  const resumeDs160 = async () => {
    if (
      !applicationId ||
      resumingDs160 ||
      (!isDs160FinalSubmissionRecovery && !ds160PortalRetryAvailable)
    ) return;
    setResumingDs160(true);
    setDs160RecoveryError(null);
    try {
      if (onResubmit) {
        await onResubmit("live_assisted", undefined, "retry");
        return;
      }
      const response = await fetch(`/api/applications/${applicationId}/retry-submission`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "live_assisted",
          country: applicationCountry,
          visaType: applicationVisaType ?? result.visaType,
          // This is a guarded resume of the existing flow. A fresh DS-160
          // must use the separate new-application path after a confirmed
          // successful result; do not turn an uncertain final click into one.
          intent: "retry",
        }),
      });
      const payload = (await response.json().catch(() => null)) as { error?: unknown } | null;
      if (!response.ok) {
        const fallbackMessage = isZh
          ? `DS-160 恢复请求未被接受（${response.status}），请稍后重试。`
          : `The DS-160 recovery request was not accepted (${response.status}). Try again later.`;
        throw new Error(
          typeof payload?.error === "string"
            ? payload.error
            : fallbackMessage,
        );
      }
      window.location.reload();
    } catch (error) {
      setDs160RecoveryError(error instanceof Error ? error.message : String(error));
    } finally {
      setResumingDs160(false);
    }
  };

  const startLiveAssisted = async () => {
    if (!applicationId || startingLive || !liveTarget) return;

    if (liveTarget !== "ds160" && liveTarget !== "indonesia") {
      const confirmed = await confirm({
        title: isZh ? "开始在 France-Visas 官网自动提交？" : "Start the France-Visas submission?",
        description: isZh
          ? "VIZA 会在 France-Visas 官网为这份申请注册账号，用你的英文答案自动填写并提交在线申请表。需要你处理的步骤会显示在本页。"
          : "VIZA registers a France-Visas account for this application, then fills in and submits the online form with your English answers. Any step that needs you is shown on this page.",
        confirmLabel: isZh ? "开始提交" : "Start submission",
        cancelLabel: isZh ? "取消" : "Cancel",
      });
      if (!confirmed) return;
    }

    setStartingLive(true);
    setLiveError(null);
    try {
      const response = await fetch(`/api/applications/${applicationId}/retry-submission`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "live_assisted",
          country: applicationCountry,
          visaType: applicationVisaType ?? result.visaType,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || `retry-submission returned ${response.status}`);
      }
      window.location.reload();
    } catch (error) {
      setLiveError(error instanceof Error ? error.message : String(error));
    } finally {
      setStartingLive(false);
    }
  };

  const startUkPrefill = async () => {
    if (!applicationId || startingLive || !canStartUkPrefill) return;

    const confirmed = await confirm({
      title: isZh ? "开始在英国官网自动填表？" : "Start filling in the UK form?",
      description: isZh
        ? "VIZA 会在英国官网为你创建 UKVI 账号并自动填写申请表，停在声明页前。声明和付款由你本人完成，官网需要你处理的步骤会显示在本页。"
        : "VIZA creates a UKVI account on the official UK site and fills in your application, stopping before the declaration. You make the declaration and pay yourself; any step that needs you is shown on this page.",
      confirmLabel: isZh ? "开始填表" : "Start",
      cancelLabel: isZh ? "取消" : "Cancel",
    });
    if (!confirmed) return;

    setStartingLive(true);
    setLiveError(null);
    try {
      const response = await fetch(`/api/applications/${applicationId}/retry-submission`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "live_assisted",
          country: applicationCountry,
          visaType: applicationVisaType ?? result.visaType,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || `retry-submission returned ${response.status}`);
      }
      window.location.reload();
    } catch (error) {
      setLiveError(error instanceof Error ? error.message : String(error));
    } finally {
      setStartingLive(false);
    }
  };

  const completeManualAction = async () => {
    if (!jobId || !manualAction || completingManualAction) return;
    setCompletingManualAction(true);
    setManualActionError(null);
    try {
      const response = await fetch(
        `/api/submissions/${jobId}/manual-actions/${manualAction.id}/complete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirmed: true }),
        },
      );
      const payload = (await response.json().catch(() => null)) as { error?: unknown } | null;
      if (!response.ok) {
        throw new Error(
          typeof payload?.error === "string"
            ? payload.error
            : `Manual action completion returned ${response.status}`,
        );
      }
      window.location.reload();
    } catch (error) {
      setManualActionError(error instanceof Error ? error.message : String(error));
    } finally {
      setCompletingManualAction(false);
    }
  };

  return (
    <Card className="rounded-xl border-input">
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-3 text-foreground">
            <Icon className="h-5 w-5 text-brand-500" />
            {title}
          </CardTitle>
          <Badge variant={unsupported || actionRequired ? "secondary" : "default"}>
            {badge}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm leading-relaxed text-muted-foreground">
          {body}
        </p>

        <div className="rounded-md border border-input bg-background px-3 py-2">
          <div className="text-xs text-muted-foreground">{isZh ? "国家 / 签证类型" : "Country / visa type"}</div>
          <div className="mt-0.5 font-mono text-sm text-foreground">
            {result.targetCountry} / {result.visaType}
          </div>
        </div>

        {result.mode === "dry_run" && result.confirmationNumber && (
          <div className="rounded-md border border-brand-100 bg-brand-50 px-3 py-2">
            <div className="text-xs text-brand-500">Mock confirmation</div>
            <div className="mt-0.5 font-mono text-sm font-medium text-foreground">
              {result.confirmationNumber}
            </div>
          </div>
        )}

        {liveTarget && (
          <div className="rounded-md border border-brand-100 bg-brand-50 p-3">
            <div className="flex items-start gap-2 text-sm leading-relaxed text-brand-900">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" />
              <span>
                {liveTarget === "ds160"
                  ? (isZh
                      ? "点击提交后，系统会使用已保存的表单和照片在 CEAC 官方 DS-160 完成真实提交。页面会显示提交进度，成功后展示 DS-160 编号和提交证据。"
                      : "Submit will use the saved form and photo to file the DS-160 on CEAC. Progress appears here, followed by the DS-160 number and evidence.")
                  : liveTarget === "indonesia"
                    ? (isZh
                        ? "VIZA 会继续用托管的印尼官网账号和专属邮箱 alias 推进申请；官网需要人工确认时，页面会提示下一步。"
                        : "VIZA will continue with the managed Indonesia portal account and dedicated email alias; this page will show the next step if the official portal needs attention.")
                  : (isZh
                      ? "这是旧的 dry-run 结果。可以从这里启动 France-Visas 官网辅助填写；如需新账号，VIZA 会用专属邮箱 alias 注册并用 2captcha 处理注册页图片验证码。"
                      : "This is the previous dry-run result. You can start the France-Visas live assisted fill from here; if a new account is needed, VIZA will use a dedicated email alias and 2captcha for the registration image CAPTCHA.")}
              </span>
            </div>
            <Button
              type="button"
              className="mt-3 w-full"
              onClick={startLiveAssisted}
              disabled={startingLive}
            >
              {startingLive ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="mr-2 h-4 w-4" />
              )}
              {startingLive
                ? (isZh ? "正在提交" : "Submitting")
                : liveTarget === "ds160"
                  ? (isZh ? "提交" : "Submit")
                  : liveTarget === "indonesia"
                    ? (isZh ? "继续自动申请" : "Continue automated application")
                  : (isZh ? "启动 France-Visas 官网辅助填写" : "Start France-Visas live assisted fill")}
            </Button>
          </div>
        )}

        {canStartUkPrefill && (
          <div className="rounded-md border border-brand-100 bg-brand-50 p-3">
            <div className="flex items-start gap-2 text-sm leading-relaxed text-brand-900">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" />
              <span>
                {isZh
                  ? "表单校验已通过。点击下方按钮后，VIZA 会在 gov.uk 创建真实 UKVI 账号并自动填写全部页面；官网需要进一步操作时，页面会提示你。"
                  : "Validation passed. VIZA will create the UKVI account and complete the gov.uk form. This page will show any further official-portal step that needs attention."}
              </span>
            </div>
            <Button
              type="button"
              className="mt-3 w-full"
              onClick={startUkPrefill}
              disabled={startingLive}
            >
              {startingLive ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="mr-2 h-4 w-4" />
              )}
              {startingLive
                ? (isZh ? "正在提交到 gov.uk" : "Submitting to gov.uk")
                : (isZh ? "提交到 gov.uk" : "Submit to gov.uk")}
            </Button>
          </div>
        )}

        {liveError ? <ClientErrorAlert message={liveError} /> : null}

        {actionRequired && result.actionType && !isDs160FinalSubmissionRecovery && !ds160PortalRetryAvailable && (
          <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2">
            <div className="text-xs text-amber-700">{isZh ? "检查点" : "Checkpoint"}</div>
            <div className="mt-0.5 font-mono text-sm font-medium text-foreground">
              {localizeActionText(result.actionType, isZh) ?? result.actionType}
            </div>
          </div>
        )}

        {isDs160FinalSubmissionRecovery && (
          <div className="space-y-3 rounded-md border border-amber-200 bg-amber-50 p-3">
            <div className="flex items-start gap-2 text-sm font-medium text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <span>{isZh ? "下一步" : "Next step"}</span>
            </div>
            <Button
              type="button"
              className="w-full"
              onClick={resumeDs160}
              disabled={!applicationId || resumingDs160}
            >
              {resumingDs160 ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <RotateCw className="mr-2 h-4 w-4" />
              )}
              {resumingDs160
                ? (isZh ? "正在重试 DS-160" : "Retrying DS-160")
                : (isZh ? "重试 DS-160" : "Retry DS-160")}
            </Button>
            {ds160RecoveryError ? <ClientErrorAlert message={ds160RecoveryError} /> : null}
          </div>
        )}

        {ds160ValidationRetryAvailable && (
          <div className="space-y-3 rounded-md border border-amber-200 bg-amber-50 p-3">
            <div className="flex items-start gap-2 text-sm font-medium text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <span>
                {isZh
                  ? "官网表单校验未通过。请检查并修正必填或格式错误后，再重试。"
                  : "The official form reported validation errors. Review and correct required or format errors before retrying."}
              </span>
            </div>
            <Button
              type="button"
              className="w-full"
              onClick={resumeDs160}
              disabled={!applicationId || resumingDs160}
            >
              {resumingDs160 ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <RotateCw className="mr-2 h-4 w-4" />
              )}
              {resumingDs160
                ? (isZh ? "正在重试 DS-160" : "Retrying DS-160")
                : (isZh ? "修改后重试" : "Retry after corrections")}
            </Button>
            {ds160RecoveryError ? <ClientErrorAlert message={ds160RecoveryError} /> : null}
          </div>
        )}

        {ds160PortalRetryAvailable && !ds160ValidationRetryAvailable && (
          <div className="space-y-3 rounded-md border border-amber-200 bg-amber-50 p-3">
            <div className="flex items-start gap-2 text-sm font-medium text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <span>
                {isZh
                  ? "可从当前草稿重试。若仍失败，页面会显示具体原因。"
                  : "Retry from the current draft. If it fails again, the page will show the reason."}
              </span>
            </div>
            <Button
              type="button"
              className="w-full"
              onClick={resumeDs160}
              disabled={!applicationId || resumingDs160}
            >
              {resumingDs160 ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <RotateCw className="mr-2 h-4 w-4" />
              )}
              {resumingDs160
                ? (isZh ? "正在重试 DS-160" : "Retrying DS-160")
                : (isZh ? "重试提交" : "Retry submission")}
            </Button>
            {ds160RecoveryError ? <ClientErrorAlert message={ds160RecoveryError} /> : null}
          </div>
        )}

        {requiresOfficialManualAction && !ds160PortalRetryAvailable && (
          <div className="space-y-3 rounded-md border border-amber-200 bg-amber-50 p-3">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div>
                <div className="text-sm font-medium text-amber-900">
                  {isFranceAction
                    ? (isZh ? "需要你完成 France-Visas 官网操作" : "France-Visas official action required")
                    : manualAction
                      ? (isZh ? "需要你完成 CEAC 官网验证" : "CEAC official verification required")
                      : (isZh ? "DS-160 提交已暂停" : "DS-160 submission paused")}
                </div>
                <p className="mt-1 text-sm leading-relaxed text-amber-900">
                  {localizeActionText(manualAction?.instruction, isZh) ??
                    localizeActionText(result.actionInstructions, isZh) ??
                    manualAction?.instruction ??
                    result.actionInstructions ??
                    (isFranceAction
                      ? (isZh
                          ? "请在 France-Visas 官方页面完成登录、验证码或邮箱验证，然后回到这里继续。"
                          : "Complete login, CAPTCHA, or email verification on the official France-Visas page, then return here to continue.")
                      : (isZh
                          ? "请在打开的 CEAC 官方页面完成地点选择或 CAPTCHA，然后回到这里继续。"
                          : "Complete the location or CAPTCHA checkpoint on the official CEAC page, then return here to continue."))}
                </p>
              </div>
            </div>

            {manualAction?.screenshotUrl && (
              <div className="rounded-md border border-amber-200 bg-white px-3 py-2">
                <div className="text-xs text-amber-700">{isZh ? "安全截图" : "Safe screenshot"}</div>
                <div className="mt-0.5 break-all font-mono text-xs text-foreground">
                  {manualAction.screenshotUrl}
                </div>
              </div>
            )}

            <div className="grid gap-2 sm:grid-cols-2">
              <Button asChild variant="outline" className="bg-white">
                <a
                  href={
                    isFranceAction
                      ? "https://application-form.france-visas.gouv.fr/fv-fo-dde/"
                      : "https://ceac.state.gov/genniv/"
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {isFranceAction
                    ? (isZh ? "打开 France-Visas 官网" : "Open France-Visas")
                    : (isZh ? "打开 CEAC 官网" : "Open CEAC")}
                  <ExternalLink className="ml-2 h-4 w-4" />
                </a>
              </Button>
              <Button
                type="button"
                onClick={completeManualAction}
                disabled={!manualAction || completingManualAction}
              >
                {completingManualAction ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <ShieldCheck className="mr-2 h-4 w-4" />
                )}
                {isZh ? "我已完成，继续" : "I completed it, continue"}
              </Button>
            </div>

            {!jobId && (
              <p className="text-xs text-amber-800">
                {isZh
                  ? "正在同步当前 live job，请稍后刷新状态。"
                  : "The current live job is still syncing. Refresh this status shortly."}
              </p>
            )}
            {manualActionError ? <ClientErrorAlert message={manualActionError} /> : null}
          </div>
        )}

        {unsupported && (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {result.message}
          </p>
        )}
        {confirmDialog}
      </CardContent>
    </Card>
  );
}

function ArrivalCardPreparedResultCard({
  applicationId,
  country,
  visaType,
  result,
}: {
  applicationId: string | null;
  country: "malaysia" | "thailand";
  visaType: string | null;
  result: GenericSubmissionResult;
}) {
  const isZh = isChineseLocale(useLocale());
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [queuedSubmission, setQueuedSubmission] = useState<{
    jobId: string | null;
    queueStatus: string | null;
    provider: string | null;
  } | null>(null);
  const isMalaysia = country === "malaysia";
  const productName = isMalaysia ? "Malaysia Digital Arrival Card (MDAC)" : "Thailand Digital Arrival Card (TDAC)";
  const productNameZh = isMalaysia ? "马来西亚 MDAC 数字入境卡" : "泰国 TDAC 数字入境卡";
  const submitLive = useCallback(async () => {
    if (!applicationId || submitting || queuedSubmission) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const response = await fetch(`/api/applications/${applicationId}/retry-submission`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "live_assisted",
          visaType,
        }),
      });
      const body = (await response.json().catch(() => null)) as {
        error?: unknown;
        jobId?: unknown;
        queueStatus?: unknown;
        provider?: unknown;
      } | null;
      if (!response.ok) {
        throw new Error(
          typeof body?.error === "string"
            ? body.error
            : `retry-submission returned ${response.status}`,
        );
      }
      setQueuedSubmission({
        jobId: typeof body?.jobId === "string" ? body.jobId : null,
        queueStatus: typeof body?.queueStatus === "string" ? body.queueStatus : null,
        provider: typeof body?.provider === "string" ? body.provider : null,
      });
      setSubmitting(false);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : String(error));
      setSubmitting(false);
    }
  }, [applicationId, queuedSubmission, submitting, visaType]);

  if (queuedSubmission) {
    return (
      <SubmissionStatusStep
        applicationId={applicationId}
        country={country}
        visaType={visaType}
        status="waiting"
        result={null}
      />
    );
  }

  return (
    <Card className="rounded-xl border-input">
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-3 text-foreground">
            <ShieldCheck className="h-5 w-5 text-brand-500" />
            {isZh ? `${productNameZh}资料已完成` : `${productName} details ready`}
          </CardTitle>
          <Badge variant="secondary">{isZh ? "可提交" : "Ready to submit"}</Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm leading-relaxed text-muted-foreground">
          {isZh
            ? "你的答案已保存并完成本地校验。点击提交后，VIZA 会创建真实官网提交任务，自动填写官方表单，并在本页显示进度、官方编号和确认文件。"
            : "Your answers are saved and locally validated. Click Submit to create a real official-site submission job. VIZA will fill the official form and show progress, the official reference, and confirmation evidence here."}
        </p>
        <div className="rounded-md border border-input bg-background px-3 py-2">
          <div className="text-xs text-muted-foreground">{isZh ? "资料包状态" : "Pack status"}</div>
          <div className="mt-0.5 font-mono text-sm text-foreground">
            {result.confirmationNumber ?? "ARRIVAL-CARD-READY"}
          </div>
        </div>
        <Button type="button" className="w-full" onClick={submitLive} disabled={!applicationId || submitting || Boolean(queuedSubmission)}>
          {submitting ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <ShieldCheck className="mr-2 h-4 w-4" />
          )}
          {submitting ? (isZh ? "正在提交" : "Submitting") : (isZh ? "提交" : "Submit")}
        </Button>
        {submitError ? <ClientErrorAlert message={submitError} /> : null}
      </CardContent>
    </Card>
  );
}

function FranceResubmitPanel({
  isZh,
  busy,
  disabled,
  error,
  onSubmitAgain,
}: {
  isZh: boolean;
  busy: boolean;
  disabled: boolean;
  error: string | null;
  onSubmitAgain: () => void;
}) {
  return (
    <Card className="rounded-xl border-brand-100 bg-brand-50/50">
      <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="text-sm font-semibold text-foreground">
            {isZh ? "重新提交 France-Visas 申请" : "Submit the France-Visas application again"}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {isZh
              ? "会先保存当前表单里的最新答案，再重新创建法国官网提交任务。"
              : "VIZA saves the latest answers from this form first, then creates a new France-Visas submission job."}
          </p>
          {error ? <ClientErrorAlert message={error} /> : null}
        </div>
        <Button
          type="button"
          onClick={onSubmitAgain}
          disabled={disabled || busy}
          className="shrink-0"
        >
          {busy ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <RotateCw className="mr-2 h-4 w-4" />
          )}
          {busy
            ? (isZh ? "正在再次提交" : "Submitting again")
            : (isZh ? "再次提交申请" : "Submit again")}
        </Button>
      </CardContent>
    </Card>
  );
}

function UkResubmitPanel({
  isZh,
  busy,
  disabled,
  error,
  onSubmitAgain,
}: {
  isZh: boolean;
  busy: boolean;
  disabled: boolean;
  error: string | null;
  onSubmitAgain: () => void;
}) {
  return (
    <Card className="rounded-xl border-brand-100 bg-brand-50/50">
      <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="text-sm font-semibold text-foreground">
            {isZh ? "继续英国签证申请" : "Continue UK visa application"}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {isZh
              ? "系统会先保存当前表单的最新答案，然后继续这份申请；官网需要你处理时会显示下一步。"
              : "VIZA saves your latest answers first, then continues this application. If the official site needs you to act, this page will show the next step."}
          </p>
          {error ? <ClientErrorAlert message={error} /> : null}
        </div>
        <Button
          type="button"
          onClick={onSubmitAgain}
          disabled={disabled || busy}
          className="shrink-0"
        >
          {busy ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <RotateCw className="mr-2 h-4 w-4" />
          )}
          {busy
            ? (isZh ? "正在继续" : "Continuing")
            : (isZh ? "继续申请" : "Continue application")}
        </Button>
      </CardContent>
    </Card>
  );
}

/**
 * Drives the final wizard step from the same-origin submission-status API,
 * with the parent application's realtime props as a terminal-state fallback.
 * Completed results wait until the visual progress reaches 100; failed and
 * needs_user_action states stop immediately.
 */
export function SubmissionStatusStep({
  applicationId,
  country,
  visaType,
  status,
  result,
  submissionStarting = false,
  onSubmissionResult,
  onResubmit,
}: SubmissionStatusStepProps) {
  const isZh = isChineseLocale(useLocale());
  const [snapshot, setSnapshot] = useState<SubmissionStatusSnapshot | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [resubmitting, setResubmitting] = useState(false);
  const [localRetryActive, setLocalRetryActive] = useState(false);
  const [activeRetryQueueId, setActiveRetryQueueId] = useState<string | null>(null);
  const [awaitingRetryQueue, setAwaitingRetryQueue] = useState(false);
  const [activeProgressCycleKey, setActiveProgressCycleKey] = useState<string | null>(null);
  const submissionStartingRef = useRef(false);
  const retryQueueBaselineRef = useRef<RetryQueueBaseline>({
    id: null,
    createdAtMs: null,
    startedAtMs: null,
  });
  const [retryCompleteness, setRetryCompleteness] = useState<ApplicationCompletenessResult | null>(null);

  const handleRetry = useCallback(async (
    mode: SubmissionMode,
    taiwanOfficialTermsConsent?: TaiwanOfficialTermsConsentInput,
  ) => {
    if (!applicationId) return;
    const retryCountry = snapshot?.country ?? country;
    const retryVisaType = snapshot?.visaType ?? visaType;
    const isTaiwanRetry = isTaiwanEntryPermitApplication(retryCountry, retryVisaType);
    const isVietnamPrearrivalRetry = isVietnamPrearrivalApplication(retryCountry, retryVisaType);
    const isUkRetry = isUkStandardVisitorApplication(retryCountry, retryVisaType);
    const usesParentResubmit = Boolean(
      onResubmit &&
      !isDs160VisaType(retryVisaType) &&
      !isTaiwanRetry &&
      !isVietnamPrearrivalRetry,
    );
    if (isUkRetry && usesParentResubmit) {
      const baselineQueue = snapshot?.queue;
      const baselineCreatedAtMs = baselineQueue?.createdAt ? Date.parse(baselineQueue.createdAt) : Number.NaN;
      retryQueueBaselineRef.current = {
        id: baselineQueue?.id?.trim() || null,
        createdAtMs: Number.isFinite(baselineCreatedAtMs) ? baselineCreatedAtMs : null,
        startedAtMs: Date.now(),
      };
    } else {
      retryQueueBaselineRef.current = { id: null, createdAtMs: null, startedAtMs: null };
    }
    setActiveProgressCycleKey(`retry:${applicationId}:${Date.now()}`);
    setActiveRetryQueueId(null);
    setAwaitingRetryQueue(isUkRetry && usesParentResubmit);
    setRetryError(null);
    setRetryCompleteness(null);
    setResubmitting(true);
    const optimisticStartedAt = new Date().toISOString();
    setLocalRetryActive(true);
    setSnapshot({
      status: "queued",
      stage: "preparing",
      progress: fallbackProgressForStatus("queued", retryCountry, retryVisaType),
      message: isZh ? "自动提交任务正在启动。" : "The automated submission is starting.",
      result: null,
      error: null,
      updatedAt: optimisticStartedAt,
      applicationStatus: "waiting",
      country: retryCountry,
      visaType: retryVisaType,
      queue: null,
    });
    try {
      // A failed submission already has a persisted answer set. Retry the
      // existing VIZA application directly; a fresh DS-160 belongs to the
      // separate new-application endpoint after a confirmed success.
      if (
        usesParentResubmit && onResubmit
      ) {
        await onResubmit(mode, taiwanOfficialTermsConsent);
        if (!isUkRetry) {
          setSnapshot(null);
          setLocalRetryActive(false);
        }
        // Keep the optimistic queue and local retry guard until the status
        // endpoint exposes the queue created by the UK parent save/validation
        // flow. Clearing it here would immediately reveal the previous result
        // while that new queue is still being accepted.
        return;
      }
      const response = await fetch(`/api/applications/${applicationId}/retry-submission`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          country: retryCountry,
          visaType: retryVisaType,
          // This is a retry of the existing VIZA application. The dedicated
          // new-application endpoint owns fresh DS-160 creation.
          intent: "retry",
          taiwanOfficialTermsConsent,
        }),
      });
      const body = (await response.json().catch(() => null)) as {
        error?: unknown;
        code?: unknown;
        completeness?: unknown;
        jobId?: unknown;
        queueStatus?: unknown;
        provider?: unknown;
      } | null;
      if (!response.ok) {
        const message = typeof body?.error === "string" ? body.error : `Retry failed with ${response.status}`;
        if (body?.code === "application_incomplete" && isApplicationCompletenessResult(body.completeness)) {
          setRetryCompleteness(body.completeness);
        }
        setRetryError(message);
        setSnapshot(null);
        setLocalRetryActive(false);
        setAwaitingRetryQueue(false);
        return;
      }
      const now = new Date().toISOString();
      const retryQueueId = typeof body?.jobId === "string" ? body.jobId : "";
      setLocalRetryActive(true);
      setActiveRetryQueueId(retryQueueId || null);
      setAwaitingRetryQueue(false);
      setSnapshot({
        status: "queued",
        stage: "preparing",
        progress: fallbackProgressForStatus("queued", snapshot?.country ?? country, snapshot?.visaType ?? visaType),
        message: isTaiwanRetry
          ? isZh
            ? "台湾官网正式提交任务已排队；只有取得官方回执编号才会显示成功，VIZA 不会自动付款。"
            : "The formal Taiwan submission is queued. Success requires an official receipt number, and VIZA will not pay automatically."
          : isZh ? "自动提交任务已启动。" : "Automated submission has started.",
        result: null,
        error: null,
        updatedAt: now,
        applicationStatus: "waiting",
        country: snapshot?.country ?? country,
        visaType: snapshot?.visaType ?? visaType,
        queue: {
          id: retryQueueId,
          status: typeof body?.queueStatus === "string" ? body.queueStatus : "pending",
          mode,
          provider: typeof body?.provider === "string" ? body.provider : null,
          currentStage: null,
          heartbeatAt: null,
          fieldFallbacks: [],
          createdAt: now,
          updatedAt: now,
        },
      });
    } catch (error) {
      setSnapshot(null);
      setLocalRetryActive(false);
      setAwaitingRetryQueue(false);
      throw error;
    } finally {
      setResubmitting(false);
    }
  }, [applicationId, country, isZh, onResubmit, snapshot?.country, snapshot?.queue, snapshot?.visaType, visaType]);

  const fallbackVisualStatus = useMemo(
    () => visualStatusFromApplication(status),
    [status],
  );
  const snapshotIsActive = isActiveSnapshot(snapshot);
  const isDs160Submission = isDs160VisaType(snapshot?.visaType ?? visaType);
  // The first status poll can arrive after the server-rendered props. When
  // those props already say queued/processing, an older terminal result must
  // not supply an error while the current attempt is being picked up.
  const propsIndicateActiveSubmission = ["scheduled", "waiting", "processing"].includes(
    normalizeStatus(status),
  );
  const activeAttemptInView = snapshotIsActive || (!snapshot && propsIndicateActiveSubmission);
  const snapshotHasQueue = Boolean(snapshot?.queue);
  // The application row is the durable source of truth. Realtime can deliver a
  // completed result after this component has already cached a running poll;
  // never let that older snapshot keep the UI at 99%.
  const durableTerminalPropsAvailable = hasDurableTerminalSubmissionResult({
    submissionResultStatus: status,
    submissionResult: result,
  });
  // A newly queued retry must temporarily outrank the previous durable failed
  // result. Otherwise the old application props immediately replace the new
  // queued snapshot and stop polling, which makes the Submit button appear to
  // do nothing even though the retry request succeeded.
  const terminalPropsAvailable = shouldPreferDurableTerminalProps({
    durableTerminalPropsAvailable,
    localRetryActive,
    snapshotIsActive,
    snapshotAvailable: snapshot !== null,
    propsIndicateActiveSubmission,
  });
  const effectiveStatus = terminalPropsAvailable
    ? fallbackVisualStatus
    : snapshot?.status ?? fallbackVisualStatus;
  const effectiveStage =
    snapshot?.stage ??
    (effectiveStatus === "scheduled"
      ? "scheduled"
      : effectiveStatus === "queued"
      ? "preparing"
      : effectiveStatus === "running"
        ? "filling_form"
        : effectiveStatus === "failed"
          ? "failed"
          : effectiveStatus === "completed"
            ? "completed"
            : "confirming_result");
  const effectiveProgress = terminalPropsAvailable
    ? fallbackProgressForStatus(effectiveStatus, country, visaType)
    : snapshot?.progress ?? fallbackProgressForStatus(effectiveStatus, country, visaType);
  const effectiveQueueId = localRetryActive
    ? activeRetryQueueId
    : snapshot?.queue?.id ?? null;
  const effectiveProgressCycleKey = activeProgressCycleKey ?? effectiveQueueId;
  const effectiveProgressPersistenceKey = submissionProgressPersistenceKey(effectiveQueueId);
  const polledVietnamPrearrivalHasQr =
    snapshot?.result &&
    isDigitalArrivalCardResult(snapshot.result) &&
    snapshot.result.country === "VN" &&
    Boolean(getVietnamPrearrivalQrPath(snapshot.result));
  const suppressParentResult = isDs160Submission && activeAttemptInView && !terminalPropsAvailable;
  const effectiveResult = polledVietnamPrearrivalHasQr
    ? snapshot?.result ?? result
    : terminalPropsAvailable
      ? result
      : suppressParentResult
        ? snapshot?.result ?? null
        : snapshot?.result ?? result;
  const vietnamPrearrivalAwaitingQr = isVietnamPrearrivalAwaitingQr(effectiveResult);
  const vietnamPrearrivalMissingQrTerminal =
    vietnamPrearrivalAwaitingQr &&
    !isActiveSnapshot(snapshot) &&
    (Boolean(snapshot) || terminalPropsAvailable);
  // Server-rendered active statuses can arrive before the first poll while
  // `submission_result` still contains the previous terminal attempt. Do not
  // turn that stale diagnostic into a live progress message; terminal
  // failed/needs-action statuses still retain their durable error below.
  const staleActivePropResult = activeAttemptInView && snapshot === null && !terminalPropsAvailable;
  const activeSnapshotMessage =
    activeAttemptInView && isTerminalDiagnosticForActiveSubmission(snapshot?.message)
      ? undefined
      : snapshot?.message?.trim();
  const effectiveError = userFacingSubmissionRuntimeMessage(
    staleActivePropResult || activeAttemptInView
      ? undefined
      : extractError(effectiveResult, terminalPropsAvailable ? undefined : snapshot?.error),
    isZh,
  );
  const effectiveMessage = userFacingSubmissionRuntimeMessage(
    activeSnapshotMessage || effectiveError,
    isZh,
  );
  const effectiveApplicationStatus = terminalPropsAvailable
    ? status
    : snapshot?.applicationStatus ?? status;
  const completedWithResult =
    effectiveStatus === "completed" &&
    Boolean(effectiveResult) &&
    !vietnamPrearrivalAwaitingQr;
  const actionWithResult = effectiveStatus === "needs_user_action" && Boolean(effectiveResult);
  const failed =
    effectiveStatus === "failed" ||
    (!snapshotIsActive && effectiveApplicationStatus === "failed") ||
    vietnamPrearrivalMissingQrTerminal;
  const stalled =
    effectiveStatus === "stalled" || (!snapshotIsActive && effectiveApplicationStatus === "stalled");
  const isFranceSubmissionCurrent = isFranceSubmission(
    snapshot?.country ?? country,
    snapshot?.visaType ?? visaType,
  );
  const isSgacSubmission = isSgArrivalCardApplication(
    snapshot?.country ?? country,
    snapshot?.visaType ?? visaType,
  );
  const isMdacSubmission = isMalaysiaMdacApplication(
    snapshot?.country ?? country,
    snapshot?.visaType ?? visaType,
  );
  const isTdacSubmission = isThailandTdacApplication(
    snapshot?.country ?? country,
    snapshot?.visaType ?? visaType,
  );
  const isUkSubmission = isUkStandardVisitorApplication(
    snapshot?.country ?? country,
    snapshot?.visaType ?? visaType,
  );
  const isVnPrearrivalSubmission = isVietnamPrearrivalApplication(
    snapshot?.country ?? country,
    snapshot?.visaType ?? visaType,
  );
  const isTaiwanSubmission = isTaiwanEntryPermitApplication(
    snapshot?.country ?? country,
    snapshot?.visaType ?? visaType,
  ) || (isRecord(effectiveResult) && effectiveResult.country === "TW");
  const retryModes = isFranceSubmissionCurrent
    ? [{ mode: "live_assisted" as const, label: isZh ? "再次提交申请" : "Submit again" }]
    : isUkSubmission
      ? [{ mode: "live_assisted" as const, label: isZh ? "继续英国签证申请" : "Continue UK visa application" }]
    : isSgacSubmission || isMdacSubmission || isTdacSubmission || isDs160Submission || isVnPrearrivalSubmission || isTaiwanSubmission
    ? [{ mode: "live_assisted" as const, label: isZh ? "提交" : "Submit" }]
    : supportsLiveRetry(snapshot?.country ?? country, snapshot?.visaType ?? visaType)
      ? [{ mode: "live_assisted" as const, label: isZh ? "提交" : "Submit" }]
      : [{ mode: "dry_run" as const, label: isZh ? "重新提交" : "Retry submission" }];

  useEffect(() => {
    setSnapshot(null);
    setRetryError(null);
    setLocalRetryActive(false);
    setActiveRetryQueueId(null);
    setAwaitingRetryQueue(false);
    retryQueueBaselineRef.current = { id: null, createdAtMs: null, startedAtMs: null };
    setActiveProgressCycleKey(null);
    submissionStartingRef.current = false;
  }, [applicationId, country, visaType]);

  useEffect(() => {
    const wasStarting = submissionStartingRef.current;
    submissionStartingRef.current = submissionStarting;
    if (!submissionStarting || wasStarting || localRetryActive) return;

    // The optimistic card can remount when enqueue finishes, before a queue ID
    // is available. Keep one cycle from the submit click through queue polling;
    // nested parent submissions must retain the cycle created by handleRetry.
    setActiveProgressCycleKey(`submit:${applicationId}:${Date.now()}`);
  }, [applicationId, country, localRetryActive, submissionStarting, visaType]);

  useEffect(() => {
    if (!applicationId) return;
    if (
      !submissionStarting &&
      shouldStopSubmissionStatusPolling({
        completedWithResult,
        failed,
        snapshotHasQueue,
      })
    ) {
      // UK dry-run jobs can be misrouted to a legacy worker that reports a
      // spurious "failed" result even though the answers are complete — keep
      // polling in that specific case so the real live-assisted result can
      // still arrive instead of getting stuck on the stale failure.
      const misroute = isUkStandardVisitorApplication(country, visaType) &&
        isUkMisroutedDryRunError(snapshot?.error ?? effectiveError);
      if (!misroute) return;
    }

    let cancelled = false;
    let pollingStoppedForAuth = false;
    let pollInFlight = false;
    let visibilityRefreshPending = false;
    let consecutiveFailures = 0;
    let stablePollCount = 0;
    let lastSnapshotFingerprint: string | null = null;
    let timer: number | null = null;
    const controller = new AbortController();

    const scheduleNextPoll = () => {
      if (cancelled || pollingStoppedForAuth || document.visibilityState !== "visible") return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(
        () => {
          timer = null;
          void poll();
        },
        getSubmissionStatusPollDelay(consecutiveFailures, stablePollCount),
      );
    };

    const poll = async () => {
      if (cancelled || pollingStoppedForAuth || pollInFlight || document.visibilityState !== "visible") return;
      pollInFlight = true;

      try {
        const { response, payload } = await requestJsonWithTimeout<unknown>(
          `/api/applications/${applicationId}/submission-status`,
          {
            cache: "no-store",
            credentials: "same-origin",
          },
          { signal: controller.signal },
        );
        // Country switching may briefly render the outgoing application after its
        // auth cookie has been refreshed. Do not turn that transient 401 into a
        // failed submission for the application the user is leaving.
        if (response.status === 401) {
          pollingStoppedForAuth = true;
          return;
        }
        if (!response.ok) {
          if (isRetryableSubmissionStatusResponse(response.status)) {
            consecutiveFailures += 1;
            if (consecutiveFailures >= 2 && !cancelled) {
              setSnapshot((current) =>
                current
                  ? {
                      ...current,
                      message: isZh
                        ? "状态服务暂时不可用，正在自动重新连接。"
                        : "The status service is temporarily unavailable. Reconnecting automatically.",
                    }
                  : current,
              );
            }
            return;
          }
          throw new Error(`submission-status returned ${response.status}`);
        }
        const body: unknown = payload;
        if (!isSnapshot(body)) return;
        consecutiveFailures = 0;
        const polledQueueId =
          isRecord(body.queue) && typeof body.queue.id === "string"
            ? body.queue.id
            : null;
        const polledQueueCreatedAt =
          isRecord(body.queue) && typeof body.queue.createdAt === "string"
            ? body.queue.createdAt
            : null;
        const polledQueueCreatedAtMs = polledQueueCreatedAt ? Date.parse(polledQueueCreatedAt) : Number.NaN;
        const polledApplicationStatus =
          typeof body.applicationStatus === "string" ? body.applicationStatus : null;
        const polledSnapshotIsActive =
          body.status === "scheduled" ||
          body.status === "queued" ||
          body.status === "running";
        // On the first submit click the new queue may not have been inserted
        // when this request reaches the status endpoint. Never let a terminal
        // snapshot from the previous attempt replace the parent's optimistic
        // loading state while the new submission request is still in flight.
        if (
          submissionStarting &&
          (
            body.status === "failed" ||
            body.status === "stalled" ||
            polledApplicationStatus === "failed" ||
            polledApplicationStatus === "stalled"
          )
        ) {
          return;
        }
        // The status endpoint can briefly return the previous terminal queue
        // immediately after a new retry is accepted. Keep the new loading UI
        // authoritative until the exact queue created by this click appears.
        // The UK parent callback saves/validates the draft before enqueueing.
        // Until that new queue (or an active replacement snapshot) appears,
        // ignore a terminal response belonging to the previous attempt.
        const retryQueueBaseline = retryQueueBaselineRef.current;
        const queueIdentityChanged =
          Boolean(polledQueueId) &&
          (retryQueueBaseline.id === null || polledQueueId !== retryQueueBaseline.id);
        const queueTimestampAdvanced =
          Number.isFinite(polledQueueCreatedAtMs) &&
          (
            (retryQueueBaseline.createdAtMs !== null && polledQueueCreatedAtMs > retryQueueBaseline.createdAtMs) ||
            (retryQueueBaseline.startedAtMs !== null && polledQueueCreatedAtMs >= retryQueueBaseline.startedAtMs - 1_000)
          );
        const confirmedNewRetryQueue = queueIdentityChanged && queueTimestampAdvanced;
        const retryQueueAccepted =
          localRetryActive &&
          awaitingRetryQueue &&
          (polledSnapshotIsActive || confirmedNewRetryQueue);
        if (retryQueueAccepted) {
          if (polledQueueId) setActiveRetryQueueId(polledQueueId);
          setAwaitingRetryQueue(false);
        }
        if (
          localRetryActive &&
          (
            (activeRetryQueueId && polledQueueId && polledQueueId !== activeRetryQueueId) ||
            (!activeRetryQueueId && (resubmitting || awaitingRetryQueue) && !retryQueueAccepted)
          )
        ) {
          return;
        }
        if (!cancelled) {
          const nextSnapshot: SubmissionStatusSnapshot = {
            status: body.status,
            stage: body.stage,
            progress: body.progress,
            message: typeof body.message === "string" ? body.message : null,
            result: (body.result as SubmissionResult | null) ?? null,
            error: typeof body.error === "string" ? body.error : null,
            updatedAt: typeof body.updatedAt === "string" ? body.updatedAt : null,
            applicationStatus:
              typeof body.applicationStatus === "string"
                ? (body.applicationStatus as SubmissionResultStatus)
                : null,
            country: typeof body.country === "string" ? body.country : null,
            visaType: typeof body.visaType === "string" ? body.visaType : null,
            queue: isRecord(body.queue)
              ? {
                  id: typeof body.queue.id === "string" ? body.queue.id : "",
                  status: typeof body.queue.status === "string" ? body.queue.status : "",
                  mode: typeof body.queue.mode === "string" ? body.queue.mode : null,
                  provider: typeof body.queue.provider === "string" ? body.queue.provider : null,
                  currentStage:
                    typeof body.queue.currentStage === "string" ? body.queue.currentStage : null,
                  heartbeatAt:
                    typeof body.queue.heartbeatAt === "string" ? body.queue.heartbeatAt : null,
                  fieldFallbacks: Array.isArray(body.queue.fieldFallbacks)
                    ? body.queue.fieldFallbacks
                    : [],
                  createdAt:
                    typeof body.queue.createdAt === "string" ? body.queue.createdAt : null,
                  updatedAt:
                    typeof body.queue.updatedAt === "string" ? body.queue.updatedAt : null,
                }
              : null,
          };
          // Worker heartbeats and row timestamps do not change what the
          // applicant sees. Real progress, queue changes and result artifacts
          // reset the delay, including a QR/result that arrives later.
          const fingerprint = JSON.stringify({
            ...nextSnapshot,
            updatedAt: undefined,
            queue: nextSnapshot.queue
              ? {
                  ...nextSnapshot.queue,
                  heartbeatAt: undefined,
                  createdAt: undefined,
                  updatedAt: undefined,
                }
              : null,
          });
          stablePollCount = fingerprint === lastSnapshotFingerprint
            ? Math.min(stablePollCount + 1, 3)
            : 0;
          lastSnapshotFingerprint = fingerprint;
          setSnapshot(nextSnapshot);
          if (
            nextSnapshot.result &&
            !isActiveSnapshot(nextSnapshot) &&
            !hasSuccessfulFormSubmission({
              country,
              visaType,
              submissionResultStatus: status,
              submissionResult: result,
            }) &&
            hasSuccessfulFormSubmission({
              country: nextSnapshot.country ?? country,
              visaType: nextSnapshot.visaType ?? visaType,
              submissionResultStatus: nextSnapshot.applicationStatus,
              submissionResult: nextSnapshot.result,
            })
          ) {
            onSubmissionResult?.({
              status: nextSnapshot.applicationStatus,
              result: nextSnapshot.result,
            });
          }
        }
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
        consecutiveFailures += 1;
        if (consecutiveFailures >= 2) {
          setSnapshot((current) =>
            current
              ? {
                  ...current,
                  message: isZh
                    ? "网络连接暂时中断，正在自动重连；申请任务不会重复提交。"
                    : "The connection was interrupted. Reconnecting automatically without resubmitting the application.",
                }
              : current,
          );
        }
      } finally {
        pollInFlight = false;
        if (visibilityRefreshPending && document.visibilityState === "visible") {
          visibilityRefreshPending = false;
          void poll();
        } else {
          scheduleNextPoll();
        }
      }
    };

    const refreshWhenVisible = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      visibilityRefreshPending = false;
      if (document.visibilityState !== "visible") return;
      stablePollCount = 0;
      lastSnapshotFingerprint = null;
      if (pollInFlight) {
        visibilityRefreshPending = true;
      } else {
        void poll();
      }
    };

    void poll();
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      cancelled = true;
      controller.abort();
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [
    actionWithResult,
    activeRetryQueueId,
    awaitingRetryQueue,
    applicationId,
    completedWithResult,
    failed,
    country,
    isZh,
    localRetryActive,
    onSubmissionResult,
    resubmitting,
    visaType,
    result,
    snapshotHasQueue,
    status,
    submissionStarting,
  ]);

  const ukStoredResult = useMemo(() => {
    // A UK retry owns the display until its replacement queue/result arrives;
    // otherwise the previous durable result would be rendered again as soon
    // as the parent save callback finishes.
    if (localRetryActive) {
      return isUkPrefillSubmissionResult(snapshot?.result) ? snapshot.result : null;
    }
    if (isUkPrefillSubmissionResult(result)) return result;
    if (isUkPrefillSubmissionResult(snapshot?.result)) return snapshot.result;
    if (isUkPrefillSubmissionResult(effectiveResult)) return effectiveResult;
    return null;
  }, [effectiveResult, localRetryActive, result, snapshot?.result]);

  /* Handed to a consultant: there is no automation run to show progress for,
     whatever the stored status says, until staff record the outcome. */
  const manualHandoff = [result, snapshot?.result, effectiveResult].find(isManualHandoffResult) ?? null;
  if (manualHandoff && !submissionStarting && !resubmitting) {
    return (
      <div className="space-y-4">
        <ManualHandoffResultCard result={manualHandoff} />
        {/* Once staff record an outcome: the government reference, the signed
            result file (visa, eTA, refusal letter) and the timeline. */}
        {manualHandoff.status !== "handed_to_team" ? <PostSubmissionInfoPanel applicationId={applicationId} /> : null}
      </div>
    );
  }

  if (submissionStarting) {
    return (
      <div className="space-y-4">
        <WaitingCard
          status="queued"
          stage="preparing"
          serverProgress={fallbackProgressForStatus("queued", country, visaType)}
          message={isZh ? "自动提交任务正在启动。" : "The automated submission is starting."}
          applicationId={applicationId}
          persistenceKey={submissionProgressPersistenceKey(null)}
          progressCycleKey={activeProgressCycleKey}
          resetProgressOnMount={Boolean(activeProgressCycleKey)}
          country={country}
          visaType={visaType}
        />
      </div>
    );
  }

  if (resubmitting) {
    const isTaiwanResubmitting = isTaiwanEntryPermitApplication(snapshot?.country ?? country, snapshot?.visaType ?? visaType);
    const isUkResubmitting = isUkStandardVisitorApplication(snapshot?.country ?? country, snapshot?.visaType ?? visaType);
    return (
      <div className="space-y-4">
        <WaitingCard
          status="queued"
          stage="preparing"
          serverProgress={fallbackProgressForStatus("queued", country, visaType)}
          message={isTaiwanResubmitting
            ? isZh
              ? "正在排队台湾官网正式提交任务；只有官方回执验证通过后才会显示成功。"
              : "Queueing the formal Taiwan submission; success is shown only after official receipt verification."
            : isUkResubmitting
              ? isZh
                ? "正在继续英国签证申请，系统会在官网需要处理时提示你。"
                : "Continuing the UK visa application; this page will show you if the official site needs action."
              : isZh ? "自动提交任务正在启动。" : "The automated submission is starting."}
          applicationId={applicationId}
          persistenceKey={submissionProgressPersistenceKey(
            activeRetryQueueId ?? snapshot?.queue?.id ?? null,
          )}
          progressCycleKey={activeProgressCycleKey}
          resetProgressOnMount={Boolean(activeProgressCycleKey)}
          country={country}
          visaType={visaType}
        />
      </div>
    );
  }

  const vietnamNeedsAttentionResult =
    isVietnamNeedsAttentionResult(effectiveResult)
      ? effectiveResult
      : isVietnamEVisaApplication(country, visaType) &&
          isVietnamNeedsAttentionError(retryError ?? effectiveError)
        ? ({
            country: "VN",
            status: "needs_manual_verification",
            mode: "live_assisted",
            provider: "vietnam_evisa_live",
            portalUrl: "https://evisa.gov.vn/e-visa/foreigners",
            checkpoint: "official_portal_needs_attention",
            manualAction: {
              type: "needs_manual_verification",
              status: "open",
              instructions:
                retryError ??
                effectiveError ??
                "The official Vietnam e-Visa portal needs further review. VIZA will update this application after the status is confirmed.",
            },
          } as const)
        : null;

  const ukActionRequired =
    isUkSubmission &&
    (normalizeStatus(status) === "action_required" ||
      normalizeStatus(snapshot?.applicationStatus ?? null) === "action_required" ||
      normalizeStatus(effectiveApplicationStatus) === "action_required" ||
      effectiveStatus === "needs_user_action");

  const ukMisrouteError = isUkMisroutedDryRunError(retryError ?? effectiveError);
  const ukPrefillStillRunning =
    !ukStoredResult &&
    snapshotIsActive &&
    (snapshot?.status === "running" || snapshot?.status === "queued");

  if (isUkSubmission && applicationId && ukStoredResult && (ukActionRequired || !ukPrefillStillRunning)) {
    return (
      <div className="space-y-4">
        {ukMisrouteError && (
          <Card className="rounded-xl border-brand-200 bg-brand-50">
            <CardHeader>
              <CardTitle className="flex items-center gap-3 text-brand-900">
                <ShieldCheck className="h-5 w-5 text-brand-500" />
                {isZh ? "英国签证申请需要继续处理" : "Your UK visa application needs to continue"}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm leading-relaxed text-brand-900">
              <p>
                {isZh
                  ? "请使用下方入口继续申请；如果官网需要你确认，页面会显示下一步。"
                  : "Continue with the application below. If the official site needs your confirmation, this page will show the next step."}
              </p>
              {ukStoredResult.prefillProgress?.totalPages ? (
                <p className="text-brand-800">
                  {isZh
                    ? `gov.uk 上约 ${ukStoredResult.prefillProgress.pagesFilled ?? 0}/${ukStoredResult.prefillProgress.totalPages} 页已保存。`
                    : `About ${ukStoredResult.prefillProgress.pagesFilled ?? 0}/${ukStoredResult.prefillProgress.totalPages} pages are saved on gov.uk.`}
                </p>
              ) : null}
            </CardContent>
          </Card>
        )}
        <UkResultCard
          applicationId={applicationId}
          result={ukStoredResult as UkSubmissionResult}
          applicationCountry={country}
          applicationVisaType={visaType}
          onContinue={() => handleRetry("live_assisted")}
        />
      </div>
    );
  }

  if (
    vietnamNeedsAttentionResult &&
    (snapshotIsActive || failed || stalled || actionWithResult || completedWithResult)
  ) {
    return (
      <div className="space-y-4">
        {renderSubmissionResultCard(
          applicationId,
          country,
          visaType,
          vietnamNeedsAttentionResult,
          snapshot?.queue?.id ?? null,
          isZh,
          onResubmit,
        )}
      </div>
    );
  }

  if (failed && isUkSubmission && ukMisrouteError && !ukStoredResult) {
    return (
      <div className="space-y-4">
        <Card className="rounded-xl border-brand-200 bg-brand-50">
          <CardHeader>
            <CardTitle className="flex items-center gap-3 text-brand-900">
              <ShieldCheck className="h-5 w-5 text-brand-500" />
              {isZh ? "英国签证申请需要继续处理" : "Your UK visa application needs to continue"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm leading-relaxed text-brand-900">
            <p>
              {isZh
                ? "请使用下方按钮继续申请，系统会先保存最新答案；如果官网需要你确认，页面会显示下一步。"
                : "Use the button below to save the latest answers and continue. If the official site needs your confirmation, this page will show the next step."}
            </p>
          </CardContent>
        </Card>
        <UkResubmitPanel
          isZh={isZh}
          busy={resubmitting}
          disabled={!applicationId}
          error={retryError}
          onSubmitAgain={() => {
            void handleRetry("live_assisted").catch(() => undefined);
          }}
        />
      </div>
    );
  }

  if (
    isTaiwanSubmission &&
    (failed || actionWithResult || completedWithResult)
  ) {
    // Queued, running and stalled Taiwan runs use the shared progress card below.
    return (
      <div className="space-y-4">
        <TwResultCard
          applicationId={applicationId ?? undefined}
          retryBusy={resubmitting}
          retryError={retryError}
          retryCompleteness={retryCompleteness}
          onRetry={(mode, consent) => handleRetry(mode, consent)}
          result={buildTwResultFromStatus({
            result: effectiveResult,
            snapshot,
            status: failed ? "failed" : effectiveStatus,
            error: retryError ?? effectiveError,
          })}
        />
      </div>
    );
  }

  if (failed) {
    return (
      <div className="space-y-4">
        <FailureCard
          applicationId={applicationId ?? undefined}
          errorMessage={
            retryError ??
            (vietnamPrearrivalMissingQrTerminal
              ? isZh
                ? "官网任务已经结束，但 VIZA 没有获取并保存可下载的官方二维码，因此本次提交不视为成功。请重新提交，系统只会在二维码成功保存后显示提交成功。"
                : "The official task ended without a downloadable QR code being captured and stored by VIZA, so this submission is not considered successful. Retry the submission; success will only be shown after the QR code is stored."
              : effectiveError)
          }
          retryModes={retryModes}
          onRetry={handleRetry}
          showFranceAccount={isFranceSubmission(country, visaType)}
        />
      </div>
    );
  }

  if (
    actionWithResult &&
    isRecord(effectiveResult) &&
    effectiveResult.country === "VN" &&
    typeof effectiveResult.registrationCode !== "string"
  ) {
    return (
      <div className="space-y-4">
        <FailureCard
          applicationId={applicationId ?? undefined}
          errorMessage={
            retryError ??
            effectiveError ??
            (typeof effectiveResult.manualAction === "object" &&
            effectiveResult.manualAction !== null &&
            "instructions" in effectiveResult.manualAction &&
            typeof effectiveResult.manualAction.instructions === "string"
              ? effectiveResult.manualAction.instructions
              : snapshot?.message ?? undefined)
          }
          retryModes={retryModes}
          onRetry={handleRetry}
        />
      </div>
    );
  }

  if (actionWithResult || completedWithResult) {
    // Once France-Visas has issued a reference the application exists there;
    // offering a resubmit would file a duplicate official application.
    const franceReferenceIssued =
      typeof (effectiveResult as { applicationReference?: unknown } | null)?.applicationReference === "string"
      && Boolean((effectiveResult as { applicationReference: string }).applicationReference.trim());
    return (
      <div className="space-y-4">
        {isFranceSubmissionCurrent && !franceReferenceIssued && (
          <FranceResubmitPanel
            isZh={isZh}
            busy={resubmitting}
            disabled={!applicationId}
            error={retryError}
            onSubmitAgain={() => {
              void handleRetry("live_assisted").catch(() => undefined);
            }}
          />
        )}
        {renderSubmissionResultCard(
          applicationId,
          country,
          visaType,
          effectiveResult,
          snapshot?.queue?.id ?? null,
          isZh,
          onResubmit,
        )}
      </div>
    );
  }

  // No resubmit while a run is queued or in flight (same as DS-160): a second
  // France-Visas run would file a duplicate official application. Failed runs
  // offer the retry through FailureCard above.
  return (
    <div className="space-y-4">
      <WaitingCard
        // A run without recent heartbeats has not failed: it keeps the
        // progress card (with a "no recent update" line) until the worker
        // returns a result or a failure.
        status={vietnamPrearrivalAwaitingQr ? "running" : stalled ? "stalled" : effectiveStatus}
        stage={vietnamPrearrivalAwaitingQr ? "confirming_result" : effectiveStage}
        serverProgress={vietnamPrearrivalAwaitingQr ? 99 : effectiveProgress}
        message={
          vietnamPrearrivalAwaitingQr
            ? isZh
              ? "官网已接收申报。系统每 3 秒自动检查一次；二维码生成后，本页面会立即显示提交成功和下载按钮。"
              : "The official portal received the declaration. VIZA checks every 3 seconds and will show success and the QR download as soon as it is available."
            : effectiveMessage
        }
        error={effectiveError}
        applicationId={applicationId}
        persistenceKey={effectiveProgressPersistenceKey}
        progressCycleKey={effectiveProgressCycleKey}
        resetProgressOnMount={Boolean(activeProgressCycleKey)}
        country={country}
        visaType={visaType}
        queueStage={
          snapshot?.queue && snapshot.queue.id === effectiveQueueId ? snapshot.queue.currentStage ?? null : null
        }
        startedAt={
          snapshot?.queue && snapshot.queue.id === effectiveQueueId ? snapshot.queue.createdAt ?? null : null
        }
        staleAction={
          stalled && retryModes[0]
            ? {
                label: retryModes[0].label,
                busy: resubmitting,
                onClick: () => {
                  void handleRetry(retryModes[0].mode).catch(() => undefined);
                },
              }
            : null
        }
      />
    </div>
  );
}

function isManualHandoffResult(value: unknown): value is ManualHandoffSubmissionResult {
  return Boolean(
    value &&
    typeof value === "object" &&
    (value as { country?: unknown }).country === "MANUAL" &&
    typeof (value as { status?: unknown }).status === "string",
  );
}

function isFranceSubmission(country: string | null, visaType: string | null): boolean {
  return (
    country?.toUpperCase() === "FR" ||
    country?.toLowerCase() === "france" ||
    visaType === "EU_SCHENGEN_C_SHORT_STAY"
  );
}

function renderSubmissionResultCard(
  applicationId: string | null,
  country: string | null,
  visaType: string | null,
  result: SubmissionResult | null,
  jobId: string | null = null,
  isZh = false,
  onResubmit?: SubmissionStatusStepProps["onResubmit"],
) {
  if (!result) {
    const persistenceKey = submissionProgressPersistenceKey(jobId);
    return (
      <WaitingCard
        status="running"
        applicationId={applicationId}
        persistenceKey={persistenceKey}
        progressCycleKey={jobId}
        country={country}
        visaType={visaType}
      />
    );
  }

  // Official applicant handoff: the applicant submits and pays on the
  // official site themselves (migration 0209).
  if (isOfficialHandoffResult(result)) {
    return <OfficialHandoffResultCard applicationId={applicationId} result={result} />;
  }

  if (
    result.country === "GENERIC" &&
    isMalaysiaMdacApplication(country, visaType)
  ) {
    return (
      <ArrivalCardPreparedResultCard
        applicationId={applicationId}
        country="malaysia"
        visaType={visaType}
        result={result}
      />
    );
  }

  if (
    result.country === "GENERIC" &&
    isThailandTdacApplication(country, visaType)
  ) {
    return (
      <ArrivalCardPreparedResultCard
        applicationId={applicationId}
        country="thailand"
        visaType={visaType}
        result={result}
      />
    );
  }

  switch (result.country) {
    case "MANUAL":
      return <ManualHandoffResultCard result={result} />;
    case "US":
      return <UsResultCard applicationId={applicationId ?? undefined} result={result} />;
    case "FR":
      return applicationId ? (
        <FrResultCard applicationId={applicationId} result={result} />
      ) : null;
    case "UK":
      return applicationId ? (
        <UkResultCard
          applicationId={applicationId}
          result={result}
          applicationCountry={country}
          applicationVisaType={visaType}
        />
      ) : null;
    case "VN":
      if (isDigitalArrivalCardResult(result)) {
        return <DigitalArrivalCardResultCard result={result} />;
      }
      return <VnResultCard applicationId={applicationId} result={result} jobId={jobId} />;
    case "PH":
      return isDigitalArrivalCardResult(result) ? (
        <DigitalArrivalCardResultCard result={result} />
      ) : (
        <FailureCard errorMessage="The stored Philippines eTravel result is invalid." />
      );
    case "SG":
      return <SgArrivalCardResultCard result={result} />;
    case "AU":
      return applicationId ? (
        <AuResultCard applicationId={applicationId} result={result} />
      ) : null;
    case "JP":
      if (isAutomatedOnlineResult(result)) {
        return <AutomatedOnlineResultCard result={result} />;
      }
      return applicationId ? (
        <JpResultCard applicationId={applicationId} result={result} />
      ) : null;
    case "TW":
      return <TwResultCard applicationId={applicationId ?? undefined} result={result} />;
    case "KR":
      if (isDigitalArrivalCardResult(result)) {
        return <DigitalArrivalCardResultCard result={result} />;
      }
      return applicationId ? (
        <KrResultCard applicationId={applicationId} result={result} />
      ) : null;
    case "KE":
      return isAutomatedOnlineResult(result) ? (
        <AutomatedOnlineResultCard result={result} />
      ) : (
        <FailureCard errorMessage={isZh ? "保存的肯尼亚电子旅行授权结果无效。" : "The stored Kenya eTA result is invalid."} />
      );
    case "GENERIC":
      return (
        <GenericResultCard
          applicationId={applicationId}
          applicationCountry={country}
          applicationVisaType={visaType}
          jobId={jobId}
          result={result}
          onResubmit={onResubmit}
        />
      );
    // POR-006: standard e-Visa launch countries share one generic card.
    case "ID":
    case "EG":
    case "SA":
    case "MY":
    case "TH":
      if (isDigitalArrivalCardResult(result)) {
        return <DigitalArrivalCardResultCard result={result} />;
      }
      return isGenericEvisaResult(result) ? (
        <GenericEvisaResultCard
          applicationId={applicationId}
          applicationCountry={country}
          applicationVisaType={visaType}
          result={result}
        />
      ) : (
        <WaitingCard
          status="running"
          applicationId={applicationId}
          persistenceKey={submissionProgressPersistenceKey(jobId)}
          progressCycleKey={jobId}
          country={country}
          visaType={visaType}
        />
      );
    case "AE":
    case "CA":
    case "TR":
    case "IT":
    case "IN":
      return isGenericEvisaResult(result) ? (
        <GenericEvisaResultCard
          applicationId={applicationId}
          applicationCountry={country}
          applicationVisaType={visaType}
          result={result}
        />
      ) : (
        <WaitingCard
          status="running"
          applicationId={applicationId}
          persistenceKey={submissionProgressPersistenceKey(jobId)}
          progressCycleKey={jobId}
          country={country}
          visaType={visaType}
        />
      );
    default:
      return (
        <WaitingCard
          status="running"
          applicationId={applicationId}
          persistenceKey={submissionProgressPersistenceKey(jobId)}
          progressCycleKey={jobId}
          country={country}
          visaType={visaType}
        />
      );
  }
}
