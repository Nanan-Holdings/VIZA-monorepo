import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const migrationPath = fileURLToPath(new URL("../../drizzle/0233_uk_extremism_questions.sql", import.meta.url));
const mirrorPath = fileURLToPath(
  new URL(
    "../../../../viza-fe/internal-website/supabase/migrations/20261130030000_uk_extremism_questions.sql",
    import.meta.url,
  ),
);
const seedPath = fileURLToPath(
  new URL("../../scripts/seed-uk-standard-visitor-form-fields.ts", import.meta.url),
);

// Recorded from Access UK's standardExtremistActivities page by live run 2b5f03a1.
const OFFICIAL: Record<string, string> = {
  extremist_org_member:
    "Have you ever been a member of, or given support to, an organisation which is or has been concerned with extremism?",
  extremist_org_details: "Give more information about the extremist organisation(s)",
  extremist_views: "Have you, by any means or medium, expressed any extremist views?",
  extremist_views_details: "Give more information about your extremist views",
};

describe("UK extremism questions contract", () => {
  const migration = readFileSync(migrationPath, "utf8");
  const seed = readFileSync(seedPath, "utf8");

  it("keeps the frontend mirror byte-identical", () => {
    expect(readFileSync(mirrorPath)).toEqual(readFileSync(migrationPath));
  });

  it("uses the official wording in the migration and the seed", () => {
    for (const [field, label] of Object.entries(OFFICIAL)) {
      expect(migration).toContain(`'${field}',\n    '${label}'`);
      expect(seed).toContain(`field_name: "${field}", label: "${label}"`);
    }
  });

  it("shows each details box only after its own Yes", () => {
    for (const [details, radio] of [
      ["extremist_org_details", "extremist_org_member"],
      ["extremist_views_details", "extremist_views"],
    ]) {
      const row = migration.slice(migration.indexOf(`'${details}'`));
      expect(row.slice(0, row.indexOf("\n  )"))).toContain(`{"showIf":"${radio} === yes"}`);
      expect(seed).toContain(`showIf: "${radio} === yes"`);
    }
  });
});
