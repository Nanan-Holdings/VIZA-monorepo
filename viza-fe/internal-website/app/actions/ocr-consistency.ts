"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { passportScanHeaders } from "@/lib/passport/scan-service-key";
import {
  extractPassport,
  ocrPayloadFromBackend,
  type BackendPassportExtraction,
  type ExtractedField,
} from "@/lib/passport/extract";

type PassportFieldKey = "surname" | "givenNames" | "dateOfBirth" | "passportNumber" | "expiryDate";

const AGENT_BACKEND_URL = process.env.AGENT_BACKEND_URL || process.env.NEXT_PUBLIC_AGENT_BACKEND_URL || "";
const STORAGE_BUCKET = "application-documents";
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
// The backend refuses base64 bodies over 8 MB, i.e. images over about 6 MB.
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

function imageMediaType(blobType: string, storagePath: string): string | null {
  if (IMAGE_TYPES.has(blobType)) return blobType;
  const ext = storagePath.split(".").pop()?.toLowerCase();
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  return null;
}

export interface ConsistencyEntry {
  typed: string | null;
  ocr: string | null;
  match: boolean;
  source: "mrz" | "ocr" | "missing";
}

export interface ConsistencyResult {
  applicationId: string;
  checkedAt: string;
  fields: Record<string, ConsistencyEntry>;
  overallMatch: boolean;
}

const FIELD_BINDINGS: Array<{ typedKey: string; ocrKey: PassportFieldKey }> = [
  { typedKey: "surname", ocrKey: "surname" },
  { typedKey: "given_names", ocrKey: "givenNames" },
  { typedKey: "date_of_birth", ocrKey: "dateOfBirth" },
  { typedKey: "passport_number", ocrKey: "passportNumber" },
  { typedKey: "passport_expiry_date", ocrKey: "expiryDate" },
];

function normalizeForCompare(value: string): string {
  return value.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

function isMatch(typed: string | null, ocr: string | null): boolean {
  if (!typed || !ocr) return false;
  return normalizeForCompare(typed) === normalizeForCompare(ocr);
}

export async function runOcrConsistencyCheck(
  applicationId: string,
): Promise<{ result?: ConsistencyResult; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  const adminClient = createAdminClient();
  const { data: app } = await adminClient
    .from("applications")
    .select("applicant_id")
    .eq("id", applicationId)
    .maybeSingle();
  if (!app) return { error: "Application not found" };

  const { data: profile } = await adminClient
    .from("applicant_profiles")
    .select("id")
    .eq("auth_user_id", user.id)
    .maybeSingle();
  if (!profile || profile.id !== app.applicant_id) {
    return { error: "Unauthorized" };
  }

  const { data: doc } = await adminClient
    .from("application_documents")
    .select("storage_path")
    .eq("application_id", applicationId)
    .eq("document_type", "passport_scan")
    .maybeSingle();
  if (!doc?.storage_path) return { error: "No passport scan uploaded yet" };

  if (!AGENT_BACKEND_URL) {
    return { error: "AGENT_BACKEND_URL not configured" };
  }
  // The backend OCR reads an inline image, not a URL.
  const { data: blob } = await adminClient.storage.from(STORAGE_BUCKET).download(doc.storage_path);
  if (!blob) return { error: "Failed to read passport scan" };
  const mediaType = imageMediaType(blob.type, doc.storage_path);
  if (!mediaType) return { error: "Passport scan must be a JPEG, PNG or WebP image" };
  if (blob.size > MAX_IMAGE_BYTES) return { error: "Passport scan is too large to check" };
  const imageBase64 = Buffer.from(await blob.arrayBuffer()).toString("base64");

  const upstream = await fetch(`${AGENT_BACKEND_URL}/api/passport-scan/extract`, {
    method: "POST",
    headers: passportScanHeaders(),
    body: JSON.stringify({ imageBase64, mediaType }),
  });
  if (!upstream.ok) {
    return { error: `Upstream OCR failed: ${upstream.status}` };
  }
  const body = (await upstream.json()) as { extracted?: BackendPassportExtraction };
  if (!body.extracted) return { error: "Upstream OCR returned no result" };
  const extracted = extractPassport(ocrPayloadFromBackend(body.extracted));

  const { data: answerRows } = await adminClient
    .from("visa_application_answers")
    .select("field_name, value_text")
    .eq("application_id", applicationId);
  const typedMap: Record<string, string> = {};
  for (const row of answerRows ?? []) {
    if (row.value_text) typedMap[row.field_name as string] = row.value_text as string;
  }

  const fields: Record<string, ConsistencyEntry> = {};
  for (const binding of FIELD_BINDINGS) {
    const typed = typedMap[binding.typedKey] ?? null;
    const ocrField: ExtractedField | null = extracted[binding.ocrKey];
    const ocr = ocrField?.value ?? null;
    fields[binding.typedKey] = {
      typed,
      ocr,
      match: isMatch(typed, ocr),
      source: ocrField?.source ?? "missing",
    };
  }

  const result: ConsistencyResult = {
    applicationId,
    checkedAt: new Date().toISOString(),
    fields,
    overallMatch: Object.values(fields).every((f) => f.match),
  };

  await adminClient
    .from("application_documents")
    .update({
      metadata: { ocr_consistency: result },
      updated_at: new Date().toISOString(),
    })
    .eq("application_id", applicationId)
    .eq("document_type", "passport_scan");

  return { result };
}
