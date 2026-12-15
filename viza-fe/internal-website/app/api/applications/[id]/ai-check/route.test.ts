// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireOwnedApplication: vi.fn(),
  loadAssistantSchema: vi.fn(),
  loadAssistantAnswers: vi.fn(),
  loadAssistantSession: vi.fn(),
  activeKnowledgeRelease: vi.fn(),
  loadApplicationKnowledge: vi.fn(),
  generateDeepSeekJson: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/form-assistant/server-context", () => ({
  requireOwnedApplication: mocks.requireOwnedApplication,
  loadAssistantSchema: mocks.loadAssistantSchema,
  loadAssistantAnswers: mocks.loadAssistantAnswers,
}));
vi.mock("@/lib/form-assistant/service", () => ({
  loadAssistantSession: mocks.loadAssistantSession,
  activeKnowledgeRelease: mocks.activeKnowledgeRelease,
  formAssistantTimeZone: () => "Europe/London",
}));
vi.mock("@/lib/form-assistant/knowledge", () => ({ loadApplicationKnowledge: mocks.loadApplicationKnowledge }));
vi.mock("@/lib/ai/deepseek-json", () => ({ generateDeepSeekJson: mocks.generateDeepSeekJson }));

import { POST } from "./route";

function call(id = "app-1", locale = "zh") {
  return POST(
    new Request(`http://localhost/api/applications/${id}/ai-check`, { method: "POST", body: JSON.stringify({ locale }) }),
    { params: Promise.resolve({ id }) },
  );
}

const STEPS = [{
  stepNumber: 1,
  stepName: "Trip",
  fields: [
    { fieldName: "uk_departure_date", label: "Departure date", fieldType: "date", validationRules: null, options: null },
    { fieldName: "passport_number", label: "Passport number", fieldType: "text", validationRules: null, options: null },
  ],
}];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireOwnedApplication.mockResolvedValue({
    admin: {},
    user: { id: `user-${Math.random()}` },
    application: { id: "app-1", applicant_id: "applicant-1", country: "uk", visa_type: "UK_STANDARD_VISITOR" },
  });
  mocks.loadAssistantSchema.mockResolvedValue(STEPS);
  mocks.loadAssistantAnswers.mockResolvedValue({
    uk_departure_date: { value: "2027-01-10", source: "user_form" },
    passport_number: { value: "E12345678", source: "user_form" },
  });
  mocks.loadAssistantSession.mockResolvedValue({ knowledge_release_key: "release-1" });
  mocks.loadApplicationKnowledge.mockResolvedValue({ context: "UK visitors may stay up to 6 months.", sources: [] });
});

describe("POST /api/applications/[id]/ai-check", () => {
  it("refuses anyone who does not own the application", async () => {
    mocks.requireOwnedApplication.mockResolvedValue({ status: 403, error: "Unauthorized" });
    const response = await call();
    expect(response.status).toBe(403);
    expect(mocks.generateDeepSeekJson).not.toHaveBeenCalled();
  });

  it("sends trip facts without identifiers and returns labelled findings", async () => {
    mocks.generateDeepSeekJson.mockResolvedValue(JSON.stringify({
      findings: [{ fieldName: "uk_departure_date", severity: "warning", message: "离开日期早于入境日期。" }],
    }));
    const response = await call();
    const body = await response.json();

    expect(body).toEqual({
      aiUsed: true,
      findings: [{ fieldName: "uk_departure_date", label: "Departure date", severity: "warning", message: "离开日期早于入境日期。" }],
    });
    const request = mocks.generateDeepSeekJson.mock.calls[0][0] as { system: string; messages: Array<{ content: string }> };
    expect(request.system).toContain("Simplified Chinese");
    expect(request.messages[0].content).toContain("UK visitors may stay up to 6 months.");
    expect(request.messages[0].content).not.toContain("E12345678");
    expect(mocks.activeKnowledgeRelease).not.toHaveBeenCalled();
  });

  it("reports aiUsed false when the model is unavailable", async () => {
    mocks.generateDeepSeekJson.mockResolvedValue(null);
    const body = await (await call()).json();
    expect(body).toEqual({ findings: [], aiUsed: false });
  });
});
