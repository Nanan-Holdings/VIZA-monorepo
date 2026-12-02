import { beforeEach, describe, expect, it, vi } from "vitest";

const { createAdminClient, createClient } = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient,
}));

import { createNewUsApplication, normalizeCopiedDs160Answers, POST } from "./route-handler";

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

describe("createNewUsApplication", () => {
  beforeEach(() => {
    createAdminClient.mockReset();
    createClient.mockReset();
  });

  it("adds canonical DS-160 fields when a submitted application uses legacy aliases", () => {
    expect(
      normalizeCopiedDs160Answers([
        { field_name: "has_other_names", value_text: "no", value_json: null },
        { field_name: "has_other_phone", value_text: "no", value_json: null },
        { field_name: "has_other_emails", value_text: "yes", value_json: null },
      ]),
    ).toEqual([
      { field_name: "has_other_names", value_text: "no", value_json: null },
      { field_name: "has_other_phone", value_text: "no", value_json: null },
      { field_name: "has_other_emails", value_text: "yes", value_json: null },
      { field_name: "other_names_used", value_text: "no", value_json: null },
      { field_name: "has_other_phones", value_text: "no", value_json: null },
    ]);
  });

  it.each(["submitted", "processing"])("creates a draft from the official submitted result when application status is %s", async (status) => {
    const profileQuery = query({ data: { id: "profile-id" }, error: null });
    const sourceQuery = query({
      data: {
        id: "submitted-id",
        applicant_id: "profile-id",
        country: "united_states",
        visa_type: "B1_B2",
        visa_package_id: "package-id",
        status,
        submission_result_status: "submitted",
        submission_result: { country: "US", status: "submitted", applicationId: "AA00TEST01" },
      },
      error: null,
    });
    const sourceAnswersQuery = query({
      data: [
        {
          field_name: "surname",
          value_text: "CHEN",
          value_json: null,
        },
        {
          field_name: "other_names_used",
          value_text: "no",
          value_json: null,
        },
      ],
      error: null,
    });
    const createQuery = query({ data: { id: "new-draft-id" }, error: null });
    const copyAnswersQuery = query({ data: null, error: null });
    const existingDraftQuery = query({ data: null, error: null });
    const from = vi.fn().mockReturnValueOnce(profileQuery).mockReturnValueOnce(sourceQuery);
    from.mockReturnValueOnce(sourceAnswersQuery).mockReturnValueOnce(query({ data: [], error: null })).mockReturnValueOnce(existingDraftQuery).mockReturnValueOnce(createQuery).mockReturnValueOnce(copyAnswersQuery);
    createAdminClient.mockReturnValue({ from });

    const result = await createNewUsApplication("user-id", "submitted-id");

    expect(result).toEqual({
      applicationId: "new-draft-id",
      country: "united_states",
      visaType: "B1_B2",
      status: 201,
    });
    expect(createQuery.insert).toHaveBeenCalledWith({
      applicant_id: "profile-id",
      country: "united_states",
      visa_type: "B1_B2",
      visa_package_id: "package-id",
      status: "draft",
    });
    expect(copyAnswersQuery.insert).toHaveBeenCalledWith([
      {
        application_id: "new-draft-id",
        field_name: "surname",
        value_text: "CHEN",
        value_json: null,
      },
      {
        application_id: "new-draft-id",
        field_name: "other_names_used",
        value_text: "no",
        value_json: null,
      },
    ]);
    expect(from).toHaveBeenCalledTimes(7);
  });

  it.each(["draft", "stopped_at_sign"])("does not create a new draft from an unfinished %s result", async (status) => {
    const profileQuery = query({ data: { id: "profile-id" }, error: null });
    const sourceQuery = query({
      data: {
        id: "draft-id",
        applicant_id: "profile-id",
        country: "united_states",
        visa_type: "B1_B2",
        visa_package_id: "package-id",
        status: "draft",
        submission_result_status: status,
        submission_result: { country: "US", status, applicationId: "AA00TEST01" },
      },
      error: null,
    });
    const from = vi.fn().mockReturnValueOnce(profileQuery).mockReturnValueOnce(sourceQuery);
    createAdminClient.mockReturnValue({ from });

    await expect(createNewUsApplication("user-id", "draft-id")).resolves.toEqual({
      error: "Only a submitted application can be used to start a new application",
      status: 409,
    });
    expect(from).toHaveBeenCalledTimes(2);
  });

  it("does not reuse a QA placeholder draft when starting the next DS-160", async () => {
    const profileQuery = query({ data: { id: "profile-id" }, error: null });
    const sourceQuery = query({
      data: {
        id: "submitted-id",
        applicant_id: "profile-id",
        country: "united_states",
        visa_type: "B1_B2",
        visa_package_id: "package-id",
        status: "submitted",
      },
      error: null,
    });
    const sourceAnswersQuery = query({
      data: [{ field_name: "surname", value_text: "CHEN", value_json: null }],
      error: null,
    });
    const qaDraftResult = {
      data: { id: "qa-placeholder-id", visa_package_id: null, purpose: "VIZA_PLACEHOLDER_DRY_RUN" },
      error: null,
    };
    const existingDraftQuery = query(qaDraftResult);
    existingDraftQuery.maybeSingle.mockImplementation(async () => (
      existingDraftQuery.or.mock.calls.length > 0 ? { data: null, error: null } : qaDraftResult
    ));
    const createQuery = query({ data: { id: "new-draft-id" }, error: null });
    const copyQuery = query({ data: null, error: null });
    const from = vi.fn()
      .mockReturnValueOnce(profileQuery)
      .mockReturnValueOnce(sourceQuery)
      .mockReturnValueOnce(sourceAnswersQuery)
      .mockReturnValueOnce(query({ data: [], error: null })) // source documents
      .mockReturnValueOnce(existingDraftQuery)
      .mockReturnValueOnce(createQuery)
      .mockReturnValueOnce(copyQuery);
    createAdminClient.mockReturnValue({ from });

    await expect(createNewUsApplication("user-id", "submitted-id")).resolves.toEqual({
      applicationId: "new-draft-id",
      country: "united_states",
      visaType: "B1_B2",
      status: 201,
    });
    expect(existingDraftQuery.or).toHaveBeenCalledWith("purpose.is.null,purpose.neq.VIZA_PLACEHOLDER_DRY_RUN");
    expect(existingDraftQuery.update).not.toHaveBeenCalled();
    expect(createQuery.insert).toHaveBeenCalledWith({
      applicant_id: "profile-id",
      country: "united_states",
      visa_type: "B1_B2",
      visa_package_id: "package-id",
      status: "draft",
    });
  });

  it("copies the submitted source's photo reference into the next DS-160 draft", async () => {
    const photo = {
      document_type: "photo",
      storage_path: "applicant-id/submitted-id/photo/photo.jpg",
      filename: "photo.jpg",
      status: "uploaded",
      rejection_reason: null,
      requirement_key: "photo",
      required: true,
    };
    const createQuery = query({ data: { id: "new-draft-id" }, error: null });
    const copyAnswersQuery = query({ data: null, error: null });
    const copyDocumentsQuery = query({ data: null, error: null });
    const from = vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(query({ data: {
        id: "submitted-id", applicant_id: "profile-id", country: "united_states", visa_type: "DS160", visa_package_id: null, status: "submitted",
      }, error: null }))
      .mockReturnValueOnce(query({ data: [{ field_name: "surname", value_text: "CHEN", value_json: null }], error: null }))
      .mockReturnValueOnce(query({ data: [photo], error: null }))
      .mockReturnValueOnce(query({ data: null, error: null }))
      .mockReturnValueOnce(createQuery)
      .mockReturnValueOnce(copyAnswersQuery)
      .mockReturnValueOnce(copyDocumentsQuery);
    createAdminClient.mockReturnValue({ from });

    await expect(createNewUsApplication("user-id", "submitted-id")).resolves.toMatchObject({
      applicationId: "new-draft-id",
      status: 201,
    });
    expect(copyDocumentsQuery.insert).toHaveBeenCalledWith([{ application_id: "new-draft-id", ...photo }]);
  });

  it.each([false, true])("reopens an existing draft and preserves existing answers: %s", async (hasAnswers) => {
    const existingDraftQuery = query({ data: { id: "existing-draft", visa_package_id: null }, error: null });
    const existingAnswersQuery = query({ data: hasAnswers ? [{ field_name: "surname" }] : [], error: null });
    const packageUpdateQuery = query({ data: null, error: null });
    const copyQuery = query({ data: null, error: null });
    const from = vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(query({ data: {
        id: "submitted-id", applicant_id: "profile-id", country: "united_states", visa_type: "DS160", visa_package_id: "source-package", status: "submitted",
      }, error: null }))
      .mockReturnValueOnce(query({ data: [{ field_name: "surname", value_text: "CHEN", value_json: null }], error: null }))
      .mockReturnValueOnce(query({ data: [], error: null })) // source documents
      .mockReturnValueOnce(existingDraftQuery)
      .mockReturnValueOnce(existingAnswersQuery)
      .mockReturnValueOnce(packageUpdateQuery)
      .mockReturnValueOnce(copyQuery);
    createAdminClient.mockReturnValue({ from });
    const result = await createNewUsApplication("user-id", "submitted-id");
    expect(result).toMatchObject({ applicationId: "existing-draft", status: hasAnswers ? 200 : 201 });
    expect(existingDraftQuery.insert).not.toHaveBeenCalled();
    expect(existingDraftQuery.or).toHaveBeenCalledWith("purpose.is.null,purpose.neq.VIZA_PLACEHOLDER_DRY_RUN");
    expect(packageUpdateQuery.update).toHaveBeenCalledWith({
      visa_package_id: "source-package",
      updated_at: expect.any(String),
    });
    expect(packageUpdateQuery.eq).toHaveBeenCalledWith("id", "existing-draft");
    expect(packageUpdateQuery.eq).toHaveBeenCalledWith("applicant_id", "profile-id");
    expect(packageUpdateQuery.is).toHaveBeenCalledWith("visa_package_id", null);
    if (hasAnswers) expect(copyQuery.insert).not.toHaveBeenCalled();
    else expect(copyQuery.insert).toHaveBeenCalledWith([
      { application_id: "existing-draft", field_name: "surname", value_text: "CHEN", value_json: null },
    ]);
  });

  it("copies a finished France-Visas application into a new editable France draft, answers unchanged", async () => {
    const createQuery = query({ data: { id: "new-fr-draft" }, error: null });
    const copyAnswersQuery = query({ data: null, error: null });
    const from = vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(query({ data: {
        id: "fr-source", applicant_id: "profile-id", country: "france", visa_type: "EU_SCHENGEN_C_SHORT_STAY",
        visa_package_id: "fr-package", status: "archived", submission_result_status: "completed",
        submission_result: { country: "FR", status: "submitted", applicationReference: "FRA1PE20260000001" },
      }, error: null }))
      .mockReturnValueOnce(query({ data: [{ field_name: "home_address_city", value_text: "确定", value_json: null }], error: null }))
      .mockReturnValueOnce(query({ data: [], error: null })) // source documents
      .mockReturnValueOnce(query({ data: null, error: null })) // no existing draft
      .mockReturnValueOnce(createQuery)
      .mockReturnValueOnce(copyAnswersQuery);
    createAdminClient.mockReturnValue({ from });

    await expect(createNewUsApplication("user-id", "fr-source")).resolves.toMatchObject({
      applicationId: "new-fr-draft",
      country: "france",
      visaType: "EU_SCHENGEN_C_SHORT_STAY",
      status: 201,
    });
    expect(createQuery.insert).toHaveBeenCalledWith(expect.objectContaining({
      country: "france",
      visa_type: "EU_SCHENGEN_C_SHORT_STAY",
      visa_package_id: "fr-package",
      status: "draft",
    }));
    expect(copyAnswersQuery.insert).toHaveBeenCalledWith([
      { application_id: "new-fr-draft", field_name: "home_address_city", value_text: "确定", value_json: null },
    ]);
  });

  it("refuses an unfinished France application and the US-only restart intent for France", async () => {
    const unfinished = {
      id: "fr-source", applicant_id: "profile-id", country: "france", visa_type: "EU_SCHENGEN_C_SHORT_STAY",
      visa_package_id: null, status: "draft", submission_result_status: null, submission_result: null,
    };
    createAdminClient.mockReturnValue({ from: vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(query({ data: unfinished, error: null })) });
    await expect(createNewUsApplication("user-id", "fr-source")).resolves.toMatchObject({ status: 409 });

    createAdminClient.mockReturnValue({ from: vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(query({ data: { ...unfinished, status: "submitted" }, error: null })) });
    await expect(
      createNewUsApplication("user-id", "fr-source", { intent: "restart_unsigned" }),
    ).resolves.toMatchObject({ status: 400 });
  });

  it("does not overwrite an existing package when reopening a non-empty draft", async () => {
    const existingDraftQuery = query({ data: { id: "existing-draft", visa_package_id: "existing-package" }, error: null });
    const from = vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(query({ data: {
        id: "submitted-id", applicant_id: "profile-id", country: "united_states", visa_type: "DS160", visa_package_id: "source-package", status: "submitted",
      }, error: null }))
      .mockReturnValueOnce(query({ data: [{ field_name: "surname", value_text: "CHEN", value_json: null }], error: null }))
      .mockReturnValueOnce(query({ data: [], error: null })) // source documents
      .mockReturnValueOnce(existingDraftQuery)
      .mockReturnValueOnce(query({ data: [{ field_name: "surname" }], error: null }));
    createAdminClient.mockReturnValue({ from });

    await expect(createNewUsApplication("user-id", "submitted-id")).resolves.toMatchObject({
      applicationId: "existing-draft",
      status: 200,
    });
    expect(existingDraftQuery.update).not.toHaveBeenCalled();
    expect(from).toHaveBeenCalledTimes(6);
  });

  it("rejects a submitted-result source owned by another applicant", async () => {
    const profileQuery = query({ data: { id: "profile-id" }, error: null });
    const sourceQuery = query({
      data: {
        id: "submitted-id",
        applicant_id: "different-profile-id",
        country: "united_states",
        visa_type: "B1_B2",
        status: "submitted",
      },
      error: null,
    });
    const from = vi.fn().mockReturnValueOnce(profileQuery).mockReturnValueOnce(sourceQuery);
    createAdminClient.mockReturnValue({ from });

    await expect(createNewUsApplication("user-id", "submitted-id")).resolves.toEqual({
      error: "Forbidden",
      status: 403,
    });
    expect(from).toHaveBeenCalledTimes(2);
  });

  it("reuses the owner draft after a concurrent unique-application race", async () => {
    const profileQuery = query({ data: { id: "profile-id" }, error: null });
    const sourceQuery = query({
      data: {
        id: "submitted-id",
        applicant_id: "profile-id",
        country: "united_states",
        visa_type: "B1_B2",
        visa_package_id: "package-id",
        status: "processing",
        submission_result_status: "submitted",
        submission_result: { country: "US", status: "submitted", applicationId: "AA00TEST01" },
      },
      error: null,
    });
    const sourceAnswersQuery = query({
      data: [{ field_name: "surname", value_text: "CHEN", value_json: null }],
      error: null,
    });
    const initialDraftQuery = query({ data: null, error: null });
    const createQuery = query({
      data: null,
      error: { code: "23505", message: "duplicate key value violates unique constraint" },
    });
    const concurrentDraftQuery = query({ data: { id: "concurrent-draft-id", visa_package_id: null }, error: null });
    const concurrentAnswersQuery = query({ data: [], error: null });
    const concurrentPackageUpdateQuery = query({ data: null, error: null });
    const copyQuery = query({ data: null, error: null });
    const from = vi.fn()
      .mockReturnValueOnce(profileQuery)
      .mockReturnValueOnce(sourceQuery)
      .mockReturnValueOnce(sourceAnswersQuery)
      .mockReturnValueOnce(query({ data: [], error: null })) // source documents
      .mockReturnValueOnce(initialDraftQuery)
      .mockReturnValueOnce(createQuery)
      .mockReturnValueOnce(concurrentDraftQuery)
      .mockReturnValueOnce(concurrentAnswersQuery)
      .mockReturnValueOnce(concurrentPackageUpdateQuery)
      .mockReturnValueOnce(copyQuery);
    createAdminClient.mockReturnValue({ from });

    await expect(createNewUsApplication("user-id", "submitted-id")).resolves.toEqual({
      applicationId: "concurrent-draft-id",
      country: "united_states",
      visaType: "B1_B2",
      status: 201,
    });
    expect(copyQuery.insert).toHaveBeenCalledWith([
      {
        application_id: "concurrent-draft-id",
        field_name: "surname",
        value_text: "CHEN",
        value_json: null,
      },
    ]);
    expect(concurrentPackageUpdateQuery.update).toHaveBeenCalledWith({
      visa_package_id: "package-id",
      updated_at: expect.any(String),
    });
    expect(initialDraftQuery.or).toHaveBeenCalledWith("purpose.is.null,purpose.neq.VIZA_PLACEHOLDER_DRY_RUN");
    expect(concurrentDraftQuery.or).toHaveBeenCalledWith("purpose.is.null,purpose.neq.VIZA_PLACEHOLDER_DRY_RUN");
  });

  it("returns a server error when a unique-application race cannot be re-read", async () => {
    const profileQuery = query({ data: { id: "profile-id" }, error: null });
    const sourceQuery = query({
      data: {
        id: "submitted-id",
        applicant_id: "profile-id",
        country: "united_states",
        visa_type: "B1_B2",
        status: "submitted",
      },
      error: null,
    });
    const sourceAnswersQuery = query({
      data: [{ field_name: "surname", value_text: "CHEN", value_json: null }],
      error: null,
    });
    const initialDraftQuery = query({ data: null, error: null });
    const createQuery = query({
      data: null,
      error: { code: "23505", message: "duplicate key value" },
    });
    const concurrentDraftQuery = query({ data: null, error: null });
    const from = vi.fn()
      .mockReturnValueOnce(profileQuery)
      .mockReturnValueOnce(sourceQuery)
      .mockReturnValueOnce(sourceAnswersQuery)
      .mockReturnValueOnce(query({ data: [], error: null })) // source documents
      .mockReturnValueOnce(initialDraftQuery)
      .mockReturnValueOnce(createQuery)
      .mockReturnValueOnce(concurrentDraftQuery);
    createAdminClient.mockReturnValue({ from });

    await expect(createNewUsApplication("user-id", "submitted-id")).resolves.toEqual({
      error: "Could not create a new application",
      status: 500,
    });
    expect(from).toHaveBeenCalledTimes(7);
  });

  it("restarts an unsigned terminal DS-160 and copies answers plus document references", async () => {
    const profileQuery = query({ data: { id: "profile-id" }, error: null });
    const sourceQuery = query({
      data: {
        id: "blocked-id",
        applicant_id: "profile-id",
        country: "united_states",
        visa_type: "DS160",
        visa_package_id: "package-id",
        // Older rows may retain this generic status after the live run stops.
        status: "submitted",
        submission_result_status: "action_required",
        submission_result: { country: "US", status: "action_required" },
        confirmation_number: null,
        ds160_application_id: "AAOLD12345",
        ds160_dat_storage_path: "private/old/application.dat",
      },
      error: null,
    });
    const queueQuery = query({
      data: [{
        id: "blocked-queue",
        status: "ds160_blocked",
        // A stopped worker can leave old lease columns on a terminal row.
        locked_by: "old-worker",
        locked_at: "2026-09-28T18:00:00.000Z",
        locked_until: "2026-09-28T18:01:00.000Z",
        official_confirmation_number_encrypted: null,
        official_confirmation_page_url: null,
        live_submitted_at: null,
        ceac_result_payload: { status: "action_required" },
      }],
      error: null,
    });
    const finalFenceQuery = query({ data: [], error: null });
    const submissionJobsQuery = query({ data: [], error: null });
    const sourceAnswersQuery = query({
      data: [
        { field_name: "surname", value_text: "CHEN", value_json: null },
        { field_name: "ds160_application_id", value_text: "AAOLD12345", value_json: null },
        { field_name: "recovery", value_text: "old-checkpoint", value_json: null },
      ],
      error: null,
    });
    const sourceDocumentsQuery = query({
      data: [{
        document_type: "photo",
        storage_path: "application-documents/profile/photo.jpg",
        filename: "photo.jpg",
        status: "validated",
        rejection_reason: null,
      }],
      error: null,
    });
    const existingDraftQuery = query({ data: null, error: null });
    const createQuery = query({ data: { id: "new-draft-id" }, error: null });
    const copyAnswersQuery = query({ data: null, error: null });
    const copyDocumentsQuery = query({ data: null, error: null });
    const from = vi.fn()
      .mockReturnValueOnce(profileQuery)
      .mockReturnValueOnce(sourceQuery)
      .mockReturnValueOnce(queueQuery)
      .mockReturnValueOnce(finalFenceQuery)
      .mockReturnValueOnce(submissionJobsQuery)
      .mockReturnValueOnce(sourceAnswersQuery)
      .mockReturnValueOnce(sourceDocumentsQuery)
      .mockReturnValueOnce(existingDraftQuery)
      .mockReturnValueOnce(createQuery)
      .mockReturnValueOnce(copyAnswersQuery)
      .mockReturnValueOnce(copyDocumentsQuery);
    createAdminClient.mockReturnValue({ from });

    await expect(
      createNewUsApplication("user-id", "blocked-id", { intent: "restart_unsigned" }),
    ).resolves.toEqual({
      applicationId: "new-draft-id",
      country: "united_states",
      visaType: "DS160",
      status: 201,
    });

    expect(copyAnswersQuery.insert).toHaveBeenCalledWith([
      {
        application_id: "new-draft-id",
        field_name: "surname",
        value_text: "CHEN",
        value_json: null,
      },
    ]);
    expect(copyDocumentsQuery.insert).toHaveBeenCalledWith([
      {
        application_id: "new-draft-id",
        document_type: "photo",
        storage_path: "application-documents/profile/photo.jpg",
        filename: "photo.jpg",
        status: "validated",
        rejection_reason: null,
      },
    ]);
    expect(createQuery.insert).toHaveBeenCalledWith({
      applicant_id: "profile-id",
      country: "united_states",
      visa_type: "DS160",
      visa_package_id: "package-id",
      status: "draft",
    });
  });

  it("fills an owner-scoped empty restart draft with the source document references", async () => {
    const from = vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(query({
        data: {
          id: "blocked-id",
          applicant_id: "profile-id",
          country: "united_states",
          visa_type: "DS160",
          visa_package_id: "package-id",
          status: "blockedunsigned",
          submission_result_status: "action_required",
        },
        error: null,
      }))
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(query({ data: [{ field_name: "surname", value_text: "CHEN", value_json: null }], error: null }))
      .mockReturnValueOnce(query({ data: [{
        document_type: "passport_copy",
        storage_path: "application-documents/profile/passport.pdf",
        filename: "passport.pdf",
        status: "validated",
        rejection_reason: null,
      }], error: null }))
      .mockReturnValueOnce(query({ data: { id: "empty-draft", visa_package_id: "package-id" }, error: null }))
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(query({ data: null, error: null }))
      .mockReturnValueOnce(query({ data: null, error: null }))
      .mockReturnValueOnce(query({ data: null, error: null }));
    createAdminClient.mockReturnValue({ from });

    await expect(
      createNewUsApplication("user-id", "blocked-id", { intent: "restart_unsigned" }),
    ).resolves.toMatchObject({ applicationId: "empty-draft", status: 201 });
    expect(from).toHaveBeenCalledTimes(12);
    expect(from.mock.results[11]?.value.insert).toHaveBeenCalledWith([
      {
        application_id: "empty-draft",
        document_type: "passport_copy",
        storage_path: "application-documents/profile/passport.pdf",
        filename: "passport.pdf",
        status: "validated",
        rejection_reason: null,
      },
    ]);
  });

  it("fails closed when a restart has an active queue row", async () => {
    const from = vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(query({
        data: {
          id: "blocked-id",
          applicant_id: "profile-id",
          country: "united_states",
          visa_type: "DS160",
          status: "blockedunsigned",
          submission_result_status: "action_required",
          submission_result: { country: "US", status: "action_required" },
        },
        error: null,
      }))
      .mockReturnValueOnce(query({ data: [{ status: "processing" }], error: null }))
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(query({ data: [], error: null }));
    createAdminClient.mockReturnValue({ from });

    await expect(
      createNewUsApplication("user-id", "blocked-id", { intent: "restart_unsigned" }),
    ).resolves.toEqual({
      error: "This DS-160 still has active submission work; wait for it to finish before restarting",
      status: 409,
    });
    expect(from).toHaveBeenCalledTimes(5);
  });

  it("rejects a restart when a final-submission fence exists", async () => {
    const from = vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(query({
        data: {
          id: "blocked-id",
          applicant_id: "profile-id",
          country: "united_states",
          visa_type: "DS160",
          status: "blockedunsigned",
          submission_result_status: "action_required",
        },
        error: null,
      }))
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(query({ data: [{ id: "fence-id", state: "started" }], error: null }))
      .mockReturnValueOnce(query({ data: [], error: null }));
    createAdminClient.mockReturnValue({ from });

    await expect(
      createNewUsApplication("user-id", "blocked-id", { intent: "restart_unsigned" }),
    ).resolves.toEqual({
      error: "This DS-160 already has a final-submission attempt and cannot be restarted",
      status: 409,
    });
  });

  it("rejects a restart when the source is already officially submitted", async () => {
    const from = vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(query({
        data: {
          id: "submitted-id",
          applicant_id: "profile-id",
          country: "united_states",
          visa_type: "DS160",
          status: "submitted",
          submission_result_status: "submitted",
          submission_result: { country: "US", status: "submitted", applicationId: "AA00TEST01" },
        },
        error: null,
      }))
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(query({ data: [], error: null }));
    createAdminClient.mockReturnValue({ from });

    await expect(
      createNewUsApplication("user-id", "submitted-id", { intent: "restart_unsigned" }),
    ).resolves.toEqual({
      error: "This DS-160 has an official submission result and cannot be restarted",
      status: 409,
    });
  });

  it("does not overwrite a non-empty partial restart draft missing source documents", async () => {
    const from = vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(query({
        data: {
          id: "blocked-id",
          applicant_id: "profile-id",
          country: "united_states",
          visa_type: "DS160",
          status: "blockedunsigned",
          submission_result_status: "action_required",
        },
        error: null,
      }))
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(query({ data: [{ field_name: "surname", value_text: "CHEN", value_json: null }], error: null }))
      .mockReturnValueOnce(query({ data: [{
        document_type: "photo",
        storage_path: "source/photo.jpg",
        filename: "photo.jpg",
        status: "validated",
        rejection_reason: null,
      }], error: null }))
      .mockReturnValueOnce(query({ data: { id: "existing-draft", visa_package_id: "package-id" }, error: null }))
      .mockReturnValueOnce(query({ data: [{ field_name: "surname", value_text: "CHEN", value_json: null }], error: null }))
      .mockReturnValueOnce(query({ data: [], error: null }));
    createAdminClient.mockReturnValue({ from });

    await expect(
      createNewUsApplication("user-id", "blocked-id", { intent: "restart_unsigned" }),
    ).resolves.toEqual({
      error: "An existing DS-160 draft is incomplete or has different documents; refusing to overwrite it",
      status: 409,
    });
    expect(from).toHaveBeenCalledTimes(10);
  });

  it.each(["pending", "future_processing", "", "submitted"])("rejects an unverified submission job state: %s", async (status) => {
    const from = vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(query({ data: {
        id: "blocked-id", applicant_id: "profile-id", country: "united_states",
        visa_type: "DS160", status: "submitted", submission_result_status: "action_required",
      }, error: null }))
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(query({ data: [{ status }], error: null }));
    createAdminClient.mockReturnValue({ from });

    await expect(createNewUsApplication("user-id", "blocked-id", { intent: "restart_unsigned" }))
      .resolves.toMatchObject({ status: 409 });
    expect(from).toHaveBeenCalledTimes(5);
  });

  it("rejects a competing answer copy that changed the restarted draft", async () => {
    const from = vi.fn()
      .mockReturnValueOnce(query({ data: { id: "profile-id" }, error: null }))
      .mockReturnValueOnce(query({ data: {
        id: "blocked-id", applicant_id: "profile-id", country: "united_states",
        visa_type: "DS160", visa_package_id: "package-id", status: "submitted",
        submission_result_status: "action_required",
      }, error: null }))
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(query({ data: [{ field_name: "surname", value_text: "CHEN", value_json: null }], error: null }))
      .mockReturnValueOnce(query({ data: [], error: null }))
      .mockReturnValueOnce(query({ data: null, error: null }))
      .mockReturnValueOnce(query({ data: { id: "new-draft" }, error: null }))
      .mockReturnValueOnce(query({ data: null, error: { code: "23505", message: "duplicate key" } }))
      .mockReturnValueOnce(query({ data: { id: "new-draft", visa_package_id: "package-id" }, error: null }))
      .mockReturnValueOnce(query({ data: [{ field_name: "surname", value_text: "LI", value_json: null }], error: null }))
      .mockReturnValueOnce(query({ data: [], error: null }));
    createAdminClient.mockReturnValue({ from });

    await expect(createNewUsApplication("user-id", "blocked-id", { intent: "restart_unsigned" }))
      .resolves.toEqual({
        error: "The concurrent DS-160 draft has different answers; refusing to overwrite it",
        status: 409,
      });
    expect(from).toHaveBeenCalledTimes(13);
  });

  it("rejects unknown POST intents instead of falling back to submitted-only safety", async () => {
    createClient.mockReturnValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: "user-id" } } })) },
    });
    createAdminClient.mockReturnValue({ from: vi.fn() });

    const response = await POST(
      new Request("http://localhost/api/applications/source/new-application", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ intent: "typo" }),
      }),
      { params: Promise.resolve({ id: "source-id" }) },
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Unsupported new-application intent" });
    expect(createAdminClient).not.toHaveBeenCalled();
  });
});

