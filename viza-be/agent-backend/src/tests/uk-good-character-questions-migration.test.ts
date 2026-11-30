import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const migrationPath = fileURLToPath(
  new URL("../../drizzle/0235_uk_good_character_questions.sql", import.meta.url),
);
const mirrorPath = fileURLToPath(
  new URL(
    "../../../../viza-fe/internal-website/supabase/migrations/20261130050000_uk_good_character_questions.sql",
    import.meta.url,
  ),
);
const seedPath = fileURLToPath(
  new URL("../../scripts/seed-uk-standard-visitor-form-fields.ts", import.meta.url),
);

// Recorded from Access UK's standardPersonOfGoodCharacter page by live run b0684f2c.
const OFFICIAL: Record<string, string> = {
  non_uk_government_activities:
    "Have you, as a part of your employment or otherwise, undertaken paid or unpaid activity on behalf of a non-UK government which you know to be dangerous to the interests or national security of the UK or its allies?",
  non_uk_government_activities_details: "Give further details",
  other_character_information:
    "Is there any other information about your character or behaviour which you would like to make us aware of?",
  other_character_information_details: "Give further details",
};

describe("UK good character questions contract", () => {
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
    for (const radio of ["non_uk_government_activities", "other_character_information"]) {
      const row = migration.slice(migration.indexOf(`'${radio}_details'`));
      expect(row.slice(0, row.indexOf("\n  )"))).toContain(`{"showIf":"${radio} === yes"}`);
      expect(seed).toContain(`showIf: "${radio} === yes"`);
    }
  });
});
