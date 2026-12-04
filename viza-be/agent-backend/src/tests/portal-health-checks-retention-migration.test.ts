import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const canonicalPath = fileURLToPath(
	new URL("../../drizzle/0242_portal_health_checks_retention.sql", import.meta.url),
);
const mirrorPath = fileURLToPath(
	new URL(
		"../../../../viza-fe/internal-website/supabase/migrations/20261204120000_portal_health_checks_retention.sql",
		import.meta.url,
	),
);

describe("portal health checks retention migration", () => {
	it("ships a byte-identical frontend Supabase mirror", () => {
		expect(existsSync(canonicalPath)).toBe(true);
		expect(existsSync(mirrorPath)).toBe(true);
		expect(readFileSync(mirrorPath, "utf8")).toBe(readFileSync(canonicalPath, "utf8"));
	});

	it("purges in bounded batches and never touches the daily rollup", () => {
		const sql = readFileSync(canonicalPath, "utf8");
		expect(sql).toMatch(/LIMIT 5000/);
		expect(sql).toMatch(/EXIT WHEN v_batch < 5000 OR v_rounds >= 20/);
		expect(sql).toMatch(/GREATEST\(COALESCE\(p_keep_days, 14\), 7\)/);
		expect(sql).not.toMatch(/portal_health_check_daily\s+(WHERE|SET)|DELETE FROM public\.portal_health_check_daily/);
		expect(sql).not.toMatch(/DROP\s+TABLE|TRUNCATE/i);
	});

	it("keeps the purge function service-only", () => {
		const sql = readFileSync(canonicalPath, "utf8");
		expect(sql).toMatch(/LANGUAGE plpgsql\s+SECURITY DEFINER\s+SET search_path = ''/);
		expect(sql).toMatch(
			/REVOKE ALL ON FUNCTION public\.purge_portal_health_checks\(INTEGER\) FROM PUBLIC, anon, authenticated/,
		);
	});

	it("schedules the nightly job idempotently and only when pg_cron exists", () => {
		const sql = readFileSync(canonicalPath, "utf8");
		const block = sql.slice(sql.lastIndexOf("DO $$"));
		expect(block).toMatch(/IF EXISTS \(SELECT 1 FROM pg_extension WHERE extname = 'pg_cron'\)/);
		expect(block).toMatch(/PERFORM cron\.unschedule\(existing_job_id\)/);
		expect(block).toMatch(/'viza-portal-health-retention-daily',\s*'30 3 \* \* \*'/);
	});
});
