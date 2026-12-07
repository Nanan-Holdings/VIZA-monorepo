import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";

/**
 * API keys for the paid VIZA Data tier.
 *
 * Keys are issued by VIZA staff and stored only as SHA-256 hashes in the
 * `VIZA_API_KEYS` environment variable, as JSON:
 *   [{"id":"acme","name":"Acme Travel","plan":"pro","sha256":"<hex>"}]
 * Generate a key with `node scripts/public-mcp-key.mjs <id> "<name>"`.
 * A key is sent as `Authorization: Bearer viza_live_...` or `X-API-Key`.
 */

export type AccessPlan = "free" | "pro";

export type Access = {
  plan: AccessPlan;
  keyId: string | null;
  keyName: string | null;
  /** True when a key was sent but did not match, so callers can say so. */
  invalidKey: boolean;
};

type KeyRecord = { id: string; name: string; plan: AccessPlan; sha256: string };

let cachedRaw: string | undefined;
let cachedKeys: KeyRecord[] = [];

function configuredKeys(): KeyRecord[] {
  const raw = process.env.VIZA_API_KEYS ?? "";
  if (raw === cachedRaw) return cachedKeys;
  cachedRaw = raw;
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    cachedKeys = Array.isArray(parsed)
      ? parsed.flatMap((item): KeyRecord[] => {
          if (typeof item !== "object" || item === null) return [];
          const record = item as Record<string, unknown>;
          const sha256 = typeof record.sha256 === "string" ? record.sha256.toLowerCase() : "";
          if (!/^[0-9a-f]{64}$/.test(sha256) || typeof record.id !== "string") return [];
          return [{
            id: record.id,
            name: typeof record.name === "string" ? record.name : record.id,
            plan: record.plan === "pro" ? "pro" : "free",
            sha256,
          }];
        })
      : [];
  } catch {
    cachedKeys = [];
  }
  return cachedKeys;
}

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key, "utf8").digest("hex");
}

function readPresentedKey(headers: Headers): string | null {
  const explicit = headers.get("x-api-key")?.trim();
  if (explicit) return explicit;
  const auth = headers.get("authorization")?.trim() ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(auth);
  return match ? match[1].trim() : null;
}

export function resolveAccess(headers: Headers): Access {
  const presented = readPresentedKey(headers);
  if (!presented) return { plan: "free", keyId: null, keyName: null, invalidKey: false };
  const digest = Buffer.from(hashApiKey(presented), "hex");
  for (const record of configuredKeys()) {
    const candidate = Buffer.from(record.sha256, "hex");
    if (candidate.length === digest.length && timingSafeEqual(candidate, digest)) {
      return { plan: record.plan, keyId: record.id, keyName: record.name, invalidKey: false };
    }
  }
  return { plan: "free", keyId: null, keyName: null, invalidKey: true };
}

/**
 * Small per-instance limiter for anonymous traffic. It only blunts bursts from
 * one address on one warm instance; it is not a billing meter.
 */
const WINDOW_MS = 60_000;
const FREE_LIMIT_PER_WINDOW = 60;
const PRO_LIMIT_PER_WINDOW = 600;
const MAX_TRACKED = 5_000;
const windows = new Map<string, { startedAt: number; count: number }>();

export function allowRequest(identity: string, plan: AccessPlan, now = Date.now()): boolean {
  const limit = plan === "pro" ? PRO_LIMIT_PER_WINDOW : FREE_LIMIT_PER_WINDOW;
  const current = windows.get(identity);
  if (!current || now - current.startedAt >= WINDOW_MS) {
    if (windows.size >= MAX_TRACKED) {
      const oldest = windows.keys().next().value;
      if (oldest !== undefined) windows.delete(oldest);
    }
    windows.set(identity, { startedAt: now, count: 1 });
    return true;
  }
  current.count += 1;
  return current.count <= limit;
}
