import "server-only";

import { z } from "zod";
import type { Access } from "./access";
import {
  PUBLIC_PRODUCTS,
  applyUrl,
  findProduct,
  normaliseDestination,
  productsForDestination,
  type PublicProduct,
} from "./catalogue";
import {
  getEntryRules,
  getFormFieldIndex,
  getOfficialSources,
  getPortalIncidents,
  getPortalStatus,
  searchKnowledge,
  type FormField,
} from "./data";

export const DEVELOPERS_URL = "https://viza.it.com/developers";

export type ToolResult = {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

type ToolDefinition = {
  name: string;
  title: string;
  description: string;
  plan: "free" | "pro";
  inputSchema: Record<string, unknown>;
  parse: (args: unknown) => unknown;
  run: (args: never, access: Access) => Promise<ToolResult>;
};

function ok(data: Record<string, unknown>): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 1) }], structuredContent: data };
}

function fail(message: string, extra: Record<string, unknown> = {}): ToolResult {
  const data = { error: message, ...extra };
  return { content: [{ type: "text", text: JSON.stringify(data, null, 1) }], structuredContent: data, isError: true };
}

function needsKey(access: Access, what: string): ToolResult {
  return fail(
    access.invalidKey
      ? "The API key sent with this request is not valid."
      : `${what} is part of VIZA Data Pro and needs an API key.`,
    {
      plan_required: "pro",
      how_to_get_access: DEVELOPERS_URL,
      tip: "The free tools (list_destinations, check_entry_requirements, get_form_overview, get_portal_status, search_visa_knowledge) work without a key.",
    },
  );
}

const PASSPORTS: Readonly<Record<string, string>> = {
  CHN: "CHN", CN: "CHN", CHINA: "CHN", "CHINESE": "CHN", "中国": "CHN",
  SGP: "SGP", SG: "SGP", SINGAPORE: "SGP", SINGAPOREAN: "SGP", "新加坡": "SGP",
  GBR: "GBR", GB: "GBR", UK: "GBR", "UNITED KINGDOM": "GBR", BRITISH: "GBR", "英国": "GBR",
  USA: "USA", US: "USA", "UNITED STATES": "USA", AMERICAN: "USA", "美国": "USA",
  CAN: "CAN", CA: "CAN", CANADA: "CAN", CANADIAN: "CAN", "加拿大": "CAN",
  AUS: "AUS", AU: "AUS", AUSTRALIA: "AUS", AUSTRALIAN: "AUS", "澳大利亚": "AUS",
  NZL: "NZL", NZ: "NZL", "NEW ZEALAND": "NZL", "NEW ZEALANDER": "NZL", "新西兰": "NZL",
};

function normalisePassport(input: string): string {
  const key = input.trim().toUpperCase();
  return PASSPORTS[key] ?? key;
}

const PORTAL_KEY_BY_DESTINATION: Readonly<Record<string, string>> = {
  us: "united_states",
  uk: "united_kingdom",
  france: "european_union",
};

function productSummary(product: PublicProduct, fieldCount: number) {
  return {
    code: product.code,
    name: product.nameEn,
    name_zh: product.nameZh,
    kind: product.kind,
    form_fields: fieldCount,
    apply_url: applyUrl(product),
  };
}

function groupSteps(fields: FormField[]) {
  const steps = new Map<number, { step: number; name: string | null; fields: FormField[] }>();
  for (const field of fields) {
    const entry = steps.get(field.step) ?? { step: field.step, name: field.stepName, fields: [] };
    entry.fields.push(field);
    steps.set(field.step, entry);
  }
  return Array.from(steps.values()).sort((a, b) => a.step - b.step);
}

async function sourcesFor(product: PublicProduct) {
  const sources = await getOfficialSources();
  return sources
    .filter((source) => source.visaType === product.code)
    .slice(0, 5)
    .map((source) => ({ title: source.title, url: source.url, verified_at: source.verifiedAt }));
}

