import { getSupabaseClient } from "../db/supabase-client.js";
import { Logger } from "../utils/logger.js";
import { runWithProviderCapacity } from "../utils/provider-capacity.js";
import {
  visaKnowledgeCapacityMonitor,
  type VisaKnowledgeRequestTrace,
} from "./visa-knowledge-capacity.js";
import { resolveVisaKnowledgeRetrievalPolicy } from "./visa-knowledge-retrieval-policy.js";
import { rankChunksByKeywords } from "./visa-knowledge-keyword-rank.js";
import {
  documentTypesForIntent,
  normalizeKnowledgeFilters,
  visaTypeFilterValues,
  type VisaKnowledgeIntent,
} from "./visa-knowledge-query.js";
export { documentTypesForIntent } from "./visa-knowledge-query.js";
export type { VisaKnowledgeIntent } from "./visa-knowledge-query.js";

const logger = new Logger({ serviceName: "VisaKnowledgeService" });

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

/**
 * Vector search needs OpenAI embeddings, which DeepSeek does not offer. It is
 * off unless OPENAI_EMBEDDINGS_ENABLED=true; retrieval then ranks the filtered
 * chunks by keywords, so no request waits on an OpenAI call that cannot succeed.
 */
export function openAiEmbeddingsEnabled(): boolean {
  const key = process.env.OPENAI_API_KEY?.trim();
  return (
    process.env.OPENAI_EMBEDDINGS_ENABLED?.trim().toLowerCase() === "true" &&
    Boolean(key) &&
    key !== "your_openai_api_key_here"
  );
}
const EMBEDDING_MODEL = "text-embedding-3-small";

function requestAbortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error) return signal.reason;
  const error = new Error("Request aborted");
  error.name = "AbortError";
  return error;
}

function throwIfRequestAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw requestAbortError(signal);
}

export interface VisaKnowledgeQuery {
  query: string;
  signal?: AbortSignal;
  country?: string | null;
  visaType?: string | null;
  intent?: VisaKnowledgeIntent;
  documentTypes?: string[];
  matchCount?: number;
  minSimilarity?: number;
}

export interface VisaKnowledgeChunk {
  id: string;
  content: string;
  country: string | null;
  visaType: string | null;
  documentType: string | null;
  title: string | null;
  sourceUrl: string | null;
  sourceKey: string | null;
  verifiedAt: string | null;
  similarity: number | null;
}

export interface VisaKnowledgeResult {
  chunks: VisaKnowledgeChunk[];
  usedEmbedding: boolean;
  fallbackReason: string | null;
}

