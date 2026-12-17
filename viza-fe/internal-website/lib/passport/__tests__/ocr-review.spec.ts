import { describe, expect, it } from "vitest";
import { passportFieldsNeedingReview, passportOcrNotices } from "../ocr-review";

describe("passport OCR review notices", () => {
  it("lists the fields whose MRZ check digit failed, once each, in a fixed order", () => {
    expect(passportFieldsNeedingReview([
      "mrz_check_failed_expiry_date",
      "name_latinized_from_mrz",
      "mrz_check_failed_passport_number",
      "mrz_check_failed_expiry_date",
    ])).toEqual(["passportNumber", "expiryDate"]);
  });

  it("names the fields to check in Chinese and English", () => {
    const warnings = ["mrz_check_failed_passport_number", "mrz_check_failed_date_of_birth"];
    expect(passportOcrNotices(warnings, true)).toEqual([
      expect.stringContaining("护照号码、出生日期"),
    ]);
    expect(passportOcrNotices(warnings, false)).toEqual([
      expect.stringContaining("passport number and date of birth"),
    ]);
  });

  it("asks for a full check when the MRZ was not read", () => {
    expect(passportOcrNotices(["mrz_not_read"], true)[0]).toContain("机读码");
  });

  it("says nothing for a verified read or for internal warning codes", () => {
    expect(passportOcrNotices(["fields_verified_from_mrz", "name_latinized_from_mrz"], false)).toEqual([]);
    expect(passportOcrNotices(undefined, true)).toEqual([]);
  });
});
