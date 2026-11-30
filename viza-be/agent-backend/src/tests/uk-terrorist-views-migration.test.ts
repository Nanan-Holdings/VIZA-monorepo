import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const migrationPath = fileURLToPath(new URL("../../drizzle/0232_uk_terrorist_views.sql", import.meta.url));
const mirrorPath = fileURLToPath(
  new URL(
    "../../../../viza-fe/internal-website/supabase/migrations/20261130020000_uk_terrorist_views.sql",
    import.meta.url,
  ),
);
const seedPath = fileURLToPath(
  new URL("../../scripts/seed-uk-standard-visitor-form-fields.ts", import.meta.url),
);

// Recorded from Access UK's standardTerroristActivities page by live run 975bc843.
const OFFICIAL_QUESTION =
  "Have you, by any means or medium, expressed views that justify or glorify terrorist violence or that may encourage others to commit terrorist or other serious criminal acts?";

describe("UK terrorist views contract", () => {
  const migration = readFileSync(migrationPath, "utf8");
  const seed = readFileSync(seedPath, "utf8");

  it("keeps the frontend mirror byte-identical", () => {
    expect(readFileSync(mirrorPath)).toEqual(readFileSync(migrationPath));
  });

  it("asks the official question in the migration and the seed", () => {
    expect(migration).toContain(`'terrorist_views',\n    '${OFFICIAL_QUESTION}'`);
    expect(seed).toContain(`field_name: "terrorist_views", label: "${OFFICIAL_QUESTION}"`);
  });

  it("shows the details only after a Yes", () => {
    expect(migration).toContain('{"showIf":"terrorist_views === yes"}');
    expect(seed).toContain('showIf: "terrorist_views === yes"');
  });
});
