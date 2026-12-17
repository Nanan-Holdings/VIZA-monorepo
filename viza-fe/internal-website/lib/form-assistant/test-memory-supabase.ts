/**
 * Test-only, in-memory stand-in for the Supabase admin client, covering the
 * query-builder calls the form assistant makes (select/insert/update/upsert/
 * delete with eq/in/is/ilike/order/limit). Rows persist across calls, so a
 * test can run several turns and then "refresh" by reading state back. It
 * models the two unique rules the assistant relies on: one answer per
 * application field, and one message per session/idempotency key/role.
 * Never use it outside tests.
 */
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

export type MemoryRow = Record<string, unknown>;
type Filter = (row: MemoryRow) => boolean;
type QueryError = { code: string; message: string } | null;
type QueryResult = { data: unknown; error: QueryError };

const UNIQUE_KEYS: Record<string, string[]> = {
  visa_application_answers: ["application_id", "field_name"],
  form_assistant_messages: ["session_id", "idempotency_key", "role"],
};

export interface MemorySupabase {
  client: SupabaseClient;
  tables: Map<string, MemoryRow[]>;
  rows(table: string): MemoryRow[];
}

export function createMemorySupabase(seed: Record<string, MemoryRow[]> = {}): MemorySupabase {
  const tables = new Map<string, MemoryRow[]>();
  let clock = Date.parse("2026-01-01T00:00:00.000Z");
  const nextTimestamp = () => new Date(clock += 1_000).toISOString();
  const rows = (table: string) => {
    if (!tables.has(table)) tables.set(table, []);
    return tables.get(table)!;
  };
  for (const [table, seeded] of Object.entries(seed)) rows(table).push(...seeded.map((row) => ({ ...row })));

  const duplicateOf = (table: string, candidate: MemoryRow) => {
    const keys = UNIQUE_KEYS[table];
    if (!keys) return undefined;
    return rows(table).find((row) => keys.every((key) => row[key] === candidate[key]));
  };

  function from(table: string) {
    let operation: "select" | "insert" | "update" | "upsert" | "delete" = "select";
    let payload: MemoryRow | MemoryRow[] = {};
    let ignoreDuplicates = false;
    let returning = false;
    let orderBy: { column: string; ascending: boolean } | null = null;
    let limitTo: number | null = null;
    const filters: Filter[] = [];

    const matching = () => rows(table).filter((row) => filters.every((filter) => filter(row)));

    const execute = (): { data: MemoryRow[]; error: QueryError } => {
      if (operation === "select") {
        let selected = matching();
        if (orderBy) {
          const { column, ascending } = orderBy;
          selected = [...selected].sort((a, b) =>
            String(a[column] ?? "").localeCompare(String(b[column] ?? "")) * (ascending ? 1 : -1));
        }
        if (limitTo !== null) selected = selected.slice(0, limitTo);
        return { data: selected.map((row) => ({ ...row })), error: null };
      }
      if (operation === "delete") {
        const doomed = new Set(matching());
        tables.set(table, rows(table).filter((row) => !doomed.has(row)));
        return { data: [...doomed], error: null };
      }
      if (operation === "update") {
        const updated = matching();
        for (const row of updated) Object.assign(row, payload);
        return { data: updated.map((row) => ({ ...row })), error: null };
      }
      const inserted: MemoryRow[] = [];
      for (const item of Array.isArray(payload) ? payload : [payload]) {
        const existing = duplicateOf(table, item);
        if (existing) {
          if (operation === "upsert" && ignoreDuplicates) continue;
          if (operation === "upsert") {
            Object.assign(existing, item);
            inserted.push(existing);
            continue;
          }
          return {
            data: [],
            error: { code: "23505", message: `duplicate key value violates unique constraint on ${table}` },
          };
        }
        const timestamp = nextTimestamp();
        const row = { id: randomUUID(), created_at: timestamp, updated_at: timestamp, ...item };
        rows(table).push(row);
        inserted.push(row);
      }
      return { data: inserted.map((row) => ({ ...row })), error: null };
    };

    const chain = {
      select() {
        if (operation !== "select") returning = true;
        return chain;
      },
      insert(value: MemoryRow | MemoryRow[]) { operation = "insert"; payload = value; return chain; },
      update(value: MemoryRow) { operation = "update"; payload = value; return chain; },
      upsert(value: MemoryRow | MemoryRow[], options?: { ignoreDuplicates?: boolean }) {
        operation = "upsert";
        payload = value;
        ignoreDuplicates = Boolean(options?.ignoreDuplicates);
        return chain;
      },
      delete() { operation = "delete"; return chain; },
      eq(column: string, value: unknown) { filters.push((row) => row[column] === value); return chain; },
      neq(column: string, value: unknown) { filters.push((row) => row[column] !== value); return chain; },
      is(column: string, value: unknown) { filters.push((row) => (row[column] ?? null) === value); return chain; },
      in(column: string, values: unknown[]) { filters.push((row) => values.includes(row[column])); return chain; },
      ilike(column: string, pattern: string) {
        const expression = new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*")}$`, "i");
        filters.push((row) => expression.test(String(row[column] ?? "")));
        return chain;
      },
      order(column: string, options?: { ascending?: boolean }) {
        orderBy = { column, ascending: options?.ascending !== false };
        return chain;
      },
      limit(count: number) { limitTo = count; return chain; },
      async maybeSingle(): Promise<QueryResult> {
        const { data, error } = execute();
        return { data: error ? null : data[0] ?? null, error };
      },
      async single(): Promise<QueryResult> {
        const { data, error } = execute();
        if (error) return { data: null, error };
        if (data.length !== 1) return { data: null, error: { code: "PGRST116", message: "expected one row" } };
        return { data: data[0], error: null };
      },
      then<T>(onFulfilled: (value: QueryResult) => T, onRejected?: (reason: unknown) => T) {
        const { data, error } = execute();
        const result = { data: operation === "select" || returning ? data : null, error };
        return Promise.resolve(result).then(onFulfilled, onRejected);
      },
    };
    return chain;
  }

  return {
    client: { from } as unknown as SupabaseClient,
    tables,
    rows,
  };
}
