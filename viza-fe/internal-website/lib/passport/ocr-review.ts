/**
 * Turns passport OCR warning codes into what the applicant should check.
 *
 * The OCR provider verifies the passport number, date of birth and expiry
 * date against their MRZ check digits. A field whose check digit fails keeps
 * the value printed on the page but must be confirmed by the applicant. The
 * raw warning codes are internal and never shown as they are.
 */

export type PassportReviewField = "passportNumber" | "dateOfBirth" | "expiryDate";

const CHECK_FAILED_WARNINGS: Record<string, PassportReviewField> = {
  mrz_check_failed_passport_number: "passportNumber",
  mrz_check_failed_date_of_birth: "dateOfBirth",
  mrz_check_failed_expiry_date: "expiryDate",
};

const FIELD_LABELS: Record<PassportReviewField, { zh: string; en: string }> = {
  passportNumber: { zh: "护照号码", en: "passport number" },
  dateOfBirth: { zh: "出生日期", en: "date of birth" },
  expiryDate: { zh: "有效期至", en: "expiry date" },
};

/** Fields whose MRZ check digit failed, in a stable order. */
export function passportFieldsNeedingReview(warnings: readonly string[] | null | undefined): PassportReviewField[] {
  const fields = new Set<PassportReviewField>();
  for (const warning of warnings ?? []) {
    const field = CHECK_FAILED_WARNINGS[warning];
    if (field) fields.add(field);
  }
  return (["passportNumber", "dateOfBirth", "expiryDate"] as const).filter((field) => fields.has(field));
}

export function passportReviewFieldLabel(field: PassportReviewField, isZh: boolean): string {
  return isZh ? FIELD_LABELS[field].zh : FIELD_LABELS[field].en;
}

function joinLabels(labels: string[], isZh: boolean): string {
  if (isZh) return labels.join("、");
  if (labels.length <= 1) return labels[0] ?? "";
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

/**
 * The notices to show after a successful read: the fields to confirm when a
 * check digit failed, and a note when the MRZ could not be read at all.
 * Every other warning code is internal.
 */
export function passportOcrNotices(warnings: readonly string[] | null | undefined, isZh: boolean): string[] {
  const notices: string[] = [];
  const fields = passportFieldsNeedingReview(warnings);
  if (fields.length > 0) {
    const labels = joinLabels(fields.map((field) => passportReviewFieldLabel(field, isZh)), isZh);
    notices.push(
      isZh
        ? `${labels}与护照底部机读码的校验不一致，可能识别错了，请对照护照逐项确认。`
        : `The ${labels} did not pass the check against the machine-readable lines at the bottom of the passport and may be misread. Please compare with your passport.`,
    );
  }
  if (warnings?.includes("mrz_not_read")) {
    notices.push(
      isZh
        ? "没有读到护照底部的两行机读码，无法自动核对，请逐项确认识别结果。下次拍照请把整页拍全。"
        : "The two machine-readable lines at the bottom of the passport were not read, so nothing could be checked automatically. Please confirm each field, and include the whole page next time.",
    );
  }
  return notices;
}
