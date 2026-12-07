/**
 * Scheduled job endpoints, called by pg_cron through pg_net (see migration
 * 0245_document_retention_90_days.sql).
 *
 * POST /jobs/retention-purge[?dryRun=true]
 *
 * Auth follows the status probe routes: a shared secret from the environment
 * (RETENTION_PURGE_SECRET), sent as `Authorization: Bearer <secret>` (or the
 * older `x-cron-secret` header), compared in constant time. The route answers
 * 503 when the secret is not configured, so it can never run open.
 */

import { timingSafeEqual } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { runRetentionPurge } from "../jobs/retention-purge.js";
import { Logger } from "../utils/logger.js";

const logger = new Logger({ serviceName: "JobsRoutes" });

function safeSecretMatch(provided: string | undefined, expected: string): boolean {
	if (!provided) return false;
	const providedBuffer = Buffer.from(provided);
	const expectedBuffer = Buffer.from(expected);
	return providedBuffer.length === expectedBuffer.length
		&& timingSafeEqual(providedBuffer, expectedBuffer);
}

export function requireRetentionSecret(req: Request, res: Response, next: NextFunction): void {
	const expected = process.env.RETENTION_PURGE_SECRET?.trim();
	if (!expected) {
		res.status(503).json({ ok: false, error: "retention_purge_not_configured" });
		return;
	}
	const cronHeader = req.headers["x-cron-secret"];
	const provided = req.headers.authorization?.replace(/^Bearer\s+/i, "")
		?? (typeof cronHeader === "string" ? cronHeader : undefined);
	if (!safeSecretMatch(provided, expected)) {
		res.status(401).json({ ok: false, error: "unauthorized" });
		return;
	}
	next();
}

function isTruthyFlag(value: unknown): boolean {
	return typeof value === "string" && ["1", "true", "yes"].includes(value.toLowerCase());
}

export const jobsRouter = Router();

jobsRouter.post("/retention-purge", requireRetentionSecret, async (req: Request, res: Response) => {
	try {
		const result = await runRetentionPurge({
			dryRun: isTruthyFlag(req.query.dryRun),
			days: process.env.RETENTION_DOCUMENT_DAYS,
		});
		res.status(result.errors.length ? 500 : 200).json({ ok: result.errors.length === 0, ...result });
	} catch (error) {
		logger.error("retention_purge_failed", error as Error);
		res.status(500).json({ ok: false, error: "retention_purge_failed" });
	}
});
