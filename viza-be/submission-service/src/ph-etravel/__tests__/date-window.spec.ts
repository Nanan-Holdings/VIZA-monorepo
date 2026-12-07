import assert from "node:assert/strict";
import test from "node:test";

import { isWithinPhEtravelRepairGrace, PH_ETRAVEL_REPAIR_GRACE_DAYS } from "../date-window";

test("repair grace starts the day after arrival and lasts PH_ETRAVEL_REPAIR_GRACE_DAYS", () => {
  assert.equal(PH_ETRAVEL_REPAIR_GRACE_DAYS, 30);
  assert.equal(isWithinPhEtravelRepairGrace("2026-12-06", new Date("2026-12-06T12:00:00Z")), false);
  assert.equal(isWithinPhEtravelRepairGrace("2026-12-06", new Date("2026-12-07T12:00:00Z")), true);
  assert.equal(isWithinPhEtravelRepairGrace("2026-12-06", new Date("2027-01-05T12:00:00Z")), true);
  assert.equal(isWithinPhEtravelRepairGrace("2026-12-06", new Date("2027-01-06T12:00:00Z")), false);
  assert.equal(isWithinPhEtravelRepairGrace("not-a-date", new Date("2026-12-07T12:00:00Z")), false);
});