// ---------------------------------------------------------------- free tools

const listDestinationsArgs = z.object({
  kind: z.enum(["visa", "entry_permit", "travel_authorization", "arrival_declaration", "departure_declaration"]).optional(),
});

async function listDestinations(args: z.infer<typeof listDestinationsArgs>): Promise<ToolResult> {
  const index = await getFormFieldIndex();
  const destinations = new Map<string, ReturnType<typeof productSummary>[]>();
  for (const product of PUBLIC_PRODUCTS) {
    if (args.kind && product.kind !== args.kind) continue;
    const list = destinations.get(product.destination) ?? [];
    list.push(productSummary(product, index.get(product.code)?.length ?? 0));
    destinations.set(product.destination, list);
  }
  const fieldTotal = Array.from(index.values()).reduce((sum, fields) => sum + fields.length, 0);
  return ok({
    destinations: Array.from(destinations.entries()).map(([destination, products]) => ({ destination, products })),
    totals: { products: Array.from(destinations.values()).flat().length, form_fields: fieldTotal },
    note: "Visas, travel authorisations and arrival cards are separate things. An arrival card is never a visa.",
  });
}

const entryArgs = z.object({
  passport: z.string().min(2).max(40),
  destination: z.string().min(2).max(60),
  purpose: z.enum(["tourism"]).default("tourism"),
});

async function checkEntryRequirements(args: z.infer<typeof entryArgs>): Promise<ToolResult> {
  const passport = normalisePassport(args.passport);
  const destination = normaliseDestination(args.destination);
  const rules = await getEntryRules();
  const coveredPassports = Array.from(new Set(rules.map((rule) => rule.passportIso3))).sort();
  const rule = rules.find((candidate) =>
    candidate.destination === destination
    && candidate.passportIso3 === passport
    && candidate.purpose === args.purpose
    && candidate.passportType === "ordinary",
  );
  const products = productsForDestination(destination);
  const index = await getFormFieldIndex();
  if (!rule) {
    return ok({
      passport,
      destination,
      reviewed: false,
      answer: "VIZA has no reviewed entry rule for this passport and destination yet. Check the destination's official immigration site.",
      passports_covered: coveredPassports,
      products: products.map((product) => productSummary(product, index.get(product.code)?.length ?? 0)),
    });
  }
  const arrivalCards = rule.arrivalCards
    .map((code) => findProduct(code))
    .filter((product): product is PublicProduct => product !== null)
    .map((product) => productSummary(product, index.get(product.code)?.length ?? 0));
  return ok({
    passport,
    destination,
    purpose: rule.purpose,
    reviewed: rule.reviewed,
    outcome: rule.reviewed ? rule.outcome : "not_reviewed",
    max_stay_days: rule.reviewed ? rule.maxStayDays : null,
    visa_product: rule.reviewed && rule.visaType ? rule.visaType : null,
    arrival_cards_required: arrivalCards,
    conditions: rule.reviewed ? rule.conditions : {},
    source: { url: rule.sourceUrl, verified_at: rule.verifiedAt, effective_from: rule.effectiveFrom },
    products: products.map((product) => productSummary(product, index.get(product.code)?.length ?? 0)),
    disclaimer: "Border officers make the final decision. Rules change: confirm on the official source before travel.",
  });
}

const productArgs = z.object({ product: z.string().min(2).max(60) });

function unknownProduct(input: string): ToolResult {
  return fail(`Unknown product "${input}".`, {
    known_products: PUBLIC_PRODUCTS.map((product) => product.code),
    tip: "Call list_destinations to see every product code.",
  });
}

