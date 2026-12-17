"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  compareFaces,
  decideFaceMatch,
  DEFAULT_FACE_MATCH_THRESHOLD,
  type FaceMatchConcern,
  type FaceMatchDecision,
  type FaceMatchResult,
} from "@/lib/face/match";

const STORAGE_BUCKET = "application-documents";
const PASSPORT_FACE_MATCH_DOCUMENT_TYPES = ["passport_copy", "passport_bio_page", "passport_scan", "passport"] as const;
const APPLICANT_FACE_MATCH_DOCUMENT_TYPES = ["photo", "applicant_photo", "portrait_photo"] as const;

export interface FaceMatchActionResult {
  ok: boolean;
  score?: number;
  /** Never a rejection: below the threshold or with a concern, staff review the photos. */
  decision?: FaceMatchDecision;
  concerns?: FaceMatchConcern[];
  reason?: string;
}

async function downloadDoc(applicationId: string, docTypes: readonly string[]) {
  const adminClient = createAdminClient();
  const { data: doc } = await adminClient
    .from("application_documents")
    .select("storage_path")
    .eq("application_id", applicationId)
    .in("document_type", [...docTypes])
    .order("updated_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  if (!doc?.storage_path) return { error: `No ${docTypes[0] ?? "document"} uploaded` };
  const { data: blob, error } = await adminClient.storage
    .from(STORAGE_BUCKET)
    .download(doc.storage_path);
  if (error || !blob) return { error: error?.message || "download failed" };
  return { storagePath: doc.storage_path, buffer: Buffer.from(await blob.arrayBuffer()) };
}

export async function runFaceMatch(applicationId: string): Promise<FaceMatchActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, reason: "Not authenticated" };

  const adminClient = createAdminClient();
  const { data: app } = await adminClient
    .from("applications")
    .select("id, applicant_id")
    .eq("id", applicationId)
    .maybeSingle();
  if (!app) return { ok: false, reason: "Application not found" };

  const { data: profile } = await adminClient
    .from("applicant_profiles")
    .select("id")
    .eq("auth_user_id", user.id)
    .maybeSingle();
  if (!profile || profile.id !== app.applicant_id) {
    return { ok: false, reason: "Unauthorized" };
  }

  const passport = await downloadDoc(applicationId, PASSPORT_FACE_MATCH_DOCUMENT_TYPES);
  if ("error" in passport) return { ok: false, reason: passport.error };
  const applicantPhoto = await downloadDoc(applicationId, APPLICANT_FACE_MATCH_DOCUMENT_TYPES);
  if ("error" in applicantPhoto) return { ok: false, reason: applicantPhoto.error };

  let result: FaceMatchResult;
  try {
    result = await compareFaces(passport.buffer, applicantPhoto.buffer);
  } catch (error) {
    // A provider outage or timeout says nothing about the photos: no audit
    // row, no pause; the applicant can simply run the check again.
    console.warn("[face-match] provider failed", error instanceof Error ? error.name : "UnknownError");
    return { ok: false, reason: "The photo comparison is temporarily unavailable. Please try again in a minute." };
  }
  const threshold = Number(process.env.FACE_MATCH_THRESHOLD || DEFAULT_FACE_MATCH_THRESHOLD);
  const decision = decideFaceMatch(result, threshold);
  const concerns = result.concerns ?? [];

  await adminClient.from("face_match_audit").insert({
    applicant_id: app.applicant_id,
    application_id: app.id,
    provider: result.provider,
    score: result.score.toFixed(4),
    threshold: threshold.toFixed(4),
    decision,
    passport_storage_path: passport.storagePath,
    applicant_storage_path: applicantPhoto.storagePath,
  });

  if (decision === "staff_review") {
    // The capability RPC atomically marks the application, legacy queue, and
    // shared runner jobs. Do not perform partial direct updates here.
    const { error: runnerPauseError } = await adminClient.rpc("pause_runner_jobs_for_review", {
      p_application_id: app.id,
      p_reason: [`face_match_${decision}:${result.score.toFixed(2)}`, ...concerns].join(","),
    });
    if (runnerPauseError) {
      throw new Error(`runner_job pause: ${runnerPauseError.message}`);
    }
  }

  return { ok: true, score: result.score, decision, concerns };
}
