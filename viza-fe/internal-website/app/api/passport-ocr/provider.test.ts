import { afterEach, describe, expect, it, vi } from "vitest";

import { extractPassportOcr } from "./provider";
import type { PassportOcrFile } from "./types";

const FIELD_NAMES = [
  "full_name",
  "native_full_name",
  "given_names",
  "surname",
  "passport_number",
  "identity_document_number",
  "date_of_birth",
  "place_of_birth",
  "nationality",
  "issuing_country",
  "issue_date",
  "expiry_date",
  "gender",
] as const;

function successResponse() {
  const fields = {
    full_name: "ANNA MARIA ERIKSSON",
    native_full_name: null,
    given_names: "ANNA MARIA",
    surname: "ERIKSSON",
    passport_number: "L898902C3",
    identity_document_number: null,
    date_of_birth: "1974-08-12",
    place_of_birth: "UTOPIA",
    nationality: "UTO",
    issuing_country: "UTO",
    issue_date: "2007-04-15",
    expiry_date: "2012-04-15",
    gender: "F",
  };
  const fieldConfidence = Object.fromEntries(FIELD_NAMES.map((field) => [field, 0.98]));

  return Response.json({
    output: [
      {
        type: "message",
        content: [
          {
            type: "output_text",
            text: JSON.stringify({
              is_readable: true,
              confidence: 0.98,
              fields,
              field_confidence: fieldConfidence,
            }),
          },
        ],
      },
    ],
  });
}

function unreadableResponse() {
  const fields = Object.fromEntries(FIELD_NAMES.map((field) => [field, null]));
  const fieldConfidence = Object.fromEntries(FIELD_NAMES.map((field) => [field, null]));

  return Response.json({
    output: [
      {
        type: "message",
        content: [
          {
            type: "output_text",
            text: JSON.stringify({
              is_readable: false,
              confidence: 0.2,
              fields,
              field_confidence: fieldConfidence,
            }),
          },
        ],
      },
    ],
  });
}

function modelNotFoundResponse() {
  return Response.json(
    {
      error: {
        type: "invalid_request_error",
        code: "model_not_found",
        message: "Project does not have access to this model.",
      },
    },
    { status: 403 },
  );
}

function invalidKeyResponse() {
  return Response.json(
    {
      error: {
        type: "invalid_request_error",
        code: "invalid_api_key",
        message: "Incorrect API key provided.",
      },
    },
    { status: 401 },
  );
}

function chineseNameWithMrzResponse() {
  const fields = {
    full_name: "张三",
    native_full_name: "张三",
    given_names: "三",
    surname: "张",
    passport_number: "E12345678",
    identity_document_number: null,
    date_of_birth: "1990-01-01",
    place_of_birth: "BEIJING",
    nationality: "CHN",
    issuing_country: "CHN",
    issue_date: "2020-01-01",
    expiry_date: "2030-01-01",
    gender: "M",
  };
  const fieldConfidence = Object.fromEntries(FIELD_NAMES.map((field) => [field, 0.98]));

  return Response.json({
    output: [
      {
        type: "message",
        content: [
          {
            type: "output_text",
            text: JSON.stringify({
              is_readable: true,
              confidence: 0.98,
              fields,
              field_confidence: fieldConfidence,
              mrz: {
                line1: "P<CHNZHANG<<SAN<<<<<<<<<<<<<<<<<<<<<<<<",
                line2: "E123456780CHN9001011M3001012<<<<<<<<<<<<<<00",
              },
            }),
          },
        ],
      },
    ],
  });
}

function fullNameAsSurnameResponse() {
  const fields = {
    full_name: "LI XIAOMING",
    native_full_name: "李晓明",
    given_names: "XIAOMING",
    surname: "LI XIAOMING",
    passport_number: "E12345678",
    identity_document_number: null,
    date_of_birth: "1990-01-01",
    place_of_birth: "HUNAN",
    nationality: "CHN",
    issuing_country: "CHN",
    issue_date: "2020-01-01",
    expiry_date: "2030-01-01",
    gender: "M",
  };
  const fieldConfidence = Object.fromEntries(FIELD_NAMES.map((field) => [field, 0.98]));

  return Response.json({
    output: [
      {
        type: "message",
        content: [
          {
            type: "output_text",
            text: JSON.stringify({
              is_readable: true,
              confidence: 0.98,
              fields,
              field_confidence: fieldConfidence,
              mrz: {
                line1: null,
                line2: null,
              },
            }),
          },
        ],
      },
    ],
  });
}

