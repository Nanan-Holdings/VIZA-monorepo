import { beforeEach, describe, expect, it, vi } from "vitest";

const { createAdminClient, createClient, ensureDraftApplication } = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
  ensureDraftApplication: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient }));
vi.mock("@/lib/supabase/server", () => ({ createClient }));
vi.mock("@/app/actions/visa-application-answers", () => ({ ensureDraftApplication }));

import { createNewUsApplication, POST } from "./route-handler";

function query(result: unknown) {
  const builder = {
    select: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    insert: vi.fn(() => builder),
    update: vi.fn(() => builder),
    neq: vi.fn(() => builder),
    is: vi.fn(() => builder),
    or: vi.fn(() => builder),
    limit: vi.fn(() => builder),
    in: vi.fn(() => builder),
    delete: vi.fn(() => builder),
    maybeSingle: vi.fn(async () => result),
    single: vi.fn(async () => result),
    then: (
      resolve: (value: unknown) => unknown,
      reject?: (reason: unknown) => unknown,
    ) => Promise.resolve(result).then(resolve, reject),
  };
  return builder;
}

function unfinishedSource(overrides: Record<string, unknown> = {}) {
  return query({
    data: {
      id: "old-id",
      applicant_id: "profile-id",
      country: "united_states",
      visa_type: "DS160",
      visa_package_id: "package-id",
      status: "draft",
      purpose: null,
      result_status: null,
      submission_result_status: null,
      submission_result: null,
      confirmation_number: null,
      ...overrides,
    },
    error: null,
  });
}

