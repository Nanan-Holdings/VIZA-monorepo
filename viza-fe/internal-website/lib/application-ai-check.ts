import { getFormFieldSentinel } from "@/lib/form-field-sentinels";
import type { VisaFormFieldOption, VisaFormFieldRow, WizardStep } from "@/types/visa-form-fields";

/**
 * Advisory AI cross-check of an application's answers. It only looks for
 * concrete conflicts (date order, stay limits, passport validity, answers that
 * contradict each other); missing fields are already flagged by the review
 * page. It never blocks submission.
 */

export type AiCheckSeverity = "warning" | "info";

export interface AiCheckFinding {
  fieldName: string | null;
  label: string | null;
  severity: AiCheckSeverity;
  message: string;
}

export interface AiCheckResponse {
  findings: AiCheckFinding[];
  aiUsed: boolean;
}

export interface AiCheckAnswer {
  fieldName: string;
  label: string;
  type: string;
  value: string;
}

const MAX_FINDINGS = 6;
const MAX_ANSWERS = 160;
const MAX_VALUE_LENGTH = 200;

// Fields that identify the applicant or can reach them. None of them is needed
// to spot a date or rule conflict, so they never leave the portal.
const IDENTIFIER_FIELD_PATTERN = new RegExp(
  [
    "passport_?(number|no)\\b",
    "(document|travel_document|id_?card|national_id|identity|identification|ic|nric|ssn|tax_id)_?(number|no)\\b",
    "national_id",
    "(^|_)(surname|given_names?|first_name|last_name|middle_name|full_name|family_name|maiden_name|other_names?|native_name|passport_name)(_|$)",
    "^name$|(applicant|traveller|traveler|person|holder|spouse|partner|father|mother|parent|guardian|contact|sponsor|inviter|host)_name",
    "email",
    "phone|mobile|telephone|fax",
    "address|street|postal|post_code|zip",
    // Account and card numbers, not balances: "income vs savings vs trip
    // cost" is one of the conflicts worth catching.
    "card_?(number|no)|account_?(number|no)|iban|swift|bic\\b|sort_code|routing",
    "social_media|username|handle",
  ].join("|"),
  "i",
);

export function isIdentifierField(fieldName: string): boolean {
  return IDENTIFIER_FIELD_PATTERN.test(fieldName.replace(/__\d+$/, ""));
}

// The model would otherwise quote "DOES_NOT_APPLY" back to the traveller.
const SENTINEL_TEXT = {
  zh: { DOES_NOT_APPLY: "不适用", DO_NOT_KNOW: "不知道" },
  en: { DOES_NOT_APPLY: "Does not apply", DO_NOT_KNOW: "Do not know" },
} as const;

function optionText(
  options: VisaFormFieldOption[] | null,
  value: string,
  locale: "zh" | "en",
): string {
  const sentinel = getFormFieldSentinel(value);
  if (sentinel) return SENTINEL_TEXT[locale][sentinel];
  for (const option of options ?? []) {
    if (typeof option === "string") {
      if (option === value) return option;
    } else if (option.value === value) {
      return option.label_en ?? option.text ?? option.value;
    }
  }
  return value;
}

function fieldLabel(field: VisaFormFieldRow): string {
  const zh = typeof field.validationRules?.label_zh === "string" ? field.validationRules.label_zh : "";
  return zh && zh !== field.label ? `${field.label} / ${zh}` : field.label;
}

/** The answers worth checking, with labels, minus identifiers and blanks. */
export function buildAiCheckAnswers(
  steps: WizardStep[],
  answers: Record<string, string>,
  locale: "zh" | "en" = "en",
): AiCheckAnswer[] {
  const fieldsByName = new Map<string, VisaFormFieldRow>();
  for (const step of steps) for (const field of step.fields) fieldsByName.set(field.fieldName, field);

  const result: AiCheckAnswer[] = [];
  for (const [fieldName, rawValue] of Object.entries(answers)) {
    const value = rawValue?.trim();
    if (!value || isIdentifierField(fieldName)) continue;
    const field = fieldsByName.get(fieldName) ?? fieldsByName.get(fieldName.replace(/__\d+$/, ""));
    if (!field) continue;
    result.push({
      fieldName,
      label: fieldLabel(field),
      type: field.fieldType,
      value: optionText(field.options, value, locale).slice(0, MAX_VALUE_LENGTH),
    });
    if (result.length >= MAX_ANSWERS) break;
  }
  return result;
}

export const AI_CHECK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    findings: {
      type: "array",
      maxItems: MAX_FINDINGS,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          fieldName: { type: "string", description: "fieldName from the answers, or an empty string for a general note" },
          severity: { type: "string", enum: ["warning", "info"] },
          message: { type: "string" },
        },
        required: ["fieldName", "severity", "message"],
      },
    },
  },
  required: ["findings"],
} as const;

export function buildAiCheckSystemPrompt(locale: "zh" | "en"): string {
  return [
    "You double-check a traveller's visa or arrival-card application before they submit it.",
    "Report only concrete problems you can see in the answers given:",
    "- dates in the wrong order (departure before arrival, arrival in the past relative to today);",
    "- a planned stay longer than the limit stated in the official knowledge for this country and visa;",
    "- a passport that expires before the trip ends, or with less remaining validity than the knowledge requires;",
    "- answers that contradict each other;",
    "- an answer that does not fit its question, such as a country given where a city is asked for, or text that is not a real answer.",
    "Do NOT report missing or blank fields, formatting style, or anything you are unsure of. Do not invent rules: use only the knowledge given and plain date arithmetic.",
    `At most ${MAX_FINDINGS} findings, the most important first. An empty list is the right answer when nothing conflicts.`,
    "severity: \"warning\" when it could get the application refused or the traveller turned away; \"info\" for a smaller point worth a second look.",
    "Never quote internal codes. Say what to check; do not suggest a replacement value.",
    locale === "zh"
      ? "Write every message in Simplified Chinese: one or two short, friendly sentences that say what looks wrong and what to check. No Markdown."
      : "Write every message in English: one or two short, friendly sentences that say what looks wrong and what to check. No Markdown.",
  ].join("\n");
}

export function buildAiCheckUserMessage(params: {
  country: string;
  visaType: string;
  today: string;
  knowledge: string;
  answers: AiCheckAnswer[];
}): string {
  return JSON.stringify({
    destinationCountry: params.country,
    visaType: params.visaType,
    today: params.today,
    officialKnowledge: params.knowledge || "(none available: check only dates and contradictions)",
    answers: params.answers,
  });
}

/** Validates the model output and attaches labels; drops anything malformed. */
export function parseAiCheckFindings(raw: string | null, answers: AiCheckAnswer[]): AiCheckFinding[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const items = parsed && typeof parsed === "object" && "findings" in parsed
    ? (parsed as { findings: unknown }).findings
    : null;
  if (!Array.isArray(items)) return [];

  const labels = new Map(answers.map((answer) => [answer.fieldName, answer.label]));
  const findings: AiCheckFinding[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const { fieldName, severity, message } = item as Record<string, unknown>;
    if (typeof message !== "string" || !message.trim()) continue;
    const name = typeof fieldName === "string" && labels.has(fieldName) ? fieldName : null;
    findings.push({
      fieldName: name,
      label: name ? labels.get(name) ?? null : null,
      severity: severity === "warning" ? "warning" : "info",
      message: message.trim().slice(0, 400),
    });
    if (findings.length >= MAX_FINDINGS) break;
  }
  return findings;
}
