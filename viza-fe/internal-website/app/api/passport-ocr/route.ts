import { NextRequest, NextResponse } from "next/server";
import { getClientSessionWithFallback } from "@/lib/client-session";
import { createAdminClient } from "@/lib/supabase/admin";
import { isChineseLocale, LOCALE_COOKIE } from "@/lib/i18n/locale";
import { tryAcquirePassportOcrCapacity } from "./capacity";
import {
  extractPassportOcr,
  getPassportOcrProviderName,
  isSupportedPassportMimeType,
  PassportOcrProviderError,
} from "./provider";
import type {
  PassportOcrError,
  PassportOcrFailureResponse,
  PassportOcrFile,
  PassportOcrProposedFields,
  PassportOcrResponse,
  PassportOcrSuccessResponse,
  SupportedPassportMimeType,
  IdentityOcrDocumentKind,
} from "./types";

export const runtime = "nodejs";

const STORAGE_BUCKET = "application-documents";
const DEFAULT_MAX_FILE_BYTES = 10 * 1024 * 1024;

interface PassportOcrRequestBody {
  applicationId?: string;
  documentId?: string;
  storagePath?: string;
}

interface ApplicationRow {
  id: string;
  applicant_id: string;
}

interface DocumentRow {
  id: string;
  application_id: string;
  document_type: string;
  storage_path: string | null;
  filename: string | null;
  status: string | null;
}

interface OcrAttemptMetadata {
  sourceMimeType?: string;
  sourceBytes?: number;
  fieldKeys?: string[];
  confidence?: number;
  warnings?: string[];
  failureCode?: string;
  documentKind?: IdentityOcrDocumentKind;
}

function jsonFailure(error: PassportOcrError, status: number, headers?: Record<string, string>) {
  const body: PassportOcrFailureResponse = { success: false, error };
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store", ...headers } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseBody(value: unknown): PassportOcrRequestBody | null {
  if (!isRecord(value)) return null;

  return {
    applicationId: typeof value.applicationId === "string" ? value.applicationId.trim() : undefined,
    documentId: typeof value.documentId === "string" ? value.documentId.trim() : undefined,
    storagePath: typeof value.storagePath === "string" ? value.storagePath.trim() : undefined,
  };
}

function maxFileBytes(): number {
  const configured = Number(process.env.PASSPORT_OCR_MAX_FILE_BYTES);
  if (Number.isFinite(configured) && configured > 0) return configured;
  return DEFAULT_MAX_FILE_BYTES;
}

function inferMimeType(blobType: string, filename: string, storagePath: string): string {
  if (blobType && blobType !== "application/octet-stream") return blobType.toLowerCase();

  const source = `${filename} ${storagePath}`.toLowerCase();
  if (source.endsWith(".pdf")) return "application/pdf";
  if (source.endsWith(".png")) return "image/png";
  if (source.endsWith(".webp")) return "image/webp";
  if (source.endsWith(".jpg") || source.endsWith(".jpeg")) return "image/jpeg";
  return blobType.toLowerCase();
}

function isPassportDocumentType(documentType: string): boolean {
  return ["passport_copy", "passport", "passport_bio_page", "passport_scan"].includes(documentType);
}

function getIdentityOcrDocumentKind(documentType: string): IdentityOcrDocumentKind | null {
  if (isPassportDocumentType(documentType)) return "passport";
  if (["national_identity_card", "identity_card", "id_card"].includes(documentType)) {
    return "national_identity_card";
  }
  return null;
}

function safeExtractedFieldMetadata(
  status: "processing" | "succeeded" | "failed",
  metadata: OcrAttemptMetadata = {},
) {
  return {
    status,
    source_mime_type: metadata.sourceMimeType,
    source_bytes: metadata.sourceBytes,
    proposed_field_keys: metadata.fieldKeys,
    confidence: metadata.confidence,
    warnings: metadata.warnings,
    failure_code: metadata.failureCode,
    document_kind: metadata.documentKind,
  };
}

