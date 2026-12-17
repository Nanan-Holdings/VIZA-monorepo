"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { BrandActionButton } from "@/components/client/brand-action-button";
import { ReviewEditButton } from "@/components/ui/review-edit-button";
import { CheckCircle as CheckCircle2, Warning as AlertTriangle } from "@phosphor-icons/react";
import type { PersonalInfoData } from "./personal-info-step";
import type { PassportData } from "./passport-step";
import type { TravelInfoData } from "./travel-info-step";
import { SubmissionDisclaimerDialog } from "./submission-disclaimer-dialog";
import { isChineseLocale } from "@/lib/i18n/locale";
import type { AiCheckFinding, AiCheckResponse } from "@/lib/application-ai-check";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";

interface ReviewStepProps {
  applicationId: string;
  data?: {
    personal?: Partial<PersonalInfoData>;
    passport?: Partial<PassportData>;
    travel?: Partial<TravelInfoData>;
  };
  onEdit?: (
    section: "personal" | "passport" | "travel" | "documents",
    fieldName: string,
  ) => void;
  onComplete: (result: { confirmed: true }) => void;
  mode?: "submit" | "continue";
  continueLabel?: string;
  showAction?: boolean;
}

interface ReviewRow {
  fieldName: string;
  label: string;
  value?: string;
}

const EMPTY_VALUE = "未填写 / Not provided";

const SEX_LABELS: Record<string, string> = {
  M: "男 / Male",
  F: "女 / Female",
};

const MARITAL_STATUS_LABELS: Record<string, string> = {
  SINGLE: "未婚 / Single",
  MARRIED: "已婚 / Married",
  DIVORCED: "离异 / Divorced",
  WIDOWED: "丧偶 / Widowed",
  SEPARATED: "分居 / Separated",
  OTHER: "其他 / Other",
};

const PASSPORT_TYPE_LABELS: Record<string, string> = {
  REGULAR: "普通护照 / Regular",
  OFFICIAL: "公务护照 / Official",
  DIPLOMATIC: "外交护照 / Diplomatic",
  OTHER: "其他 / Other",
};

const PURPOSE_LABELS: Record<string, string> = {
  "B1/B2": "旅游 / 商务 / Tourism / Business (B1/B2)",
  B1: "商务 / Business (B1)",
  F1: "学生 / Student (F1)",
  J1: "交流访问 / Exchange visitor (J1)",
  OTHER: "其他 / Other",
};

function displayValue(value?: string) {
  return value?.trim() ? value : EMPTY_VALUE;
}

function displayMappedValue(value: string | undefined, map: Record<string, string>) {
  if (!value?.trim()) return EMPTY_VALUE;
  return map[value] ?? value;
}

function displayDate(value?: string) {
  if (!value?.trim()) return EMPTY_VALUE;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return value;
  const [, year, month, day] = match;
  return `${year}年${Number(month)}月${Number(day)}日 / ${day}/${month}/${year}`;
}

