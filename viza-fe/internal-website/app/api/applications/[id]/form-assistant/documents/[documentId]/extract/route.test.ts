// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireOwnedApplication: vi.fn(),
  loadAssistantSchema: vi.fn(),
  loadAssistantAnswers: vi.fn(),
  inserts: [] as Array<Record<string, unknown>>,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/form-assistant/server-context", () => ({
  requireOwnedApplication: mocks.requireOwnedApplication,
  loadAssistantSchema: mocks.loadAssistantSchema,
  loadAssistantAnswers: mocks.loadAssistantAnswers,
}));
vi.mock("@/lib/form-assistant/document-extraction-policy", () => ({
  getDocumentRequirements: () => [{ key: "flight_ticket" }],
  canDocumentProposeField: () => true,
}));
vi.mock("@/lib/application-tab-completion", () => ({
  getMissingDynamicFormFields: () => [{ fieldName: "flight_number" }],
}));

import { POST } from "./route";

function adminWith(filename: string) {
  return {
    from(table: string) {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({
          data: { id: "doc-1", application_id: "app-1", document_type: "flight_ticket", storage_path: `p/${filename}`, filename, status: "uploaded" },
        }),
        insert: async (row: Record<string, unknown>) => {
          if (table === "visa_application_answers") mocks.inserts.push(row);
          return { error: null };
        },
      };
      return chain;
    },
    storage: { from: () => ({ download: async () => ({ data: new Blob([new Uint8Array([1, 2, 3])]), error: null }) }) },
  };
}

function call() {
  return POST(new Request("http://localhost/x", { method: "POST" }), {
    params: Promise.resolve({ id: "app-1", documentId: "doc-1" }),
  });
}

beforeEach(() => {
  mocks.inserts.length = 0;
  mocks.loadAssistantSchema.mockResolvedValue([{ stepNumber: 1, stepName: "Trip", fields: [{ fieldName: "flight_number", label: "Flight number", options: null }] }]);
  mocks.loadAssistantAnswers.mockResolvedValue({});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("document extraction provider choice", () => {
  it("reads images with DeepSeek vision and saves high-confidence answers", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "ds-test");
    vi.stubEnv("OPENAI_API_KEY", "");
    mocks.requireOwnedApplication.mockResolvedValue({
      admin: adminWith("ticket.png"),
      user: { id: `user-${Math.random()}` },
      application: { id: "app-1", applicant_id: "applicant-1", country: "uk", visa_type: "UK_STANDARD_VISITOR" },
    });
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      choices: [{ message: { content: JSON.stringify({ patches: [{ fieldName: "flight_number", value: "SQ322", confidence: "high" }] }) } }],
    }));
    vi.stubGlobal("fetch", fetchMock);

    const body = await (await call()).json();

    expect(fetchMock.mock.calls[0][0]).toBe("https://api.deepseek.com/chat/completions");
    expect(String(fetchMock.mock.calls[0][1]?.body)).toContain("data:image/png;base64,");
    expect(body.appliedPatches).toEqual([expect.objectContaining({ fieldName: "flight_number", value: "SQ322" })]);
    expect(mocks.inserts[0]).toMatchObject({ field_name: "flight_number", source_metadata: expect.objectContaining({ model: "deepseek-chat" }) });
  });

  it("reports PDFs as not configured when only DeepSeek is available", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "ds-test");
    vi.stubEnv("OPENAI_API_KEY", "");
    mocks.requireOwnedApplication.mockResolvedValue({
      admin: adminWith("ticket.pdf"),
      user: { id: `user-${Math.random()}` },
      application: { id: "app-1", applicant_id: "applicant-1", country: "uk", visa_type: "UK_STANDARD_VISITOR" },
    });
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);

    const response = await call();
    expect(response.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
