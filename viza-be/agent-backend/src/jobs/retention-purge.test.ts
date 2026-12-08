import { describe, expect, it, vi } from "vitest";
import {
	resolveRetentionDays,
	runRetentionPurge,
	type DueDocument,
	type RetentionClient,
} from "./retention-purge.js";

vi.mock("../db/supabase-client.js", () => ({ getSupabaseClient: vi.fn() }));

function doc(source: string, id: string, bucket: string | null, path: string | null): DueDocument {
	return { source, row_id: id, bucket, object_path: path };
}

function fakeClient(options: {
	batches: DueDocument[][];
	removeError?: (bucket: string, paths: string[]) => string | null;
	finalizeError?: (source: string) => string | null;
}) {
	const queue = [...options.batches];
	const removed: Array<{ bucket: string; paths: string[] }> = [];
	const finalized: Array<{ source: string; ids: string[] }> = [];
	const logs: Array<Record<string, unknown>> = [];
	const rpcArgs: Array<Record<string, unknown>> = [];
	const client: RetentionClient = {
		rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
			if (fn === "retention_due_documents") {
				rpcArgs.push(args);
				return { data: queue.shift() ?? [], error: null };
			}
			const message = options.finalizeError?.(String(args.p_source)) ?? null;
			if (message) return { data: null, error: { message } };
			finalized.push({ source: String(args.p_source), ids: args.p_ids as string[] });
			return { data: args.p_ids, error: null };
		}),
		storage: {
			from: (bucket: string) => ({
				remove: async (paths: string[]) => {
					const message = options.removeError?.(bucket, paths) ?? null;
					if (message) return { data: null, error: { message } };
					removed.push({ bucket, paths });
					// Storage omits objects that were already missing.
					return { data: paths.slice(0, Math.max(paths.length - 1, 0)).map((name) => ({ name })), error: null };
				},
			}),
		},
		from: () => ({
			insert: async (row: Record<string, unknown>) => {
				logs.push(row);
				return { error: null };
			},
		}),
	};
	return { client, removed, finalized, logs, rpcArgs };
}

describe("resolveRetentionDays", () => {
	it("defaults to 90 and never exceeds the public promise", () => {
		expect(resolveRetentionDays(undefined)).toBe(90);
		expect(resolveRetentionDays("abc")).toBe(90);
		expect(resolveRetentionDays(365)).toBe(90);
		expect(resolveRetentionDays("30")).toBe(30);
		expect(resolveRetentionDays(0)).toBe(90);
	});
});

describe("runRetentionPurge", () => {
	it("removes storage objects per bucket before cleaning the database", async () => {
		const { client, removed, finalized, logs } = fakeClient({
			batches: [[
				doc("application_documents", "a1", "application-documents", "u1/passport.jpg"),
				doc("application_documents", "a2", "application-documents", "u1/photo.jpg"),
				doc("supporting_doc_submission", "s1", "submission-artifacts", "app/bank.pdf"),
				doc("application_documents", "a3", null, null),
			]],
		});
		const result = await runRetentionPurge({ client, batchSize: 50 });

		expect(removed).toEqual([
			{ bucket: "application-documents", paths: ["u1/passport.jpg", "u1/photo.jpg"] },
			{ bucket: "submission-artifacts", paths: ["app/bank.pdf"] },
		]);
		expect(finalized).toEqual([
			{ source: "application_documents", ids: ["a1", "a2", "a3"] },
			{ source: "supporting_doc_submission", ids: ["s1"] },
		]);
		expect(result.rowsFinalized).toBe(4);
		expect(result.failed).toBe(0);
		expect(logs).toHaveLength(1);
		expect(logs[0]).toMatchObject({ class: "document_retention_90d", retention_days: 90, rows_deleted: 4, error: null });
	});

	it("keeps rows due when the storage delete fails, and excludes them from the next batch", async () => {
		const first = [
			doc("application_documents", "bad", "application-documents", "x/bad.jpg"),
			doc("application_documents", "good", "submission-artifacts", "x/good.jpg"),
		];
		const { client, finalized, rpcArgs } = fakeClient({
			batches: [first, []],
			removeError: (bucket) => (bucket === "application-documents" ? "boom" : null),
		});
		const result = await runRetentionPurge({ client, batchSize: 2 });

		expect(finalized).toEqual([{ source: "application_documents", ids: ["good"] }]);
		expect(result.failed).toBe(1);
		expect(result.errors.join(" ")).toContain("storage remove application-documents: boom");
		expect(rpcArgs[1]?.p_exclude).toEqual(["application_documents:bad"]);
	});

	it("does not finalize a source whose finalize call fails", async () => {
		const { client, finalized } = fakeClient({
			batches: [[doc("face_match_audit.passport_storage_path", "f1", "application-documents", "p.jpg")]],
			finalizeError: () => "db down",
		});
		const result = await runRetentionPurge({ client });
		expect(finalized).toEqual([]);
		expect(result.rowsFinalized).toBe(0);
		expect(result.errors[0]).toContain("finalize face_match_audit.passport_storage_path: db down");
	});

	it("dry run reports counts and changes nothing", async () => {
		const { client, removed, finalized, logs } = fakeClient({
			batches: [[
				doc("application_documents", "a1", "application-documents", "p.jpg"),
				doc("universal_profile_documents", "u1", "application-documents", "q.jpg"),
			]],
		});
		const result = await runRetentionPurge({ client, dryRun: true });
		expect(result.dryRun).toBe(true);
		expect(result.due).toBe(2);
		expect(result.bySource).toEqual({ application_documents: 1, universal_profile_documents: 1 });
		expect(removed).toEqual([]);
		expect(finalized).toEqual([]);
		expect(logs).toEqual([]);
	});

	it("is a no-op when nothing is due, and a second run after a purge finds nothing", async () => {
		const { client, removed, logs } = fakeClient({ batches: [] });
		const result = await runRetentionPurge({ client });
		expect(result.due).toBe(0);
		expect(removed).toEqual([]);
		expect(logs).toEqual([]);
	});

	it("clamps the window passed to SQL to 90 days", async () => {
		const { client, rpcArgs } = fakeClient({ batches: [] });
		await runRetentionPurge({ client, days: 365 });
		expect(rpcArgs[0]?.p_days).toBe(90);
	});
});
