#!/usr/bin/env node
// Makes a VIZA Data API key. Prints the key once (give it to the customer) and
// the JSON entry to append to the VIZA_API_KEYS env var on Vercel (viza-internal).
// Usage: node scripts/public-mcp-key.mjs <id> "<customer name>" [plan]
import { createHash, randomBytes } from "node:crypto";

const [id, name, plan = "pro"] = process.argv.slice(2);
if (!id || !name) {
  console.error('Usage: node scripts/public-mcp-key.mjs <id> "<customer name>" [pro|free]');
  process.exit(1);
}
const key = `viza_live_${randomBytes(24).toString("base64url")}`;
const sha256 = createHash("sha256").update(key, "utf8").digest("hex");
console.log(`Key (show once): ${key}`);
console.log(`VIZA_API_KEYS entry: ${JSON.stringify({ id, name, plan, sha256 })}`);
