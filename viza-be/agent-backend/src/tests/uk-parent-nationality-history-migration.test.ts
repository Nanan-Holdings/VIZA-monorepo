import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const migrationPath = fileURLToPath(
  new URL("../../drizzle/0229_uk_parent_nationality_history.sql", import.meta.url),
);
const mirrorPath = fileURLToPath(
  new URL(
    "../../../../viza-fe/internal-website/supabase/migrations/20261129220000_uk_parent_nationality_history.sql",
    import.meta.url,
  ),
);
const seedPath = fileURLToPath(
  new URL("../../scripts/seed-uk-standard-visitor-form-fields.ts", import.meta.url),
);

const parents = ["father", "mother"] as const;

describe("UK parent nationality history contract", () => {
  const migration = readFileSync(migrationPath, "utf8");
  const seed = readFileSync(seedPath, "utf8");

  it("keeps the frontend mirror byte-identical", () => {
    expect(readFileSync(mirrorPath)).toEqual(readFileSync(migrationPath));
  });

  it("publishes both questions for each parent in the migration and the seed", () => {
    for (const parent of parents) {
      for (const field of [`${parent}_had_always_same_nationality`, `${parent}_nationality_at_birth`]) {
        expect(migration).toContain(`'${field}'`);
        expect(seed).toContain(`field_name: "${field}"`);
      }
    }
  });

  it("shows the nationality at birth only when that parent's answer is No", () => {
    for (const parent of parents) {
      const showIf = `${parent}_had_always_same_nationality === no`;
      expect(migration).toContain(`{"showIf":"${showIf}"}`);
      expect(seed).toContain(`showIf: "${showIf}"`);
    }
  });

  it("only shifts the mother rows before the new rows exist", () => {
    expect(migration).toMatch(/IF NOT EXISTS[\s\S]*'father_had_always_same_nationality'[\s\S]*display_order \+ 2/);
  });
});
