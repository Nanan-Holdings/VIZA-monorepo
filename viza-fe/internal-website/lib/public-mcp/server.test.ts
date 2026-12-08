import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const field = (name: string, step: number, extra: Record<string, unknown> = {}) => ({
  name,
  labelEn: name,
  labelZh: null,
  type: "select",
  required: true,
  step,
  stepName: `Step ${step}`,
  order: 1,
  placeholder: null,
  validation: { maxLength: 9 },
  options: [{ value: "SGP", labelEn: "Singapore", labelZh: "新加坡" }],
  optionCount: 1,
  showIf: null,
  ...extra,
});

vi.mock("./data", () => ({
  getFormFieldIndex: vi.fn(async () => new Map([["TH_TDAC_ARRIVAL_CARD", [field("nationality", 1), field("flight_no", 2, { type: "text", options: null, optionCount: 0 })]]])),
  getEntryRules: vi.fn(async () => [
    {
      destination: "thailand", passportIso3: "CHN", passportType: "ordinary", purpose: "tourism", outcome: "visa_exempt",
      reviewed: true, maxStayDays: 60, visaType: null, arrivalCards: ["TH_TDAC_ARRIVAL_CARD"], conditions: { tdac_required: true },
      sourceUrl: "https://example.go.th", effectiveFrom: "2024-07-15", verifiedAt: "2026-08-04T00:00:00Z",
    },
    {
      destination: "japan", passportIso3: "CHN", passportType: "ordinary", purpose: "tourism", outcome: "unknown",
      reviewed: false, maxStayDays: null, visaType: null, arrivalCards: [], conditions: {},
      sourceUrl: "https://example.go.jp", effectiveFrom: null, verifiedAt: "2026-08-04T00:00:00Z",
    },
  ]),
  getOfficialSources: vi.fn(async () => []),
  getPortalStatus: vi.fn(async () => [
    { key: "thailand", name: "Thailand", type: "government_portal", status: "ok", url: "https://tdac", latencyMs: 300, lastCheckedAt: "x", lastOkAt: "x", lastFailureAt: null, statusSince: "x" },
    { key: "viza_web", name: "VIZA", type: "platform", status: "ok", url: null, latencyMs: 1, lastCheckedAt: "x", lastOkAt: "x", lastFailureAt: null, statusSince: "x" },
  ]),
  getPortalIncidents: vi.fn(async () => [{ portal: "india", severity: "down", status: "resolved", startedAt: "a", resolvedAt: "b", minutes: 60, summary: "India is unavailable" }]),
  searchKnowledge: vi.fn(async () => []),
}));

import { handleMcpPayload } from "./server";
import { hashApiKey, resolveAccess, type Access } from "./access";

const free: Access = { plan: "free", keyId: null, keyName: null, invalidKey: false };
const pro: Access = { plan: "pro", keyId: "acme", keyName: "Acme", invalidKey: false };

async function call(name: string, args: Record<string, unknown>, access = free) {
  const response = await handleMcpPayload({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, access) as { result: { isError?: boolean; structuredContent: Record<string, unknown> } };
  return response.result;
}

describe("public MCP protocol", () => {
  it("negotiates a supported protocol version and falls back to the newest", async () => {
    const known = await handleMcpPayload({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }, free) as { result: { protocolVersion: string; capabilities: unknown } };
    expect(known.result.protocolVersion).toBe("2025-03-26");
    expect(known.result.capabilities).toEqual({ tools: { listChanged: false } });
    const unknown = await handleMcpPayload({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } }, free) as { result: { protocolVersion: string } };
    expect(unknown.result.protocolVersion).toBe("2025-11-25");
  });

  it("answers notifications with nothing and unknown methods with -32601", async () => {
    expect(await handleMcpPayload({ jsonrpc: "2.0", method: "notifications/initialized" }, free)).toBeNull();
    const missing = await handleMcpPayload({ jsonrpc: "2.0", id: 3, method: "nope" }, free) as { error: { code: number } };
    expect(missing.error.code).toBe(-32601);
  });

  it("lists read-only tools", async () => {
    const response = await handleMcpPayload({ jsonrpc: "2.0", id: 4, method: "tools/list" }, free) as { result: { tools: { name: string; annotations: { readOnlyHint: boolean } }[] } };
    const names = response.result.tools.map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(["list_destinations", "check_entry_requirements", "get_form_overview", "get_portal_status", "search_visa_knowledge", "get_form_schema", "get_portal_incidents"]));
    expect(response.result.tools.every((tool) => tool.annotations.readOnlyHint)).toBe(true);
  });
});

describe("public MCP tools", () => {
  it("returns a reviewed entry rule with its arrival card", async () => {
    const result = await call("check_entry_requirements", { passport: "China", destination: "Thailand" });
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toMatchObject({ passport: "CHN", destination: "thailand", outcome: "visa_exempt", max_stay_days: 60 });
    expect((result.structuredContent.arrival_cards_required as { code: string }[])[0].code).toBe("TH_TDAC_ARRIVAL_CARD");
  });

  it("never presents an unreviewed rule as an answer", async () => {
    const result = await call("check_entry_requirements", { passport: "CHN", destination: "Japan" });
    expect(result.structuredContent).toMatchObject({ outcome: "not_reviewed", max_stay_days: null, reviewed: false });
  });

  it("gives the free overview without option values", async () => {
    const result = await call("get_form_overview", { product: "TDAC" });
    const steps = result.structuredContent.steps as { fields: Record<string, unknown>[] }[];
    expect(steps).toHaveLength(2);
    expect(steps[0].fields[0]).not.toHaveProperty("validation");
    expect(JSON.stringify(steps)).not.toContain("SGP");
  });

  it("keeps the full schema and incidents behind a key", async () => {
    const locked = await call("get_form_schema", { product: "TH_TDAC_ARRIVAL_CARD" });
    expect(locked.isError).toBe(true);
    expect(locked.structuredContent.plan_required).toBe("pro");
    const open = await call("get_form_schema", { product: "TH_TDAC_ARRIVAL_CARD" }, pro);
    expect(JSON.stringify(open.structuredContent)).toContain("SGP");
    const incidents = await call("get_portal_incidents", { destination: "India", days: 1 }, pro);
    expect(incidents.structuredContent).toMatchObject({ portal: "india", minutes_down: 60 });
  });

  it("only reports government portals and rejects bad input", async () => {
    const status = await call("get_portal_status", {});
    expect((status.structuredContent.portals as unknown[]).length).toBe(1);
    const bad = await call("get_form_overview", {});
    expect(bad.isError).toBe(true);
    const unknown = await call("get_form_overview", { product: "XX_NOTHING" });
    expect(unknown.isError).toBe(true);
  });
});

describe("API keys", () => {
  it("accepts only a configured key hash", () => {
    const key = "viza_live_test_key";
    vi.stubEnv("VIZA_API_KEYS", JSON.stringify([{ id: "acme", name: "Acme", plan: "pro", sha256: hashApiKey(key) }]));
    expect(resolveAccess(new Headers({ authorization: `Bearer ${key}` })).plan).toBe("pro");
    expect(resolveAccess(new Headers({ "x-api-key": key })).keyId).toBe("acme");
    const wrong = resolveAccess(new Headers({ authorization: "Bearer viza_live_wrong" }));
    expect(wrong).toMatchObject({ plan: "free", invalidKey: true });
    expect(resolveAccess(new Headers()).invalidKey).toBe(false);
    vi.unstubAllEnvs();
  });
});
