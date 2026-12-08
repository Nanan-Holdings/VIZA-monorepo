import assert from "node:assert/strict";
import test from "node:test";

import { findPhEtravelDashboardReference } from "../runner";

const dashboard = [
  "Travel History",
  "FOR IMMIGRATION CLEARANCE",
  "HONGYU CHEN (EM7429107)",
  "Reference Number",
  "F00HW6OEQCKD",
  "Flight Details",
  "ARRIVAL VIA AIR",
  "12/09/2026",
  "(Singapore to Philippines)",
  "View/Manage",
  "QRCode",
  "FOR IMMIGRATION CLEARANCE",
  "HONGYU CHEN (EM7429107)",
  "Reference Number",
  "F00XGFNKBGCJ",
  "Flight Details",
  "ARRIVAL VIA AIR",
  "12/06/2026",
  "(Singapore to Philippines)",
  "2 Record(s)",
].join("\n");

test("dashboard reference: picks the record for this trip's date", () => {
  assert.equal(findPhEtravelDashboardReference(dashboard, "ARRIVAL", "2026-12-09"), "F00HW6OEQCKD");
  assert.equal(findPhEtravelDashboardReference(dashboard, "ARRIVAL", "2026-12-06"), "F00XGFNKBGCJ");
});

test("dashboard reference: no record for another date or direction", () => {
  assert.equal(findPhEtravelDashboardReference(dashboard, "ARRIVAL", "2026-12-10"), null);
  assert.equal(findPhEtravelDashboardReference(dashboard, "DEPARTURE", "2026-12-09"), null);
});

test("dashboard reference: two records for the same date are ambiguous", () => {
  const doubled = `${dashboard}\nFOR IMMIGRATION CLEARANCE\nReference Number\nF00OTHER\nFlight Details\nARRIVAL VIA AIR\n12/09/2026\n`;
  assert.equal(findPhEtravelDashboardReference(doubled, "ARRIVAL", "2026-12-09"), null);
});
