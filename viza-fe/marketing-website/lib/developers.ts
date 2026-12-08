/** Facts and connection details for /developers, /developers.md and llms.txt. */

export const MCP_URL = "https://viza.it.com/mcp";
export const REPO_URL = "https://github.com/Kelin-Studio/viza-mcp";

/**
 * Coverage figures, checked against production on 8 Dec 2026 (visa_form_fields,
 * visa_entry_rules, portal_health). Round down when they change, never up.
 */
export const DATA_FACTS = [
  { key: "forms", value: "29" },
  { key: "fields", value: "2,500+" },
  { key: "portals", value: "26" },
  { key: "destinations", value: "55" },
] as const;

const cursorConfig = Buffer.from(JSON.stringify({ url: MCP_URL })).toString("base64");
const vscodeConfig = encodeURIComponent(JSON.stringify({ type: "http", url: MCP_URL }));

export const MCP_CLIENTS = [
  { key: "claude", name: "Claude", command: null, link: null },
  { key: "chatgpt", name: "ChatGPT", command: null, link: null },
  { key: "claudeCode", name: "Claude Code", command: `claude mcp add --transport http viza ${MCP_URL}`, link: null },
  { key: "cursor", name: "Cursor", command: null, link: `https://cursor.com/install-mcp?name=viza&config=${cursorConfig}` },
  { key: "vscode", name: "VS Code", command: null, link: `https://insiders.vscode.dev/redirect/mcp/install?name=viza&config=${vscodeConfig}` },
  { key: "gemini", name: "Gemini CLI", command: "gemini extensions install https://github.com/Kelin-Studio/viza-mcp --ref release", link: null },
] as const;

export const MCP_TOOLS = [
  { name: "list_destinations", plan: "free" },
  { name: "check_entry_requirements", plan: "free" },
  { name: "get_form_overview", plan: "free" },
  { name: "get_portal_status", plan: "free" },
  { name: "search_visa_knowledge", plan: "free" },
  { name: "get_form_schema", plan: "pro" },
  { name: "get_portal_incidents", plan: "pro" },
] as const;