async function getFormOverview(args: z.infer<typeof productArgs>, access: Access): Promise<ToolResult> {
  const product = findProduct(args.product);
  if (!product) return unknownProduct(args.product);
  const fields = (await getFormFieldIndex()).get(product.code) ?? [];
  if (fields.length === 0) {
    return ok({
      product: productSummary(product, 0),
      fields: 0,
      answer: product.officialUrl
        ? "This one is filed on the official site directly. VIZA has no form schema for it."
        : "VIZA has no published form schema for this product yet.",
      official_sources: await sourcesFor(product),
    });
  }
  return ok({
    product: productSummary(product, fields.length),
    required_fields: fields.filter((field) => field.required).length,
    steps: groupSteps(fields).map((step) => ({
      step: step.step,
      name: step.name,
      fields: step.fields.map((field) => ({
        name: field.name,
        label: field.labelEn,
        label_zh: field.labelZh,
        type: field.type,
        required: field.required,
        options: field.optionCount || undefined,
        conditional: field.showIf ? true : undefined,
      })),
    })),
    official_sources: await sourcesFor(product),
    full_schema: access.plan === "pro"
      ? "Call get_form_schema for every option value, validation rule and condition."
      : `Option values, validation rules and show-if conditions come with get_form_schema on VIZA Data Pro: ${DEVELOPERS_URL}`,
  });
}

const portalArgs = z.object({ destination: z.string().max(60).optional() });

async function getPortalStatusTool(args: z.infer<typeof portalArgs>): Promise<ToolResult> {
  const portals = await getPortalStatus();
  const filterKey = args.destination ? normaliseDestination(args.destination) : null;
  const wanted = filterKey ? PORTAL_KEY_BY_DESTINATION[filterKey] ?? filterKey : null;
  const rows = portals
    .filter((portal) => portal.type === "government_portal")
    .filter((portal) => !wanted || portal.key === wanted);
  if (wanted && rows.length === 0) {
    return fail(`VIZA does not monitor a portal for "${args.destination}".`, {
      monitored: portals.filter((portal) => portal.type === "government_portal").map((portal) => portal.key),
    });
  }
  return ok({
    checked_every_minutes: 5,
    portals: rows.map((portal) => ({
      portal: portal.key,
      name: portal.name,
      status: portal.status,
      url: portal.url,
      latency_ms: portal.latencyMs,
      last_checked_at: portal.lastCheckedAt,
      status_since: portal.statusSince,
      last_ok_at: portal.lastOkAt,
    })),
    status_page: "https://viza.it.com/status",
  });
}

const searchArgs = z.object({
  query: z.string().min(2).max(200),
  destination: z.string().max(60).optional(),
  limit: z.number().int().min(1).max(20).default(5),
});

async function searchVisaKnowledge(args: z.infer<typeof searchArgs>, access: Access): Promise<ToolResult> {
  const limit = access.plan === "pro" ? args.limit : Math.min(args.limit, 5);
  const destination = args.destination ? normaliseDestination(args.destination) : null;
  const hits = await searchKnowledge(args.query, destination, limit);
  return ok({
    query: args.query,
    destination,
    results: hits.map((hit) => ({
      destination: hit.destination,
      product: hit.visaType,
      topic: hit.topic,
      text: hit.content,
      source: hit.sourceUrl ? { title: hit.sourceTitle, url: hit.sourceUrl, verified_at: hit.verifiedAt } : null,
    })),
    note: hits.length === 0
      ? "Nothing matched. Try fewer or different words, or drop the destination filter."
      : access.plan === "pro" ? undefined : "Free plan shows up to 5 results. VIZA Data Pro shows up to 20.",
  });
}

// ----------------------------------------------------------------- pro tools

