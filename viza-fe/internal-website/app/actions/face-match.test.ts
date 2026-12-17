import { beforeEach, describe, expect, it, vi } from "vitest";

const createAdminClientMock = vi.hoisted(() => vi.fn());
const createClientMock = vi.hoisted(() => vi.fn());
const compareFacesMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: createAdminClientMock }));
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("@/lib/face/match", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/face/match")>()),
  compareFaces: compareFacesMock,
}));

import { runFaceMatch } from "./face-match";

type QueryResult = { data: unknown; error: { message: string } | null };

function query(result: QueryResult) {
  const builder: Record<string, unknown> & { then?: unknown } = {};
  builder.select = vi.fn(() => builder);
  builder.eq = vi.fn(() => builder);
  builder.in = vi.fn(() => builder);
  builder.order = vi.fn(() => builder);
  builder.limit = vi.fn(() => builder);
  builder.update = vi.fn(() => builder);
  builder.insert = vi.fn(() => Promise.resolve(result));
  builder.maybeSingle = vi.fn().mockResolvedValue(result);
  builder.then = (resolve: (value: QueryResult) => unknown, reject?: (reason: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return builder;
}

describe("runFaceMatch runner pause fencing", () => {
  beforeEach(() => {
    compareFacesMock.mockReset();
    createClientMock.mockReset();
    createAdminClientMock.mockReset();
    compareFacesMock.mockResolvedValue({ score: 0.4, provider: "mock" });
    createClientMock.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "auth-user" } } }) },
    });
  });

  it("pauses runner jobs through the capability RPC while preserving queue pause", async () => {
    const appQuery = query({ data: { id: "app-1", applicant_id: "applicant-1" }, error: null });
    const profileQuery = query({ data: { id: "applicant-1" }, error: null });
    const documentQuery = query({ data: { storage_path: "doc/path" }, error: null });
    const auditQuery = query({ data: null, error: null });
    const rpc = vi.fn().mockResolvedValue({ data: 1, error: null });
    const tables: string[] = [];
    let appCalls = 0;
    const admin = {
      rpc,
      from: vi.fn((table: string) => {
        tables.push(table);
        if (table === "applications") {
          appCalls += 1;
          return appQuery;
        }
        if (table === "applicant_profiles") return profileQuery;
        if (table === "application_documents") return documentQuery;
        if (table === "face_match_audit") return auditQuery;
        throw new Error(`unexpected direct table access: ${table}`);
      }),
      storage: {
        from: vi.fn(() => ({
          download: vi.fn().mockResolvedValue({
            data: { arrayBuffer: vi.fn().mockResolvedValue(new TextEncoder().encode("image").buffer) },
            error: null,
          }),
        })),
      },
    };
    createAdminClientMock.mockReturnValue(admin);

    // A low score asks for staff review; it is never a rejection.
    await expect(runFaceMatch("app-1")).resolves.toMatchObject({ ok: true, decision: "staff_review" });
    expect(rpc).toHaveBeenCalledWith("pause_runner_jobs_for_review", {
      p_application_id: "app-1",
      p_reason: "face_match_staff_review:0.40",
    });
    expect(tables).not.toContain("submission_queue");
    expect(tables.filter((table) => table === "applications")).toHaveLength(1);
    expect(tables).not.toContain("runner_job");
  });

  it("surfaces pause RPC errors instead of issuing a direct runner update", async () => {
    const appQuery = query({ data: { id: "app-1", applicant_id: "applicant-1" }, error: null });
    const profileQuery = query({ data: { id: "applicant-1" }, error: null });
    const documentQuery = query({ data: { storage_path: "doc/path" }, error: null });
    const auditQuery = query({ data: null, error: null });
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: "pause unavailable" } });
    const tables: string[] = [];
    let appCalls = 0;
    const admin = {
      rpc,
      from: vi.fn((table: string) => {
        tables.push(table);
        if (table === "applications") {
          appCalls += 1;
          return appQuery;
        }
        if (table === "applicant_profiles") return profileQuery;
        if (table === "application_documents") return documentQuery;
        if (table === "face_match_audit") return auditQuery;
        throw new Error(`unexpected direct table access: ${table}`);
      }),
      storage: {
        from: vi.fn(() => ({
          download: vi.fn().mockResolvedValue({
            data: { arrayBuffer: vi.fn().mockResolvedValue(new TextEncoder().encode("image").buffer) },
            error: null,
          }),
        })),
      },
    };
    createAdminClientMock.mockReturnValue(admin);

    await expect(runFaceMatch("app-1")).rejects.toThrow("runner_job pause: pause unavailable");
    expect(tables).not.toContain("runner_job");
  });

  function adminFor(rpc: ReturnType<typeof vi.fn>, tables: string[], auditQuery = query({ data: null, error: null })) {
    let appCalls = 0;
    return {
      rpc,
      from: vi.fn((table: string) => {
        tables.push(table);
        if (table === "applications") {
          appCalls += 1;
          return query({ data: { id: "app-1", applicant_id: "applicant-1" }, error: null });
        }
        if (table === "applicant_profiles") return query({ data: { id: "applicant-1" }, error: null });
        if (table === "application_documents") return query({ data: { storage_path: "doc/path" }, error: null });
        if (table === "face_match_audit") return auditQuery;
        throw new Error(`unexpected direct table access: ${table} (${appCalls})`);
      }),
      storage: {
        from: vi.fn(() => ({
          download: vi.fn().mockResolvedValue({
            data: { arrayBuffer: vi.fn().mockResolvedValue(new TextEncoder().encode("image").buffer) },
            error: null,
          }),
        })),
      },
    };
  }

  it("asks for staff review when the portrait shows several faces, even with a high score", async () => {
    compareFacesMock.mockResolvedValue({ score: 0.95, provider: "deepseek_vision", concerns: ["multiple_faces_in_portrait"] });
    const rpc = vi.fn().mockResolvedValue({ data: 1, error: null });
    createAdminClientMock.mockReturnValue(adminFor(rpc, []));

    await expect(runFaceMatch("app-1")).resolves.toMatchObject({
      ok: true,
      decision: "staff_review",
      concerns: ["multiple_faces_in_portrait"],
    });
    expect(rpc).toHaveBeenCalledWith("pause_runner_jobs_for_review", {
      p_application_id: "app-1",
      p_reason: "face_match_staff_review:0.95,multiple_faces_in_portrait",
    });
  });

  it("approves a clear match without pausing anything", async () => {
    compareFacesMock.mockResolvedValue({ score: 0.93, provider: "deepseek_vision", concerns: [] });
    const rpc = vi.fn();
    createAdminClientMock.mockReturnValue(adminFor(rpc, []));

    await expect(runFaceMatch("app-1")).resolves.toMatchObject({ ok: true, decision: "auto_approve" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("reports a provider outage as a retry, without an audit row or a pause", async () => {
    compareFacesMock.mockRejectedValue(new Error("Face match did not answer within 30 s"));
    const rpc = vi.fn();
    const tables: string[] = [];
    createAdminClientMock.mockReturnValue(adminFor(rpc, tables));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await expect(runFaceMatch("app-1")).resolves.toMatchObject({ ok: false, reason: expect.stringContaining("try again") });
    expect(tables).not.toContain("face_match_audit");
    expect(rpc).not.toHaveBeenCalled();
  });
});