function serializeProposedFields(fields: PassportOcrProposedFields) {
  return {
    full_name: fields.fullName,
    full_name_zh: fields.nativeFullName,
    full_name_en: fields.fullName,
    native_full_name: fields.nativeFullName,
    given_names: fields.givenNames,
    surname: fields.surname,
    passport_number: fields.passportNumber,
    identity_document_number: fields.identityDocumentNumber,
    date_of_birth: fields.dateOfBirth,
    place_of_birth: fields.placeOfBirth,
    nationality: fields.nationality,
    passport_issuing_country: fields.issuingCountry,
    issuing_country: fields.issuingCountry,
    passport_issue_date: fields.issueDate,
    issue_date: fields.issueDate,
    passport_expiry_date: fields.expiryDate,
    expiry_date: fields.expiryDate,
    gender: fields.gender,
    proposed_fields: fields,
  };
}

async function createOcrAttempt(params: {
  adminClient: ReturnType<typeof createAdminClient>;
  applicationId: string;
  applicantId: string;
  documentId: string;
  provider: string;
}) {
  const { data } = await params.adminClient
    .from("ocr_extractions")
    .insert({
      application_id: params.applicationId,
      applicant_id: params.applicantId,
      document_id: params.documentId,
      provider: params.provider,
      status: "processing",
      extracted_fields: safeExtractedFieldMetadata("processing"),
      updated_at: new Date().toISOString(),
    })
    .select("id")
    .maybeSingle();

  return typeof data?.id === "string" ? data.id : null;
}

