/**
 * Compares the applicant's typed passport answers with what passport OCR
 * read from the uploaded scan (the agent-backend /api/passport-scan/extract
 * result). Pure, so the rules can be tested without the server action.
 */

export type ConsistencyStatus = "match" | "mismatch" | "not_answered" | "not_read";

export interface ConsistencyEntry {
  /** The answer field the typed value came from (and "Use OCR" writes to). */
  answerField: string;
  typed: string | null;
  ocr: string | null;
  status: ConsistencyStatus;
  /** Kept for older readers: true only for "match". */
  match: boolean;
  /** "mrz" when the value passed its MRZ check digit. */
  source: "mrz" | "ocr" | "missing";
  /** OCR itself is unsure of this value (its MRZ check failed). */
  ocrUncertain: boolean;
}

export interface ConsistencyResult {
  applicationId: string;
  checkedAt: string;
  fields: Record<string, ConsistencyEntry>;
  /** No field disagrees. Unanswered or unread fields are not disagreements. */
  overallMatch: boolean;
  mismatchCount: number;
}

/** The `extracted` object the agent-backend passport scan returns. */
export interface BackendScanExtraction {
  surname?: string;
  givenNames?: string;
  dob?: string;
  passportNumber?: string;
  expiryDate?: string;
  warnings?: string[];
  needsReview?: string[];
}

type BackendKey = "surname" | "givenNames" | "dob" | "passportNumber" | "expiryDate";

interface Binding {
  key: string;
  /** Answer field names in order of preference; forms use either spelling. */
  answerFields: string[];
  backendKey: BackendKey;
  kind: "name" | "date" | "code";
  mrzChecked: boolean;
}

const BINDINGS: Binding[] = [
  { key: "surname", answerFields: ["surname"], backendKey: "surname", kind: "name", mrzChecked: false },
  { key: "given_names", answerFields: ["given_names"], backendKey: "givenNames", kind: "name", mrzChecked: false },
  { key: "date_of_birth", answerFields: ["date_of_birth"], backendKey: "dob", kind: "date", mrzChecked: true },
  { key: "passport_number", answerFields: ["passport_number"], backendKey: "passportNumber", kind: "code", mrzChecked: true },
  {
    key: "passport_expiry_date",
    answerFields: ["passport_expiry_date", "passport_expiration_date"],
    backendKey: "expiryDate",
    kind: "date",
    mrzChecked: true,
  },
];

const MONTHS: Record<string, string> = {
  JAN: "01", FEB: "02", MAR: "03", APR: "04", MAY: "05", JUN: "06",
  JUL: "07", AUG: "08", SEP: "09", OCT: "10", NOV: "11", DEC: "12",
};

/** ISO date from the unambiguous spellings forms and OCR use; null otherwise. */
export function toIsoDate(value: string): string | null {
  const trimmed = value.trim();
  const iso = trimmed.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  const named = trimmed.toUpperCase().match(/^(\d{1,2})[\s-]+([A-Z]{3})[A-Z]*[\s-]+(\d{4})$/);
  if (named && MONTHS[named[2]]) return `${named[3]}-${MONTHS[named[2]]}-${named[1].padStart(2, "0")}`;
  return null;
}

function comparable(value: string, kind: Binding["kind"]): string {
  if (kind === "date") {
    const iso = toIsoDate(value);
    if (iso) return iso;
  }
  // Case, spaces, hyphens and apostrophes do not count as differences.
  return value.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function compareTypedWithOcr(
  applicationId: string,
  answers: Record<string, string>,
  extracted: BackendScanExtraction,
  checkedAt = new Date(),
): ConsistencyResult {
  const needsReview = new Set(extracted.needsReview ?? []);
  // Older backends send no needsReview list: then nothing counts as MRZ-checked.
  const mrzChecked = Array.isArray(extracted.needsReview) && !(extracted.warnings ?? []).includes("mrz_not_read");
  const fields: Record<string, ConsistencyEntry> = {};

  for (const binding of BINDINGS) {
    const answerField = binding.answerFields.find((field) => clean(answers[field])) ?? binding.answerFields[0];
    const typed = clean(answers[answerField]);
    const ocr = clean(extracted[binding.backendKey]);
    const ocrUncertain = needsReview.has(binding.backendKey);
    let status: ConsistencyStatus;
    if (!ocr) status = "not_read";
    else if (!typed) status = "not_answered";
    else status = comparable(typed, binding.kind) === comparable(ocr, binding.kind) ? "match" : "mismatch";

    fields[binding.key] = {
      answerField,
      typed,
      ocr,
      status,
      match: status === "match",
      source: !ocr ? "missing" : binding.mrzChecked && mrzChecked && !ocrUncertain ? "mrz" : "ocr",
      ocrUncertain,
    };
  }

  const mismatchCount = Object.values(fields).filter((entry) => entry.status === "mismatch").length;
  return {
    applicationId,
    checkedAt: checkedAt.toISOString(),
    fields,
    overallMatch: mismatchCount === 0,
    mismatchCount,
  };
}

/** The result after the applicant took the OCR value for one field. */
export function applyOcrValue(result: ConsistencyResult, key: string): ConsistencyResult {
  const entry = result.fields[key];
  if (!entry?.ocr) return result;
  const fields = {
    ...result.fields,
    [key]: { ...entry, typed: entry.ocr, status: "match" as const, match: true },
  };
  const mismatchCount = Object.values(fields).filter((field) => field.status === "mismatch").length;
  return { ...result, fields, overallMatch: mismatchCount === 0, mismatchCount };
}
