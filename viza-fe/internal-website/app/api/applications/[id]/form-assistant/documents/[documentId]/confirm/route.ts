import { consumeFormAssistantRateLimit } from "@/lib/form-assistant/rate-limit";
import { requireOwnedApplication } from "@/lib/form-assistant/server-context";
import { loadDocumentExtractionContext } from "@/lib/form-assistant/document-extraction";
import { isAcceptableDocumentValue } from "@/lib/form-assistant/document-reader";

export const runtime = "nodejs";

type ConfirmBody = { values?: unknown };

/**
 * Saves the document answers the applicant accepted (and possibly edited).
 * Only fields this document could propose, still missing, with a value that
 * passes the field's rules are written; an answer saved meanwhile is kept.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; documentId: string }> },
) {
  const { id, documentId } = await params;
  const owned = await requireOwnedApplication(id);
  if ("error" in owned) return Response.json({ error: owned.error }, { status: owned.status });
  if (owned.formAssistantReadOnly) return Response.json({ error: "This application can no longer be edited." }, { status: 409 });
  if (!consumeFormAssistantRateLimit(`document-confirm:${owned.user.id}`, { limit: 20, windowMs: 60_000 })) {
    return Response.json({ error: "Too many requests." }, { status: 429 });
  }

  let body: ConfirmBody;
  try {
    body = await request.json() as ConfirmBody;
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }
  const values = Array.isArray(body.values)
    ? body.values.flatMap((item) => {
        const entry = item as { fieldName?: unknown; value?: unknown } | null;
        return typeof entry?.fieldName === "string" && typeof entry.value === "string"
          ? [{ fieldName: entry.fieldName, value: entry.value.trim() }]
          : [];
      })
    : [];
  if (values.length === 0) return Response.json({ error: "Nothing to save." }, { status: 400 });

  const context = await loadDocumentExtractionContext(owned, id, documentId);
  if ("error" in context) return Response.json({ error: context.error }, { status: context.status });
  const fieldByName = new Map(context.candidates.map((field) => [field.fieldName, field]));

  const appliedPatches: Array<{ fieldName: string; value: string; sourceKind: "document"; confidence: "high" }> = [];
  const skippedConflicts: string[] = [];
  const rejected: string[] = [];
  for (const { fieldName, value } of values) {
    const field = fieldByName.get(fieldName);
    if (!field || !isAcceptableDocumentValue(field, value)) {
      rejected.push(fieldName);
      continue;
    }
    // Insert-only: a manual answer saved while the applicant was reviewing
    // wins through the unique application/field rule.
    const { error } = await owned.admin.from("visa_application_answers").insert({
      application_id: id,
      field_name: fieldName,
      value_text: value,
      source: "form_assistant",
      source_metadata: {
        sourceKind: "document",
        documentId,
        documentType: context.document.document_type,
        confirmedByApplicant: true,
      },
      updated_at: new Date().toISOString(),
    });
    if (error) {
      skippedConflicts.push(fieldName);
    } else {
      appliedPatches.push({ fieldName, value, sourceKind: "document", confidence: "high" });
    }
  }
  return Response.json({ appliedPatches, skippedConflicts, rejected });
}
