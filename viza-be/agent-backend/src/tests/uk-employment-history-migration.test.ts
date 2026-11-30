import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const migrationPath = fileURLToPath(new URL("../../drizzle/0236_uk_employment_history.sql", import.meta.url));
const mirrorPath = fileURLToPath(
  new URL(
    "../../../../viza-fe/internal-website/supabase/migrations/20261130060000_uk_employment_history.sql",
    import.meta.url,
  ),
);
const seedPath = fileURLToPath(
  new URL("../../scripts/seed-uk-standard-visitor-form-fields.ts", import.meta.url),
);
const snapshotPath = fileURLToPath(
  new URL("../../../submission-service/uk-walk-out/batch-pages.json", import.meta.url),
);

describe("UK employment history contract", () => {
  const migration = readFileSync(migrationPath, "utf8");
  const seed = readFileSync(seedPath, "utf8");

  it("keeps the frontend mirror byte-identical", () => {
    expect(readFileSync(mirrorPath)).toEqual(readFileSync(migrationPath));
  });

  it("publishes the three fields in the migration and the seed", () => {
    for (const field of ["has_relevant_employment", "employment_history_categories", "employment_history_details"]) {
      expect(migration).toContain(`'${field}'`);
      expect(seed).toContain(`field_name: "${field}"`);
    }
    // Question text recorded on standardEmploymentHistory by live run 77571602.
    expect(migration).toContain('"official_label_en":"Have you ever worked for any of the following types of organisation?"');
  });

  it("offers exactly the seven recorded official categories", () => {
    const pages = JSON.parse(readFileSync(snapshotPath, "utf8")) as Record<
      string,
      { fields?: Array<{ type?: string; name?: string; label?: string }> }
    >;
    const official = (pages.standardEmploymentHistory?.fields ?? [])
      .filter((field) => field.type === "checkbox" && field.name !== "none[0]")
      .map((field) => field.label);
    const optionsJson = migration.match(/'(\[\{"value":"armed_forces_career".*?\])'::JSONB/)?.[1];
    const options = JSON.parse(optionsJson ?? "[]") as Array<{ value: string; official_label: string }>;
    expect(options.map((option) => option.official_label)).toEqual(official);
    expect(options.map((option) => option.value)).toEqual([
      "armed_forces_career",
      "armed_forces_compulsory",
      "government",
      "intelligence",
      "security",
      "media",
      "judiciary",
    ]);
  });

  it("shows the categories and details only after a Yes", () => {
    for (const field of ["employment_history_categories", "employment_history_details"]) {
      const row = migration.slice(migration.indexOf(`'${field}'`));
      expect(row.slice(0, row.indexOf("\n  )"))).toContain('{"showIf":"has_relevant_employment === yes"}');
    }
  });
});
