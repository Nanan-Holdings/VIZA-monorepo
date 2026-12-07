import assert from "node:assert/strict";
import test from "node:test";

import { phEtravelSubmittedArrivalMatches } from "../form-filler";

const card = (date: string) =>
  `Flight Information\nName of Airline\nSingapore Airlines\nFlight Number\nSQ910\nDate of Arrival\n${date}\n`;

test("submitted card arrival date is read in the formats eTravel shows", () => {
  assert.equal(phEtravelSubmittedArrivalMatches(card("December 06, 2026"), "2026-12-06"), true);
  assert.equal(phEtravelSubmittedArrivalMatches(card("Dec 6, 2026"), "2026-12-06"), true);
  assert.equal(phEtravelSubmittedArrivalMatches(card("12/06/2026"), "2026-12-06"), true);
  assert.equal(phEtravelSubmittedArrivalMatches(card("2026-12-06"), "2026-12-06"), true);
});

test("a card for another arrival date on the same flight is another trip", () => {
  assert.equal(phEtravelSubmittedArrivalMatches(card("December 06, 2026"), "2026-12-09"), false);
});

test("an unreadable arrival date does not decide the match", () => {
  assert.equal(phEtravelSubmittedArrivalMatches("Flight Number\nSQ910\n", "2026-12-09"), null);
  assert.equal(phEtravelSubmittedArrivalMatches(card("N/A"), "2026-12-09"), null);
});
