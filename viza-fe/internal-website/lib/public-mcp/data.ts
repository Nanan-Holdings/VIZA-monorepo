import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { BoundedSingleFlightCache } from "@/lib/static-visa-metadata-cache";

/**
 * Read layer for the public VIZA MCP server.
 *
 * Only these reference tables are ever read here: visa_form_fields,
 * visa_entry_rules, visa_documents, visa_chunks, portal_health and
 * status_incidents. None of them holds applicant data. Never add a read of an
 * application, profile, document, payment or session table to this file.
 */

const TEN_MINUTES = 10 * 60_000;
const ONE_MINUTE = 60_000;

function admin() {
  return createAdminClient({ requestTimeoutMs: 5_000, retryDelaysMs: [] });
}

export type FormFieldOption = { value: string; labelEn: string; labelZh: string | null };

export type FormField = {
  name: string;
  labelEn: string;
  labelZh: string | null;
  type: string;
  required: boolean;
  step: number;
  stepName: string | null;
  order: number;
  placeholder: string | null;
  validation: Record<string, unknown> | null;
  options: FormFieldOption[] | null;
  optionCount: number;
  showIf: unknown;
};

type FormFieldRow = {
  visa_type: string;
  field_name: string;
  label: string;
  field_type: string;
  required: boolean;
  step_number: number;
  step_name: string | null;
  display_order: number;
  placeholder: string | null;
  validation_rules: Record<string, unknown> | null;
  options: unknown;
  conditional_logic: unknown;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function toOptions(raw: unknown): FormFieldOption[] | null {
  if (!Array.isArray(raw)) return null;
  const options: FormFieldOption[] = [];
  for (const item of raw) {
    const record = asRecord(item);
    if (record) {
      const value = text(record.value) ?? text(record.text);
      if (!value) continue;
      options.push({
        value,
        labelEn: text(record.label_en) ?? text(record.text) ?? text(record.official_label) ?? value,
        labelZh: text(record.label_zh),
      });
    } else if (typeof item === "string") {
      options.push({ value: item, labelEn: item, labelZh: null });
    }
  }
  return options;
}

/** Validation keys that are presentation metadata rather than rules. */
const VALIDATION_LABEL_KEYS = new Set(["label_en", "label_zh", "official_label_en", "help_en", "help_zh"]);

function toField(row: FormFieldRow): FormField {
  const validation = asRecord(row.validation_rules);
  const rules = validation
    ? Object.fromEntries(Object.entries(validation).filter(([key]) => !VALIDATION_LABEL_KEYS.has(key)))
    : null;
  const options = toOptions(row.options);
  const logic = asRecord(row.conditional_logic);
  return {
    name: row.field_name,
    labelEn: text(validation?.label_en) ?? row.label,
    labelZh: text(validation?.label_zh),
    type: row.field_type,
    required: row.required,
    step: row.step_number,
    stepName: row.step_name,
    order: row.display_order,
    placeholder: row.placeholder,
    validation: rules && Object.keys(rules).length > 0 ? rules : null,
    options,
    optionCount: options?.length ?? 0,
    showIf: logic ? (logic.showIf ?? logic) : null,
  };
}

const formFieldCache = new BoundedSingleFlightCache<Map<string, FormField[]>>(1, TEN_MINUTES);

async function loadAllFormFields(): Promise<Map<string, FormField[]>> {
  const client = admin();
  const byType = new Map<string, FormField[]>();
  const pageSize = 1000;
  for (let offset = 0; offset < 20_000; offset += pageSize) {
    const { data, error } = await client
      .from("visa_form_fields")
      .select("visa_type, field_name, label, field_type, required, step_number, step_name, display_order, placeholder, validation_rules, options, conditional_logic")
      .order("visa_type")
      .order("step_number")
      .order("display_order")
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as FormFieldRow[];
    for (const row of rows) {
      const list = byType.get(row.visa_type) ?? [];
      list.push(toField(row));
      byType.set(row.visa_type, list);
    }
    if (rows.length < pageSize) break;
  }
  return byType;
}

export async function getFormFieldIndex(): Promise<Map<string, FormField[]>> {
  return (await formFieldCache.getOrCreate("all", loadAllFormFields)).value;
}

export type EntryRule = {
  destination: string;
  passportIso3: string;
  passportType: string;
  purpose: string;
  outcome: string;
  reviewed: boolean;
  maxStayDays: number | null;
  visaType: string | null;
  arrivalCards: string[];
  conditions: Record<string, unknown>;
  sourceUrl: string;
  effectiveFrom: string | null;
  verifiedAt: string;
};

type EntryRuleRow = {
  destination_country: string;
  passport_country_iso3: string;
  passport_type: string;
  trip_purpose: string;
  outcome: string;
  review_status: string;
  max_stay_days: number | null;
  visa_type: string | null;
  arrival_card_types: string[] | null;
  conditions_json: unknown;
  source_url: string;
  effective_from: string | null;
  verified_at: string;
};

const entryRuleCache = new BoundedSingleFlightCache<EntryRule[]>(1, TEN_MINUTES);

async function loadEntryRules(): Promise<EntryRule[]> {
  const { data, error } = await admin()
    .from("visa_entry_rules")
    .select("destination_country, passport_country_iso3, passport_type, trip_purpose, outcome, review_status, max_stay_days, visa_type, arrival_card_types, conditions_json, source_url, effective_from, verified_at")
    .eq("status", "active")
    .limit(5_000);
  if (error) throw new Error(error.message);
  return ((data ?? []) as EntryRuleRow[]).map((row) => ({
    destination: row.destination_country,
    passportIso3: row.passport_country_iso3,
    passportType: row.passport_type,
    purpose: row.trip_purpose,
    outcome: row.outcome,
    reviewed: row.review_status === "reviewed" && row.outcome !== "unknown",
    maxStayDays: row.max_stay_days,
    visaType: row.visa_type,
    arrivalCards: row.arrival_card_types ?? [],
    conditions: asRecord(row.conditions_json) ?? {},
    sourceUrl: row.source_url,
    effectiveFrom: row.effective_from,
    verifiedAt: row.verified_at,
  }));
}

export async function getEntryRules(): Promise<EntryRule[]> {
  return (await entryRuleCache.getOrCreate("active", loadEntryRules)).value;
}

export type OfficialSource = { visaType: string; title: string | null; url: string; verifiedAt: string | null };

const sourceCache = new BoundedSingleFlightCache<OfficialSource[]>(1, TEN_MINUTES);

async function loadOfficialSources(): Promise<OfficialSource[]> {
  const { data, error } = await admin()
    .from("visa_documents")
    .select("visa_type, title, source_url, verified_at")
    .eq("status", "active")
    .not("source_url", "is", null)
    .limit(2_000);
  if (error) throw new Error(error.message);
  const seen = new Set<string>();
  const sources: OfficialSource[] = [];
  for (const row of (data ?? []) as { visa_type: string; title: string | null; source_url: string; verified_at: string | null }[]) {
    const key = `${row.visa_type}|${row.source_url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sources.push({ visaType: row.visa_type, title: row.title, url: row.source_url, verifiedAt: row.verified_at });
  }
  return sources;
}

export async function getOfficialSources(): Promise<OfficialSource[]> {
  return (await sourceCache.getOrCreate("active", loadOfficialSources)).value;
}

export type PortalStatus = {
  key: string;
  name: string;
  type: string;
  status: string;
  url: string | null;
  latencyMs: number | null;
  lastCheckedAt: string;
  lastOkAt: string | null;
  lastFailureAt: string | null;
  statusSince: string;
};

const portalCache = new BoundedSingleFlightCache<PortalStatus[]>(1, ONE_MINUTE);

async function loadPortalStatus(): Promise<PortalStatus[]> {
  const { data, error } = await admin()
    .from("portal_health")
    .select("country, display_name_en, monitor_type, status, probe_url, latency_ms, last_run_at, last_ok_at, last_failure_at, last_status_changed_at")
    .eq("public_visible", true)
    .order("sort_order");
  if (error) throw new Error(error.message);
  return ((data ?? []) as {
    country: string; display_name_en: string | null; monitor_type: string; status: string; probe_url: string | null;
    latency_ms: number | null; last_run_at: string; last_ok_at: string | null; last_failure_at: string | null; last_status_changed_at: string;
  }[]).map((row) => ({
    key: row.country,
    name: row.display_name_en ?? row.country,
    type: row.monitor_type,
    status: row.status,
    url: row.probe_url,
    latencyMs: row.latency_ms,
    lastCheckedAt: row.last_run_at,
    lastOkAt: row.last_ok_at,
    lastFailureAt: row.last_failure_at,
    statusSince: row.last_status_changed_at,
  }));
}

export async function getPortalStatus(): Promise<PortalStatus[]> {
  return (await portalCache.getOrCreate("public", loadPortalStatus)).value;
}

export type PortalIncident = {
  portal: string;
  severity: string;
  status: string;
  startedAt: string;
  resolvedAt: string | null;
  minutes: number | null;
  summary: string;
};

export async function getPortalIncidents(portalKey: string, days: number): Promise<PortalIncident[]> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const { data, error } = await admin()
    .from("status_incidents")
    .select("monitor_key, severity, status, started_at, resolved_at, summary_en")
    .eq("monitor_key", portalKey)
    .gte("started_at", since)
    .order("started_at", { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  return ((data ?? []) as { monitor_key: string; severity: string; status: string; started_at: string; resolved_at: string | null; summary_en: string }[]).map((row) => ({
    portal: row.monitor_key,
    severity: row.severity,
    status: row.status,
    startedAt: row.started_at,
    resolvedAt: row.resolved_at,
    minutes: row.resolved_at ? Math.round((Date.parse(row.resolved_at) - Date.parse(row.started_at)) / 60_000) : null,
    summary: row.summary_en,
  }));
}

export type KnowledgeHit = {
  destination: string;
  visaType: string;
  topic: string;
  content: string;
  sourceUrl: string | null;
  sourceTitle: string | null;
  verifiedAt: string | null;
};

/** Plain keyword search over the reviewed knowledge chunks of active documents. */
export async function searchKnowledge(query: string, destination: string | null, limit: number): Promise<KnowledgeHit[]> {
  const terms = query
    .replace(/[%_*,()."'\\]/g, " ")
    .split(/\s+/)
    .filter((term) => term.length >= 2)
    .slice(0, 4);
  if (terms.length === 0) return [];
  const client = admin();
  let request = client
    .from("visa_chunks")
    .select("document_id, country, visa_type, document_type, content")
    .limit(Math.min(limit * 4, 80));
  for (const term of terms) request = request.ilike("content", `%${term}%`);
  if (destination) request = request.eq("country", destination);
  const { data, error } = await request;
  if (error) throw new Error(error.message);
  const chunks = (data ?? []) as { document_id: string; country: string; visa_type: string; document_type: string; content: string }[];
  if (chunks.length === 0) return [];
  const ids = Array.from(new Set(chunks.map((chunk) => chunk.document_id)));
  const { data: docs, error: docError } = await client
    .from("visa_documents")
    .select("id, title, source_url, verified_at")
    .in("id", ids)
    .eq("status", "active");
  if (docError) throw new Error(docError.message);
  const active = new Map(((docs ?? []) as { id: string; title: string | null; source_url: string | null; verified_at: string | null }[]).map((doc) => [doc.id, doc]));
  return chunks
    .filter((chunk) => active.has(chunk.document_id))
    .slice(0, limit)
    .map((chunk) => {
      const doc = active.get(chunk.document_id);
      return {
        destination: chunk.country,
        visaType: chunk.visa_type,
        topic: chunk.document_type,
        content: chunk.content,
        sourceUrl: doc?.source_url ?? null,
        sourceTitle: doc?.title ?? null,
        verifiedAt: doc?.verified_at ?? null,
      };
    });
}
