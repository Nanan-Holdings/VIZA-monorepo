// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { VisaFormFieldRow, WizardStep } from "@/types/visa-form-fields";
import {
  buildAiCheckAnswers,
  buildAiCheckSystemPrompt,
  isIdentifierField,
  parseAiCheckFindings,
} from "./application-ai-check";

function field(fieldName: string, label: string, fieldType: VisaFormFieldRow["fieldType"] = "text"): VisaFormFieldRow {
  return {
    id: fieldName,
    visaType: "UK_STANDARD_VISITOR",
    fieldName,
    label,
    fieldType,
    required: true,
    stepNumber: 1,
    stepName: "Trip",
    displayOrder: 1,
    placeholder: null,
    validationRules: { label_zh: `${label}（中文）` },
    options: fieldType === "select" ? [{ value: "TOUR", text: "Tourism" }] : null,
    conditionalLogic: null,
  };
}

const STEPS: WizardStep[] = [{
  stepNumber: 1,
  stepName: "Trip",
  fields: [
    field("uk_arrival_date", "Arrival date", "date"),
    field("uk_departure_date", "Departure date", "date"),
    field("purpose_of_visit", "Purpose", "select"),
    field("accommodation_name", "Hotel name"),
    field("passport_number", "Passport number"),
    field("surname", "Surname"),
    field("email_address", "Email"),
    field("home_address_line1", "Home address"),
    field("passport_expiry_date", "Passport expiry", "date"),
  ],
}];

describe("buildAiCheckAnswers", () => {
  it("keeps trip facts, maps options to text and drops identifiers and blanks", () => {
    const answers = buildAiCheckAnswers(STEPS, {
      uk_arrival_date: "2027-01-20",
      uk_departure_date: "2027-01-10",
      purpose_of_visit: "TOUR",
      accommodation_name: "Hilton",
      passport_number: "E12345678",
      surname: "TESTER",
      email_address: "someone@example.com",
      home_address_line1: "1 Test Road",
      passport_expiry_date: "2027-02-01",
      unknown_field: "ignored",
      uk_arrival_date__1: "",
    });

    expect(answers.map((answer) => answer.fieldName)).toEqual([
      "uk_arrival_date",
      "uk_departure_date",
      "purpose_of_visit",
      "accommodation_name",
      "passport_expiry_date",
    ]);
    expect(answers.find((answer) => answer.fieldName === "purpose_of_visit")?.value).toBe("Tourism");
    expect(answers[0].label).toBe("Arrival date / Arrival date（中文）");
    expect(JSON.stringify(answers)).not.toMatch(/E12345678|TESTER|example\.com|Test Road/);
  });

  it("sends 'does not apply' and 'do not know' as words, not internal codes", () => {
    const sentinels = { accommodation_name: "DOES_NOT_APPLY", purpose_of_visit: "do_not_know" };
    const answers = buildAiCheckAnswers(STEPS, sentinels, "zh");
    expect(answers.map((answer) => answer.value)).toEqual(["不适用", "不知道"]);
    expect(buildAiCheckAnswers(STEPS, sentinels).map((answer) => answer.value)).toEqual([
      "Does not apply",
      "Do not know",
    ]);
    expect(JSON.stringify(answers)).not.toMatch(/DOES_NOT_APPLY|do_not_know/i);
  });

  it("recognises identifier fields, including repeated instances", () => {
    expect(isIdentifierField("passport_number")).toBe(true);
    expect(isIdentifierField("given_names__2")).toBe(true);
    expect(isIdentifierField("phone_number")).toBe(true);
    expect(isIdentifierField("passport_expiry_date")).toBe(false);
    expect(isIdentifierField("accommodation_name")).toBe(false);
    expect(isIdentifierField("bank_account_number")).toBe(true);
    expect(isIdentifierField("account_holder_name")).toBe(true);
    expect(isIdentifierField("iban")).toBe(true);
    expect(isIdentifierField("account_balance")).toBe(false);
    expect(isIdentifierField("bank_balance")).toBe(false);
    expect(isIdentifierField("monthly_income")).toBe(false);
  });
});

describe("parseAiCheckFindings", () => {
  const answers = buildAiCheckAnswers(STEPS, { uk_departure_date: "2027-01-10" });

  it("labels known fields, turns unknown ones into general notes and drops junk", () => {
    const findings = parseAiCheckFindings(JSON.stringify({
      findings: [
        { fieldName: "uk_departure_date", severity: "warning", message: " Departure is before arrival. " },
        { fieldName: "made_up", severity: "critical", message: "General note." },
        { fieldName: "uk_departure_date", severity: "info", message: "" },
        "not an object",
      ],
    }), answers);

    expect(findings).toEqual([
      { fieldName: "uk_departure_date", label: "Departure date / Departure date（中文）", severity: "warning", message: "Departure is before arrival." },
      { fieldName: null, label: null, severity: "info", message: "General note." },
    ]);
  });

  it("returns nothing for missing or invalid model output", () => {
    expect(parseAiCheckFindings(null, answers)).toEqual([]);
    expect(parseAiCheckFindings("not json", answers)).toEqual([]);
    expect(parseAiCheckFindings(JSON.stringify({ findings: "x" }), answers)).toEqual([]);
  });
});

describe("buildAiCheckSystemPrompt", () => {
  it("asks for conflicts only, in the interface language", () => {
    expect(buildAiCheckSystemPrompt("zh")).toContain("Simplified Chinese");
    expect(buildAiCheckSystemPrompt("en")).toContain("Do NOT report missing or blank fields");
  });
});
