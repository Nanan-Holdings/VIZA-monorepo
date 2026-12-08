import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const runRetentionPurge = vi.fn();
vi.mock("../jobs/retention-purge.js", () => ({ runRetentionPurge: (...args: unknown[]) => runRetentionPurge(...args) }));

import { jobsRouter } from "./jobs.routes.js";

function app() {
	const server = express();
	server.use("/jobs", jobsRouter);
	return server;
}

describe("POST /jobs/retention-purge", () => {
	const original = { ...process.env };

	beforeEach(() => {
		runRetentionPurge.mockReset();
		runRetentionPurge.mockResolvedValue({ dryRun: false, rowsFinalized: 3, errors: [] });
		process.env.RETENTION_PURGE_SECRET = "s3cret-value";
		delete process.env.RETENTION_DOCUMENT_DAYS;
	});
	afterEach(() => {
		process.env = { ...original };
	});

	it("answers 503 when the secret is not configured", async () => {
		delete process.env.RETENTION_PURGE_SECRET;
		const res = await request(app()).post("/jobs/retention-purge").set("authorization", "Bearer anything");
		expect(res.status).toBe(503);
		expect(runRetentionPurge).not.toHaveBeenCalled();
	});

	it("rejects missing and wrong secrets", async () => {
		expect((await request(app()).post("/jobs/retention-purge")).status).toBe(401);
		const wrong = await request(app()).post("/jobs/retention-purge").set("authorization", "Bearer nope");
		expect(wrong.status).toBe(401);
		expect(runRetentionPurge).not.toHaveBeenCalled();
	});

	it("runs with a bearer secret or the x-cron-secret header", async () => {
		const bearer = await request(app()).post("/jobs/retention-purge").set("authorization", "Bearer s3cret-value");
		expect(bearer.status).toBe(200);
		expect(bearer.body).toMatchObject({ ok: true, rowsFinalized: 3 });
		const header = await request(app()).post("/jobs/retention-purge").set("x-cron-secret", "s3cret-value");
		expect(header.status).toBe(200);
		expect(runRetentionPurge).toHaveBeenCalledTimes(2);
	});

	it("passes dryRun through", async () => {
		await request(app()).post("/jobs/retention-purge?dryRun=true").set("authorization", "Bearer s3cret-value");
		expect(runRetentionPurge).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }));
	});

	it("answers 500 when the job reports errors so cron history shows the failure", async () => {
		runRetentionPurge.mockResolvedValue({ dryRun: false, rowsFinalized: 0, errors: ["storage remove x: boom"] });
		const res = await request(app()).post("/jobs/retention-purge").set("authorization", "Bearer s3cret-value");
		expect(res.status).toBe(500);
		expect(res.body.ok).toBe(false);
	});
});