function ReviewSummarySection({
  title,
  rows,
  onEdit,
}: {
  title: string;
  rows: ReviewRow[];
  onEdit?: () => void;
}) {
  return (
    <section>
      <div className="flex min-h-8 items-center justify-between gap-3">
        <h3 className="font-heading text-sm font-semibold text-brand-500">{title}</h3>
        {onEdit ? (
          <ReviewEditButton
            onClick={onEdit}
            label={`修改${title} / Edit ${title}`}
          />
        ) : null}
      </div>
      <Table className="table-fixed">
        <TableBody>
          {rows.map((row) => {
            const value = displayValue(row.value);
            const isEmpty = value === EMPTY_VALUE;

            return (
              <TableRow key={row.label} className="hover:bg-transparent">
                <th
                  scope="row"
                  className="w-[56%] px-0 py-2 text-left align-top text-sm font-medium text-muted-foreground"
                >
                  {row.label}
                </th>
                <TableCell
                  className={isEmpty
                    ? "px-0 py-2 text-right align-top text-sm font-medium text-red-600"
                    : "px-0 py-2 text-right align-top text-sm font-medium text-foreground"}
                >
                  <span className="whitespace-pre-wrap break-words">{value}</span>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </section>
  );
}


// ---------------------------------------------------------------------------
// Validation Panel — optional AI cross-check; advice only, never blocks submit
// ---------------------------------------------------------------------------

const AI_CHECK_COPY = {
  zh: {
    unavailable: "AI 检查暂时不可用，你仍然可以直接提交。",
    jump: "去修改",
    general: "整体",
  },
  en: {
    unavailable: "The AI check isn't available right now. You can still submit.",
    jump: "Edit",
    general: "General",
  },
} as const;

interface ValidationPanelProps {
  applicationId: string;
  /** Opens the submit confirmation; omit to show the check without a submit button. */
  onProceed?: () => void;
  /** Opens the form at a field the check flagged. */
  onEditField?: (fieldName: string) => void;
  /** Fields the form can open; others get no Edit link. Defaults to all. */
  canEditField?: (fieldName: string) => boolean;
  fieldLabels?: Record<string, { zh: string; en: string }>;
}

function displayValidationField(
  finding: AiCheckFinding,
  fieldLabels: ValidationPanelProps["fieldLabels"],
  side: "zh" | "en",
): string {
  if (!finding.fieldName) return AI_CHECK_COPY[side].general;
  const baseField = finding.fieldName.replace(/__\d+$/, "");
  return fieldLabels?.[finding.fieldName]?.[side]
    ?? fieldLabels?.[baseField]?.[side]
    ?? finding.label
    ?? finding.fieldName;
}

export function ValidationPanel({ applicationId, onProceed, onEditField, canEditField, fieldLabels }: ValidationPanelProps) {
  const t = useTranslations("applicationSteps");
  const locale = useLocale();
  const side = isChineseLocale(locale) ? "zh" : "en";
  const [state, setState] = useState<"idle" | "loading" | "done">("idle");
  const [result, setResult] = useState<AiCheckResponse | null>(null);

  async function runCheck() {
    if (!applicationId) return;
    setState("loading");
    try {
      const res = await fetch(`/api/applications/${encodeURIComponent(applicationId)}/ai-check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale }),
      });
      setResult(res.ok ? await res.json() as AiCheckResponse : { findings: [], aiUsed: false });
    } catch {
      setResult({ findings: [], aiUsed: false });
    }
    setState("done");
  }

  const findings = result?.findings ?? [];
  const hasFindings = findings.length > 0;

  return (
    <div className="flex flex-col gap-3">
      {state === "done" && hasFindings && (
        <div className="rounded-lg border border-[#e5e7eb] bg-white p-3">
          <div className="mb-2 flex items-center gap-2 text-amber-700">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <p className="text-sm font-semibold">{t("review.validation.hasWarnings")}</p>
          </div>
          <ul className="flex flex-col gap-2">
            {findings.map((finding, index) => (
              <li
                key={`${finding.fieldName ?? "general"}-${index}`}
                className={finding.severity === "warning" ? "text-xs text-amber-700" : "text-xs text-muted-foreground"}
              >
                <span className="font-medium">{displayValidationField(finding, fieldLabels, side)}:</span>{" "}
                {finding.message}
                {finding.fieldName && onEditField && (canEditField?.(finding.fieldName) ?? true) ? (
                  <button
                    type="button"
                    className="ml-2 font-medium text-brand-700 underline underline-offset-2"
                    onClick={() => onEditField(finding.fieldName as string)}
                  >
                    {AI_CHECK_COPY[side].jump}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      {state === "done" && !hasFindings && result?.aiUsed && (
        <div className="flex items-center gap-2 rounded-lg border border-[#e5e7eb] bg-white p-3 text-[#166534]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <p className="text-sm">{t("review.validation.allGood")}</p>
        </div>
      )}

      {state === "done" && !hasFindings && !result?.aiUsed && (
        <p className="text-sm text-muted-foreground">{AI_CHECK_COPY[side].unavailable}</p>
      )}

      <div className="flex flex-col gap-2">
        {state !== "done" && (
          <BrandActionButton
            variant="secondary"
            onClick={runCheck}
            loading={state === "loading"}
            loadingText={t("review.validation.validating")}
          >
            {t("review.validation.validateButton")}
          </BrandActionButton>
        )}

        {onProceed ? (
          <BrandActionButton onClick={onProceed}>
            {state === "done" && hasFindings
              ? t("review.validation.submitWithWarnings")
              : t("review.confirmAndSubmit")}
          </BrandActionButton>
        ) : null}
      </div>
    </div>
  );
}

export function ReviewStep({
  applicationId: _applicationId,
  data,
  onEdit,
  onComplete,
  mode = "submit",
  continueLabel,
  showAction = true,
}: ReviewStepProps) {
  const t = useTranslations("applicationSteps");
  const [disclaimerOpen, setDisclaimerOpen] = useState(false);
  const actionLabel = continueLabel ?? t("review.continueToTeam");
  const personalRows: ReviewRow[] = [
    { fieldName: "surname", label: "姓 / Surname", value: data?.personal?.surname },
    { fieldName: "given_names", label: "名 / Given name(s)", value: data?.personal?.givenNames },
    { fieldName: "full_name_native_alphabet", label: "中文姓名 / Full name in native alphabet", value: data?.personal?.fullNameNativeAlphabet },
    { fieldName: "date_of_birth", label: "出生日期 / Date of birth", value: displayDate(data?.personal?.dateOfBirth) },
    { fieldName: "sex", label: "性别 / Sex", value: displayMappedValue(data?.personal?.sex, SEX_LABELS) },
    { fieldName: "marital_status", label: "婚姻状况 / Marital status", value: displayMappedValue(data?.personal?.maritalStatus, MARITAL_STATUS_LABELS) },
    { fieldName: "nationality", label: "国籍 / Nationality", value: data?.personal?.nationality },
    { fieldName: "country_of_birth", label: "出生国家/地区 / Country of birth", value: data?.personal?.countryOfBirth },
    { fieldName: "state_of_birth", label: "出生省 / 州 / State or province of birth", value: data?.personal?.stateOfBirth },
    { fieldName: "city_of_birth", label: "出生城市 / City of birth", value: data?.personal?.cityOfBirth },
  ];
  const passportRows: ReviewRow[] = [
    { fieldName: "passport_document_type", label: "护照类型 / Passport type", value: displayMappedValue(data?.passport?.passportDocumentType, PASSPORT_TYPE_LABELS) },
    { fieldName: "passport_number", label: "护照号码 / Passport number", value: data?.passport?.passportNumber },
    { fieldName: "passport_book_number", label: "护照本号 / Passport book number", value: data?.passport?.passportBookNumber },
    { fieldName: "passport_issuing_country", label: "签发国家 / Issuing country", value: data?.passport?.passportIssuingCountry },
    { fieldName: "passport_issuance_city", label: "签发城市 / Issuance city", value: data?.passport?.passportIssuanceCity },
    { fieldName: "passport_issuance_date", label: "签发日期 / Issue date", value: displayDate(data?.passport?.passportIssuanceDate) },
    { fieldName: "passport_expiration_date", label: "到期日期 / Expiry date", value: displayDate(data?.passport?.passportExpirationDate) },
  ];
  const travelRows: ReviewRow[] = [
    { fieldName: "purpose_of_trip", label: "访问目的 / Purpose", value: displayMappedValue(data?.travel?.purposeOfTrip, PURPOSE_LABELS) },
    { fieldName: "arrival_date", label: "到达日期 / Arrival date", value: displayDate(data?.travel?.arrivalDate) },
    { fieldName: "departure_date", label: "离开日期 / Departure date", value: displayDate(data?.travel?.departureDate) },
    { fieldName: "arrival_city", label: "到达城市 / 口岸 / Arrival city or port", value: data?.travel?.arrivalCity },
    { fieldName: "accommodation_name", label: "住宿名称 / Accommodation name", value: data?.travel?.accommodationName },
    { fieldName: "us_address_street1", label: "住宿街道地址 / Street address", value: data?.travel?.usAddressStreet1 },
    { fieldName: "us_address_city", label: "住宿城市 / Accommodation city", value: data?.travel?.usAddressCity },
    { fieldName: "us_address_state", label: "州 / State", value: data?.travel?.usAddressState },
    { fieldName: "us_address_zip", label: "邮编 / ZIP code", value: data?.travel?.usAddressZip },
  ];
  const splitRows = (rows: ReviewRow[]) => ({
    completed: rows.filter((row) => displayValue(row.value) !== EMPTY_VALUE),
    missing: rows.filter((row) => displayValue(row.value) === EMPTY_VALUE),
  });
  // The AI check names fields; map each to the section that edits it and to
  // its Chinese and English label ("中文 / English" in the row labels).
  const sectionByField = new Map<string, "personal" | "passport" | "travel">([
    ...personalRows.map((row) => [row.fieldName, "personal"] as const),
    ...passportRows.map((row) => [row.fieldName, "passport"] as const),
    ...travelRows.map((row) => [row.fieldName, "travel"] as const),
  ]);
  const validationFieldLabels = Object.fromEntries([...personalRows, ...passportRows, ...travelRows].map((row) => {
    const parts = row.label.split(" / ");
    const englishStart = Math.max(1, parts.findIndex((part) => /[A-Za-z]/.test(part)));
    return [row.fieldName, {
      zh: parts.slice(0, englishStart).join(" / "),
      en: parts.slice(englishStart).join(" / ") || row.label,
    }];
  }));
  const personal = splitRows(personalRows);
  const passport = splitRows(passportRows);
  const travel = splitRows(travelRows);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-0">
        {personal.completed.length > 0 ? (
          <ReviewSummarySection
            title={t("review.personalInformation")}
            rows={personal.completed}
            onEdit={onEdit ? () => onEdit("personal", personal.completed[0].fieldName) : undefined}
          />
        ) : null}
        {passport.completed.length > 0 ? (
          <ReviewSummarySection
            title={t("review.passportDetails")}
            rows={passport.completed}
            onEdit={onEdit ? () => onEdit("passport", passport.completed[0].fieldName) : undefined}
          />
        ) : null}
        {travel.completed.length > 0 ? (
          <ReviewSummarySection
            title={t("review.travelInformation")}
            rows={travel.completed}
            onEdit={onEdit ? () => onEdit("travel", travel.completed[0].fieldName) : undefined}
          />
        ) : null}
        {personal.missing.length > 0 ? (
          <ReviewSummarySection
            title={`${t("review.personalInformation")} · ${t("review.missingInformation")}`}
            rows={personal.missing}
            onEdit={onEdit ? () => onEdit("personal", personal.missing[0].fieldName) : undefined}
          />
        ) : null}
        {passport.missing.length > 0 ? (
          <ReviewSummarySection
            title={`${t("review.passportDetails")} · ${t("review.missingInformation")}`}
            rows={passport.missing}
            onEdit={onEdit ? () => onEdit("passport", passport.missing[0].fieldName) : undefined}
          />
        ) : null}
        {travel.missing.length > 0 ? (
          <ReviewSummarySection
            title={`${t("review.travelInformation")} · ${t("review.missingInformation")}`}
            rows={travel.missing}
            onEdit={onEdit ? () => onEdit("travel", travel.missing[0].fieldName) : undefined}
          />
        ) : null}
      </div>

      {showAction && mode === "submit" ? (
        <>
          <ValidationPanel
            applicationId={_applicationId}
            onProceed={() => setDisclaimerOpen(true)}
            onEditField={onEdit ? (fieldName) => {
              const section = sectionByField.get(fieldName.replace(/__\d+$/, ""));
              if (section) onEdit(section, fieldName);
            } : undefined}
            canEditField={(fieldName) => sectionByField.has(fieldName.replace(/__\d+$/, ""))}
            fieldLabels={validationFieldLabels}
          />
          <SubmissionDisclaimerDialog
            open={disclaimerOpen}
            onCancel={() => setDisclaimerOpen(false)}
            onConfirm={() => onComplete({ confirmed: true })}
          />
        </>
      ) : showAction ? (
        <BrandActionButton onClick={() => onComplete({ confirmed: true })}>
          {actionLabel}
        </BrandActionButton>
      ) : null}
    </div>
  );
}
