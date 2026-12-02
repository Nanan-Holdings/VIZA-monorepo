import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { DynamicStepForm } from "@/components/dynamic-step-form";
import type { VisaFormFieldRow, WizardStep } from "@/types/visa-form-fields";

beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  const elementPrototype = Element.prototype as Element & Partial<{
    scrollIntoView: () => void;
    hasPointerCapture: () => boolean;
    setPointerCapture: () => void;
    releasePointerCapture: () => void;
  }>;
  elementPrototype.scrollIntoView ??= vi.fn();
  elementPrototype.hasPointerCapture ??= vi.fn(() => false);
  elementPrototype.setPointerCapture ??= vi.fn();
  elementPrototype.releasePointerCapture ??= vi.fn();
});

let mockLocale = "en";

vi.mock("next-intl", () => ({
  useLocale: () => mockLocale,
  useTranslations: () => Object.assign((key: string) => key, { has: () => false }),
}));
vi.mock("@/components/field-guidance-panel", () => ({
  FieldGuidancePanel: () => <div data-testid="field-guidance-panel" />,
}));
vi.mock("@/lib/chinese-conversion", () => ({
  convertSimplifiedToTraditional: async (value: string) => value,
}));

function field(visaType: string, stepNumber: number, overrides: Partial<VisaFormFieldRow>): VisaFormFieldRow {
  return {
    id: `field-${overrides.fieldName}`,
    visaType,
    fieldName: "placeholder",
    label: overrides.fieldName ?? "Field",
    fieldType: "text",
    required: false,
    stepNumber,
    stepName: "Accommodation",
    displayOrder: 1,
    placeholder: null,
    validationRules: null,
    options: null,
    conditionalLogic: null,
    ...overrides,
  };
}

function stepFor(fields: VisaFormFieldRow[], stepNumber: number): WizardStep {
  return {
    stepNumber,
    stepName: "Accommodation",
    fields: fields.map((candidate, index) => ({ ...candidate, displayOrder: index + 1 })),
  };
}

const usStep = stepFor([
  field("DS160", 3, { fieldName: "us_address_street1", validationRules: { maxLength: 40 } }),
  field("DS160", 3, { fieldName: "us_address_city", validationRules: { maxLength: 20 } }),
  field("DS160", 3, {
    fieldName: "us_address_state",
    fieldType: "select",
    validationRules: { source: "US_STATES" },
    options: [{ value: "", text: "Select a state" }],
  }),
  field("DS160", 3, { fieldName: "us_address_zip", validationRules: { maxLength: 10, pattern: "^[0-9]{5}(-[0-9]{4})?$" } }),
], 3);

const franceStep = stepFor([
  field("EU_SCHENGEN_C_SHORT_STAY", 9, { fieldName: "accommodation_name", validationRules: { maxLength: 100 } }),
  field("EU_SCHENGEN_C_SHORT_STAY", 9, { fieldName: "accommodation_address_line_1", validationRules: { maxLength: 100 } }),
  field("EU_SCHENGEN_C_SHORT_STAY", 9, { fieldName: "accommodation_postcode", validationRules: { maxLength: 10 } }),
  field("EU_SCHENGEN_C_SHORT_STAY", 9, { fieldName: "accommodation_city", validationRules: { maxLength: 60 } }),
], 9);

const fetchMock = vi.fn();

function mockLookup(body: Record<string, unknown>, status = 200) {
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    if (String(input) === "/api/address-lookup") {
      return new Response(JSON.stringify(body), { status });
    }
    return new Response("{}", { status: 200 });
  });
}

function lookupCalls() {
  return fetchMock.mock.calls.filter(([input]) => String(input) === "/api/address-lookup");
}

