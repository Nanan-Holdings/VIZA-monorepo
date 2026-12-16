import { timingSafeEqual } from "crypto";
import type { RequestHandler } from "express";
import { Logger } from "../utils/logger.js";

const logger = new Logger({ serviceName: "PassportScanServiceKey" });

export const PASSPORT_SCAN_SERVICE_KEY_HEADER = "x-viza-service-key";

type Env = Readonly<Record<string, string | undefined>>;

/** True once every caller (portal and marketing site) sends the service key. */
export function passportScanKeyRequired(env: Env = process.env): boolean {
  return env.PASSPORT_SCAN_REQUIRE_KEY?.trim().toLowerCase() === "true";
}

function keysMatch(provided: string, configured: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(configured);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Only VIZA's own servers may spend OCR credit. Runs before admission and body
 * parsing so refused calls never upload an image.
 *
 * - A wrong key is always refused.
 * - A missing key is refused when PASSPORT_SCAN_REQUIRE_KEY=true (or when the
 *   key is required but not configured); until then it is logged and allowed,
 *   so already-deployed callers keep working.
 */
export function createPassportScanServiceKeyCheck(env: Env = process.env): RequestHandler {
  return (req, res, next) => {
    const configured = env.PASSPORT_SCAN_SERVICE_KEY?.trim() ?? "";
    const header = req.headers[PASSPORT_SCAN_SERVICE_KEY_HEADER];
    const provided = typeof header === "string" ? header.trim() : "";

    if (provided) {
      if (configured && keysMatch(provided, configured)) {
        next();
        return;
      }
      logger.warn("Refused passport scan with a wrong service key", undefined, {
        keyConfigured: configured.length > 0,
        providedLength: provided.length,
        configuredLength: configured.length,
      });
      res.set("Connection", "close").status(401).json({ error: true, message: "Unauthorized" });
      return;
    }

    if (passportScanKeyRequired(env)) {
      res.set("Connection", "close").status(401).json({ error: true, message: "Unauthorized" });
      return;
    }

    logger.warn("Accepted passport scan without a service key (legacy caller)");
    next();
  };
}