function identityCardResponse() {
  const fields = {
    full_name: "ZHANG SAN",
    native_full_name: null,
    given_names: "SAN",
    surname: "ZHANG",
    passport_number: null,
    identity_document_number: "TESTID19900101X",
    date_of_birth: "1990-01-01",
    place_of_birth: "BEIJING",
    nationality: "CHN",
    issuing_country: "CHN",
    issue_date: "2020-01-01",
    expiry_date: "2030-01-01",
    gender: "M",
  };
  const fieldConfidence = Object.fromEntries(FIELD_NAMES.map((field) => [field, 0.98]));

  return Response.json({
    output: [
      {
        type: "message",
        content: [
          {
            type: "output_text",
            text: JSON.stringify({
              is_readable: true,
              confidence: 0.98,
              fields,
              field_confidence: fieldConfidence,
            }),
          },
        ],
      },
    ],
  });
}

function mrzNoiseNameResponse() {
  const fields = {
    full_name: "EMCHNM LI XIAOMING",
    native_full_name: "李晓明",
    given_names: "XIAOMING",
    surname: "LI",
    passport_number: "EM7429107",
    identity_document_number: null,
    date_of_birth: "2006/07/27",
    place_of_birth: "HAINAN",
    nationality: "CHINESE",
    issuing_country: "CHN",
    issue_date: "2024/06/25",
    expiry_date: "2034/06/24",
    gender: "M",
  };
  const fieldConfidence = Object.fromEntries(FIELD_NAMES.map((field) => [field, 0.72]));

  return Response.json({
    output: [
      {
        type: "message",
        content: [
          {
            type: "output_text",
            text: JSON.stringify({
              is_readable: true,
              confidence: 0.82,
              fields,
              field_confidence: fieldConfidence,
              mrz: {
                line1: null,
                line2: "EM74291078CHN0607270M3406245<<<<<<<<<<<<<<06",
              },
            }),
          },
        ],
      },
    ],
  });
}

function requestBodies(fetchMock: ReturnType<typeof vi.fn<typeof fetch>>) {
  return fetchMock.mock.calls.map((call) => {
    const init = call[1];
    expect(init?.body).toEqual(expect.any(String));
    return JSON.parse(init?.body as string) as {
      model: string;
      input: Array<{ content: Array<Record<string, string>> }>;
    };
  });
}

