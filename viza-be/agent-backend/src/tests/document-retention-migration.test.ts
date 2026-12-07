import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
	fileURLToPath(new URL("../../drizzle/0245_document_retention_90_days.sql", import.meta.url)),
	"utf8",
);

describe("0245 document retention migration", () => {
	it("never references the nonexistent application_documents.kind column", () => {
		expect(sql).not.toMatch(/\bad\.kind\b|\bd\.kind\b/);
		expect(sql).toMatch(/application_documents/);
		expect(sql).toMatch(/document_hash/);
	});

	it("clamps the window to 90 days and covers every document type", () => {
		expect(sql).toMatch(/LEAST\(GREATEST\(COALESCE\(p_days, 90\), 1\), 90\)/);
		expect(sql).not.toMatch(/document_type\s+(=|IN)/i);
	});

	it("schedules the existing job name at least daily with a backend secret", () => {
		expect(sql).toMatch(/cron\.schedule\(\s*'viza_retention_purge',\s*'20 \* \* \* \*'/);
		expect(sql).toMatch(/\/jobs\/retention-purge/);
		expect(sql).toMatch(/app\.retention_purge_secret/);
	});

	it("keeps destructive helpers service-role only and stays re-runnable", () => {
		expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.retention_finalize_documents\(text, uuid\[\]\) FROM PUBLIC, anon, authenticated, service_role/);
		expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.retention_finalize_documents\(text, uuid\[\]\) TO service_role/);
		expect(sql).not.toMatch(/CREATE FUNCTION/i);
		expect(sql).not.toMatch(/\bupdated_at\s*=/i);
	});
});
