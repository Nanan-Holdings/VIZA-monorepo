// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { VisaFormFieldRow, WizardStep } from "@/types/visa-form-fields";
import { requiredFormProgress } from "./required-progress.server";

function field(fieldName: string, required = true): VisaFormFieldRow {
  return {
    id: fieldName,
    visaType: "UK_STANDARD_VISITOR",
    fieldName,
    label: fieldName,
    fieldType: "text",
    required,
    stepNumber: 1,
    stepName: "Trip",
    displayOrder: 1,
    placeholder: null,
    validationRules: null,
    options: null,
    conditionalLogic: null,
  };
}

const STEPS: WizardStep[] = [{
  stepNumber: 1,
  stepName: "Trip",
  fields: [field("surname"), field("given_names"), field("arrival_date"), field("notes", false)],
}];

describe("requiredFormProgress", () => {
  it("counts required form fields, not every saved answer row", () => {
    const progress = requiredFormProgress(STEPS, [
      { field_name: "surname", value_text: "TESTER" },
      // Profile prefill stores the same facts under names this form does not use.
      { field_name: "surname_en", value_text: "TESTER" },
      { field_name: "passportNumber", value_text: "E00000000" },
      { field_name: "passport_no_en", value_text: "E00000000" },
      { field_name: "notes", value_text: "optional" },
      { field_name: "given_names", value_text: "  " },
    ]);
    expect(progress).toEqual({ completed: 1, total: 3 });
  });

  it("is unknown without a form to count against", () => {
    expect(requiredFormProgress(null, [{ field_name: "surname", value_text: "TESTER" }])).toBeNull();
    expect(requiredFormProgress([], [])).toBeNull();
  });
});
