import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { inspectSgacHandoffSnapshot } from "../handoff";
import {
  prepareSgacApplicantHandoff,
  SGAC_HANDOFF_FILL_BUDGET_SECONDS,
  SGAC_HANDOFF_SESSION_TIMEOUT_SECONDS,
  SGAC_HANDOFF_TTL_SECONDS,
} from "../runner";

const ICA_URL = "https://eservices.ica.gov.sg/sgarrivalcard/fvipa";
const capturedAt = "2026-12-05T04:00:00.000Z";

// Shortened from the live Review page captured 2026-12-05 with TEST data.
const LIVE_REVIEW_TEXT =
  "Foreign Visitors / In-Principle Approval (IPA) Holders Submission Traveller Details Visit Details 3 Review " +
  "Please review your details carefully. To make changes, click \"Edit\" at the top or bottom of the page. " +
  "When everything is correct, click \"Submit\" to proceed. TEST VIZA Edit Passport Number TEST0001 " +
  "I have read and agreed to the declaration. Submit";

// Not yet seen live on the redesigned form: wording follows ICA's previous confirmation page.
const CONFIRMATION_TEXT =
  "SG Arrival Card Submission Successful. Your SG Arrival Card has been submitted. " +
  "Disembarkation/Embarkation (DE) Number: DE1234567890 A copy has been sent to your email.";

describe("SGAC applicant handoff inspector", () => {
  test("the live Review page the runner hands over is never evidence of submit", () => {
    assert.deepEqual(inspectSgacHandoffSnapshot({ url: ICA_URL, text: LIVE_REVIEW_TEXT, capturedAt }), {
      outcome: "pending",
      note: "official_review_page",
    });
  });

  test("ICA's confirmation with a DE number settles the handoff as final", () => {
    const result = inspectSgacHandoffSnapshot({ url: ICA_URL, text: CONFIRMATION_TEXT, capturedAt });
    assert.equal(result.outcome, "submitted");
    if (result.outcome !== "submitted") return;
    assert.equal(result.final, true);
    assert.equal(result.receipt.reference, "DE1234567890");
    assert.equal(result.receipt.source, "official_portal_after_applicant_submit");
    assert.equal(result.receipt.portalUrl, ICA_URL);
  });

  test("security verification, a non-ICA host, or a confirmation without a number stay pending", () => {
    const verification = `${CONFIRMATION_TEXT} Security Verification Enter text here`;
    assert.equal(inspectSgacHandoffSnapshot({ url: ICA_URL, text: verification, capturedAt }).outcome, "pending");
    assert.deepEqual(
      inspectSgacHandoffSnapshot({ url: "https://ica.example.com/fvipa", text: CONFIRMATION_TEXT, capturedAt }),
      { outcome: "pending", note: "not_official_portal" },
    );
    assert.deepEqual(inspectSgacHandoffSnapshot({ url: "not a url", text: CONFIRMATION_TEXT, capturedAt }), {
      outcome: "pending",
      note: "invalid_url",
    });
    assert.deepEqual(
      inspectSgacHandoffSnapshot({ url: ICA_URL, text: "Submission Successful. Thank you.", capturedAt }),
      { outcome: "pending", note: "confirmation_without_reference" },
    );
  });

  test("the inspector only reads the page", () => {
    const source = readFileSync(path.join(__dirname, "..", "handoff.ts"), "utf8");
    assert.doesNotMatch(source, /\.(click|fill|type|press|check|goto|close|evaluate)\(/);
  });
});

describe("SGAC applicant handoff preparation", () => {
  const sessionId = "bb-session-1";
  const createdAtMs = Date.parse("2026-12-05T04:00:00.000Z");

  test("the applicant gets exactly 15 minutes and the session is sized for it", () => {
    assert.equal(SGAC_HANDOFF_TTL_SECONDS, 15 * 60);
    assert.equal(SGAC_HANDOFF_SESSION_TIMEOUT_SECONDS, 35 * 60);
  });

  test("a fresh session becomes a handoff stopped at ICA's Review", async () => {
    const { handoff, note } = await prepareSgacApplicantHandoff({
      sessionId,
      createdAtMs,
      nowMs: createdAtMs + 2 * 60_000,
      getLiveViewUrl: async () => "https://live.example/view",
    });
    assert.ok(handoff);
    assert.equal(handoff.sessionId, sessionId);
    assert.equal(handoff.readyAt, "official_final_review");
    assert.equal(handoff.expiresAt, new Date(createdAtMs + 17 * 60_000).toISOString(), "15 minutes from Review");
    assert.doesNotMatch(note, /live\.example/, "the live-view link never goes into logs");
  });

  test("a fill that used its whole budget still leaves the full 15 minutes", async () => {
    const { handoff } = await prepareSgacApplicantHandoff({
      sessionId,
      createdAtMs,
      nowMs: createdAtMs + SGAC_HANDOFF_FILL_BUDGET_SECONDS * 1_000,
      getLiveViewUrl: async () => "https://live.example/view",
    });
    assert.ok(handoff);
    assert.equal(Date.parse(handoff.expiresAt) - (createdAtMs + SGAC_HANDOFF_FILL_BUDGET_SECONDS * 1_000), 15 * 60_000);
  });

  test("no handoff when less than 15 minutes are left or the live view fails", async () => {
    const late = await prepareSgacApplicantHandoff({
      sessionId,
      createdAtMs,
      nowMs: createdAtMs + (SGAC_HANDOFF_FILL_BUDGET_SECONDS + 1) * 1_000,
      getLiveViewUrl: async () => "https://live.example/view",
    });
    assert.deepEqual(late, { handoff: null, note: "sgac_applicant_handoff_window_too_short" });
    const failed = await prepareSgacApplicantHandoff({
      sessionId,
      createdAtMs,
      nowMs: createdAtMs,
      getLiveViewUrl: async () => {
        throw new Error("https://secret.example leaked?");
      },
    });
    assert.deepEqual(failed, { handoff: null, note: "sgac_applicant_handoff_live_view_failed" });
  });

  test("handoff sessions never let Browserbase solve ICA's verification", () => {
    const source = readFileSync(path.join(__dirname, "..", "runner.ts"), "utf8");
    const launcher = /async function launchForApplicantHandoff[\s\S]*?\n}\n/.exec(source)?.[0] ?? "";
    assert.match(launcher, /keepAlive: true/);
    assert.match(launcher, /solveCaptchas: false/);
  });
});