async function getFormSchema(args: z.infer<typeof productArgs>, access: Access): Promise<ToolResult> {
  if (access.plan !== "pro") return needsKey(access, "The full form schema");
  const product = findProduct(args.product);
  if (!product) return unknownProduct(args.product);
  const fields = (await getFormFieldIndex()).get(product.code) ?? [];
  if (fields.length === 0) return fail(`VIZA has no form schema for ${product.code}.`, { official_sources: await sourcesFor(product) });
  return ok({
    product: productSummary(product, fields.length),
    steps: groupSteps(fields).map((step) => ({
      step: step.step,
      name: step.name,
      fields: step.fields.map((field) => ({
        name: field.name,
        label: field.labelEn,
        label_zh: field.labelZh,
        type: field.type,
        required: field.required,
        placeholder: field.placeholder ?? undefined,
        validation: field.validation ?? undefined,
        options: field.options ?? undefined,
        show_if: field.showIf ?? undefined,
      })),
    })),
    official_sources: await sourcesFor(product),
    licence: "VIZA Data Pro. Do not resell or republish the raw schema.",
  });
}

const incidentArgs = z.object({
  destination: z.string().min(2).max(60),
  days: z.number().int().min(1).max(90).default(30),
});

async function getPortalIncidentsTool(args: z.infer<typeof incidentArgs>, access: Access): Promise<ToolResult> {
  if (access.plan !== "pro") return needsKey(access, "Portal incident history");
  const destination = normaliseDestination(args.destination);
  const key = PORTAL_KEY_BY_DESTINATION[destination] ?? destination;
  const incidents = await getPortalIncidents(key, args.days);
  const downMinutes = incidents
    .filter((incident) => incident.severity === "down")
    .reduce((sum, incident) => sum + (incident.minutes ?? 0), 0);
  const windowMinutes = args.days * 24 * 60;
  return ok({
    portal: key,
    days: args.days,
    incidents: incidents.length,
    minutes_down: downMinutes,
    availability_estimate: Number((100 * (1 - downMinutes / windowMinutes)).toFixed(2)),
    history: incidents.slice(0, 100),
    method: "Probed every 5 minutes from VIZA's monitors. An incident opens on a failed probe and closes on the next good one.",
  });
}