describe("passport OCR provider", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("does not start a provider request when the caller is already aborted", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();
    const reason = new Error("client disconnected");
    controller.abort(reason);

    await expect(
      extractPassportOcr(
        {
          bytes: Buffer.from("synthetic image bytes"),
          filename: "passport.jpg",
          mimeType: "image/jpeg",
        },
        { signal: controller.signal },
      ),
    ).rejects.toBe(reason);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards cancellation during fetch without starting a retry", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("PASSPORT_OCR_RETRY_DELAY_MS", "1");
    const controller = new AbortController();
    const reason = new DOMException("client disconnected", "AbortError");
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockImplementation((_input, init) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    }));
    vi.stubGlobal("fetch", fetchMock);

    const extraction = extractPassportOcr(
      {
        bytes: Buffer.from("synthetic image bytes"),
        filename: "passport.jpg",
        mimeType: "image/jpeg",
      },
      { signal: controller.signal },
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    controller.abort(reason);

    await expect(extraction).rejects.toBe(reason);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("cancels the retry delay before another provider request starts", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("PASSPORT_OCR_RETRY_DELAY_MS", "1000");
    const controller = new AbortController();
    const reason = new Error("client disconnected during retry delay");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);

    const extraction = extractPassportOcr(
      {
        bytes: Buffer.from("synthetic image bytes"),
        filename: "passport.jpg",
        mimeType: "image/jpeg",
      },
      { signal: controller.signal },
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    controller.abort(reason);

    await expect(extraction).rejects.toBe(reason);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the request deadline active while the response body is read", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("PASSPORT_OCR_REQUEST_TIMEOUT_MS", "20");
    vi.stubEnv("PASSPORT_OCR_REQUEST_ATTEMPTS", "1");
    let bodyAborted = false;
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockImplementation(async (_input, init) => {
      const signal = init?.signal;
      return {
        ok: true,
        status: 200,
        body: null,
        json: () => new Promise<unknown>((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            bodyAborted = true;
            reject(signal.reason);
          }, { once: true });
        }),
      } as Response;
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers();

    const extraction = extractPassportOcr({
      bytes: Buffer.from("synthetic image bytes"),
      filename: "passport.jpg",
      mimeType: "image/jpeg",
    });
    const rejected = expect(extraction).rejects.toMatchObject({
      code: "provider_unavailable",
      retryable: true,
    });
    await vi.advanceTimersByTimeAsync(20);
    await rejected;
    expect(bodyAborted).toBe(true);
  });

  it("waits for a late successful fetch settlement without retrying after cancellation", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const controller = new AbortController();
    const reason = new Error("client disconnected");
    let settleFetch: ((response: Response) => void) | undefined;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(
      () => new Promise<Response>((resolve) => {
        settleFetch = resolve;
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const extraction = extractPassportOcr(
      {
        bytes: Buffer.from("synthetic image bytes"),
        filename: "passport.jpg",
        mimeType: "image/jpeg",
      },
      { signal: controller.signal },
    );
    let settled = false;
    void extraction.catch(() => {
      settled = true;
    });
    controller.abort(reason);
    await Promise.resolve();
    expect(settled).toBe(false);

    settleFetch?.(successResponse());
    await expect(extraction).rejects.toBe(reason);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not accept a late successful body after the request deadline", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("PASSPORT_OCR_REQUEST_TIMEOUT_MS", "20");
    vi.stubEnv("PASSPORT_OCR_REQUEST_ATTEMPTS", "1");
    const successfulBody = await successResponse().json();
    let resolveBody: ((value: unknown) => void) | undefined;
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue({
      ok: true,
      status: 200,
      body: null,
      json: () => new Promise<unknown>((resolve) => {
        resolveBody = resolve;
      }),
    } as Response);
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers();

    const extraction = extractPassportOcr({
      bytes: Buffer.from("synthetic image bytes"),
      filename: "passport.jpg",
      mimeType: "image/jpeg",
    });
    const rejected = expect(extraction).rejects.toMatchObject({
      code: "provider_unavailable",
      retryable: true,
    });
    await vi.advanceTimersByTimeAsync(20);
    resolveBody?.(successfulBody);

    await rejected;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry a successful response whose JSON body is malformed", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("not-json", {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(extractPassportOcr({
      bytes: Buffer.from("synthetic image bytes"),
      filename: "passport.jpg",
      mimeType: "image/jpeg",
    })).rejects.toBeInstanceOf(SyntaxError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends PDFs as data URLs accepted by the OpenAI file input", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(successResponse());
    vi.stubGlobal("fetch", fetchMock);
    const file: PassportOcrFile = {
      bytes: Buffer.from("%PDF-1.7 synthetic passport fixture"),
      filename: "passport.pdf",
      mimeType: "application/pdf",
    };

    await extractPassportOcr(file);

    const [body] = requestBodies(fetchMock);
    const filePart = body.input[1].content[1];
    expect(body.model).toBe("gpt-4o");
    expect(filePart.type).toBe("input_file");
    expect(filePart.file_data).toMatch(/^data:application\/pdf;base64,/);
  });

  it("falls back to the default accessible model when a configured model is unavailable", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("PASSPORT_OCR_OPENAI_MODEL", "gpt-4.1-mini");
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(modelNotFoundResponse())
      .mockResolvedValueOnce(successResponse());
    vi.stubGlobal("fetch", fetchMock);
    const file: PassportOcrFile = {
      bytes: Buffer.from("synthetic image bytes"),
      filename: "passport.jpg",
      mimeType: "image/jpeg",
    };

    const result = await extractPassportOcr(file);

    const bodies = requestBodies(fetchMock);
    expect(bodies.map((body) => body.model)).toEqual(["gpt-4.1-mini", "gpt-4o"]);
    expect(result.isReadable).toBe(true);
    expect(result.fields.passportNumber.value).toBe("L898902C3");
  });

  it("retries with rotated-document guidance before returning unreadable", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(unreadableResponse())
      .mockResolvedValueOnce(successResponse());
    vi.stubGlobal("fetch", fetchMock);
    const file: PassportOcrFile = {
      bytes: Buffer.from("sideways passport image bytes"),
      filename: "passport.jpg",
      mimeType: "image/jpeg",
    };

    const result = await extractPassportOcr(file);

    const bodies = requestBodies(fetchMock);
    expect(bodies).toHaveLength(2);
    expect(JSON.stringify(bodies[1].input)).toContain("Rotate it mentally");
    expect(result.isReadable).toBe(true);
    expect(result.fields.passportNumber.value).toBe("L898902C3");
  });

  it("reports credential failures as provider unavailable instead of unreadable", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(invalidKeyResponse());
    vi.stubGlobal("fetch", fetchMock);
    const file: PassportOcrFile = {
      bytes: Buffer.from("synthetic image bytes"),
      filename: "passport.jpg",
      mimeType: "image/jpeg",
    };

    await expect(extractPassportOcr(file)).rejects.toMatchObject({
      code: "provider_unavailable",
      message: "Passport OCR provider credentials or billing are not available.",
      retryable: false,
    });
  });

  it("reports network failures as provider unavailable instead of blaming file quality", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("PASSPORT_OCR_RETRY_DELAY_MS", "1");
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed"));
    vi.stubGlobal("fetch", fetchMock);
    const file: PassportOcrFile = {
      bytes: Buffer.from("synthetic image bytes"),
      filename: "passport.jpg",
      mimeType: "image/jpeg",
    };

    await expect(extractPassportOcr(file)).rejects.toMatchObject({
      code: "provider_unavailable",
      message: "Passport OCR provider is temporarily unavailable.",
      retryable: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("recovers from one transient provider connection failure", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("PASSPORT_OCR_RETRY_DELAY_MS", "1");
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(successResponse());
    vi.stubGlobal("fetch", fetchMock);
    const file: PassportOcrFile = {
      bytes: Buffer.from("synthetic image bytes"),
      filename: "passport.jpg",
      mimeType: "image/jpeg",
    };

    const result = await extractPassportOcr(file);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.fields.passportNumber.value).toBe("L898902C3");
  });

  it("uses an explicit HTTPS proxy for provider calls", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("PASSPORT_OCR_PROXY_URL", "http://127.0.0.1:7890");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(successResponse());
    vi.stubGlobal("fetch", fetchMock);
    const file: PassportOcrFile = {
      bytes: Buffer.from("synthetic image bytes"),
      filename: "passport.jpg",
      mimeType: "image/jpeg",
    };

    await extractPassportOcr(file);

    expect(fetchMock.mock.calls[0]?.[1]).toHaveProperty("dispatcher");
  });

  it("uses the Latin MRZ name when local-script name text is also visible", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(chineseNameWithMrzResponse());
    vi.stubGlobal("fetch", fetchMock);
    const file: PassportOcrFile = {
      bytes: Buffer.from("synthetic china passport image bytes"),
      filename: "passport.jpg",
      mimeType: "image/jpeg",
    };

    const result = await extractPassportOcr(file);

    const [body] = requestBodies(fetchMock);
    expect(JSON.stringify(body.input)).toContain("Latin/MRZ spelling");
    expect(JSON.stringify(body.input)).toContain("native_full_name");
    expect(result.fields.fullName.value).toBe("ZHANG SAN");
    expect(result.fields.nativeFullName.value).toBe("张三");
    expect(result.fields.givenNames.value).toBe("SAN");
    expect(result.fields.surname.value).toBe("ZHANG");
    expect(result.warnings).toContain("name_latinized_from_mrz");
  });

  it("repairs surname when the provider duplicates the full Latin name there", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(fullNameAsSurnameResponse());
    vi.stubGlobal("fetch", fetchMock);
    const file: PassportOcrFile = {
      bytes: Buffer.from("synthetic china passport image bytes"),
      filename: "passport.jpg",
      mimeType: "image/jpeg",
    };

    const result = await extractPassportOcr(file);

    expect(result.fields.fullName.value).toBe("LI XIAOMING");
    expect(result.fields.givenNames.value).toBe("XIAOMING");
    expect(result.fields.surname.value).toBe("LI");
    expect(result.warnings).toContain("surname_repaired_from_full_name");
  });

  it("repairs MRZ-contaminated names and verifies core fields from MRZ line 2", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(mrzNoiseNameResponse());
    vi.stubGlobal("fetch", fetchMock);
    const file: PassportOcrFile = {
      bytes: Buffer.from("synthetic china passport image bytes"),
      filename: "passport.jpg",
      mimeType: "image/jpeg",
    };

    const result = await extractPassportOcr(file);

    expect(result.fields.fullName.value).toBe("LI XIAOMING");
    expect(result.fields.givenNames.value).toBe("XIAOMING");
    expect(result.fields.surname.value).toBe("LI");
    expect(result.fields.passportNumber.value).toBe("EM7429107");
    expect(result.fields.dateOfBirth.value).toBe("2006-07-27");
    expect(result.fields.expiryDate.value).toBe("2034-06-24");
    expect(result.fields.gender.value).toBe("M");
    expect(result.warnings).toContain("full_name_repaired_from_name_parts");
    expect(result.warnings).toContain("fields_verified_from_mrz");
  });

  it("does not overwrite visual fields from an invalid or truncated MRZ line", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const fields = {
      full_name: "ZHANG SAN",
      native_full_name: null,
      given_names: "SAN",
      surname: "ZHANG",
      passport_number: "E12345678",
      identity_document_number: null,
      date_of_birth: "1990-01-01",
      place_of_birth: null,
      nationality: "CHINESE",
      issuing_country: "CHN",
      issue_date: "2020-01-01",
      expiry_date: "2030-01-01",
      gender: "M",
    };
    const fieldConfidence = Object.fromEntries(FIELD_NAMES.map((field) => [field, 0.98]));
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      output: [{
        type: "message",
        content: [{
          type: "output_text",
          text: JSON.stringify({
            is_readable: true,
            confidence: 0.98,
            fields,
            field_confidence: fieldConfidence,
            mrz: {
              line1: "P<CHNZHANG<<SAN<<<<<<<<<<<<<<<<<<<<<<<<",
              line2: "E12345678CHN9001011M3001012<<<<<<<<<<<<<06",
            },
          }),
        }],
      }],
    }));
    vi.stubGlobal("fetch", fetchMock);
    const file: PassportOcrFile = {
      bytes: Buffer.from("synthetic passport image bytes"),
      filename: "passport.jpg",
      mimeType: "image/jpeg",
    };

    const result = await extractPassportOcr(file);

    expect(result.fields.nationality.value).toBe("CHINESE");
    expect(result.fields.dateOfBirth.value).toBe("1990-01-01");
    expect(result.fields.expiryDate.value).toBe("2030-01-01");
    expect(result.warnings).not.toContain("fields_verified_from_mrz");
  });

  it("keeps a national identity number separate from passport number", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(identityCardResponse());
    vi.stubGlobal("fetch", fetchMock);
    const file: PassportOcrFile = {
      bytes: Buffer.from("synthetic identity card image bytes"),
      filename: "identity-card.png",
      mimeType: "image/png",
    };

    const result = await extractPassportOcr(file, { documentKind: "national_identity_card" });

    const [body] = requestBodies(fetchMock);
    expect(JSON.stringify(body.input)).toContain("national identity card");
    expect(result.fields.identityDocumentNumber.value).toBe("TESTID19900101X");
    expect(result.fields.passportNumber.value).toBeNull();
  });
});