describe("DynamicStepForm address autofill", () => {
  afterEach(() => {
    mockLocale = "en";
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it("fills the empty US city, state and ZIP from the street address", async () => {
    vi.stubGlobal("fetch", fetchMock);
    mockLookup({ ok: true, city: "San Francisco", state: "CA", postcode: "94105" });
    const onDraftChange = vi.fn();
    render(
      <DynamicStepForm
        step={usStep}
        prefill={{ us_address_street1: "1 Market St" }}
        onComplete={vi.fn()}
        onDraftChange={onDraftChange}
        country="united_states"
        visaType="DS160"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Fill city, state and postcode from the address" }));

    await waitFor(() => expect(onDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({
      us_address_city: "San Francisco",
      us_address_state: "CA",
      us_address_zip: "94105",
    })));
    expect(JSON.parse(String(lookupCalls()[0]?.[1]?.body))).toEqual({
      country: "US", query: "1 Market St", postcode: "",
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Filled: San Francisco / CA / 94105");
  });

  it("never overwrites a France postcode the applicant already typed", async () => {
    vi.stubGlobal("fetch", fetchMock);
    mockLookup({ ok: true, city: "Paris", state: "Île-de-France", postcode: "75008" });
    const onDraftChange = vi.fn();
    render(
      <DynamicStepForm
        step={franceStep}
        prefill={{ accommodation_name: "Hôtel du Louvre", accommodation_postcode: "75001" }}
        onComplete={vi.fn()}
        onDraftChange={onDraftChange}
        country="france"
        visaType="EU_SCHENGEN_C_SHORT_STAY"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Fill city and postcode from the address" }));

    await waitFor(() => expect(onDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({
      accommodation_city: "Paris",
      accommodation_postcode: "75001",
    })));
    expect(JSON.parse(String(lookupCalls()[0]?.[1]?.body))).toEqual({
      country: "FR", query: "Hôtel du Louvre", postcode: "75001",
    });
  });

  it("shows a message and changes nothing when the address is not found", async () => {
    vi.stubGlobal("fetch", fetchMock);
    mockLookup({ error: "Address not found." }, 404);
    const onDraftChange = vi.fn();
    render(
      <DynamicStepForm
        step={usStep}
        prefill={{ us_address_street1: "Nowhere" }}
        onComplete={vi.fn()}
        onDraftChange={onDraftChange}
        country="united_states"
        visaType="DS160"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Fill city, state and postcode from the address" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Address not found");
    expect(onDraftChange).not.toHaveBeenCalledWith(expect.objectContaining({ us_address_city: expect.stringMatching(/.+/) }));
  });

  it("fills a UK repeat row's town from its postcode in the Chinese interface", async () => {
    mockLocale = "zh";
    vi.stubGlobal("fetch", fetchMock);
    mockLookup({ ok: true, city: "London", state: "England", postcode: "SW1A 1AA" });
    const onDraftChange = vi.fn();
    const ukStep = stepFor([
      field("UK_STANDARD_VISITOR", 5, { fieldName: "uk_accommodation_address_line_1", validationRules: { maxLength: 100 } }),
      field("UK_STANDARD_VISITOR", 5, { fieldName: "uk_accommodation_city", validationRules: { maxLength: 60 } }),
      field("UK_STANDARD_VISITOR", 5, { fieldName: "uk_accommodation_postcode", validationRules: { maxLength: 10 } }),
    ], 5);
    render(
      <DynamicStepForm
        step={ukStep}
        prefill={{ uk_accommodation_postcode: "SW1A 1AA" }}
        onComplete={vi.fn()}
        onDraftChange={onDraftChange}
        country="united_kingdom"
        visaType="UK_STANDARD_VISITOR"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "根据地址自动填写城市/邮编" }));
    await waitFor(() => expect(onDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({
      uk_accommodation_city: "London",
    })));
    expect(JSON.parse(String(lookupCalls()[0]?.[1]?.body))).toEqual({
      country: "GB", query: "", postcode: "SW1A 1AA",
    });
    expect(await screen.findByRole("status")).toHaveTextContent("已自动填写：London");
  });

  it("does not offer the action on another Schengen country's form", () => {
    render(
      <DynamicStepForm
        step={franceStep}
        prefill={{}}
        onComplete={vi.fn()}
        country="germany"
        visaType="EU_SCHENGEN_C_SHORT_STAY"
      />,
    );
    expect(screen.queryByRole("button", { name: /from the address/ })).toBeNull();
  });
});
