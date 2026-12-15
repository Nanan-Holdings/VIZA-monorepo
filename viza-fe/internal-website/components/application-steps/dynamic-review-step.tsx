"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { type WizardStep } from "@/types/visa-form-fields";
import { evaluateShowIf, getRepeatInstanceCount, getRepeatInstanceValues } from "@/lib/form-utils";
import {
  getChineseLabel,
  getEnglishLabel,
  toChineseSourceValue,
} from "@/lib/ds160-translations";
import {
  resolveLocalizedFieldLabel,
  normalizeBilingualOption,
  resolveOptionDisplayLabel,
  usesBilingualAnswerPair,
} from "@/lib/bilingual-schema-contract";
import { ValidationPanel } from "./review-step";
import {
  BilingualReviewPanel,
  areReviewRowValuesEqual,
  type ReviewOfficialOption,
  type ReviewRow,
} from "./bilingual-review-panel";
import { type FormAssistantFieldReviewIssue } from "@/types/form-assistant";
import { isChineseLocale } from "@/lib/i18n/locale";
import { isVisibleDynamicFieldRequired } from "@/lib/application-tab-completion";
import { SubmissionDisclaimerDialog } from "./submission-disclaimer-dialog";
import { Button } from "@/components/ui/button";
import { ReviewEditButton } from "@/components/ui/review-edit-button";
import { getVnPrearrivalStaticOptions } from "@/lib/vn-prearrival/static-options";
import { getVnPrearrivalAdministrativeOptions } from "@/lib/vn-prearrival/administrative-options";
import {
  isAllowedDateSentinel,
  isDateFieldValueComplete,
  type DateFieldValidationRules,
} from "@/lib/date-field-validation";
import { getDs160AgeVisibleStep } from "@/lib/ds160-age-gate";
import { isLegacyCompatibilityOnlyField } from "@/lib/legacy-compatibility-fields";
import { getFormFieldSentinel } from "@/lib/form-field-sentinels";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";

function formatDateOfficial(value: string): string | null {
  const trimmed = value.trim();
  const isoMatch = trimmed.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  const chineseMatch = trimmed.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日$/);
  const match = isoMatch ?? chineseMatch;

  if (!match) return null;

  const [, year, month, day] = match;
  return `${day.padStart(2, "0")}/${month.padStart(2, "0")}/${year}`;
}

function formatDateEditorValue(
  value: string,
  rules?: DateFieldValidationRules | null,
): string {
  const trimmed = value.trim();
  const isoMatch = trimmed.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  const isoMonthMatch = trimmed.match(/^(\d{4})[-/.](\d{1,2})$/);
  const chineseMatch = trimmed.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日$/);
  const chineseMonthMatch = trimmed.match(/^(\d{4})年(\d{1,2})月$/);
  const officialMatch = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);

  if (isoMatch || chineseMatch) {
    const [, year, month, day] = isoMatch ?? chineseMatch!;
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }
  if (isoMonthMatch || chineseMonthMatch) {
    const [, year, month] = isoMonthMatch ?? chineseMonthMatch!;
    return `${year}-${month.padStart(2, "0")}`;
  }
  if (officialMatch) {
    const [, day, month, year] = officialMatch;
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }
  if (/^\d{4}$/.test(trimmed) && (rules?.allow_year_only === true || rules?.minimum_date_precision === "year")) {
    return trimmed;
  }
  return trimmed;
}

export function getReviewSourceLabel(field: WizardStep["fields"][number]): string {
  return resolveLocalizedFieldLabel(field, "zh");
}

export function getReviewOfficialLabel(field: WizardStep["fields"][number]): string {
  return resolveLocalizedFieldLabel(field, "en");
}

export function getLocalizedOptionText(
  value: string,
  options: WizardStep["fields"][number]["options"],
  side: "zh" | "en",
): string | null {
  return resolveOptionDisplayLabel(options, value, side);
}

export function getReviewOptionText(
  dynamicAnswers: Record<string, string>,
  value: string,
  field: WizardStep["fields"][number],
  side: "zh" | "en",
): string | null {
  const schemaLabel = getLocalizedOptionText(value, field.options, side);
  if (schemaLabel) return schemaLabel;

  const officialOptions = getReviewFieldOptions(dynamicAnswers, field);
  return getLocalizedOptionText(value, officialOptions, side);
}