describe("createNewUsApplication for a UK visitor application", () => {
  beforeEach(() => {
    createAdminClient.mockReset();
    createClient.mockReset();
  });

  function ukSource(resultStatus: string) {
    return query({
      data: {
        id: "uk-id",
        applicant_id: "profile-id",
        country: "united_kingdom",
        visa_type: "UK_STANDARD_VISITOR",
        visa_package_id: null,
        status: "processing",
        submission_result_status: "needs_attention",
        submission_result: { country: "UK", status: resultStatus, checkpoint: "declaration" },
      },
      error: null,
    });
  }

  /** Hands out queued query results per table, in call order. */
  function tables(queues: Record<string, ReturnType<typeof query>[]>) {
    const from = vi.fn((table: string) => {
      const next = queues[table]?.shift();
      if (!next) throw new Error(`unexpected query on ${table}`);
      return next;
    });
    createAdminClient.mockReturnValue({ from });
    return from;
  }

  it("marks the stopped application abandoned and copies its answers into a new draft", async () => {
    const abandon = query({ data: [{ id: "uk-id" }], error: null });
    const create = query({ data: { id: "new-uk-id" }, error: null });
    const copyAnswers = query({ data: null, error: null });
    tables({
      applicant_profiles: [query({ data: { id: "profile-id" }, error: null })],
      applications: [ukSource("needs_attention"), abandon, query({ data: null, error: null }), create],
      submission_queue: [query({ data: [], error: null })],
      visa_application_answers: [
        query({ data: [{ field_name: "father_given_names_zh", value_text: "继军", value_json: null }], error: null }),
        copyAnswers,
      ],
      application_documents: [query({ data: [], error: null })],
    });

    const result = await createNewUsApplication("user-id", "uk-id");

    expect(result).toEqual({ applicationId: "new-uk-id", country: "united_kingdom", visaType: "UK_STANDARD_VISITOR", status: 201 });
    expect(abandon.update).toHaveBeenCalledWith(expect.objectContaining({ status: "cancelled" }));
    expect(abandon.eq).toHaveBeenCalledWith("status", "processing");
    expect(create.insert).toHaveBeenCalledWith(expect.objectContaining({ country: "united_kingdom", status: "draft" }));
    expect(copyAnswers.insert).toHaveBeenCalledWith([
      { application_id: "new-uk-id", field_name: "father_given_names_zh", value_text: "继军", value_json: null },
    ]);
  });

  it("refuses while VIZA is still working on the application", async () => {
    tables({
      applicant_profiles: [query({ data: { id: "profile-id" }, error: null })],
      applications: [ukSource("needs_attention")],
      submission_queue: [query({ data: [{ id: "job-1" }], error: null })],
    });
    const result = await createNewUsApplication("user-id", "uk-id");
    expect(result).toMatchObject({ status: 409 });
  });

  it("refuses once the UK fee shows as paid", async () => {
    tables({
      applicant_profiles: [query({ data: { id: "profile-id" }, error: null })],
      applications: [ukSource("paid")],
    });
    const result = await createNewUsApplication("user-id", "uk-id");
    expect(result).toMatchObject({ status: 409, error: "Only a submitted application can be used to start a new application" });
  });

  it("abandons a France application whose run failed and copies it into a new draft", async () => {
    const abandon = query({ data: [{ id: "fr-id" }], error: null });
    const create = query({ data: { id: "new-fr-id" }, error: null });
    tables({
      applicant_profiles: [query({ data: { id: "profile-id" }, error: null })],
      applications: [
        query({
          data: {
            id: "fr-id",
            applicant_id: "profile-id",
            country: "france",
            visa_type: "EU_SCHENGEN_C_SHORT_STAY",
            visa_package_id: null,
            status: "processing",
            submission_result_status: "failed",
            submission_result: { error: "France-Visas step5 rejected advance" },
          },
          error: null,
        }),
        abandon,
        query({ data: null, error: null }),
        create,
      ],
      submission_queue: [query({ data: [], error: null })],
      visa_application_answers: [
        query({ data: [{ field_name: "sponsor_name", value_text: "CHEN Jijun", value_json: null }], error: null }),
        query({ data: null, error: null }),
      ],
      application_documents: [query({ data: [], error: null })],
    });

    const result = await createNewUsApplication("user-id", "fr-id");

    expect(result).toEqual({ applicationId: "new-fr-id", country: "france", visaType: "EU_SCHENGEN_C_SHORT_STAY", status: 201 });
    expect(abandon.update).toHaveBeenCalledWith(expect.objectContaining({ status: "cancelled" }));
  });

  it("restores the old application when the new draft cannot be created", async () => {
    const abandon = query({ data: [{ id: "uk-id" }], error: null });
    const restore = query({ data: null, error: null });
    tables({
      applicant_profiles: [query({ data: { id: "profile-id" }, error: null })],
      applications: [
        ukSource("stopped_at_pay"),
        abandon,
        query({ data: null, error: null }),
        query({ data: null, error: { message: "insert failed" } }),
        restore,
      ],
      submission_queue: [query({ data: [], error: null })],
      visa_application_answers: [query({ data: [{ field_name: "surname", value_text: "CHEN", value_json: null }], error: null })],
      application_documents: [query({ data: [], error: null })],
    });

    const result = await createNewUsApplication("user-id", "uk-id");

    expect(result).toMatchObject({ status: 500 });
    expect(restore.update).toHaveBeenCalledWith(expect.objectContaining({ status: "processing" }));
    expect(restore.eq).toHaveBeenCalledWith("status", "cancelled");
  });
});
