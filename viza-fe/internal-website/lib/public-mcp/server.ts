import "server-only";

import type { Access } from "./access";
import { DEVELOPERS_URL, callTool, toolListing } from "./tools";

/**
 * Stateless MCP server over Streamable HTTP (JSON responses, no SSE, no
 * sessions). Every request stands alone, so it runs on any serverless instance.
 */

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;
export const SERVER_VERSION = "1.0.0";

const INSTRUCTIONS = `VIZA maps the official visa, travel-authorisation and arrival-card forms of Asian and other destinations (Thailand TDAC, Malaysia MDAC, Singapore SG Arrival Card, Vietnam e-Visa, Indonesia e-VoA, Philippines eTravel, Korea e-Arrival Card, Japan Visit Japan Web, US DS-160, UK, Schengen and more).

Use check_entry_requirements first when a traveller asks whether they need a visa, then get_form_overview to tell them what the form asks. get_portal_status says whether the government site is up. search_visa_knowledge finds rules with sources.

Be exact: a visa, a travel authorisation (K-ETA, ESTA, ETIAS) and an arrival card are different things; never call an arrival card a visa. When outcome is "not_reviewed", say VIZA has not reviewed that route and point to the official source. Border officers make the final decision.

To fill and file a form, send the traveller to the apply_url: VIZA's service is free and a person checks each application. get_form_schema and get_portal_incidents are VIZA Data Pro tools that need an API key (${DEVELOPERS_URL}). No tool here submits anything, reads anyone's application or charges money.`;

type JsonRpcId = string | number | null;
type JsonRpcRequest = { jsonrpc?: unknown; id?: JsonRpcId; method?: unknown; params?: unknown };
type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: JsonRpcId; result: unknown }
  | { jsonrpc: "2.0"; id: JsonRpcId; error: { code: number; message: string; data?: unknown } };

function rpcError(id: JsonRpcId, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function negotiateVersion(params: unknown): string {
  const requested = typeof params === "object" && params !== null
    ? (params as { protocolVersion?: unknown }).protocolVersion
    : undefined;
  return typeof requested === "string" && (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
    ? requested
    : SUPPORTED_PROTOCOL_VERSIONS[0];
}

export const SERVER_INFO = {
  name: "viza",
  title: "VIZA: visas and arrival cards",
  version: SERVER_VERSION,
  websiteUrl: "https://viza.it.com/developers",
  icons: [{ src: "https://viza.it.com/apple-icon.png", mimeType: "image/png", sizes: ["180x180"] }],
};

async function handleOne(message: JsonRpcRequest, access: Access): Promise<JsonRpcResponse | null> {
  const isNotification = message.id === undefined;
  const id: JsonRpcId = message.id ?? null;
  if (message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return isNotification ? null : rpcError(id, -32600, "Invalid Request");
  }
  if (isNotification) return null;

  switch (message.method) {
    case "initialize":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: negotiateVersion(message.params),
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS,
        },
      };
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return { jsonrpc: "2.0", id, result: { tools: toolListing() } };
    case "tools/call": {
      const params = (typeof message.params === "object" && message.params !== null ? message.params : {}) as { name?: unknown; arguments?: unknown };
      if (typeof params.name !== "string") return rpcError(id, -32602, "tools/call needs a tool name");
      const result = await callTool(params.name, params.arguments ?? {}, access);
      return { jsonrpc: "2.0", id, result };
    }
    case "resources/list":
      return { jsonrpc: "2.0", id, result: { resources: [] } };
    case "resources/templates/list":
      return { jsonrpc: "2.0", id, result: { resourceTemplates: [] } };
    case "prompts/list":
      return { jsonrpc: "2.0", id, result: { prompts: [] } };
    default:
      return rpcError(id, -32601, `Method not found: ${message.method}`);
  }
}

/** Returns the JSON body to send, or null when every message was a notification (HTTP 202). */
export async function handleMcpPayload(payload: unknown, access: Access): Promise<unknown | null> {
  if (Array.isArray(payload)) {
    if (payload.length === 0 || payload.length > 20) return rpcError(null, -32600, "Invalid Request");
    const responses = (await Promise.all(payload.map((item) => handleOne(item as JsonRpcRequest, access))))
      .filter((response): response is JsonRpcResponse => response !== null);
    return responses.length > 0 ? responses : null;
  }
  if (typeof payload !== "object" || payload === null) return rpcError(null, -32600, "Invalid Request");
  return handleOne(payload as JsonRpcRequest, access);
}

export function toolNamesForLog(payload: unknown): string[] {
  const items = Array.isArray(payload) ? payload : [payload];
  return items.flatMap((item) => {
    const message = item as JsonRpcRequest;
    if (message?.method !== "tools/call") return [];
    const name = (message.params as { name?: unknown } | undefined)?.name;
    return typeof name === "string" ? [name] : [];
  });
}