function getReviewFieldOptions(
  dynamicAnswers: Record<string, string>,
  field: WizardStep["fields"][number],
): WizardStep["fields"][number]["options"] {
  if (field.options?.length) return field.options;

  const configuredSource = field.validationRules?.official_source;
  const inferredSource = field.fieldName === "province_city_of_hotel"
    ? "prearrival_category:administrative_unit_level1"
    : field.fieldName === "ward_commune_of_hotel"
      ? "prearrival_category:administrative_unit_level2"
      : null;
  const officialSource = typeof configuredSource === "string"
    ? configuredSource
    : inferredSource;
  if (!officialSource?.startsWith("prearrival_category:")) {
    return null;
  }

  const configuredDependency = field.validationRules?.depends_on;
  const dependency = typeof configuredDependency === "string"
    ? configuredDependency
    : field.fieldName === "ward_commune_of_hotel"
      ? "province_city_of_hotel"
      : null;
  const parentValue = typeof dependency === "string"
    ? dynamicAnswers[dependency] ?? ""
    : "";
  const normalizedSource = officialSource.replace(/^prearrival_category:/, "");
  const officialOptions = normalizedSource === "administrative_unit_level1"
    ? getVnPrearrivalAdministrativeOptions("level1")
    : normalizedSource === "administrative_unit_level2"
      ? getVnPrearrivalAdministrativeOptions("level2", parentValue)
      : getVnPrearrivalStaticOptions(officialSource, parentValue);
  return officialOptions;
}

export function toReviewOfficialOptions(
  options: WizardStep["fields"][number]["options"],
): ReviewOfficialOption[] {
  if (!options?.length) return [];

  const cached = reviewOfficialOptionsCache.get(options);
  if (cached) return cached;

  const deduped = new Map<string, ReviewOfficialOption>();
  const firstLabelByNormalizedValue = new Map<string, string>();
  for (const option of options) {
    const value = typeof option === "string" ? option : option.value;
    if (!value.trim()) continue;

    const normalized = normalizeBilingualOption(option);
    const normalizedObject = typeof normalized === "string" ? null : normalized;
    const normalizedValue = normalizedObject?.value ?? value;
    const normalizedLabel = normalizedObject?.official_label
      ?? normalizedObject?.label_en
      ?? normalizedObject?.text
      ?? value;
    const normalizedKey = normalizedValue.toLowerCase();
    if (!firstLabelByNormalizedValue.has(normalizedKey)) {
      firstLabelByNormalizedValue.set(normalizedKey, normalizedLabel);
    }

    if (deduped.has(value)) continue;
    deduped.set(value, {
      value,
      // resolveOptionDisplayLabel is case-insensitive and uses the first
      // matching option. Keep that behavior while building the list once.
      label: firstLabelByNormalizedValue.get(normalizedKey) ?? value,
    });
  }
  const next = Array.from(deduped.values());
  reviewOfficialOptionsCache.set(options, next);
  return next;
}

const reviewOfficialOptionsCache = new WeakMap<
  NonNullable<WizardStep["fields"][number]["options"]>,
  ReviewOfficialOption[]
>();

export function getReviewBooleanText(
  value: string,
  side: "zh" | "en",
): string | null {
  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") {
    return side === "zh" ? "是" : "Yes";
  }
  if (normalized === "false" || normalized === "0") {
    return side === "zh" ? "否" : "No";
  }
  return null;
}

export function getBilingualReviewValue(
  dynamicAnswers: Record<string, string>,
  answerKey: string,
  value: string,
  field: WizardStep["fields"][number],
  side: "zh" | "en",
): string {
  // An explicit checkbox answer supersedes a previously translated text value.
  const sentinel = getFormFieldSentinel(value);
  if (sentinel) return sentinel;
  if (!usesBilingualAnswerPair(field)) return value;

  const explicit = dynamicAnswers[`${answerKey}_${side}`]?.trim();
  if (explicit) return explicit;

  if (side === "zh") return toChineseSourceValue(value);
  return value;
}

