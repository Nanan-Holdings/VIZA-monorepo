// @vitest-environment node
/**
 * Live regression for reading supporting documents with DeepSeek. Skipped
 * unless LIVE_AI=1 and DEEPSEEK_API_KEY are set. Run with:
 *   LIVE_AI=1 DEEPSEEK_API_KEY=... npx vitest run lib/form-assistant/document-extraction.live.test.ts
 * The documents are synthetic (test-document-samples.ts); nothing touches
 * Supabase, and nothing is saved: these are only proposals.
 */
import { describe, expect, it, vi } from "vitest";
import type { VisaFormFieldRow } from "@/types/visa-form-fields";

vi.mock("server-only", () => ({}));

import { canDocumentProposeField } from "./document-extraction-policy";
import { prepareDocument, proposeDocumentAnswers, type PreparedDocument } from "./document-reader";
import {
  bankStatementScanPdf,
  employmentCertificateScanPdf,
  flightTicketPdf,
  hotelBookingPng,
} from "./test-document-samples";

const LIVE = process.env.LIVE_AI === "1" && Boolean(process.env.DEEPSEEK_API_KEY);
const TIMEOUT = 60_000;

function field(fieldName: string, label: string, fieldType: VisaFormFieldRow["fieldType"] = "text"): VisaFormFieldRow {
  return {
    id: fieldName,
    visaType: "TEST",
    fieldName,
    label,
    fieldType,
    required: true,
    stepNumber: 1,
    stepName: "Details",
    displayOrder: 1,
    placeholder: null,
    validationRules: null,
    options: null,
    conditionalLogic: null,
  };
}

const ALL_FIELDS = [
  field("arrival_date", "Arrival date", "date"),
  field("departure_date", "Departure date", "date"),
  field("arrival_flight_number", "Arrival flight number"),
  field("departure_flight_number", "Departure flight number"),
  field("hotel_name", "Hotel name"),
  field("hotel_address", "Hotel address"),
  field("hotel_confirmation_number", "Hotel confirmation number"),
  field("account_holder_name", "Account holder name"),
  field("account_number_last_four", "Last four digits of the account number"),
  field("statement_date", "Statement date", "date"),
  field("account_balance", "Closing balance"),
  field("currency", "Currency"),
  field("employer_name", "Employer name"),
  field("job_title", "Job title"),
  field("employment_start_date", "Employment start date", "date"),
  field("monthly_income", "Monthly income"),
];

async function read(documentType: string, prepared: PreparedDocument) {
  if (prepared.kind === "unreadable") throw new Error(`unreadable: ${prepared.reason}`);
  const candidates = ALL_FIELDS.filter((item) => canDocumentProposeField(documentType, item.fieldName));
  const proposals = await proposeDocumentAnswers({
    document: prepared,
    documentType,
    destinationCountry: "united-kingdom",
    candidates,
    locale: "en",
    apiKey: process.env.DEEPSEEK_API_KEY ?? "",
  });
  return Object.fromEntries(proposals.map((proposal) => [proposal.fieldName, proposal.value]));
}

describe.runIf(LIVE)("document extraction live (DeepSeek)", () => {
  it("D1 reads a flight e-ticket PDF through its text layer", async () => {
    const prepared = await prepareDocument(await flightTicketPdf(), "application/pdf");
    expect(prepared.kind).toBe("text");
    const values = await read("flight_ticket", prepared);
    // SQ322 leaves Singapore on 20 Jan and lands in London on the 21st.
    expect(values.arrival_date).toBe("2027-01-21");
    expect(values.arrival_flight_number?.replace(/\s/g, "")).toBe("SQ322");
    expect(values.departure_flight_number?.replace(/\s/g, "")).toBe("SQ317");
    expect(values.departure_date).toBe("2027-02-03");
    // A booking never proposes bank or employment fields.
    expect(values.account_balance).toBeUndefined();
  }, TIMEOUT);

  it("D2 reads a hotel booking screenshot", async () => {
    const prepared = await prepareDocument(await hotelBookingPng(), "image/png");
    const values = await read("hotel_booking", prepared);
    expect(values.hotel_name).toMatch(/Testwell Kensington/i);
    expect(values.hotel_address).toMatch(/12 Example Gardens/i);
    expect(values.hotel_confirmation_number).toBe("4127-TEST-889");
    expect(values.arrival_date).toBeUndefined();
  }, TIMEOUT);

  it("D3 reads a scanned bank statement PDF by rendering its first page", async () => {
    const prepared = await prepareDocument(await bankStatementScanPdf(), "application/pdf");
    expect(prepared).toMatchObject({ kind: "image", renderedFromPdf: true });
    const values = await read("bank_statement", prepared);
    expect(values.account_holder_name).toMatch(/ALEX TESTER/i);
    expect(values.account_number_last_four).toBe("4821");
    expect(values.statement_date).toBe("2026-11-30");
    expect(values.account_balance?.replace(/[^\d.]/g, "")).toBe("38412.57");
  }, TIMEOUT);

  it("D4 reads a scanned Chinese employment certificate", async () => {
    const prepared = await prepareDocument(await employmentCertificateScanPdf(), "application/pdf");
    expect(prepared.kind).toBe("image");
    const values = await read("employment_certificate", prepared);
    expect(values.employer_name).toMatch(/示例科技/);
    expect(values.job_title).toMatch(/软件工程师/);
    expect(values.employment_start_date).toBe("2021-03-01");
    expect(values.monthly_income?.replace(/[^\d]/g, "")).toBe("28000");
  }, TIMEOUT);
});
