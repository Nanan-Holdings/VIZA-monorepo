/**
 * Document retention purge (TRUST-RET-90).
 *
 * Public promise: passport scans and uploaded documents are deleted no later
 * than 90 days after an application is finished. Migration
 * 0245_document_retention_90_days.sql decides what is due; this job removes
 * the Storage objects and then cleans the database references, so a row is
 * never cleaned while its file may still exist.
 *
 * Safe to re-run: a Storage remove of an object that is already gone is not an
 * error, and finalizing only touches rows that are still due. Anything that
 * fails stays due and is retried on the next run (hourly via pg_cron).
 */

import { getSupabaseClient } from "../db/supabase-client.js";
import { Logger } from "../utils/logger.js";

const logger = new Logger({ serviceName: "RetentionPurge" });

/** The public promise. The SQL side clamps to this as well. */
export const RETENTION_MAX_DAYS = 90;
const DEFAULT_BATCH_SIZE = 200;
const DEFAULT_MAX_BATCHES = 20;
const STORAGE_REMOVE_CHUNK = 100;
const LOG_CLASS = "document_retention_90d";

export interface DueDocument {
	source: string;
	row_id: string;
	bucket: string | null;
	object_path: string | null;
}

interface RpcResult<T> {
	data: T | null;
	error: { message: string } | null;
}

/** The slice of the Supabase client this job uses, so tests can fake it. */
export interface RetentionClient {
	rpc(fn: string, args: Record<string, unknown>): PromiseLike<RpcResult<unknown>>;
	storage: {
		from(bucket: string): {
			remove(paths: string[]): PromiseLike<{ data: unknown; error: { message: string } | null }>;
		};
	};
	from(table: string): {
		insert(row: Record<string, unknown>): PromiseLike<{ error: { message: string } | null }>;
	};
}

export interface RetentionPurgeOptions {
	days?: number | string;
	dryRun?: boolean;
	batchSize?: number;
	maxBatches?: number;
	client?: RetentionClient;
	now?: () => Date;
}

export interface RetentionPurgeResult {
	dryRun: boolean;
	days: number;
	batches: number;
	due: number;
	storageObjectsRemoved: number;
	rowsFinalized: number;
	failed: number;
	bySource: Record<string, number>;
	errors: string[];
}

export function resolveRetentionDays(value: unknown): number {
	const parsed = typeof value === "number" ? value : Number(value);
	if (!Number.isFinite(parsed) || parsed < 1) return RETENTION_MAX_DAYS;
	return Math.min(Math.floor(parsed), RETENTION_MAX_DAYS);
}

function chunk<T>(items: T[], size: number): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
	return out;
}

const itemKey = (item: DueDocument): string => `${item.source}:${item.row_id}`;

export async function runRetentionPurge(
	options: RetentionPurgeOptions = {},
): Promise<RetentionPurgeResult> {
	const client = options.client ?? (getSupabaseClient() as unknown as RetentionClient);
	const days = resolveRetentionDays(options.days);
	const dryRun = options.dryRun === true;
	const batchSize = Math.min(Math.max(options.batchSize ?? DEFAULT_BATCH_SIZE, 1), 1000);
	const maxBatches = Math.max(options.maxBatches ?? DEFAULT_MAX_BATCHES, 1);
	const now = options.now ?? (() => new Date());
	const startedAt = now();

	const result: RetentionPurgeResult = {
		dryRun,
		days,
		batches: 0,
		due: 0,
		storageObjectsRemoved: 0,
		rowsFinalized: 0,
		failed: 0,
		bySource: {},
		errors: [],
	};
	const excluded = new Set<string>();

	for (let batch = 0; batch < maxBatches; batch += 1) {
		const { data, error } = await client.rpc("retention_due_documents", {
			p_days: days,
			p_limit: batchSize,
			p_exclude: [...excluded],
		});
		if (error) {
			result.errors.push(`retention_due_documents: ${error.message}`);
			break;
		}
		const items = (Array.isArray(data) ? data : []) as DueDocument[];
		if (items.length === 0) break;
		result.batches += 1;
		result.due += items.length;

		if (dryRun) {
			for (const item of items) {
				result.bySource[item.source] = (result.bySource[item.source] ?? 0) + 1;
			}
			// A dry run removes nothing, so later batches would repeat this one.
			if (items.length >= batchSize) {
				for (const item of items) excluded.add(itemKey(item));
				continue;
			}
			break;
		}

		// 1. Remove Storage objects, grouped by bucket, in chunks.
		const failedKeys = new Set<string>();
		const byBucket = new Map<string, DueDocument[]>();
		for (const item of items) {
			if (!item.bucket || !item.object_path) continue;
			const list = byBucket.get(item.bucket) ?? [];
			list.push(item);
			byBucket.set(item.bucket, list);
		}
		for (const [bucket, bucketItems] of byBucket) {
			for (const part of chunk(bucketItems, STORAGE_REMOVE_CHUNK)) {
				const paths = [...new Set(part.map((item) => item.object_path as string))];
				const { data: removed, error: removeError } = await client.storage
					.from(bucket)
					.remove(paths);
				if (removeError) {
					for (const item of part) failedKeys.add(itemKey(item));
					result.errors.push(`storage remove ${bucket}: ${removeError.message}`);
					continue;
				}
				// Objects that were already missing are simply absent from `removed`.
				if (Array.isArray(removed)) result.storageObjectsRemoved += removed.length;
			}
		}

		// 2. Clean database references for everything whose file is gone.
		const finalizeBySource = new Map<string, string[]>();
		for (const item of items) {
			if (failedKeys.has(itemKey(item))) continue;
			const ids = finalizeBySource.get(item.source) ?? [];
			ids.push(item.row_id);
			finalizeBySource.set(item.source, ids);
		}
		for (const [source, ids] of finalizeBySource) {
			let sourceOk = true;
			for (const part of chunk(ids, 500)) {
				const { error: finalizeError } = await client.rpc("retention_finalize_documents", {
					p_source: source,
					p_ids: part,
				});
				if (finalizeError) {
					sourceOk = false;
					for (const id of part) failedKeys.add(`${source}:${id}`);
					result.errors.push(`finalize ${source}: ${finalizeError.message}`);
					continue;
				}
				result.rowsFinalized += part.length;
				result.bySource[source] = (result.bySource[source] ?? 0) + part.length;
			}
			if (!sourceOk) logger.warn("retention_finalize_partial", undefined, { source });
		}

		result.failed += failedKeys.size;
		for (const key of failedKeys) excluded.add(key);
		// Nothing progressed: stop instead of spinning on the same rows.
		if (failedKeys.size >= items.length) break;
		if (items.length < batchSize) break;
	}

	if (!dryRun && (result.rowsFinalized > 0 || result.errors.length > 0)) {
		const { error: logError } = await client.from("retention_purge_log").insert({
			class: LOG_CLASS,
			retention_days: days,
			rows_deleted: result.rowsFinalized,
			started_at: startedAt.toISOString(),
			finished_at: now().toISOString(),
			error: result.errors.length ? result.errors.slice(0, 5).join(" | ").slice(0, 1000) : null,
		});
		if (logError) logger.warn("retention_purge_log_insert_failed", undefined, { error: logError.message });
	}

	logger.info("retention_purge_done", {
		dryRun: result.dryRun,
		days: result.days,
		batches: result.batches,
		due: result.due,
		storageObjectsRemoved: result.storageObjectsRemoved,
		rowsFinalized: result.rowsFinalized,
		failed: result.failed,
		bySource: result.bySource,
		errorCount: result.errors.length,
	});
	return result;
}