function isRomanizationSensitive(fieldName: string, label: string): boolean {
  const combined = `${fieldName} ${label}`.toLowerCase();
  return (
    combined.includes("surname")
    || combined.includes("given")
    || combined.includes("full name")
    || combined.includes("city of birth")
    || combined.includes("place of birth")
    || combined.includes("姓名")
    || combined.includes("出生地")
  );
}

function getDynamicStepTranslationCandidates(stepName: string): string[] {
  const trimmed = stepName.trim().replace(/\s+/g, " ");
  const withoutDots = trimmed.replace(/\./g, "");
  const slashTight = withoutDots.replace(/\s*\/\s*/g, "/");
  const slashSpaced = withoutDots.replace(/\s*\/\s*/g, " / ");
  const ampersandAsAnd = withoutDots.replace(/\s*&\s*/g, " and ");
  const andAsAmpersand = withoutDots.replace(/\s+and\s+/gi, " & ");

  return Array.from(new Set([
    trimmed,
    withoutDots,
    slashTight,
    slashSpaced,
    ampersandAsAnd,
    andAsAmpersand,
  ]));
}

export function getLocalizedReviewSectionTitle(
  title: string,
  side: "zh" | "en",
): string {
  const normalized = title.trim().replace(/\s+/g, " ");
  const parts = normalized.split(/\s*\/\s*/).filter(Boolean);
  const containsChinese = (value: string) => /[\u3400-\u9fff]/.test(value);

  if (parts.some(containsChinese)) {
    const localizedPart = side === "zh"
      ? parts.find(containsChinese)
      : parts.find((part) => !containsChinese(part));
    if (localizedPart) return localizedPart;
  }

  return side === "zh" ? getChineseLabel(normalized) : getEnglishLabel(normalized);
}

export interface DynamicReviewStepProps {
  applicationId: string;
  dynamicAnswers: Record<string, string>;
  dbSteps: WizardStep[];
  visaType?: string | null;
  photoPath: string | null;
  onEdit: (stepIndex: number, fieldName: string) => void;
  onPhotoEdit: () => void;
  onComplete: () => void;
  onSaveOfficialValue?: (answerPatch: Record<string, string>) => Promise<void>;
  mode?: "submit" | "continue";
  continueLabel?: string;
  showAction?: boolean;
  readOnly?: boolean;
  reviewIssues?: ReadonlyMap<string, FormAssistantFieldReviewIssue>;
}

