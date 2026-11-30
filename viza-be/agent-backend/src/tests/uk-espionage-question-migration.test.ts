import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const migrationPath = fileURLToPath(new URL("../../drizzle/0234_uk_espionage_question.sql", import.meta.url));
const mirrorPath = fileURLToPath(
  new URL(
    "../../../../viza-fe/internal-website/supabase/migrations/20261130040000_uk_espionage_question.sql",
    import.meta.url,
  ),
);
const seedPath = fileURLToPath(
  new URL("../../scripts/seed-uk-standard-visitor-form-fields.ts", import.meta.url),
);

// Recorded from Access UK's standardEspionage page by live run ce46b3db.
const OFFICIAL: Record<string, string> = {
  espionage_involvement: "Have you ever been involved in, suspected or convicted of sabotage or espionage?",
  espionage_details: "Give more information about your involvement",
};

describe("UK espionage question contract", () => {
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

  it("shows the details only after a Yes", () => {
    expect(migration).toContain('{"showIf":"espionage_involvement === yes"}');
    expect(seed).toContain('showIf: "espionage_involvement === yes"');
  });
});