async function updateOcrAttempt(params: {
  adminClient: ReturnType<typeof createAdminClient>;
  extractionId: string | null;
  status: "succeeded" | "failed";
  metadata: OcrAttemptMetadata;
  fields?: PassportOcrProposedFields;
  errorMessage?: string;
}) {
  if (!params.extractionId) return;

  const metadata = safeExtractedFieldMetadata(params.status, params.metadata);
  await params.adminClient
    .from("ocr_extractions")
    .update({
      status: params.status,
      extracted_fields: params.fields ? { ...metadata, ...serializeProposedFields(params.fields) } : metadata,
      error_message: params.errorMessage ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", params.extractionId);
}

async function loadOwnedApplication(params: {
  adminClient: ReturnType<typeof createAdminClient>;
  applicationId: string;
  applicantId: string;
}): Promise<ApplicationRow | null> {
  const { data } = await params.adminClient
    .from("applications")
    .select("id, applicant_id")
    .eq("id", params.applicationId)
    .eq("applicant_id", params.applicantId)
    .maybeSingle();

  return data as ApplicationRow | null;
}

async function loadOwnedDocument(params: {
  adminClient: ReturnType<typeof createAdminClient>;
  applicationId: string;
  documentId?: string;
  storagePath?: string;
}): Promise<DocumentRow | null> {
  let query = params.adminClient
    .from("application_documents")
    .select("id, application_id, document_type, storage_path, filename, status")
    .eq("application_id", params.applicationId)
    .limit(1);

  if (params.documentId) {
    query = query.eq("id", params.documentId);
  } else if (params.storagePath) {
    query = query.eq("storage_path", params.storagePath);
  } else {
    return null;
  }

  const { data } = await query.maybeSingle();
  return data as DocumentRow | null;
}

async function downloadPassportFile(params: {
  adminClient: ReturnType<typeof createAdminClient>;
  document: DocumentRow;
  signal: AbortSignal;
}): Promise<{ file?: PassportOcrFile; failure?: { error: PassportOcrError; status: number } }> {
  const storagePath = params.document.storage_path;
  if (!storagePath) {
    return {
      failure: {
        status: 404,
        error: {
          code: "missing_file",
          message: "This passport document does not have an uploaded file.",
        },
      },
    };
  }

  const { data, error } = await params.adminClient.storage.from(STORAGE_BUCKET).download(storagePath);
  params.signal.throwIfAborted();
  if (error || !data) {
    return {
      failure: {
        status: 404,
        error: {
          code: "missing_file",
          message: "The uploaded passport file could not be found.",
        },
      },
    };
  }

  // Reject before allocating another full copy of the downloaded Blob.
  if (data.size === 0) {
    return {
      failure: {
        status: 422,
        error: {
          code: "unreadable",
          message: "The uploaded passport file is empty.",
        },
      },
    };
  }

  if (data.size > maxFileBytes()) {
    return {
      failure: {
        status: 413,
        error: {
          code: "unsupported_file",
          message: "The uploaded passport file is too large for OCR.",
        },
      },
    };
  }

  const filename = params.document.filename ?? storagePath.split("/").at(-1) ?? "passport";
  const mimeType = inferMimeType(data.type, filename, storagePath);
  if (!isSupportedPassportMimeType(mimeType)) {
    return {
      failure: {
        status: 415,
        error: {
          code: "unsupported_file",
          message: "Passport OCR supports PDF, JPG, PNG, and WebP files.",
        },
      },
    };
  }

  const bytes = Buffer.from(await data.arrayBuffer());
  params.signal.throwIfAborted();
  return {
    file: {
      bytes,
      filename,
      mimeType: mimeType as SupportedPassportMimeType,
    },
  };
}

function populatedFieldKeys(fields: PassportOcrSuccessResponse["proposedFields"]): string[] {
  return Object.entries(fields)
    .filter(([, field]) => Boolean(field.value))
    .map(([key]) => key);
}

export async function POST(request: NextRequest): Promise<NextResponse<PassportOcrResponse>> {
  const session = await getClientSessionWithFallback();
  if (!session) {
    return jsonFailure(
      {
        code: "unauthorized",
        message: "Sign in before running passport OCR.",
      },
      401,
    );
  }

  let parsedBody: PassportOcrRequestBody | null = null;
  try {
    parsedBody = parseBody(await request.json());
  } catch {
    return jsonFailure(
      {
        code: "invalid_request",
        message: "Request body must be valid JSON.",
      },
      400,
    );
  }

  if (!parsedBody?.applicationId) {
    return jsonFailure(
      {
        code: "invalid_request",
        message: "applicationId is required.",
      },
      400,
    );
  }

  if (!parsedBody.documentId && !parsedBody.storagePath) {
    return jsonFailure(
      {
        code: "missing_file",
        message: "Provide a passport documentId or storagePath to OCR.",
      },
      400,
    );
  }

  const release = tryAcquirePassportOcrCapacity();
  if (!release) {
    return jsonFailure({
      code: "provider_unavailable",
      message: isChineseLocale(request.cookies.get(LOCALE_COOKIE)?.value)
        ? "证件识别服务繁忙，请稍后重试。"
        : "Document OCR is busy. Please retry shortly.",
      retryable: true,
    }, 503, { "Retry-After": "2" });
  }

  try {
    request.signal.throwIfAborted();
    return await processPassportOcr(request, parsedBody, session.userId);
  } catch (error) {
    if (!request.signal.aborted) throw error;
    return jsonFailure({
      code: "provider_unavailable",
      message: isChineseLocale(request.cookies.get(LOCALE_COOKIE)?.value)
        ? "证件识别请求已取消。"
        : "Document OCR request was cancelled.",
      retryable: false,
    }, 499);
  } finally {
    // Cancellation alone does not release work still using Storage/provider.
    release();
  }
}

function unreadableMessage(
  documentKind: "passport" | "national_identity_card",
  notIdentityDocument: boolean,
  zh: boolean,
): string {
  if (documentKind === "national_identity_card") {
    if (notIdentityDocument) {
      return zh
        ? "这张图片看起来不是身份证件。请上传身份证件正面的照片。"
        : "This image does not look like an identity card. Please upload a photo of the front of your identity card.";
    }
    return zh
      ? "无法从这份文件读取身份证件信息，请换一张更清晰的图片。"
      : "We could not read identity card fields from this file. Please upload a clearer image.";
  }
  if (notIdentityDocument) {
    return zh
      ? "这张图片看起来不是护照资料页。请上传护照上带照片和底部两行机读码的那一页。"
      : "This image does not look like a passport. Please upload the passport page with your photo and the two machine-readable lines at the bottom.";
  }
  return zh
    ? "无法从这份文件读取护照信息，请换一张更清晰的护照资料页。"
    : "We could not read passport fields from this file. Please upload a clearer passport bio page.";
}

async function processPassportOcr(
  request: NextRequest,
  parsedBody: PassportOcrRequestBody,
  applicantId: string,
): Promise<NextResponse<PassportOcrResponse>> {
  const adminClient = createAdminClient();
  const application = await loadOwnedApplication({
    adminClient,
    applicationId: parsedBody.applicationId!,
    applicantId,
  });
  request.signal.throwIfAborted();

  if (!application) {
    return jsonFailure(
      {
        code: "application_not_found",
        message: "Application was not found for the signed-in user.",
      },
      404,
    );
  }

  const document = await loadOwnedDocument({
    adminClient,
    applicationId: application.id,
    documentId: parsedBody.documentId,
    storagePath: parsedBody.storagePath,
  });
  request.signal.throwIfAborted();

  if (!document) {
    return jsonFailure(
      {
        code: "document_not_found",
        message: "Passport document was not found for this application.",
      },
      404,
    );
  }

  const documentKind = getIdentityOcrDocumentKind(document.document_type);
  if (!documentKind) {
    return jsonFailure(
      {
        code: "unsupported_file",
        message: "Only passport or national identity card documents can be processed by this OCR route.",
      },
      415,
    );
  }

  const downloaded = await downloadPassportFile({ adminClient, document, signal: request.signal });
  if (downloaded.failure) {
    return jsonFailure(downloaded.failure.error, downloaded.failure.status);
  }

  const file = downloaded.file;
  if (!file) {
    return jsonFailure(
      {
        code: "missing_file",
        message: "The uploaded passport file could not be loaded.",
      },
      404,
    );
  }

  const provider = getPassportOcrProviderName();
  const extractionId = await createOcrAttempt({
    adminClient,
    applicationId: application.id,
    applicantId,
    documentId: document.id,
    provider,
  });

  try {
    request.signal.throwIfAborted();
    const result = await extractPassportOcr(file, { documentKind, signal: request.signal });
    request.signal.throwIfAborted();
    const metadata: OcrAttemptMetadata = {
      sourceMimeType: file.mimeType,
      sourceBytes: file.bytes.length,
      fieldKeys: populatedFieldKeys(result.fields),
      confidence: result.confidence,
      warnings: result.warnings,
      documentKind,
    };

    if (!result.isReadable) {
      const notIdentityDocument = result.warnings.includes("not_identity_document");
      await updateOcrAttempt({
        adminClient,
        extractionId,
        status: "failed",
        metadata: { ...metadata, failureCode: notIdentityDocument ? "not_identity_document" : "unreadable" },
        errorMessage: notIdentityDocument ? "Not an identity document" : "Document unreadable",
      });

      const zh = isChineseLocale(request.cookies.get(LOCALE_COOKIE)?.value);
      return jsonFailure(
        {
          code: notIdentityDocument ? "not_identity_document" : "unreadable",
          message: unreadableMessage(documentKind, notIdentityDocument, zh),
        },
        422,
      );
    }

    await updateOcrAttempt({
      adminClient,
      extractionId,
      status: "succeeded",
      metadata,
      fields: result.fields,
    });

    const body: PassportOcrSuccessResponse = {
      success: true,
      extractionId,
      applicationId: application.id,
      documentId: document.id,
      provider: result.provider,
      confidence: result.confidence,
      proposedFields: result.fields,
      needsConfirmation: true,
      warnings: result.warnings,
      documentKind,
    };

    return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const providerError =
      error instanceof PassportOcrProviderError
        ? error
        : new PassportOcrProviderError("provider_failed", "Passport OCR failed.", true);

    await updateOcrAttempt({
      adminClient,
      extractionId,
      status: "failed",
      metadata: {
        sourceMimeType: file.mimeType,
        sourceBytes: file.bytes.length,
        failureCode: providerError.code,
      },
      errorMessage: providerError.message,
    });

    request.signal.throwIfAborted();

    return jsonFailure(
      {
        code: providerError.code,
        message: providerError.message,
        retryable: providerError.retryable,
      },
      providerError.code === "provider_unavailable" ? 503 : 502,
    );
  }
}
