"use client";

import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { Warning as AlertTriangle, ArrowSquareOut as ExternalLink, Eye, EyeSlash as EyeOff, Info, ArrowClockwise as RotateCw } from "@phosphor-icons/react";
import { Alert, AlertDescription, AlertIcon, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { BrandActionButton } from "@/components/client/brand-action-button";
import { ClientErrorAlert } from "@/components/client/client-error-alert";
import { RestartApplicationBlock, franceRestartCopy } from "./RestartApplicationBlock";
import { isChineseLocale } from "@/lib/i18n/locale";
import { getDs160PhotoSubmissionErrorMessage } from "@/lib/ds160-photo-contract";
import type { SubmissionMode } from "@/lib/submission-queue";
import { translateOfficialImagePortalError } from "@/lib/document-image-validation";
import { isApplicantCancelledMessage } from "@/lib/official-cancel-message";
import { cn } from "@/lib/utils";

interface FailureCardProps {
  applicationId?: string;
  errorMessage?: string;
  retryModes?: Array<{ mode: SubmissionMode; label: string }>;
  onRetry?: (mode: SubmissionMode) => Promise<void> | void;
  showFranceAccount?: boolean;
}

type FvOfficialAccount = {
  email: string | null;
  password: string | null;
  portalUrl: string;
  updatedAt: string | null;
};

const VALIDATION_LABELS: Record<string, string> = {
  "profile.address": "居住地址 / Home address",
  "trip.purpose": "旅行目的 / Purpose of travel",
  "trip.accommodationName": "住宿名称 / Accommodation name",
  "answers.phone_number": "电话号码 / Phone number",
  "answers.home_address_line_1": "居住地址 / Home address",
  "answers.employment_status": "就业状况 / Employment status",
  "answers.uk_arrival_date": "抵英日期 / UK arrival date",
  "answers.uk_departure_date": "离英日期 / UK departure date",
  "answers.uk_accommodation_name": "英国住宿名称 / UK accommodation name",
  "answers.uk_accommodation_plan": "英国住宿安排 / UK accommodation details",
  "answers.given_name": "名字 / Given names",
  "answers.re_enter_email_address": "确认电子邮箱地址 / Re-enter email",
  "answers.religion": "宗教信仰 / Religion",
  "answers.has_multiple_nationalities": "是否拥有其他国籍 / Other nationalities",
  "answers.has_violated_vietnam_laws": "是否曾违反越南法律 / Vietnam law declaration",
  "answers.visa_type_requested": "申请签证类型 / Visa type requested",
  "answers.visa_valid_from": "签证生效日期 / Valid from",
  "answers.visa_valid_to": "签证有效期至 / Valid to",
  "answers.passport_type": "护照类型 / Passport type",
  "answers.permanent_residential_address": "永久居住地址 / Permanent address",
  "answers.contact_address": "联系地址 / Contact address",
  "answers.telephone_number": "联系电话 / Telephone number",
  "answers.emergency_contact_full_name": "紧急联系人姓名 / Emergency contact name",
  "answers.emergency_contact_current_address": "紧急联系人地址 / Emergency contact address",
  "answers.emergency_contact_telephone": "紧急联系人电话 / Emergency contact phone",
  "answers.emergency_contact_relationship": "紧急联系人关系 / Emergency contact relationship",
  "answers.purpose_of_entry": "入境目的 / Purpose of entry",
  "answers.intended_date_of_entry": "计划入境日期 / Intended entry date",
  "answers.intended_length_of_stay": "预计停留时间 / Length of stay",
  "answers.intended_length_of_stay_value": "预计停留时间 / Length of stay",
  "answers.accommodation_name": "住宿名称 / Accommodation name",
  "answers.residential_address_in_vietnam": "越南住宿地址 / Address in Viet Nam",
  "answers.intended_province_city": "拟停留省/市 / Province or city",
  "answers.intended_ward_commune": "拟停留坊/社 / Ward or commune",
  "answers.intended_border_gate_of_entry": "预计入境口岸 / Entry border gate",
  "answers.intended_border_gate_of_exit": "预计出境口岸 / Exit border gate",
  "answers.declaration_temporary_residence": "临时居住申报承诺 / Temporary residence declaration",
  "answers.visited_vietnam_in_last_year": "过去一年是否到访越南 / Previous Viet Nam visit",
  "answers.has_relatives_in_vietnam": "是否有亲属在越南 / Relatives in Viet Nam",
  "answers.relative_date_of_birth": "在越亲属出生日期 / Relative date of birth",
  "answers.relative_nationality": "在越亲属国籍 / Relative nationality",
  "answers.relative_relationship": "与在越亲属关系 / Relative relationship",
  "answers.final_declaration": "最终声明确认 / Final declaration",
};

function localizedValidationLabel(field: string, isZh: boolean): string {
  const label = VALIDATION_LABELS[field];
  if (!label) return isZh ? "必填信息尚未完整" : field;
  const [zh, en] = label.split(" / ", 2);
  return isZh ? zh ?? label : en ?? label;
}

function parseValidationError(
  errorMessage: string | undefined,
  isZh: boolean,
): { title: string; fields: string[] } | null {
  if (!errorMessage) return null;
  const marker = errorMessage.match(/^(Dry-run validation failed|Live-assisted validation failed):\s*(?:missing\s*)?/i);
  if (!marker) return null;
  const rawFields = errorMessage
    .slice(marker[0].length)
    .replace(/。.*$/u, "")
    .replace(/请先.*$/u, "")
    .replace(/\.\s*$/u, "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (rawFields.length === 0) return null;
  return {
    title: marker[1]?.toLowerCase().startsWith("live")
      ? isZh
        ? "启动官网自动填写前，还需要补充以下信息。"
        : "Live assisted needs more information before it can start."
      : isZh
        ? "云端演练发现以下必填信息尚未完整。"
        : "Dry-run validation found missing information.",
    fields: rawFields.map((field) => localizedValidationLabel(field, isZh)),
  };
}

function localizedFailureMessage(errorMessage: string, isZh: boolean): string {
  const photoPreflightMessage = getDs160PhotoSubmissionErrorMessage(errorMessage, isZh);
  if (photoPreflightMessage) return photoPreflightMessage;
  if (!isZh) return errorMessage;
  // These exact messages have already been localized and stripped of runtime
  // diagnostics by SubmissionStatusStep. Do not replace them with a generic
  // failure, and do not pass through arbitrary strings with a matching prefix.
  const safeRuntimeMessages = [
    "云端浏览器启动失败，VIZA 已停止本次执行以保护申请数据。请重试；如果问题持续出现，请联系支持。",
    "与官网页面的连接中断，VIZA 已暂停本次执行以保护申请数据。请稍后重试；如果问题持续出现，请联系支持。",
    "官网填写步骤超时，VIZA 已暂停本次执行以保护申请数据。请稍后重试；如果问题持续出现，请联系支持。",
    "VIZA 数据服务暂时不可用，申请结果尚未确认。请稍后查看状态。",
    "官网照片上传服务未能完成处理，申请尚未提交。此错误不代表照片不合格，请稍后重试。",
  ];
  if (safeRuntimeMessages.includes(errorMessage)) return errorMessage;
  const normalized = errorMessage.toLowerCase();
  if (
    normalized.includes("requires an uploaded applicant photo") ||
    normalized.includes("applicant photo before ceac submission")
  ) {
    return "提交 DS-160 前必须上传符合要求的申请人照片。";
  }
  if (normalized.includes("requested visa type does not match")) {
    return "所选签证类型与当前申请的签证类型不一致。";
  }
  if (normalized.includes("worker did not pick it up")) {
    return "云端任务未被及时领取，请重新提交。";
  }
  if (/portal could not be reached by the runner/i.test(errorMessage)) {
    return "云端浏览器暂时无法打开官网，申请尚未提交。请稍后重新提交。";
  }
  const summaryMismatch = errorMessage.match(/summary does not match the applicant answers:\s*(.+?)\.?\s*$/i);
  if (summaryMismatch) {
    return `官网核对页上的以下答案与你填写的不一致：${summaryMismatch[1]}。VIZA 已在最终提交前停止，申请尚未提交。请检查这一项后重新提交。`;
  }
  if (/answers\.occupation\(english_text\)/i.test(errorMessage)) {
    return "官网的职业一栏只接受英文。请把职业改成英文（例如 Software Engineer）后重新提交。申请尚未提交。";
  }
  const officialValidation = errorMessage.match(/official \S+ form validation failed before ([a-z-]+)/i);
  if (officialValidation) {
    const page = OFFICIAL_FORM_PAGE_LABELS_ZH[officialValidation[1].toLowerCase().split("-")[0]] ?? "表单";
    return `官网认为“${page}”页上有一项格式不正确，VIZA 已停止，申请尚未提交。请检查这一页的答案（只能使用英文字母和数字）后重新提交。`;
  }
  return "云端任务未能完成，错误详情已记录。请重新提交；如果仍然失败，请联系支持人员。";
}

/** Official form pages named in worker validation errors ("before personal-continue"). */
const OFFICIAL_FORM_PAGE_LABELS_ZH: Record<string, string> = {
  personal: "旅客信息",
  trip: "抵达和离境信息",
  accommodation: "住宿信息",
  health: "健康申报",
};

function isWorkerPickupError(errorMessage?: string): boolean {
  const normalized = (errorMessage ?? "").toLowerCase();
  return normalized.includes("worker did not pick up") ||
    normalized.includes("worker heartbeat stopped") ||
    normalized.includes("submission job stalled");
}

function isVnPrearrivalVisaNumberError(errorMessage?: string): boolean {
  const normalized = (errorMessage ?? "").toLowerCase();
  const isPreciseError =
    normalized.includes("vn_prearrival_invalid_evisa_number") ||
    normalized.includes("rejected the e-visa number") ||
    normalized.includes("9-digit numeric value from the “số / no.” line");
  const isLegacyTransitionCascade =
    normalized.includes("trip_information_form_not_ready") &&
    normalized.includes("mode_of_travel") &&
    normalized.includes("flight_number") &&
    normalized.includes("accommodation_address");

  return isPreciseError || isLegacyTransitionCascade;
}

function getVnPrearrivalOtpErrorKind(
  errorMessage?: string,
): "consent_required" | "delivery_timeout" | "rejected" | "timeout" | null {
  const normalized = (errorMessage ?? "").toLowerCase();
  if (
    normalized.includes("vn_prearrival_email_forwarding_consent_required") ||
    normalized.includes("official email forwarding authorization is required")
  ) {
    return "consent_required";
  }
  if (
    normalized.includes("vn_prearrival_otp_delivery_timeout") ||
    normalized.includes("vn_prearrival_otp_inbox_unroutable") ||
    normalized.includes("managed inbox domain") ||
    normalized.includes("verification email was not delivered") ||
    normalized.includes("inbox.waitformessage timeout")
  ) {
    return "delivery_timeout";
  }
  if (
    normalized.includes("vn_prearrival_otp_rejected") ||
    normalized.includes("rejected the email verification code")
  ) {
    return "rejected";
  }
  if (
    normalized.includes("vn_prearrival_otp_confirmation_timeout") ||
    normalized.includes("email verification dialog remained open") ||
    normalized.includes("did not finish email verification")
  ) {
    return "timeout";
  }
  return null;
}

function FormattedFailureText({ message }: { message: string }) {
  const lines = message
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length <= 1) return <p>{message}</p>;

  return (
    <div className="space-y-2">
      <p className="font-medium">{lines[0]}</p>
      <ul className="list-disc space-y-1 pl-5">
        {lines.slice(1).map((line) => (
          <li key={line}>{line.replace(/^-\s*/u, "")}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * FailureCard — renders when applications.submission_result_status === 'failed'.
 * Surfaces the error and offers a retry that requeues the application.
 */
export function FailureCard({
  applicationId,
  errorMessage,
  retryModes,
  onRetry,
  showFranceAccount = false,
}: FailureCardProps) {
  const isZh = isChineseLocale(useLocale());
  const [retryingMode, setRetryingMode] = useState<SubmissionMode | null>(null);
  const [officialAccount, setOfficialAccount] = useState<FvOfficialAccount | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [retryFailure, setRetryFailure] = useState<string | null>(null);
  const validationError = parseValidationError(errorMessage, isZh);
  const displayErrorMessage = errorMessage
    ? localizedFailureMessage(errorMessage, isZh)
    : null;
  const workerPickupError = isWorkerPickupError(errorMessage);
  const vnPrearrivalVisaNumberError = isVnPrearrivalVisaNumberError(errorMessage);
  const vnPrearrivalOtpErrorKind = getVnPrearrivalOtpErrorKind(errorMessage);
  const officialImageError = translateOfficialImagePortalError(errorMessage, isZh ? "zh" : "en");
  // The applicant cancelled the run themselves: not an error, so no red
  // chrome, no error box, and nothing was submitted on the official site.
  const cancelledByApplicant = isApplicantCancelledMessage(errorMessage);
  const modes = retryModes && retryModes.length > 0
    ? retryModes
    : [{ mode: "dry_run" as const, label: "Retry submission" }];

  useEffect(() => {
    if (!applicationId || !showFranceAccount) return;
    let cancelled = false;

    const loadAccount = async () => {
      try {
        const response = await fetch(`/api/applications/${applicationId}/france-visas-account`, {
          cache: "no-store",
        });
        const payload = (await response.json().catch(() => null)) as {
          account?: FvOfficialAccount | null;
        } | null;
        if (!cancelled && response.ok) {
          setOfficialAccount(payload?.account ?? null);
        }
      } catch {
        if (!cancelled) {
          setOfficialAccount(null);
        }
      }
    };

    void loadAccount();
    return () => {
      cancelled = true;
    };
  }, [applicationId, showFranceAccount]);

  const handleRetry = async (mode: SubmissionMode) => {
    if (!onRetry || retryingMode !== null) return;
    setRetryFailure(null);
    setRetryingMode(mode);
    try {
      await onRetry(mode);
    } catch (error) {
      setRetryFailure(
        error instanceof Error
          ? error.message
          : isZh
            ? "提交任务启动失败，请稍后重试。"
            : "The submission job could not be started. Please try again.",
      );
    } finally {
      setRetryingMode(null);
    }
  };

  return (
    <Card className={cn("rounded-xl", cancelledByApplicant ? "border-border" : "border-destructive/40")}>
      <CardHeader>
        <CardTitle className="flex items-center gap-3 text-foreground">
          {cancelledByApplicant
            ? <Info className="h-5 w-5 text-muted-foreground" />
            : <AlertTriangle className="h-5 w-5 text-destructive" />}
          {cancelledByApplicant
            ? (isZh ? "你已取消本次提交" : "You cancelled this submission")
            : vnPrearrivalVisaNumberError
            ? (isZh ? "电子签证号码错误" : "Invalid E-Visa number")
            : vnPrearrivalOtpErrorKind === "consent_required"
            ? (isZh ? "请先授权官方邮件转发" : "Authorize official email forwarding")
            : vnPrearrivalOtpErrorKind
            ? (isZh ? "邮箱验证码未完成" : "Email verification was not completed")
            : workerPickupError
            ? (isZh ? "云端任务没有完成" : "Cloud submission did not complete")
            : (isZh ? "提交没有完成" : "We couldn't complete your submission")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm leading-relaxed text-muted-foreground">
          {cancelledByApplicant
            ? (isZh
                ? "官网上没有提交任何内容。你的资料已保存，可以随时重新提交。"
                : "Nothing was submitted on the official site. Your answers are saved, and you can submit again at any time.")
            : vnPrearrivalVisaNumberError
            ? (isZh
                ? "官网拒绝了当前电子签证号码。请返回“旅客信息”，填写电子签证文件顶部“Số / No.”后的 9 位纯数字；不要填写申请代码、登记码，也不要添加“/EV”。"
                : "The official portal rejected the current E-Visa number. Return to Passenger Information and enter the 9-digit numeric value shown after “Số / No.”; do not enter the application or registration code, and do not add “/EV”.")
            : vnPrearrivalOtpErrorKind === "consent_required"
            ? (isZh
                ? "越南官网会先向 VIZA 的内部申请邮箱发送验证码，再把成功确认邮件、二维码、PDF 和附件原样转发到你的真实邮箱。请先完成一次官方邮件转发授权；你的真实邮箱不会显示在官网自动化流程中。"
                : "Vietnam sends the verification code to VIZA's internal application inbox. The official success email, QR code, PDF, and attachments are then forwarded unchanged to your real email. Authorize official email forwarding before submission.")
            : vnPrearrivalOtpErrorKind === "rejected"
            ? (isZh
                ? "官网明确拒绝了本次邮箱验证码，验证码可能已过期或不正确。你的答案已保存；重新提交后，系统会请求并使用一封新的验证码邮件。"
                : "The official portal rejected this email verification code because it was invalid or expired. Your answers are saved; retrying will request and consume a new code.")
            : vnPrearrivalOtpErrorKind === "delivery_timeout"
            ? (isZh
                ? "官网已请求邮箱验证码，但验证码邮件没有送达 VIZA 的托管收件箱。你的答案已保存；请先恢复官方邮件收件路由并完成“官方邮件转发授权”，然后再重新提交。成功确认邮件、二维码和附件会继续转发到你的真实邮箱。"
                : "The official portal requested an email verification code, but the message did not reach VIZA's managed inbox. Your answers are saved. Restore the official-email route and accept Official Email Forwarding before retrying; confirmation mail, QR codes, and attachments will still be forwarded to your real email.")
            : vnPrearrivalOtpErrorKind === "timeout"
            ? (isZh
                ? "官网在验证码确认后没有及时完成页面切换。你的答案已保存；系统重试时会等待官方确认完成，并避免重复使用旧验证码。"
                : "The official portal did not finish the page transition after email verification. Your answers are saved; the retry will wait for confirmation and avoid reusing an old code.")
            : workerPickupError
            ? (isZh
                ? "云端提交任务没有及时推进。你的答案已保存；请直接重新提交，VIZA 会创建新的云端任务并继续跟踪。"
                : "The cloud submission job did not advance in time. Your answers are saved; submit again to create a new cloud job and continue tracking it.")
            : (isZh
                ? "云端提交没有完成，原因见下方。你的答案已保存，可以直接重新提交。"
                : "The cloud submission did not complete; the reason is below. Your answers are saved — you can retry without re-entering anything.")}
        </p>
        {vnPrearrivalVisaNumberError ? (
          <ClientErrorAlert
            message={isZh
              ? "正确格式示例：106527303（共 9 位，只能包含数字）。修改并保存后再重新提交。"
              : "Correct format example: 106527303 (exactly 9 digits, numbers only). Save the corrected value before retrying."}
          />
        ) : vnPrearrivalOtpErrorKind ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm leading-relaxed text-amber-950">
            {vnPrearrivalOtpErrorKind === "consent_required"
              ? (isZh
                  ? "授权完成后返回本页重新提交即可，无需重新填写申请。"
                  : "After authorizing, return here and retry without re-entering the application.")
              : vnPrearrivalOtpErrorKind === "delivery_timeout"
              ? (isZh
                  ? "无需重新填写表单。可以点击下方“提交”创建新的云端任务；系统会重新检查收件路由并明确返回结果。"
                  : "You do not need to re-enter the form. Use Submit below to create a new cloud job; the system will recheck inbox routing and return a clear result.")
              : (isZh
                  ? "可以直接点击下方“提交”重试，无需重新填写表单。"
                  : "Use the Submit button below to retry; you do not need to re-enter the form.")}
          </div>
        ) : officialImageError ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm leading-relaxed text-amber-950">
            <FormattedFailureText message={officialImageError} />
          </div>
        ) : validationError ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
            <p className="font-medium">{validationError.title}</p>
            <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
              {validationError.fields.map((field) => (
                <li key={field} className="rounded-md bg-white/70 px-2 py-1 text-xs leading-relaxed text-foreground">
                  {field}
                </li>
              ))}
            </ul>
          </div>
        ) : !cancelledByApplicant && displayErrorMessage && (
          <pre className="whitespace-pre-wrap break-words rounded-md border border-input bg-muted/50 p-3 text-xs leading-relaxed text-foreground">
            {displayErrorMessage}
          </pre>
        )}
        {applicationId &&
          (vnPrearrivalOtpErrorKind === "consent_required" ||
            vnPrearrivalOtpErrorKind === "delivery_timeout") && (
          <Button asChild variant="outline" className="w-full">
            <a href={`/client/consent?applicationId=${encodeURIComponent(applicationId)}`}>
              {vnPrearrivalOtpErrorKind === "delivery_timeout"
                ? (isZh ? "检查并授权官方邮件转发" : "Check official email forwarding")
                : (isZh ? "授权官方邮件转发" : "Authorize official email forwarding")}
              <ExternalLink className="ml-2 h-4 w-4" />
            </a>
          </Button>
        )}
        {retryFailure && (
          <Alert variant="destructive">
            <AlertIcon variant="destructive" />
            <AlertTitle>{isZh ? "重试失败" : "Retry failed"}</AlertTitle>
            <AlertDescription>
              <p>{retryFailure}</p>
            </AlertDescription>
          </Alert>
        )}
        {applicationId && onRetry && (
          <div className={workerPickupError || modes.length <= 1 ? "grid gap-2" : "grid gap-2 sm:grid-cols-2"}>
            {modes.map((item) => (
              <BrandActionButton
                key={item.mode}
                type="button"
                onClick={() => {
                  void handleRetry(item.mode).catch(() => undefined);
                }}
                disabled={retryingMode !== null}
                loading={retryingMode === item.mode}
                loadingText={isZh ? "正在提交" : "Submitting"}
              >
                <RotateCw className="mr-2 h-4 w-4" />
                {item.label}
              </BrandActionButton>
            ))}
          </div>
        )}
        {officialAccount?.email && (
          <div className="rounded-lg border border-brand-200 bg-brand-50/60 p-4">
            <div className="text-sm font-semibold text-foreground">
              {isZh ? "France-Visas 官方账号" : "France-Visas official account"}
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div className="rounded-md border border-brand-100 bg-white px-3 py-2">
                <div className="text-xs text-muted-foreground">{isZh ? "账号" : "Email"}</div>
                <div className="mt-0.5 break-all font-mono text-sm text-foreground">
                  {officialAccount.email}
                </div>
              </div>
              <div className="rounded-md border border-brand-100 bg-white px-3 py-2">
                <div className="text-xs text-muted-foreground">{isZh ? "密码" : "Password"}</div>
                <div className="mt-0.5 flex items-center justify-between gap-2">
                  <span className="break-all font-mono text-sm text-foreground">
                    {showPassword ? officialAccount.password : "••••••••••••"}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowPassword((value) => !value)}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </Button>
                </div>
              </div>
            </div>
            <Button asChild variant="outline" className="mt-3 bg-white">
              <a href={officialAccount.portalUrl} target="_blank" rel="noopener noreferrer">
                {isZh ? "打开 France-Visas 官网" : "Open France-Visas"}
                <ExternalLink className="ml-2 h-4 w-4" />
              </a>
            </Button>
          </div>
        )}

        {showFranceAccount && applicationId && (
          <RestartApplicationBlock
            applicationId={applicationId}
            copy={franceRestartCopy(isZh)}
            testId="fr-restart-application"
          />
        )}
      </CardContent>
    </Card>
  );
}