export function DynamicReviewStep({
  applicationId,
  dynamicAnswers,
  dbSteps,
  visaType,
  photoPath,
  onEdit,
  onPhotoEdit,
  onComplete,
  onSaveOfficialValue,
  mode = "submit",
  continueLabel,
  showAction = true,
  readOnly = false,
  reviewIssues,
}: DynamicReviewStepProps) {
  const t = useTranslations("applicationSteps");
  const tDyn = useTranslations("application.dynamicSteps");
  const locale = useLocale();
  const isZh = isChineseLocale(locale);
  const [disclaimerOpen, setDisclaimerOpen] = useState(false);
  const actionLabel = continueLabel ?? t("review.continueToTeam");
  const validationFieldLabels = useMemo(() => {
    const labels: Record<string, { zh: string; en: string }> = {};
    for (const step of dbSteps) {
      const ageVisibleStep = getDs160AgeVisibleStep(step, visaType, dynamicAnswers);
      for (const field of ageVisibleStep.fields) {
        if (isLegacyCompatibilityOnlyField(field)) continue;
        labels[field.fieldName] = {
          zh: getReviewSourceLabel(field),
          en: getReviewOfficialLabel(field),
        };
      }
    }
    return labels;
  }, [dbSteps, dynamicAnswers, visaType]);
  const editFlaggedField = useCallback((fieldName: string) => {
    const baseField = fieldName.replace(/__\d+$/, "");
    const stepIndex = dbSteps.findIndex((step) =>
      step.fields.some((field) => field.fieldName === fieldName || field.fieldName === baseField));
    if (stepIndex >= 0) onEdit(stepIndex, baseField);
  }, [dbSteps, onEdit]);

  /**
   * Format a field's stored value for display.
   * Looks up option labels for select/radio fields.
   */
  const formatValue = useCallback((
    value: string,
    field?: WizardStep["fields"][number],
    side: "zh" | "en" = "zh",
  ): string => {
    const sentinel = getFormFieldSentinel(value);
    if (sentinel === "DOES_NOT_APPLY") return t("dynamicField.doesNotApply");
    if (sentinel === "DO_NOT_KNOW") return t("dynamicField.doNotKnow");
    if (!value) return t("review.notProvided");
    if (!field) return value;

    if (field.fieldType === "checkbox") {
      return getReviewBooleanText(value, side) ?? value;
    }

    return getReviewOptionText(dynamicAnswers, value, field, side) ?? value;
  }, [dynamicAnswers, t]);

  const getOfficialValue = useCallback((
    value: string,
    field: WizardStep["fields"][number],
  ): string => {
    if (field.fieldType === "date") {
      return formatDateOfficial(value) ?? value;
    }

    if (field.fieldType === "checkbox") {
      return getReviewBooleanText(value, "en") ?? value;
    }

    if (field.fieldType === "select" || field.fieldType === "radio" || field.fieldType === "country") {
      return getReviewOptionText(dynamicAnswers, value, field, "en") ?? value;
    }

    return value;
  }, [dynamicAnswers]);

  const saveOfficialValue = useCallback(async (answerKey: string, officialValue: string) => {
    if (!onSaveOfficialValue) return;
    const schemaFieldName = answerKey.replace(/__\d+$/, "");
    const field = dbSteps
      .flatMap((step) => step.fields)
      .find((candidate) => candidate.fieldName === schemaFieldName);
    if (!field) throw new Error(`Review field not found: ${schemaFieldName}`);
    if (isLegacyCompatibilityOnlyField(field)) {
      throw new Error(`Review field is compatibility-only: ${schemaFieldName}`);
    }

    const dateRules = field.validationRules as DateFieldValidationRules | null;
    const canonicalOfficialValue = field.fieldType === "date"
      ? formatDateEditorValue(officialValue, dateRules)
      : officialValue;
    const allowedDateSentinel = field.fieldType === "date" &&
      isAllowedDateSentinel(canonicalOfficialValue, dateRules);
    if (field.fieldType === "date" && !allowedDateSentinel && !isDateFieldValueComplete(field, canonicalOfficialValue)) {
      throw new Error(`Invalid official date: ${officialValue}`);
    }

    const answerPatch: Record<string, string> = { [answerKey]: canonicalOfficialValue };
    if (usesBilingualAnswerPair(field)) {
      answerPatch[`${answerKey}_en`] = canonicalOfficialValue;
      // Without a stored `_zh`, the Chinese shown here (and in the step form)
      // is derived from the canonical answer, so replacing that answer with
      // the edited English would silently rewrite the Chinese too. Pin the
      // Chinese the applicant currently sees before the canonical value moves.
      const previousValue = dynamicAnswers[answerKey] ?? "";
      if (
        !dynamicAnswers[`${answerKey}_zh`]?.trim()
        && previousValue.trim()
        && !getFormFieldSentinel(previousValue)
      ) {
        answerPatch[`${answerKey}_zh`] = getBilingualReviewValue(
          dynamicAnswers,
          answerKey,
          previousValue,
          field,
          "zh",
        );
      }
    }
    await onSaveOfficialValue(answerPatch);
  }, [dbSteps, dynamicAnswers, onSaveOfficialValue]);

  const previousRowsByKeyRef = useRef(new Map<string, ReviewRow>());
  const bilingualRows = useMemo<ReviewRow[]>(() => {
    const completedRows: ReviewRow[] = [];
    const missingRows: ReviewRow[] = [];
    const optionalRows: ReviewRow[] = [];
    const previousRowsByKey = previousRowsByKeyRef.current;
    const nextRowsByKey = new Map<string, ReviewRow>();

    const reuseStableRow = (cacheKey: string, nextRow: ReviewRow): ReviewRow => {
      const previousRow = previousRowsByKey.get(cacheKey);
      const stableRow = previousRow && areReviewRowValuesEqual(previousRow, nextRow)
        ? previousRow
        : nextRow;
      nextRowsByKey.set(cacheKey, stableRow);
      return stableRow;
    };

    dbSteps.forEach((step, sourceIndex) => {
      const sectionTitle = (() => {
        const translationKey = getDynamicStepTranslationCandidates(step.stepName)
          .find((key) => tDyn.has(key as never));
        const localized = translationKey ? tDyn(translationKey as never) : step.stepName;
        return getLocalizedReviewSectionTitle(localized, isZh ? "zh" : "en");
      })();

      const instanceCounts = new Map<string, number>();
      const instanceValues = new Map<string, Record<string, string>>();
      const ageVisibleStep = getDs160AgeVisibleStep(step, visaType, dynamicAnswers);
      for (const field of ageVisibleStep.fields) {
        if (isLegacyCompatibilityOnlyField(field)) continue;
        if (field.fieldType === "file") continue;
        const group = String(field.validationRules?.repeat_group ?? field.fieldName);
        let count = instanceCounts.get(group);
        if (count === undefined) {
          count = getRepeatInstanceCount(field, dynamicAnswers, step.fields);
          instanceCounts.set(group, count);
        }
        for (let instanceIndex = 0; instanceIndex < count; instanceIndex++) {
          const instanceId = `${group}:${instanceIndex}`;
          let scopedAnswers = instanceValues.get(instanceId);
          if (!scopedAnswers) {
            scopedAnswers = getRepeatInstanceValues(field, instanceIndex, dynamicAnswers, step.fields);
            instanceValues.set(instanceId, scopedAnswers);
          }
          if (!evaluateShowIf(field, scopedAnswers, step.fields)) continue;
          const answerKey = instanceIndex === 0 ? field.fieldName : `${field.fieldName}__${instanceIndex + 1}`;
          const value = dynamicAnswers[answerKey] ?? "";
          const isMissing = !value.trim();
          const isRequired = isVisibleDynamicFieldRequired(field, scopedAnswers, step.fields);
          const isRequiredMissing = isMissing && isRequired;
          const isOptionalBlank = isMissing && !isRequired;

          const sourceLabel = getReviewSourceLabel(field);
          const officialLabel = getReviewOfficialLabel(field);
          const label = `${sourceLabel} / ${officialLabel}`;
          const displayLabel = answerKey === field.fieldName
            ? label
            : `${label} #${answerKey.split("__")[1]}`;
          const sourceValue = isMissing
            ? t("review.notProvided")
            : formatValue(
                getBilingualReviewValue(dynamicAnswers, answerKey, value, field, "zh"),
                field,
                "zh",
              );
          const officialValue = isMissing
            ? "Not provided"
            : getOfficialValue(
                getBilingualReviewValue(dynamicAnswers, answerKey, value, field, "en"),
                field,
              );
          const cachedOfficialOptions = toReviewOfficialOptions(getReviewFieldOptions(dynamicAnswers, field));
          let officialOptions = cachedOfficialOptions;
          if (
            (field.fieldType === "select" || field.fieldType === "radio" || field.fieldType === "country")
            && value
            && !officialOptions.some((option) => option.value === value)
          ) {
            officialOptions = [...officialOptions, { value, label: officialValue }];
          }
          if (field.fieldType === "checkbox" && officialOptions.length === 0) {
            officialOptions = [
              { value: "true", label: "Yes" },
              { value: "false", label: "No" },
            ];
          }
          const officialEditorKind = field.fieldType === "textarea"
            ? "textarea" as const
            : field.fieldType === "date"
              ? "date" as const
              : officialOptions.length > 0
                ? "select" as const
                : "text" as const;
          const badges: string[] = [];
          const warnings: string[] = [];

          const allowedDateSentinel = field.fieldType === "date" && isAllowedDateSentinel(value, field.validationRules);
          if (field.fieldType === "date" && !allowedDateSentinel) {
            badges.push(t("translation.officialFormatBadge"));
          } else if (field.fieldType === "select" || field.fieldType === "radio" || field.fieldType === "country") {
            badges.push(t("translation.optionLabelBadge"));
          }

          if (field.fieldType === "date" && !allowedDateSentinel) {
            warnings.push(t("translation.dateFormatWarning", { format: "DD/MM/YYYY" }));
          }

          if (isRomanizationSensitive(field.fieldName, field.label)) {
            warnings.push(t("translation.passportSpellingWarning"));
          }

          const row = reuseStableRow(`${sourceIndex}:${answerKey}`, {
            section: isRequiredMissing
              ? `${sectionTitle} · ${t("review.missingInformation")}`
              : isOptionalBlank
                ? `${sectionTitle} · ${t("review.optionalInformation")}`
              : sectionTitle,
            fieldName: answerKey,
            label: displayLabel,
            sourceLabel: answerKey === field.fieldName
              ? sourceLabel
              : `${sourceLabel} #${answerKey.split("__")[1]}`,
            officialLabel: answerKey === field.fieldName
              ? officialLabel
              : `${officialLabel} #${answerKey.split("__")[1]}`,
            sourceValue,
            officialValue,
            badges,
            warnings,
            editable: !readOnly,
            editStepIndex: sourceIndex,
            missing: isRequiredMissing,
            optional: isOptionalBlank,
            issueSeverity: (reviewIssues?.get(answerKey) ?? reviewIssues?.get(field.fieldName))?.severity,
            issueMessage: (reviewIssues?.get(answerKey) ?? reviewIssues?.get(field.fieldName))?.message,
            officialEditorKind,
            officialEditorValue: officialEditorKind === "date"
              ? isMissing ? "" : officialValue
              : officialEditorKind === "select"
                ? value
                : isMissing ? "" : officialValue,
            officialOptions: officialEditorKind === "select" ? officialOptions : undefined,
          });

          if (isRequiredMissing) missingRows.push(row);
          else if (isOptionalBlank) optionalRows.push(row);
          else completedRows.push(row);
        }
      }
    });

    previousRowsByKeyRef.current = nextRowsByKey;
    return [...completedRows, ...missingRows, ...optionalRows];
  }, [dbSteps, dynamicAnswers, formatValue, getOfficialValue, isZh, readOnly, reviewIssues, t, tDyn, visaType]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-0">
        <BilingualReviewPanel
          applicationId={applicationId}
          rows={bilingualRows}
          onSaveOfficialValue={readOnly || !onSaveOfficialValue ? undefined : saveOfficialValue}
          onEditSection={readOnly ? undefined : onEdit}
        />

        {photoPath ? (
          <section>
            <div className="flex min-h-8 items-center justify-between gap-3">
              <h3 className="font-heading text-sm font-semibold text-brand-500">
                {isZh ? "上传照片" : "Photo"}
              </h3>
              {!readOnly ? (
                <ReviewEditButton
                  onClick={onPhotoEdit}
                  label={isZh ? "修改上传照片" : "Edit uploaded photo"}
                />
              ) : null}
            </div>
            <Table className="table-fixed">
              <TableBody>
                <TableRow className="hover:bg-transparent">
                  <th
                    scope="row"
                    className="w-[56%] px-0 py-2 text-left align-top text-sm font-medium text-muted-foreground"
                  >
                    {isZh ? "已上传照片 / Uploaded photo" : "Uploaded photo"}
                  </th>
                  <TableCell className="px-0 py-2 text-right align-top text-sm font-medium text-foreground">
                    <span className="whitespace-pre-wrap break-words">{photoPath}</span>
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </section>
        ) : null}
      </div>

      {!readOnly && showAction && mode === "submit" ? (
        <>
          <ValidationPanel
            applicationId={applicationId}
            onProceed={() => setDisclaimerOpen(true)}
            onEditField={editFlaggedField}
            fieldLabels={validationFieldLabels}
          />
          <SubmissionDisclaimerDialog
            open={disclaimerOpen}
            onCancel={() => setDisclaimerOpen(false)}
            onConfirm={onComplete}
          />
        </>
      ) : !readOnly ? (
        <>
          {/* The optional AI check also runs where this page has no submit button. */}
          <ValidationPanel
            applicationId={applicationId}
            onEditField={editFlaggedField}
            fieldLabels={validationFieldLabels}
          />
          {showAction ? (
            <Button onClick={onComplete} size="lg" className="self-stretch">
              {actionLabel}
            </Button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
