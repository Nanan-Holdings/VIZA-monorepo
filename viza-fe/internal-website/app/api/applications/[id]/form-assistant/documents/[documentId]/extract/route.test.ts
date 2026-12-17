// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bankStatementScanPdf, flightTicketPdf } from "@/lib/form-assistant/test-document-samples";

const mocks = vi.hoisted(() => ({
  requireOwnedApplication: vi.fn(),
  loadAssistantSchema: vi.fn(),
  loadAssistantAnswers: vi.fn(),
  writes: [] as string[],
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
  getMissingDynamicFormFields: () => [{ fieldName: "arrival_flight_number" }, { fieldName: "arrival_date" }],
}));

import { POST } from "./route";

function adminWith(filename: string, bytes: Uint8Array) {
  return {
    from(table: string) {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({
          data: { id: "doc-1", application_id: "app-1", document_type: "flight_ticket", storage_path: `p/${filename}`, filename, status: "uploaded" },
        }),
        insert: async () => {
          mocks.writes.push(table);
          return { error: null };
        },
        update: () => {
          mocks.writes.push(table);
          return chain;
        },
      };
      return chain;
    },
    storage: { from: () => ({ download: async () => ({ data: new Blob([new Uint8Array(bytes)]), error: null }) }) },
  };
}

function owned(filename: string, bytes: Uint8Array) {
  mocks.requireOwnedApplication.mockResolvedValue({
    admin: adminWith(filename, bytes),
    user: { id: `user-${Math.random()}` },
    application: { id: "app-1", applicant_id: "applicant-1", country: "united-kingdom", visa_type: "UK_STANDARD_VISITOR" },
    formAssistantReadOnly: false,
  });
}

function call() {
  return POST(new Request("http://localhost/x?locale=zh", { method: "POST" }), {
    params: Promise.resolve({ id: "app-1", documentId: "doc-1" }),
  });
}

function deepSeekReply(patches: Array<{ fieldName: string; value: string; confidence: string }>) {
  return vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    choices: [{ message: { content: JSON.stringify({ patches }) } }],
  }));
}

beforeEach(() => {
  mocks.writes.length = 0;
  vi.stubEnv("DEEPSEEK_API_KEY", "ds-test");
  mocks.loadAssistantSchema.mockResolvedValue([{ stepNumber: 1, stepName: "Trip", fields: [
    { fieldName: "arrival_flight_number", label: "Flight number", fieldType: "text", options: null, validationRules: { label_zh: "航班号" } },
    { fieldName: "arrival_date", label: "Arrival date", fieldType: "date", options: null, validationRules: null },
  ] }]);
  mocks.loadAssistantAnswers.mockResolvedValue({});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("document extraction", () => {
  it("proposes answers from an image without saving anything", async () => {
    owned("ticket.png", new Uint8Array([1, 2, 3]));
    const fetchMock = deepSeekReply([{ fieldName: "arrival_flight_number", value: "SQ322", confidence: "high" }]);
    vi.stubGlobal("fetch", fetchMock);

    const body = await (await call()).json();

    expect(fetchMock.mock.calls[0][0]).toBe("https://api.deepseek.com/chat/completions");
    const request = String(fetchMock.mock.calls[0][1]?.body);
    expect(request).toContain("data:image/png;base64,");
    expect(request).toContain("united-kingdom");
    expect(body).toMatchObject({
      read: "image",
      proposals: [{ fieldName: "arrival_flight_number", label: "航班号", value: "SQ322", confidence: "high" }],
    });
    expect(mocks.writes).toEqual([]);
  });

  it("reads a PDF's text layer and sends text, not an image", async () => {
    owned("ticket.pdf", await flightTicketPdf());
    const fetchMock = deepSeekReply([{ fieldName: "arrival_date", value: "2027-01-21", confidence: "high" }]);
    vi.stubGlobal("fetch", fetchMock);

    const body = await (await call()).json();

    const request = String(fetchMock.mock.calls[0][1]?.body);
    expect(request).toContain("SQ322");
    expect(request).not.toContain("image_url");
    expect(body.read).toBe("pdf_text");
  });

  it("renders the first page of a scanned PDF and sends it as an image", async () => {
    owned("statement.pdf", await bankStatementScanPdf());
    const fetchMock = deepSeekReply([]);
    vi.stubGlobal("fetch", fetchMock);

    const body = await (await call()).json();

    expect(String(fetchMock.mock.calls[0][1]?.body)).toContain("data:image/png;base64,");
    expect(body).toEqual({ proposals: [], read: "pdf_scan" });
  });

  it("drops proposals that fail the field's rules or are not missing fields", async () => {
    owned("ticket.png", new Uint8Array([1]));
    vi.stubGlobal("fetch", deepSeekReply([
      { fieldName: "arrival_date", value: "21 Jan 2027", confidence: "high" },
      { fieldName: "passport_number", value: "X1234567", confidence: "high" },
      { fieldName: "arrival_flight_number", value: "SQ322", confidence: "low" },
    ]));

    const body = await (await call()).json();

    expect(body.proposals).toEqual([expect.objectContaining({ fieldName: "arrival_flight_number", confidence: "low" })]);
  });

  it("reports an unreadable PDF instead of calling the model", async () => {
    owned("broken.pdf", new TextEncoder().encode("not a pdf"));
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);

    const response = await call();

    expect(response.status).toBe(422);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is not configured without a DeepSeek key", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    owned("ticket.png", new Uint8Array([1]));
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);

    expect((await call()).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
