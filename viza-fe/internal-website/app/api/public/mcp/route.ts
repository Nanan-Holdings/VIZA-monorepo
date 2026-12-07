import { NextResponse, type NextRequest } from "next/server";
import { allowRequest, resolveAccess } from "@/lib/public-mcp/access";
import { SERVER_INFO, handleMcpPayload, toolNamesForLog } from "@/lib/public-mcp/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_BODY_BYTES = 64 * 1024;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-API-Key, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, Mcp-Protocol-Version",
  "Access-Control-Max-Age": "86400",
};

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { ...CORS_HEADERS, "Cache-Control": "no-store" } });
}

function clientAddress(request: NextRequest): string {
  return request.headers.get("x-real-ip")
    ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    ?? "unknown";
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

/** No server-sent event stream: this server answers every POST with JSON. */
export async function GET(request: NextRequest) {
  const accept = request.headers.get("accept") ?? "";
  if (accept.includes("text/event-stream")) {
    return new NextResponse(null, { status: 405, headers: { ...CORS_HEADERS, Allow: "POST, OPTIONS" } });
  }
  return json({
    ...SERVER_INFO,
    transport: "streamable-http",
    endpoint: "https://viza.it.com/mcp",
    docs: "https://viza.it.com/developers",
    note: "Send MCP JSON-RPC messages with POST. No sign-in needed for the free tools.",
  });
}

export async function DELETE() {
  return new NextResponse(null, { status: 405, headers: { ...CORS_HEADERS, Allow: "POST, OPTIONS" } });
}

export async function POST(request: NextRequest) {
  const access = resolveAccess(request.headers);
  const identity = access.keyId ? `key:${access.keyId}` : `ip:${clientAddress(request)}`;
  if (!allowRequest(identity, access.plan)) {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Too many requests. Slow down and retry in a minute." } }, 429);
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request too large" } }, 413);
  }
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }

  const tools = toolNamesForLog(payload);
  if (tools.length > 0) {
    // Usage line for metering: plan, key id (never the key) and tool names only.
    console.info(JSON.stringify({ event: "public_mcp_call", plan: access.plan, key: access.keyId, tools, ua: request.headers.get("user-agent")?.slice(0, 80) ?? null }));
  }

  const body = await handleMcpPayload(payload, access);
  if (body === null) return new NextResponse(null, { status: 202, headers: CORS_HEADERS });
  return json(body);
}
