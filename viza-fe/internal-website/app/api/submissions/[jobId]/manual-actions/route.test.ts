import { beforeEach, describe, expect, it, vi } from "vitest";

const { createAdminClient, createClient } = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient }));
vi.mock("@/lib/supabase/server", () => ({ createClient }));

import { GET } from "./route";

type Result = { data: unknown; error: { message: string; code?: string } | null };

function single(result: Result) {
  const builder = {
    select: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    maybeSingle: vi.fn(async () => result),
  };
  return builder;
}

function list(result: Result) {
  const builder = {
    select: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    order: vi.fn(async () => result),
  };
  return builder;
}

const MISSING = { message: "relation \"public.france_live_manual_actions\" does not exist", code: "42P01" };

function setUp(actionTables: Record<string, Result>) {
  createClient.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
  });
  createAdminClient.mockReturnValue({
    from: vi.fn((table: string) => {
      if (table === "applicant_profiles") return single({ data: { id: "profile-1" }, error: null });
      if (table === "submission_queue") {
        return single({
          data: { id: "job-1", application_id: "app-1", status: "fv_prefilled", mode: "live_assisted", provider: "france_visas_live" },
          error: null,
        });
      }
      if (table === "applications") {
        return single({
          data: { id: "app-1", applicant_id: "profile-1", country: "france", visa_type: "EU_SCHENGEN_C_SHORT_STAY" },
          error: null,
        });
      }
      return list(actionTables[table] ?? { data: [], error: null });
    }),
  });
}

const params = { params: Promise.resolve({ jobId: "job-1" }) };

describe("GET submission manual actions", () => {
  beforeEach(() => {
    createAdminClient.mockReset();
    createClient.mockReset();
  });

  it("answers with no actions when the main table is readable and the France fallback table is missing", async () => {
    setUp({
      submission_manual_actions: { data: [], error: null },
      france_live_manual_actions: { data: null, error: MISSING },
    });
    const response = await GET(new Request("http://localhost"), params);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, jobId: "job-1", manualActions: [] });
  });

  it("returns pending actions from the main table", async () => {
    setUp({
      submission_manual_actions: {
        data: [{
          id: "action-1",
          submission_queue_id: "job-1",
          application_id: "app-1",
          country: "france",
          action_type: "captcha_required",
          status: "pending",
          instruction: "Solve the CAPTCHA",
          screenshot_url: null,
          metadata: { captchaAnswer: "x" },
          created_at: "2026-12-01T00:00:00Z",
          completed_at: null,
          expires_at: null,
        }],
        error: null,
      },
      france_live_manual_actions: { data: null, error: MISSING },
    });
    const response = await GET(new Request("http://localhost"), params);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.manualActions).toHaveLength(1);
    expect(body.manualActions[0]).toMatchObject({ id: "action-1", status: "pending", metadata: { captchaAnswer: "<redacted>" } });
  });

  it("reports the schema as not ready only when no table can be read", async () => {
    setUp({
      submission_manual_actions: { data: null, error: { message: "relation \"submission_manual_actions\" does not exist" } },
      france_live_manual_actions: { data: null, error: MISSING },
    });
    const response = await GET(new Request("http://localhost"), params);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "manual_actions_schema_not_ready" });
  });
});
