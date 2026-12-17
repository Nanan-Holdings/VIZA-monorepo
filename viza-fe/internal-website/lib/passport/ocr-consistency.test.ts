import { describe, expect, it } from "vitest";
import { applyOcrValue, compareTypedWithOcr, toIsoDate } from "./ocr-consistency";

// Invented holder; no real applicant data.
const EXTRACTED = {
  surname: "TESTERWALD",
  givenNames: "MAYA LIN",
  dob: "1991-03-07",
  passportNumber: "X47Q20915",
  expiryDate: "2033-11-20",
  warnings: ["fields_verified_from_mrz"],
  needsReview: [],
};

const MATCHING_ANSWERS = {
  surname: "Testerwald",
  given_names: "Maya-Lin",
  date_of_birth: "1991-03-07",
  passport_number: "x47q 20915",
  passport_expiry_date: "20 NOV 2033",
};

describe("compareTypedWithOcr", () => {
  it("does not flag answers that only differ in case, spacing, hyphens or date spelling", () => {
    const result = compareTypedWithOcr("app-1", MATCHING_ANSWERS, EXTRACTED);

    expect(result.overallMatch).toBe(true);
    expect(result.mismatchCount).toBe(0);
    expect(Object.values(result.fields).map((entry) => entry.status)).toEqual(Array(5).fill("match"));
    expect(result.fields.passport_number.source).toBe("mrz");
    expect(result.fields.surname.source).toBe("ocr");
  });

  it("flags each answer that really differs from the passport", () => {
    const result = compareTypedWithOcr("app-1", {
      ...MATCHING_ANSWERS,
      passport_number: "X47Q20916",
      date_of_birth: "1991-07-03",
    }, EXTRACTED);

    expect(result.overallMatch).toBe(false);
    expect(result.mismatchCount).toBe(2);
    expect(result.fields.passport_number).toMatchObject({ status: "mismatch", match: false, typed: "X47Q20916", ocr: "X47Q20915" });
    expect(result.fields.date_of_birth.status).toBe("mismatch");
    expect(result.fields.surname.status).toBe("match");
  });

  it("does not call an unanswered question or an unread field a mismatch", () => {
    const result = compareTypedWithOcr("app-1", { surname: "Testerwald" }, { ...EXTRACTED, givenNames: "" });

    expect(result.overallMatch).toBe(true);
    expect(result.fields.given_names.status).toBe("not_read");
    expect(result.fields.passport_number.status).toBe("not_answered");
  });

  it("reads the expiry answer under either field name and writes back to that name", () => {
    const { passport_expiry_date: _unused, ...rest } = MATCHING_ANSWERS;
    void _unused;
    const result = compareTypedWithOcr("app-1", { ...rest, passport_expiration_date: "2033-11-20" }, EXTRACTED);

    expect(result.fields.passport_expiry_date).toMatchObject({ status: "match", answerField: "passport_expiration_date" });
  });

  it("marks a value whose MRZ check failed as uncertain and not MRZ-sourced", () => {
    const result = compareTypedWithOcr("app-1", MATCHING_ANSWERS, {
      ...EXTRACTED,
      passportNumber: "X47Q2O915",
      warnings: ["mrz_check_failed_passport_number"],
      needsReview: ["passportNumber"],
    });

    expect(result.fields.passport_number).toMatchObject({ status: "mismatch", ocrUncertain: true, source: "ocr" });
  });

  it("treats every field as plain OCR when the MRZ was not read", () => {
    const result = compareTypedWithOcr("app-1", MATCHING_ANSWERS, { ...EXTRACTED, warnings: ["mrz_not_read"] });
    expect(Object.values(result.fields).every((entry) => entry.source === "ocr")).toBe(true);
  });

  it("updates the summary after the applicant takes the passport value", () => {
    const result = compareTypedWithOcr("app-1", { ...MATCHING_ANSWERS, surname: "Tester" }, EXTRACTED);
    const fixed = applyOcrValue(result, "surname");

    expect(result.mismatchCount).toBe(1);
    expect(fixed).toMatchObject({ overallMatch: true, mismatchCount: 0 });
    expect(fixed.fields.surname).toMatchObject({ typed: "TESTERWALD", status: "match" });
  });
});

describe("toIsoDate", () => {
  it.each([
    ["1991-03-07", "1991-03-07"],
    ["1991/3/7", "1991-03-07"],
    ["07 MAR 1991", "1991-03-07"],
    ["7 March 1991", "1991-03-07"],
    ["03/07/1991", null],
  ])("%s -> %s", (input, expected) => {
    expect(toIsoDate(input)).toBe(expected);
  });
});
