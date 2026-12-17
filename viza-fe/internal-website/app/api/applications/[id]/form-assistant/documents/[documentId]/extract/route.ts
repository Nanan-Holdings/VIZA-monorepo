import { consumeFormAssistantRateLimit } from "@/lib/form-assistant/rate-limit";
import { requireOwnedApplication } from "@/lib/form-assistant/server-context";
import {
  DOCUMENT_STORAGE_BUCKET,
  documentContentType,
  loadDocumentExtractionContext,
} from "@/lib/form-assistant/document-extraction";
import { prepareDocument, proposeDocumentAnswers } from "@/lib/form-assistant/document-reader";

export const runtime = "nodejs";

const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
const DEEPSEEK_DOCUMENT_MODEL = process.env.DEEPSEEK_VISION_MODEL?.trim() || "deepseek-chat";

function deepSeekKey(): string | null {
  const key = process.env.DEEPSEEK_API_KEY?.trim();
  return key && key !== "your_deepseek_api_key_here" ? key : null;
}

/**
 * Reads an uploaded document and returns proposed answers for missing fields.
 * It never saves them: the applicant reviews the proposals and saves the ones
 * they accept through `../confirm`.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; documentId: string }> },
) {
  const { id, documentId } = await params;
  const owned = await requireOwnedApplication(id);
  if ("error" in owned) return Response.json({ error: owned.error }, { status: owned.status });
  if (!consumeFormAssistantRateLimit(`document:${owned.user.id}`, { limit: 6, windowMs: 60_000 })) {
    return Response.json({ error: "Too many document extraction requests." }, { status: 429 });
  }

  const context = await loadDocumentExtractionContext(owned, id, documentId);
  if ("error" in context) {
    return Response.json({ error: context.error, proposals: [] }, { status: context.status });
  }
  const { document, candidates } = context;
  if (candidates.length === 0) return Response.json({ proposals: [], reason: "no_allowed_missing_fields" });

  const mime = documentContentType(document.filename ?? document.storage_path);
  if (!mime) return Response.json({ error: "Unsupported document format." }, { status: 415 });
  const apiKey = deepSeekKey();
  if (!apiKey) return Response.json({ error: "Document extraction is not configured." }, { status: 503 });

  const { data: blob, error: downloadError } = await owned.admin.storage
    .from(DOCUMENT_STORAGE_BUCKET)
    .download(document.storage_path);
  if (downloadError || !blob) return Response.json({ error: "Unable to read the private document." }, { status: 502 });
  if (blob.size > MAX_DOCUMENT_BYTES) return Response.json({ error: "Document is too large." }, { status: 413 });

  const prepared = await prepareDocument(new Uint8Array(await blob.arrayBuffer()), mime);
  if (prepared.kind === "unreadable") {
    return Response.json({ error: "The document could not be read.", reason: prepared.reason }, { status: 422 });
  }

  const locale = new URL(request.url).searchParams.get("locale") ?? "en";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    const proposals = await proposeDocumentAnswers({
      document: prepared,
      documentType: document.document_type,
      destinationCountry: owned.application.country,
      candidates,
      locale,
      apiKey,
      model: DEEPSEEK_DOCUMENT_MODEL,
      baseUrl: process.env.DEEPSEEK_BASE_URL?.trim(),
      signal: controller.signal,
    });
    return Response.json({
      proposals,
      read: prepared.kind === "text" ? "pdf_text" : prepared.renderedFromPdf ? "pdf_scan" : "image",
    });
  } catch (error) {
    console.error("[form-assistant] Document extraction failed", error instanceof Error ? error.message : "unknown");
    return Response.json({ error: "Document extraction failed." }, { status: 502 });
  } finally {
    clearTimeout(timeout);
  }
}
