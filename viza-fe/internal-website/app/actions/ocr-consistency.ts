"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { passportScanHeaders } from "@/lib/passport/scan-service-key";
import {
  compareTypedWithOcr,
  type BackendScanExtraction,
  type ConsistencyResult,
} from "@/lib/passport/ocr-consistency";

const AGENT_BACKEND_URL = process.env.AGENT_BACKEND_URL || process.env.NEXT_PUBLIC_AGENT_BACKEND_URL || "";
const STORAGE_BUCKET = "application-documents";
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
// The backend refuses base64 bodies over 8 MB, i.e. images over about 6 MB.
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
// The passport upload is stored under any of these types; face match reads the same set.
const PASSPORT_DOCUMENT_TYPES = ["passport_copy", "passport_bio_page", "passport_scan", "passport"];

function imageMediaType(blobType: string, storagePath: string): string | null {
  if (IMAGE_TYPES.has(blobType)) return blobType;
  const ext = storagePath.split(".").pop()?.toLowerCase();
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  return null;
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
    .select("id, storage_path, metadata")
    .eq("application_id", applicationId)
    .in("document_type", PASSPORT_DOCUMENT_TYPES)
    .order("updated_at", { ascending: false, nullsFirst: false })
    .limit(1)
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
    const failure = (await upstream.json().catch(() => null)) as { code?: string } | null;
    if (failure?.code === "not_a_passport") {
      return { error: "The uploaded passport scan does not look like a passport page. Upload the page with your photo and the two machine-readable lines." };
    }
    return { error: `Upstream OCR failed: ${upstream.status}` };
  }
  const body = (await upstream.json()) as { extracted?: BackendScanExtraction };
  if (!body.extracted) return { error: "Upstream OCR returned no result" };

  const { data: answerRows } = await adminClient
    .from("visa_application_answers")
    .select("field_name, value_text")
    .eq("application_id", applicationId);
  const answers: Record<string, string> = {};
  for (const row of answerRows ?? []) {
    if (row.value_text) answers[row.field_name as string] = row.value_text as string;
  }

  const result = compareTypedWithOcr(applicationId, answers, body.extracted);

  // Keep whatever else the document's metadata already holds.
  const metadata = doc.metadata && typeof doc.metadata === "object" && !Array.isArray(doc.metadata)
    ? (doc.metadata as Record<string, unknown>)
    : {};
  await adminClient
    .from("application_documents")
    .update({
      metadata: { ...metadata, ocr_consistency: result },
      updated_at: new Date().toISOString(),
    })
    .eq("id", doc.id);

  return { result };
}