// ------------------------------------------------------------------ registry

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const TOOLS: readonly ToolDefinition[] = [
  {
    name: "list_destinations",
    title: "List destinations and forms",
    plan: "free",
    description: "Every destination VIZA covers and its visas, travel authorisations and arrival cards (TDAC, MDAC, SG Arrival Card, Visit Japan Web, eTravel, K-ETA and more), with product codes, how many form fields VIZA has mapped, and the link to apply free through VIZA.",
    inputSchema: {
      type: "object",
      properties: { kind: { type: "string", enum: ["visa", "entry_permit", "travel_authorization", "arrival_declaration", "departure_declaration"], description: "Only list one kind of product." } },
      additionalProperties: false,
    },
    parse: (args) => listDestinationsArgs.parse(args ?? {}),
    run: listDestinations as ToolDefinition["run"],
  },
  {
    name: "check_entry_requirements",
    title: "Check entry requirements",
    plan: "free",
    description: "Does this passport need a visa for this destination? Returns VIZA's reviewed rule: visa-exempt or visa required, maximum stay, which arrival card is mandatory, conditions, and the official source with its review date. Reviewed passports today: China, Singapore, UK, US, Canada, Australia, New Zealand.",
    inputSchema: {
      type: "object",
      properties: {
        passport: { type: "string", description: "Passport country: ISO code (CHN, SG) or name (China, Singapore)." },
        destination: { type: "string", description: "Destination country, e.g. Thailand, Japan, South Korea." },
        purpose: { type: "string", enum: ["tourism"], default: "tourism" },
      },
      required: ["passport", "destination"],
      additionalProperties: false,
    },
    parse: (args) => entryArgs.parse(args ?? {}),
    run: checkEntryRequirements as ToolDefinition["run"],
  },
  {
    name: "get_form_overview",
    title: "See what a form asks",
    plan: "free",
    description: "Every question on one official visa or arrival-card form, step by step, in English and Chinese: field names, types and which are required. Use it to tell a traveller what to prepare before they fill in TDAC, MDAC, the SG Arrival Card, a Vietnam e-Visa, DS-160 and more.",
    inputSchema: {
      type: "object",
      properties: { product: { type: "string", description: "Product code from list_destinations, e.g. TH_TDAC_ARRIVAL_CARD, or a short name like TDAC, MDAC, SGAC." } },
      required: ["product"],
      additionalProperties: false,
    },
    parse: (args) => productArgs.parse(args ?? {}),
    run: getFormOverview as ToolDefinition["run"],
  },
  {
    name: "get_portal_status",
    title: "Government portal status",
    plan: "free",
    description: "Is the official visa or arrival-card website up right now? Live status of government portals VIZA probes every 5 minutes (Thailand, Vietnam, Indonesia, India, US CEAC, UK, Schengen and more).",
    inputSchema: {
      type: "object",
      properties: { destination: { type: "string", description: "Optional: only this destination." } },
      additionalProperties: false,
    },
    parse: (args) => portalArgs.parse(args ?? {}),
    run: getPortalStatusTool as ToolDefinition["run"],
  },
  {
    name: "search_visa_knowledge",
    title: "Search visa rules",
    plan: "free",
    description: "Keyword search across VIZA's reviewed visa and arrival-card knowledge: timing, fees, documents, photo rules, eligibility. Every result carries its official source and review date.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "A few keywords, e.g. 'TDAC 3 days', 'photo size', 'MDAC exemption'." },
        destination: { type: "string", description: "Optional destination filter." },
        limit: { type: "integer", minimum: 1, maximum: 20, default: 5 },
      },
      required: ["query"],
      additionalProperties: false,
    },
    parse: (args) => searchArgs.parse(args ?? {}),
    run: searchVisaKnowledge as ToolDefinition["run"],
  },
  {
    name: "get_form_schema",
    title: "Full form schema (Pro)",
    plan: "pro",
    description: "VIZA Data Pro. The machine-readable schema of one official form: every field with its option values (as the government portal expects them), English and Chinese labels, validation rules and show-if conditions. Build forms, pre-fill or check answers without scraping the government site.",
    inputSchema: {
      type: "object",
      properties: { product: { type: "string", description: "Product code, e.g. SG_ARRIVAL_CARD, VN_E_VISA, DS160." } },
      required: ["product"],
      additionalProperties: false,
    },
    parse: (args) => productArgs.parse(args ?? {}),
    run: getFormSchema as ToolDefinition["run"],
  },
  {
    name: "get_portal_incidents",
    title: "Portal outage history (Pro)",
    plan: "pro",
    description: "VIZA Data Pro. Outage history of one government visa portal for up to 90 days: each incident with start, end and length, plus an availability estimate.",
    inputSchema: {
      type: "object",
      properties: {
        destination: { type: "string", description: "Destination, e.g. India, Vietnam, United States." },
        days: { type: "integer", minimum: 1, maximum: 90, default: 30 },
      },
      required: ["destination"],
      additionalProperties: false,
    },
    parse: (args) => incidentArgs.parse(args ?? {}),
    run: getPortalIncidentsTool as ToolDefinition["run"],
  },
];

export function toolListing() {
  return TOOLS.map((tool) => ({
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations: { title: tool.title, ...READ_ONLY },
  }));
}

export async function callTool(name: string, args: unknown, access: Access): Promise<ToolResult> {
  const tool = TOOLS.find((candidate) => candidate.name === name);
  if (!tool) return fail(`Unknown tool "${name}".`, { tools: TOOLS.map((candidate) => candidate.name) });
  let parsed: unknown;
  try {
    parsed = tool.parse(args);
  } catch (error) {
    const issues = error instanceof z.ZodError ? error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`) : ["invalid input"];
    return fail("Invalid arguments.", { issues });
  }
  try {
    return await tool.run(parsed as never, access);
  } catch {
    return fail("VIZA's data service is briefly unavailable. Try again in a minute.");
  }
}