describe("passport OCR provider on DeepSeek vision", () => {
  const imageFile: PassportOcrFile = {
    bytes: Buffer.from("fake-image"),
    filename: "passport.png",
    mimeType: "image/png",
  };

  function chatResponse(payload: unknown, status = 200) {
    return Response.json({ choices: [{ message: { content: JSON.stringify(payload) } }] }, { status });
  }

  function readablePayload() {
    const fields = {
      full_name: "ANNA MARIA ERIKSSON",
      native_full_name: null,
      given_names: "ANNA MARIA",
      surname: "ERIKSSON",
      passport_number: "L898902C3",
      identity_document_number: null,
      date_of_birth: "1974-08-12",
      place_of_birth: "UTOPIA",
      nationality: "UTO",
      issuing_country: "UTO",
      issue_date: "2007-04-15",
      expiry_date: "2012-04-15",
      gender: "F",
    };
    return {
      is_readable: true,
      confidence: 0.97,
      fields,
      field_confidence: Object.fromEntries(FIELD_NAMES.map((field) => [field, 0.97])),
      mrz: { line1: null, line2: null },
    };
  }

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("is the default when a DeepSeek key is configured and sends the image as a data URI", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "ds-test-key");
    vi.stubEnv("PASSPORT_OCR_PROVIDER", "");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(chatResponse(readablePayload()));
    vi.stubGlobal("fetch", fetchMock);

    const result = await extractPassportOcr(imageFile);

    expect(result.provider).toBe("deepseek_vision");
    expect(result.fields.passportNumber.value).toBe("L898902C3");
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.deepseek.com/chat/completions");
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as {
      model: string;
      response_format: { type: string };
      messages: Array<{ role: string; content: unknown }>;
    };
    expect(body.model).toBe("deepseek-chat");
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(String(body.messages[0].content)).toContain("JSON Schema");
    expect(JSON.stringify(body.messages[1].content)).toContain(`data:image/png;base64,${imageFile.bytes.toString("base64")}`);
  });

  it("keeps OpenAI selectable by configuration", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "ds-test-key");
    vi.stubEnv("PASSPORT_OCR_PROVIDER", "openai_vision");
    vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(successResponse());
    vi.stubGlobal("fetch", fetchMock);

    const result = await extractPassportOcr(imageFile);
    expect(result.provider).toBe("openai_vision");
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.openai.com/v1/responses");
  });

  it("sends a PDF to manual entry without calling the model", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "ds-test-key");
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);

    await expect(extractPassportOcr({ ...imageFile, mimeType: "application/pdf", filename: "passport.pdf" }))
      .rejects.toMatchObject({ code: "provider_unavailable", retryable: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("retries once with rotation guidance, then reports an unreadable page", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "ds-test-key");
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () =>
      chatResponse({ ...readablePayload(), is_readable: false, confidence: 0.1 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await extractPassportOcr(imageFile);
    expect(result).toMatchObject({ provider: "deepseek_vision", isReadable: false, warnings: ["document_unreadable"] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][1]?.body)).toContain("sideways");
  });

  // ICAO 9303 specimen line 2 with expiry 2032 (check digits recomputed).
  const SPECIMEN_LINE1 = "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<";
  const SPECIMEN_LINE2 = "L898902C36UTO7408122F3204153ZE184226B<<<<<16";

  function withMrz(line2: string, fieldOverrides: Record<string, string> = {}) {
    const payload = readablePayload();
    return {
      ...payload,
      document_type_seen: "passport",
      fields: { ...payload.fields, expiry_date: "2032-04-15", ...fieldOverrides },
      mrz: { line1: SPECIMEN_LINE1, line2 },
    };
  }

  it("verifies each checked field against its own MRZ check digit", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "ds-test-key");
    // Passport number check digit 6 -> 9; the two dates still verify.
    const line2 = `${SPECIMEN_LINE2.slice(0, 9)}9${SPECIMEN_LINE2.slice(10)}`;
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(
      chatResponse(withMrz(line2, { passport_number: "L898902C3", date_of_birth: "1974-08-21" })),
    ));

    const result = await extractPassportOcr(imageFile);
    expect(result.warnings).toContain("mrz_check_failed_passport_number");
    expect(result.warnings).not.toContain("fields_verified_from_mrz");
    expect(result.fields.passportNumber).toEqual({ value: "L898902C3", confidence: 0.5 });
    // The date of birth passed its check digit, so the MRZ corrects the misread.
    expect(result.fields.dateOfBirth.value).toBe("1974-08-12");
    expect(result.fields.dateOfBirth.confidence).toBe(0.97);
  });

  it("flags every checked field when the MRZ line is cut short", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "ds-test-key");
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(
      chatResponse(withMrz(SPECIMEN_LINE2.slice(0, 22), { expiry_date: "2031-04-15" })),
    ));

    const result = await extractPassportOcr(imageFile);
    expect(result.warnings).toEqual(expect.arrayContaining([
      "mrz_check_failed_passport_number",
      "mrz_check_failed_date_of_birth",
      "mrz_check_failed_expiry_date",
    ]));
    expect(result.fields.expiryDate).toEqual({ value: "2031-04-15", confidence: 0.5 });
  });

  it("notes a passport whose MRZ was not read", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "ds-test-key");
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(chatResponse(readablePayload())));

    const result = await extractPassportOcr(imageFile);
    expect(result.warnings).toContain("mrz_not_read");
  });

  it("does not run the passport MRZ check on an identity card", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "ds-test-key");
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(
      chatResponse(withMrz("IDUTOD231458907<<<<<<<<<<<<<<<")),
    ));

    const result = await extractPassportOcr(imageFile, { documentKind: "national_identity_card" });
    expect(result.warnings.filter((warning) => warning.startsWith("mrz_"))).toEqual([]);
  });

  it("stops at once when the image is not an identity document", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "ds-test-key");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      chatResponse({ ...readablePayload(), document_type_seen: "other_document", is_readable: false }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await extractPassportOcr(imageFile);
    expect(result).toMatchObject({ isReadable: false, warnings: ["not_identity_document"] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("treats a billing or key failure as unavailable, not retryable", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "ds-test-key");
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(Response.json({ error: {} }, { status: 402 })));

    await expect(extractPassportOcr(imageFile))
      .rejects.toMatchObject({ code: "provider_unavailable", retryable: false });
  });
});