describe("start_fresh: close the unfinished application and open a fresh one", () => {
  beforeEach(() => {
    createAdminClient.mockReset();
    createClient.mockReset();
    ensureDraftApplication.mockReset();
  });

  it("cancels the unfinished application, creates a profile-seeded draft and copies nothing", async () => {
    const close = query({ data: [{ id: "old-id" }], error: null });
    const fresh = query({
      data: { id: "new-id", applicant_id: "profile-id", country: "united_states", visa_type: "DS160", visa_package_id: null },
      error: null,
    });
    const packageUpdate = query({ data: null, error: null });
    const from = vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(unfinishedSource())
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(close)
      .mockReturnValueOnce(fresh)
      .mockReturnValueOnce(packageUpdate);
    createAdminClient.mockReturnValue({ from });
    ensureDraftApplication.mockResolvedValue({ applicationId: "new-id", created: true });

    const result = await createNewUsApplication("user-id", "old-id", { intent: "start_fresh" });

    expect(result).toEqual({ applicationId: "new-id", country: "united_states", visaType: "DS160", status: 201 });
    expect(close.update).toHaveBeenCalledWith(expect.objectContaining({ status: "cancelled" }));
    expect(close.eq).toHaveBeenCalledWith("status", "draft");
    expect(close.eq).toHaveBeenCalledWith("applicant_id", "profile-id");
    // Created like a first application, for the same country and visa.
    expect(ensureDraftApplication).toHaveBeenCalledWith("united_states", "DS160", { preferExplicit: true });
    expect(packageUpdate.update).toHaveBeenCalledWith(expect.objectContaining({ visa_package_id: "package-id" }));
    // No answers or documents are read from or copied out of the old application.
    const tables = from.mock.calls.map(([table]) => table);
    expect(tables).not.toContain("visa_application_answers");
    expect(tables).not.toContain("application_documents");
  });

  it("restores the old status when the new draft cannot be created", async () => {
    const close = query({ data: [{ id: "old-id" }], error: null });
    const restore = query({ data: null, error: null });
    const from = vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(unfinishedSource({ status: "in_progress" }))
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(close)
      .mockReturnValueOnce(restore);
    createAdminClient.mockReturnValue({ from });
    ensureDraftApplication.mockResolvedValue({ error: "insert failed" });

    const result = await createNewUsApplication("user-id", "old-id", { intent: "start_fresh" });

    expect(result).toEqual({ error: "insert failed", status: 500 });
    expect(restore.update).toHaveBeenCalledWith(expect.objectContaining({ status: "in_progress" }));
    expect(restore.eq).toHaveBeenCalledWith("id", "old-id");
    expect(restore.eq).toHaveBeenCalledWith("status", "cancelled");
  });

  it("removes a draft that is not the applicant's own and restores the old one", async () => {
    const close = query({ data: [{ id: "old-id" }], error: null });
    const fresh = query({
      data: { id: "new-id", applicant_id: "someone-else", country: "united_states", visa_type: "DS160", visa_package_id: null },
      error: null,
    });
    const remove = query({ data: null, error: null });
    const restore = query({ data: null, error: null });
    const from = vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(unfinishedSource())
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(close)
      .mockReturnValueOnce(fresh)
      .mockReturnValueOnce(remove)
      .mockReturnValueOnce(restore);
    createAdminClient.mockReturnValue({ from });
    ensureDraftApplication.mockResolvedValue({ applicationId: "new-id", created: true });

    const result = await createNewUsApplication("user-id", "old-id", { intent: "start_fresh" });

    expect(result).toEqual({ error: "Could not create a new application", status: 500 });
    expect(remove.delete).toHaveBeenCalled();
    expect(remove.eq).toHaveBeenCalledWith("id", "new-id");
    expect(restore.update).toHaveBeenCalledWith(expect.objectContaining({ status: "draft" }));
  });

  it.each([
    ["a submitted application", { status: "submitted", submission_result_status: "submitted" }],
    ["an approved application", { status: "approved" }],
    ["an application with an official confirmation", { confirmation_number: "AA00TEST01" }],
  ])("refuses to close %s", async (_label, overrides) => {
    const from = vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(unfinishedSource(overrides));
    createAdminClient.mockReturnValue({ from });

    const result = await createNewUsApplication("user-id", "old-id", { intent: "start_fresh" });

    expect(result).toMatchObject({ status: 409 });
    expect(from).toHaveBeenCalledTimes(2);
    expect(ensureDraftApplication).not.toHaveBeenCalled();
  });

  it("refuses while VIZA is still submitting the application", async () => {
    const from = vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(unfinishedSource())
      .mockReturnValueOnce(query({ data: [{ id: "job-id" }], error: null }));
    createAdminClient.mockReturnValue({ from });

    const result = await createNewUsApplication("user-id", "old-id", { intent: "start_fresh" });

    expect(result).toMatchObject({ status: 409 });
    expect(ensureDraftApplication).not.toHaveBeenCalled();
  });

  it("does not close another applicant's application", async () => {
    const from = vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(unfinishedSource({ applicant_id: "other-profile" }));
    createAdminClient.mockReturnValue({ from });

    const result = await createNewUsApplication("user-id", "old-id", { intent: "start_fresh" });

    expect(result).toEqual({ error: "Forbidden", status: 403 });
    expect(ensureDraftApplication).not.toHaveBeenCalled();
  });

  it("works for any country, not only the U.S.", async () => {
    const close = query({ data: [{ id: "old-id" }], error: null });
    const fresh = query({
      data: { id: "new-id", applicant_id: "profile-id", country: "thailand", visa_type: "TH_TDAC", visa_package_id: "package-id" },
      error: null,
    });
    const from = vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(unfinishedSource({ country: "thailand", visa_type: "TH_TDAC" }))
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(close)
      .mockReturnValueOnce(fresh);
    createAdminClient.mockReturnValue({ from });
    ensureDraftApplication.mockResolvedValue({ applicationId: "new-id", created: true });

    const result = await createNewUsApplication("user-id", "old-id", { intent: "start_fresh" });

    expect(result).toEqual({ applicationId: "new-id", country: "thailand", visaType: "TH_TDAC", status: 201 });
  });

  it("accepts the start_fresh intent over POST and returns the form link", async () => {
    createClient.mockReturnValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: "user-id" } } })) },
    });
    const from = vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(unfinishedSource({ visa_package_id: null }))
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(query({ data: [{ id: "old-id" }], error: null }))
      .mockReturnValueOnce(query({
        data: { id: "new-id", applicant_id: "profile-id", country: "united_states", visa_type: "DS160", visa_package_id: null },
        error: null,
      }));
    createAdminClient.mockReturnValue({ from });
    ensureDraftApplication.mockResolvedValue({ applicationId: "new-id", created: true });

    const response = await POST(
      new Request("http://localhost/api/applications/old-id/new-application", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ intent: "start_fresh" }),
      }),
      { params: Promise.resolve({ id: "old-id" }) },
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      applicationId: "new-id",
      href: "/client/application/long-form?applicationId=new-id&country=united_states&visaType=DS160",
    });
  });
});
