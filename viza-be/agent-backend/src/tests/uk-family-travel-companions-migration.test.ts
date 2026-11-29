import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const migrationPath = fileURLToPath(
  new URL("../../drizzle/0230_uk_family_and_travel_companions.sql", import.meta.url),
);
const mirrorPath = fileURLToPath(
  new URL(
    "../../../../viza-fe/internal-website/supabase/migrations/20261129233000_uk_family_and_travel_companions.sql",
    import.meta.url,
  ),
);
const seedPath = fileURLToPath(
  new URL("../../scripts/seed-uk-standard-visitor-form-fields.ts", import.meta.url),
);
const snapshotPath = fileURLToPath(
  new URL("../../../submission-service/uk-walk-out/batch-pages.json", import.meta.url),
);

const fields = [
  "has_family_in_uk",
  "travelling_in_organised_group",
  "organised_group_name",
  "travelling_with_non_partner",
  "companion_given_names",
  "companion_surname",
  "companion_nationality",
  "companion_relationship",
  "companion_relationship_other",
] as const;

const showIfs: Record<string, string> = {
  organised_group_name: "travelling_in_organised_group === yes",
  companion_given_names: "travelling_with_non_partner === yes",
  companion_surname: "travelling_with_non_partner === yes",
  companion_nationality: "travelling_with_non_partner === yes",
  companion_relationship: "travelling_with_non_partner === yes",
  companion_relationship_other: "companion_relationship === other",
};

describe("UK family and travel companion contract", () => {
  const migration = readFileSync(migrationPath, "utf8");
  const seed = readFileSync(seedPath, "utf8");

  it("keeps the frontend mirror byte-identical", () => {
    expect(readFileSync(mirrorPath)).toEqual(readFileSync(migrationPath));
  });

  it("publishes every question in the migration and the seed", () => {
    for (const field of fields) {
      expect(migration).toContain(`'${field}'`);
      expect(seed).toContain(`field_name: "${field}"`);
    }
  });

  it("shows each follow-up only behind its own answer", () => {
    for (const [field, showIf] of Object.entries(showIfs)) {
      const row = migration.slice(migration.indexOf(`'${field}'`));
      expect(row.slice(0, row.indexOf("\n  )"))).toContain(`{"showIf":"${showIf}"}`);
      const seedRow = seed.slice(seed.indexOf(`field_name: "${field}"`));
      expect(seedRow.slice(0, seedRow.indexOf("\n"))).toContain(`showIf: "${showIf}"`);
    }
  });

  it("offers exactly the observed official relationship options", () => {
    const pages = JSON.parse(readFileSync(snapshotPath, "utf8")) as Record<
      string,
      { fields?: Array<{ id?: string; options?: string[] }> }
    >;
    const official = pages.travellingWithOtherPeopleDetails?.fields?.find(
      (field) => field.id === "travellingWithOtherPeopleRelationshipStatusRef",
    )?.options;
    expect(official).toBeDefined();

    const row = migration.slice(migration.indexOf("'companion_relationship'"));
    const optionsJson = row.match(/'(\[\{"value":"parent".*?\])'::JSONB/)?.[1];
    const options = JSON.parse(optionsJson ?? "[]") as Array<{ official_label: string }>;
    expect(options.map((option) => option.official_label)).toEqual(official);
  });
});
