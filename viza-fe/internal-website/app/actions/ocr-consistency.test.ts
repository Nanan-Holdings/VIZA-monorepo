// @vitest-environment node
/**
 * Synthetic passport data only (ICAO specimen); no real applicant data.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  blob: null as Blob | null,
  storagePath: "user/app/passport.jpg",
  answers: [] as Array<{ field_name: string; value_text: string | null }>,
  updates: [] as unknown[],
  documentTypes: [] as string[],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "auth-user-1" } } }) },
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        in: (column: string, values: string[]) => {
          state.documentTypes = values;
          return query;
        },
        order: () => query,
        limit: () => query,
        maybeSingle: async () => {
          if (table === "applications") return { data: { applicant_id: "profile-1" } };
          if (table === "applicant_profiles") return { data: { id: "profile-1" } };
          return { data: { id: "doc-1", storage_path: state.storagePath, metadata: { reviewed_by: "staff-1" } } };
        },
        update: (row: unknown) => {
          state.updates.push(row);
          return query;
        },
        then: (resolve: (value: { data: unknown }) => void) =>
          resolve({ data: table === "visa_application_answers" ? state.answers : null }),
      };
      return query;
    },
    storage: {
      from: () => ({ download: async () => ({ data: state.blob, error: null }) }),
    },
  }),
}));

describe("runOcrConsistencyCheck", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubEnv("AGENT_BACKEND_URL", "http://backend.test");
    vi.stubGlobal("fetch", fetchMock);
    state.blob = new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" });
    state.storagePath = "user/app/passport.jpg";
    state.answers = [
      { field_name: "surname", value_text: "Eriksson" },
      { field_name: "given_names", value_text: "Anna Maria" },
      { field_name: "date_of_birth", value_text: "1974-08-12" },
      { field_name: "passport_number", value_text: "L898902C3" },
      { field_name: "passport_expiry_date", value_text: "2032-04-15" },
    ];
    state.updates = [];
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          error: false,
          extracted: {
            surname: "ERIKSSON",
            givenNames: "ANNA MARIA",
            dob: "1974-08-12",
            passportNumber: "L898902C3",
            expiryDate: "2032-04-15",
            confidence: "high",
          },
        }),
        { status: 200 },
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    vi.resetModules();
  });

  it("sends the scan as base64 and matches the backend fields", async () => {
    const { runOcrConsistencyCheck } = await import("./ocr-consistency");
    const { result, error } = await runOcrConsistencyCheck("app-1");

    expect(error).toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://backend.test/api/passport-scan/extract");
    expect(JSON.parse(String(init.body))).toEqual({ imageBase64: "AQID", mediaType: "image/jpeg" });
    expect(result?.overallMatch).toBe(true);
    expect(result?.fields.date_of_birth).toMatchObject({ ocr: "1974-08-12", match: true, source: "ocr" });
    expect(state.documentTypes).toEqual(expect.arrayContaining(["passport_copy", "passport_bio_page", "passport_scan"]));
    expect(state.updates).toEqual([
      expect.objectContaining({ metadata: expect.objectContaining({ reviewed_by: "staff-1", ocr_consistency: result }) }),
    ]);
  });

  it("says so when the uploaded scan is not a passport", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: true, code: "not_a_passport" }), { status: 422 }));
    const { runOcrConsistencyCheck } = await import("./ocr-consistency");

    const { error } = await runOcrConsistencyCheck("app-1");

    expect(error).toContain("does not look like a passport page");
    expect(state.updates).toHaveLength(0);
  });

  it("refuses a PDF scan without calling the backend", async () => {
    state.blob = new Blob(["%PDF"], { type: "application/pdf" });
    state.storagePath = "user/app/passport.pdf";
    const { runOcrConsistencyCheck } = await import("./ocr-consistency");

    const { error } = await runOcrConsistencyCheck("app-1");

    expect(error).toBe("Passport scan must be a JPEG, PNG or WebP image");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a backend failure instead of comparing", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: true }), { status: 401 }));
    const { runOcrConsistencyCheck } = await import("./ocr-consistency");

    const { error, result } = await runOcrConsistencyCheck("app-1");

    expect(error).toBe("Upstream OCR failed: 401");
    expect(result).toBeUndefined();
    expect(state.updates).toHaveLength(0);
  });
});
