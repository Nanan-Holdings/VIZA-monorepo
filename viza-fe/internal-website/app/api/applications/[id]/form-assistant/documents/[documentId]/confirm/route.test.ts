// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireOwnedApplication: vi.fn(),
  loadAssistantSchema: vi.fn(),
  loadAssistantAnswers: vi.fn(),
  inserts: [] as Array<Record<string, unknown>>,
  conflictFields: new Set<string>(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/form-assistant/server-context", () => ({
  requireOwnedApplication: mocks.requireOwnedApplication,
  loadAssistantSchema: mocks.loadAssistantSchema,
  loadAssistantAnswers: mocks.loadAssistantAnswers,
}));
vi.mock("@/lib/form-assistant/document-extraction-policy", () => ({
  getDocumentRequirements: () => [{ key: "hotel" }],
  canDocumentProposeField: (_type: string, fieldName: string) => fieldName !== "passport_number",
}));
vi.mock("@/lib/application-tab-completion", () => ({
  getMissingDynamicFormFields: () => [
    { fieldName: "hotel_name" },
    { fieldName: "arrival_date" },
    { fieldName: "passport_number" },
  ],
}));

import { POST } from "./route";

function admin() {
  return {
    from(table: string) {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({
          data: { id: "doc-1", application_id: "app-1", document_type: "hotel_booking", storage_path: "p/h.png", filename: "h.png", status: "uploaded" },
        }),
        insert: async (row: Record<string, unknown>) => {
          if (table !== "visa_application_answers") return { error: null };
          if (mocks.conflictFields.has(String(row.field_name))) {
            return { error: { code: "23505", message: "duplicate key" } };
          }
          mocks.inserts.push(row);
          return { error: null };
        },
      };
      return chain;
    },
  };
}

function confirm(values: unknown, readOnly = false) {
  mocks.requireOwnedApplication.mockResolvedValue({
    admin: admin(),
    user: { id: `user-${Math.random()}` },
    application: { id: "app-1", applicant_id: "applicant-1", country: "united-kingdom", visa_type: "UK_STANDARD_VISITOR" },
    formAssistantReadOnly: readOnly,
  });
  return POST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify({ values }) }), {
    params: Promise.resolve({ id: "app-1", documentId: "doc-1" }),
  });
}

beforeEach(() => {
  mocks.inserts.length = 0;
  mocks.conflictFields.clear();
  mocks.loadAssistantSchema.mockResolvedValue([{ stepNumber: 1, stepName: "Trip", fields: [
    { fieldName: "hotel_name", label: "Hotel name", fieldType: "text", options: null, validationRules: null },
    { fieldName: "arrival_date", label: "Arrival date", fieldType: "date", options: null, validationRules: null },
    { fieldName: "passport_number", label: "Passport number", fieldType: "text", options: null, validationRules: null },
  ] }]);
  mocks.loadAssistantAnswers.mockResolvedValue({});
});

describe("confirming document answers", () => {
  it("saves only what the applicant accepted, marked as confirmed", async () => {
    const body = await (await confirm([{ fieldName: "hotel_name", value: " The Testwell Kensington " }])).json();

    expect(body.appliedPatches).toEqual([
      { fieldName: "hotel_name", value: "The Testwell Kensington", sourceKind: "document", confidence: "high" },
    ]);
    expect(mocks.inserts).toEqual([expect.objectContaining({
      field_name: "hotel_name",
      value_text: "The Testwell Kensington",
      source: "form_assistant",
      source_metadata: expect.objectContaining({ sourceKind: "document", documentId: "doc-1", confirmedByApplicant: true }),
    })]);
  });

  it("refuses fields the document may not fill and values that break the field's rules", async () => {
    const body = await (await confirm([
      { fieldName: "passport_number", value: "X1234567" },
      { fieldName: "arrival_date", value: "21/01/2027" },
      { fieldName: "nationality", value: "GB" },
    ])).json();

    expect(body.rejected).toEqual(["passport_number", "arrival_date", "nationality"]);
    expect(mocks.inserts).toEqual([]);
  });

  it("keeps an answer the applicant typed meanwhile", async () => {
    mocks.conflictFields.add("hotel_name");
    const body = await (await confirm([{ fieldName: "hotel_name", value: "Other Hotel" }])).json();
    expect(body).toMatchObject({ appliedPatches: [], skippedConflicts: ["hotel_name"] });
  });

  it("does nothing for a submitted application or an empty request", async () => {
    expect((await confirm([{ fieldName: "hotel_name", value: "X" }], true)).status).toBe(409);
    expect((await confirm([])).status).toBe(400);
    expect(mocks.inserts).toEqual([]);
  });
});