interface MatchVisaChunkRow {
  id?: unknown;
  content?: unknown;
  country?: unknown;
  visa_type?: unknown;
  document_type?: unknown;
  title?: unknown;
  source_url?: unknown;
  source_key?: unknown;
  verified_at?: unknown;
  similarity?: unknown;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function normalizeKnowledgeQuery(query: VisaKnowledgeQuery): VisaKnowledgeQuery {
  return {
    ...query,
    ...normalizeKnowledgeFilters(query),
  };
}

function withIntentDocumentTypes(query: VisaKnowledgeQuery): VisaKnowledgeQuery {
  if (query.documentTypes && query.documentTypes.length > 0) return query;
  const documentTypes = documentTypesForIntent(query.intent);
  return documentTypes ? { ...query, documentTypes } : query;
}

async function getEmbedding(
  text: string,
  trace: VisaKnowledgeRequestTrace,
  requestSignal?: AbortSignal,
): Promise<number[] | null> {
  throwIfRequestAborted(requestSignal);
  if (!openAiEmbeddingsEnabled()) {
    return null;
  }

  visaKnowledgeCapacityMonitor.markExternalStart(trace, "embedding");
  try {
    const result = await runWithProviderCapacity(async (signal) => {
      const response = await fetch("https://api.openai.com/v1/embeddings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model: EMBEDDING_MODEL,
          input: text.slice(0, 8000),
        }),
        signal,
      });
      if (!response.ok) return { status: response.status, body: null };
      return {
        status: response.status,
        body: await response.json() as { data?: Array<{ embedding?: number[] }> },
      };
    }, requestSignal);

    throwIfRequestAborted(requestSignal);
    visaKnowledgeCapacityMonitor.markBetween(trace);
    if (!result.body) {
      visaKnowledgeCapacityMonitor.markExternalFailure(trace, "embedding");
      logger.warn("Embedding request failed", undefined, {
        status: result.status,
      });
      return null;
    }
    const embedding = result.body.data?.[0]?.embedding ?? null;
    if (!embedding) {
      visaKnowledgeCapacityMonitor.markExternalFailure(trace, "embedding");
    }
    return embedding;
  } catch (error) {
    if (requestSignal?.aborted) throw requestAbortError(requestSignal);
    visaKnowledgeCapacityMonitor.markExternalFailure(trace, "embedding");
    visaKnowledgeCapacityMonitor.markBetween(trace);
    logger.warn("Embedding request errored", undefined, {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return null;
  }
}

function mapChunkRow(row: unknown): VisaKnowledgeChunk | null {
  const record = asRecord(row);
  if (!record) return null;

  const document = asRecord(record.visa_documents);
  const documentArray = Array.isArray(record.visa_documents)
    ? record.visa_documents.map(asRecord).find(Boolean) ?? null
    : null;
  const source = document ?? documentArray;
  const content = asString(record.content);

  if (!content) return null;

  return {
    id: asString(record.id) ?? "unknown",
    content,
    country: asString(record.country),
    visaType: asString(record.visa_type),
    documentType: asString(record.document_type),
    title: asString(record.title) ?? asString(source?.title),
    sourceUrl: asString(record.source_url) ?? asString(source?.source_url),
    sourceKey: asString(record.source_key) ?? asString(source?.source_key),
    verifiedAt: asString(record.verified_at) ?? asString(source?.verified_at),
    similarity: asNumber(record.similarity),
  };
}

function mapRpcChunkRow(row: MatchVisaChunkRow): VisaKnowledgeChunk | null {
  return mapChunkRow(row);
}

async function retrieveWithVectorSearch(
  query: VisaKnowledgeQuery,
  embedding: number[],
  matchCount: number,
  minSimilarity: number,
  trace: VisaKnowledgeRequestTrace,
): Promise<VisaKnowledgeChunk[]> {
  const supabase = getSupabaseClient();
  // match_visa_chunks filters on one visa_type; when the visa is stored under
  // several codes, filter by country there and by visa type here.
  const visaTypes = visaTypeFilterValues(query.visaType);
  const filterInMemory = visaTypes.length > 1;
  const request = supabase.rpc("match_visa_chunks", {
    query_embedding: embedding,
    match_count: filterInMemory ? matchCount * 4 : matchCount,
    filter_country: query.country ?? null,
    filter_visa_type: filterInMemory ? null : visaTypes[0] ?? null,
    filter_document_types:
      query.documentTypes && query.documentTypes.length > 0
        ? query.documentTypes
        : null,
    min_similarity: minSimilarity,
  });
  visaKnowledgeCapacityMonitor.markExternalStart(trace, "vector");
  let response: Awaited<typeof request>;
  try {
    response = query.signal
      ? await request.abortSignal(query.signal)
      : await request;
  } catch (error) {
    if (query.signal?.aborted) throw error;
    visaKnowledgeCapacityMonitor.markExternalFailure(trace, "vector");
    visaKnowledgeCapacityMonitor.markBetween(trace);
    throw error;
  }
  const { data, error } = response;

  throwIfRequestAborted(query.signal);
  visaKnowledgeCapacityMonitor.markBetween(trace);

  if (error) {
    visaKnowledgeCapacityMonitor.markExternalFailure(trace, "vector");
    throw new Error(error.message);
  }

  const rows: unknown[] = Array.isArray(data) ? data : [];
  const chunks = rows
    .map((row) => mapRpcChunkRow(row as MatchVisaChunkRow))
    .filter((chunk): chunk is VisaKnowledgeChunk => chunk !== null);
  return filterInMemory
    ? chunks.filter((chunk) => chunk.visaType && visaTypes.includes(chunk.visaType)).slice(0, matchCount)
    : chunks;
}

// The largest country holds about 64 active chunks; read them all and rank
// them in memory rather than returning whichever rows the database lists first.
const FALLBACK_CANDIDATE_LIMIT = 120;

async function retrieveWithFilteredFallback(
  query: VisaKnowledgeQuery,
  matchCount: number,
  trace: VisaKnowledgeRequestTrace,
): Promise<VisaKnowledgeChunk[]> {
  const supabase = getSupabaseClient();
  let request = supabase
    .from("visa_chunks")
    .select(
      "id, content, country, visa_type, document_type, visa_documents!inner(title, source_url, source_key, verified_at, status, visa_knowledge_releases!inner(status))"
    )
    .eq("visa_documents.status", "active")
    .eq("visa_documents.visa_knowledge_releases.status", "active")
    .limit(FALLBACK_CANDIDATE_LIMIT);

  if (query.country) {
    request = request.eq("country", query.country);
  }
  const visaTypes = visaTypeFilterValues(query.visaType);
  if (visaTypes.length > 0) {
    request = request.in("visa_type", visaTypes);
  }
  if (query.documentTypes && query.documentTypes.length > 0) {
    request = request.in("document_type", query.documentTypes);
  }

  visaKnowledgeCapacityMonitor.markExternalStart(trace, "rest");
  let response: Awaited<typeof request>;
  try {
    response = query.signal
      ? await request.abortSignal(query.signal)
      : await request;
  } catch (error) {
    if (query.signal?.aborted) throw error;
    visaKnowledgeCapacityMonitor.markExternalFailure(trace, "rest");
    visaKnowledgeCapacityMonitor.markBetween(trace);
    throw error;
  }
  const { data, error } = response;

  throwIfRequestAborted(query.signal);
  visaKnowledgeCapacityMonitor.markBetween(trace);

  if (error) {
    visaKnowledgeCapacityMonitor.markExternalFailure(trace, "rest");
    logger.warn("Filtered knowledge fallback failed", error);
    return [];
  }

  const rows: unknown[] = Array.isArray(data) ? data : [];
  const candidates = rows
    .map(mapChunkRow)
    .filter((chunk): chunk is VisaKnowledgeChunk => chunk !== null);
  return rankChunksByKeywords(query.query, candidates, matchCount);
}

async function retrieveVisaKnowledgeInternal(
  query: VisaKnowledgeQuery,
  trace: VisaKnowledgeRequestTrace,
): Promise<VisaKnowledgeResult> {
  throwIfRequestAborted(query.signal);
  const normalizedQuery = normalizeKnowledgeQuery(query);
  const cleanQuery = normalizedQuery.query.trim();
  if (!cleanQuery) {
    return {
      chunks: [],
      usedEmbedding: false,
      fallbackReason: "empty_query",
    };
  }

  const retrievalPolicy = resolveVisaKnowledgeRetrievalPolicy({
    matchCount: normalizedQuery.matchCount,
    minSimilarity: normalizedQuery.minSimilarity,
  });
  const { matchCount, minSimilarity } = retrievalPolicy;
  const embedding = await getEmbedding(
    cleanQuery,
    trace,
    normalizedQuery.signal,
  );
  throwIfRequestAborted(normalizedQuery.signal);
  const intentQuery = withIntentDocumentTypes(normalizedQuery);
  const shouldRetryWithoutIntentDocumentTypes =
    !normalizedQuery.documentTypes?.length && Boolean(intentQuery.documentTypes?.length);

  if (embedding) {
    let vectorSearchFailed = false;
    try {
      const chunks = await retrieveWithVectorSearch(
        intentQuery,
        embedding,
        matchCount,
        minSimilarity,
        trace,
      );
      if (chunks.length > 0) {
        return {
          chunks,
          usedEmbedding: true,
          fallbackReason: null,
        };
      }

      if (shouldRetryWithoutIntentDocumentTypes) {
        throwIfRequestAborted(normalizedQuery.signal);
        visaKnowledgeCapacityMonitor.markBroadFallback(trace, "vector");
        const broadChunks = await retrieveWithVectorSearch(
          normalizedQuery,
          embedding,
          matchCount,
          minSimilarity,
          trace,
        );
        if (broadChunks.length > 0) {
          return {
            chunks: broadChunks,
            usedEmbedding: true,
            fallbackReason: "intent_document_type_no_match",
          };
        }
      }
    } catch (error) {
      if (normalizedQuery.signal?.aborted) {
        throw requestAbortError(normalizedQuery.signal);
      }
      vectorSearchFailed = true;
      logger.warn("Vector knowledge retrieval failed", error as Error, {
        country: query.country,
        visaType: query.visaType,
      });
    }

    if (!vectorSearchFailed) {
      return {
        chunks: [],
        usedEmbedding: true,
        fallbackReason: "no_similarity_match",
      };
    }
  }

  throwIfRequestAborted(normalizedQuery.signal);
  // Keyword ranking cannot tell countries apart: without a country it returns
  // whichever country's chunks share the most words ("visa", "fee") and the
  // model answers with another country's rules. Better no context than that.
  if (!normalizedQuery.country) {
    return {
      chunks: [],
      usedEmbedding: false,
      fallbackReason: "no_country_for_keyword_search",
    };
  }
  const fallbackChunks = await retrieveWithFilteredFallback(
    intentQuery,
    matchCount,
    trace,
  );
  if (fallbackChunks.length > 0) {
    return {
      chunks: fallbackChunks,
      usedEmbedding: false,
      fallbackReason: embedding ? "vector_search_failed" : "embedding_unavailable",
    };
  }

  throwIfRequestAborted(normalizedQuery.signal);
  if (shouldRetryWithoutIntentDocumentTypes) {
    visaKnowledgeCapacityMonitor.markBroadFallback(trace, "rest");
  }
  const broadFallbackChunks = shouldRetryWithoutIntentDocumentTypes
    ? await retrieveWithFilteredFallback(normalizedQuery, matchCount, trace)
    : [];
  return {
    chunks: broadFallbackChunks,
    usedEmbedding: false,
    fallbackReason:
      broadFallbackChunks.length > 0
        ? "intent_document_type_no_match"
        : embedding
          ? "vector_search_failed"
          : "embedding_unavailable",
  };
}

export async function retrieveVisaKnowledge(
  query: VisaKnowledgeQuery,
): Promise<VisaKnowledgeResult> {
  const trace = visaKnowledgeCapacityMonitor.start();
  const startedAt = Date.now();
  try {
    const result = await retrieveVisaKnowledgeInternal(query, trace);
    visaKnowledgeCapacityMonitor.finish(
      trace,
      "completed",
      Date.now() - startedAt,
      result.chunks.length === 0
        ? "empty"
        : result.usedEmbedding
          ? "vector"
          : "rest",
    );
    return result;
  } catch (error) {
    visaKnowledgeCapacityMonitor.finish(
      trace,
      query.signal?.aborted ? "aborted" : "failed",
      Date.now() - startedAt,
    );
    throw error;
  }
}

export function formatKnowledgeContext(chunks: VisaKnowledgeChunk[]): string {
  if (chunks.length === 0) return "";

  return chunks
    .map((chunk, index) => {
      const sourceParts = [
        chunk.title,
        chunk.country,
        chunk.visaType,
        chunk.documentType,
      ].filter((part): part is string => Boolean(part));
      const sourceLabel = sourceParts.join(" | ") || "Visa knowledge";
      const sourceUrl = chunk.sourceUrl ? `\nSource URL: ${chunk.sourceUrl}` : "";

      return `Source ${index + 1}: ${sourceLabel}${sourceUrl}\n${chunk.content}`;
    })
    .join("\n\n---\n\n");
}
