import "server-only";

import { getMissingDynamicFormFields } from "@/lib/application-tab-completion";
import { canDocumentProposeField, getDocumentRequirements } from "@/lib/form-assistant/document-extraction-policy";
import {
  loadAssistantAnswers,
  loadAssistantSchema,
  type OwnedApplicationContext,
} from "@/lib/form-assistant/server-context";
import type { VisaFormFieldRow } from "@/types/visa-form-fields";

export const DOCUMENT_STORAGE_BUCKET = "application-documents";

export type ExtractableDocument = {
  id: string;
  document_type: string;
  storage_path: string;
  filename: string | null;
  status: string;
};

/**
 * The fields one uploaded document may fill: still-missing answers that the
 * document's type is allowed to propose. Shared by the extract route (which
 * proposes) and the confirm route (which saves what the applicant accepted),
 * so a confirmation can never write a field extraction could not propose.
 */
export async function loadDocumentExtractionContext(
  owned: OwnedApplicationContext,
  applicationId: string,
  documentId: string,
): Promise<{ document: ExtractableDocument; candidates: VisaFormFieldRow[] } | { error: string; status: number }> {
  if (getDocumentRequirements(owned.application.country, owned.application.visa_type).length === 0) {
    return { error: "This product has no assistant document-extraction requirements.", status: 409 };
  }
  const { data: document } = await owned.admin
    .from("application_documents")
    .select("id, application_id, document_type, storage_path, filename, status")
    .eq("id", documentId)
    .eq("application_id", applicationId)
    .maybeSingle();
  if (!document?.storage_path) return { error: "Document not found.", status: 404 };
  if (["rejected", "failed", "missing"].includes(document.status)) {
    return { error: "Document is not eligible for extraction.", status: 409 };
  }
  const [steps, answerRows] = await Promise.all([
    loadAssistantSchema(owned.admin, owned.application.country, owned.application.visa_type),
    loadAssistantAnswers(owned.admin, applicationId, {
      applicantId: owned.application.applicant_id,
      authUserId: owned.user.id,
    }),
  ]);
  const answers = Object.fromEntries(Object.entries(answerRows).map(([key, item]) => [key, item.value]));
  const missingNames = new Set(getMissingDynamicFormFields(steps, answers).map((field) => field.fieldName));
  const candidates = steps.flatMap((step) => step.fields).filter((field) =>
    missingNames.has(field.fieldName) && canDocumentProposeField(document.document_type, field.fieldName),
  );
  return { document: document as ExtractableDocument, candidates };
}

export function documentContentType(filename: string): string | null {
  const value = filename.toLowerCase();
  if (value.endsWith(".pdf")) return "application/pdf";
  if (value.endsWith(".png")) return "image/png";
  if (value.endsWith(".webp")) return "image/webp";
  if (value.endsWith(".jpg") || value.endsWith(".jpeg")) return "image/jpeg";
  return null;
}
