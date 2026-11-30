import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const migrationPath = fileURLToPath(
  new URL("../../drizzle/0231_uk_times_travelled_other_countries.sql", import.meta.url),
);
const mirrorPath = fileURLToPath(
  new URL(
    "../../../../viza-fe/internal-website/supabase/migrations/20261130010000_uk_times_travelled_other_countries.sql",
    import.meta.url,
  ),
);
const seedPath = fileURLToPath(
  new URL("../../scripts/seed-uk-standard-visitor-form-fields.ts", import.meta.url),
);
const snapshotPath = fileURLToPath(
  new URL("../../../submission-service/uk-walk-out/batch-pages.json", import.meta.url),
);

describe("UK times travelled to other countries contract", () => {
  const migration = readFileSync(migrationPath, "utf8");

  it("keeps the frontend mirror byte-identical", () => {
    expect(readFileSync(mirrorPath)).toEqual(readFileSync(migrationPath));
  });

  it("publishes the question in the migration and the seed", () => {
    expect(migration).toContain("'times_other_country'");
    expect(readFileSync(seedPath, "utf8")).toContain('field_name: "times_other_country"');
  });

  it("uses the official page heading and exactly the observed band options", () => {
    const pages = JSON.parse(readFileSync(snapshotPath, "utf8")) as Record<
      string,
      { heading?: string; fields?: Array<{ name?: string; options?: string[] }> }
    >;
    const page = pages.timesTravelledToOtherCountries;
    expect(migration).toContain(`'${page?.heading}'`);
    const official = page?.fields?.find((field) => field.name === "bandRef")?.options;
    const optionsJson = migration.match(/'(\[\{"value":"zero".*?\])'::JSONB/)?.[1];
    const options = JSON.parse(optionsJson ?? "[]") as Array<{ value: string; official_label: string }>;
    expect(options.map((option) => option.official_label)).toEqual(official);
    // Codes the timesTravelledToOtherCountries filler maps to these labels.
    expect(options.map((option) => option.value)).toEqual(["zero", "once", "2_to_5", "6_or_more"]);
  });
});
