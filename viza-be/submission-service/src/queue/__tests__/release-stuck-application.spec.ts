import { test } from "node:test";
import assert from "node:assert/strict";
import {
  releaseInFlightApplicationAfterTerminalRunnerFailure,
  type ReleaseDb,
} from "../release-stuck-application.js";

type Row = Record<string, unknown>;

/** In-memory fake of the three tables the release touches. */
function fakeDb(tables: Record<string, Row[]>): { db: ReleaseDb; updates: Row[] } {
  const updates: Row[] = [];
  const db: ReleaseDb = {
    from(table: string) {
      const make = (op: "select" | "update", values?: Row) => {
        const filters: ((row: Row) => boolean)[] = [];
        let limit = Infinity;
        const run = () => {
          const matched = (tables[table] ?? []).filter((row) => filters.every((f) => f(row))).slice(0, limit);
          if (op === "update" && values) {
            matched.forEach((row) => Object.assign(row, values));
            updates.push(...matched.map((row) => ({ table, id: row.id, ...values })));
          }
          return { data: matched.map((row) => ({ id: row.id })), error: null };
        };
        const filter = {
          eq(column: string, value: unknown) { filters.push((row) => row[column] === value); return filter; },
          neq(column: string, value: unknown) { filters.push((row) => row[column] !== value); return filter; },
          in(column: string, list: readonly unknown[]) { filters.push((row) => list.includes(row[column])); return filter; },
          select() { return filter; },
          limit(count: number) { limit = count; return filter; },
          then(resolve: (value: { data: unknown; error: null }) => unknown) { return Promise.resolve(run()).then(resolve); },
        };
        return filter;
      };
      return { select: () => make("select"), update: (values: Row) => make("update", values) };
    },
  } as unknown as ReleaseDb;
  return { db, updates };
}

const JOB = { id: "job-1", application_id: "app-1" };
const NOW = new Date("2026-12-04T12:00:00Z");

function tables(overrides: Partial<Record<string, Row[]>> = {}): Record<string, Row[]> {
  return {
    applications: [{ id: "app-1", submission_result_status: "waiting", submission_result: null }],
    runner_job: [{ id: "job-1", application_id: "app-1", status: "needs_human" }],
    takeover_session: [],
    ...overrides,
  } as Record<string, Row[]>;
}

test("release: marks a still-waiting application failed after a terminal job failure", async () => {
  const data = tables();
  const { db } = fakeDb(data);
  assert.equal(await releaseInFlightApplicationAfterTerminalRunnerFailure(JOB, db, NOW), "released");
  assert.equal(data.applications[0].submission_result_status, "failed");
  assert.equal(data.applications[0].submission_result_updated_at, NOW.toISOString());
  assert.equal(data.applications[0].submission_result, null, "submission_result is never touched");
});

test("release: leaves the application alone while an applicant/staff takeover is open", async () => {
  const data = tables({ takeover_session: [{ id: "t-1", job_id: "job-1", status: "claimed" }] });
  const { db, updates } = fakeDb(data);
  assert.equal(await releaseInFlightApplicationAfterTerminalRunnerFailure(JOB, db, NOW), "open_takeover");
  assert.equal(data.applications[0].submission_result_status, "waiting");
  assert.equal(updates.length, 0);
});

test("release: a closed takeover does not block the release", async () => {
  const data = tables({ takeover_session: [{ id: "t-1", job_id: "job-1", status: "abandoned" }] });
  const { db } = fakeDb(data);
  assert.equal(await releaseInFlightApplicationAfterTerminalRunnerFailure(JOB, db, NOW), "released");
});

test("release: leaves the application alone while a newer job for it is queued or running", async () => {
  const data = tables({
    runner_job: [
      { id: "job-1", application_id: "app-1", status: "failed" },
      { id: "job-2", application_id: "app-1", status: "queued" },
    ],
  });
  const { db } = fakeDb(data);
  assert.equal(await releaseInFlightApplicationAfterTerminalRunnerFailure(JOB, db, NOW), "other_active_job");
  assert.equal(data.applications[0].submission_result_status, "waiting");
});

test("release: never overwrites a result that is no longer in flight", async () => {
  for (const status of ["submitted", "failed", "action_required", "cancelled"]) {
    const data = tables({ applications: [{ id: "app-1", submission_result_status: status }] });
    const { db } = fakeDb(data);
    assert.equal(await releaseInFlightApplicationAfterTerminalRunnerFailure(JOB, db, NOW), "not_in_flight");
    assert.equal(data.applications[0].submission_result_status, status);
  }
});
