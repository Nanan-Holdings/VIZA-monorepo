import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";

const provider = vi.hoisted(() => ({
  create: vi.fn<[], Promise<{ output_text: string }>>(),
}));

vi.mock("../utils/openai-client.js", () => ({
  createOpenAiClient: () => ({ responses: { create: provider.create } }),
  getTextModel: () => null,
  jsonSchemaInstruction: () => "",
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  provider.create.mockReset();
});

describe("passport scan logging", () => {
  it("never writes the passport number to the logs", async () => {
    vi.resetModules();
    vi.stubEnv("OPENAI_API_KEY", "local-test-key");
    provider.create.mockResolvedValue({
      output_text: JSON.stringify({
        surname: "ERIKSSON",
        givenNames: "ANNA MARIA",
        dob: "1974-08-12",
        expiryDate: "2032-04-15",
        passportNumber: "L898902C3",
        confidence: "high",
        warnings: [],
      }),
    });
    const lines: string[] = [];
    for (const method of ["debug", "info", "warn", "error", "log"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(" "));
      });
    }

    const { passportScanRouter } = await import("./passport-scan.routes.js");
    const app = express().use(express.json()).use("/api/passport-scan", passportScanRouter);
    const res = await request(app)
      .post("/api/passport-scan/extract")
      .send({ imageBase64: "ZmFrZQ==", mediaType: "image/jpeg" });

    expect(res.status).toBe(200);
    expect(res.body.extracted.passportNumber).toBe("L898902C3");
    const logged = lines.join("\n");
    expect(logged).toContain("passport_extracted");
    expect(logged).toMatch(/"hasPassportNumber": ?true/);
    expect(logged).not.toContain("L898902C3");
  });
});
