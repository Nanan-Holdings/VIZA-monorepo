import { describe, expect, it } from "vitest";
import { isPersonNameValueInvalid } from "../dynamic-step-form";

describe("isPersonNameValueInvalid", () => {
  it("rejects digits and symbols in name fields", () => {
    expect(isPersonNameValueInvalid("surname", "123")).toBe(true);
    expect(isPersonNameValueInvalid("given_names", "@@")).toBe(true);
    expect(isPersonNameValueInvalid("mother_name", "1 Mary")).toBe(true);
    expect(isPersonNameValueInvalid("kin_father_name", "-John")).toBe(true);
  });

  it("accepts real names in any script", () => {
    expect(isPersonNameValueInvalid("surname", "RAN")).toBe(false);
    expect(isPersonNameValueInvalid("given_names", "Jun Jie")).toBe(false);
    expect(isPersonNameValueInvalid("mother_name", "王 丽")).toBe(false);
    expect(isPersonNameValueInvalid("spouse_surname", "O'Neil-Smith")).toBe(false);
    expect(isPersonNameValueInvalid("full_name", "José Müller Jr.")).toBe(false);
  });

  it("ignores empty values and non-name fields", () => {
    expect(isPersonNameValueInvalid("surname", "  ")).toBe(false);
    expect(isPersonNameValueInvalid("company_name", "7-Eleven")).toBe(false);
    expect(isPersonNameValueInvalid("arrival_ship_name", "MV 123")).toBe(false);
    expect(isPersonNameValueInvalid("telecode_surname", "1234")).toBe(false);
  });
});
