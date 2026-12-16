import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import {
  PASSPORT_SCAN_SERVICE_KEY_HEADER,
  createPassportScanServiceKeyCheck,
  passportScanKeyRequired,
} from "./passport-scan-service-key.js";

const KEY = "test-service-key-0123456789";

function appWith(env: Record<string, string | undefined>) {
  const app = express();
  app.use("/scan", createPassportScanServiceKeyCheck(env), (_req, res) => {
    res.json({ ok: true });
  });
  return app;
}

describe("passport scan service key", () => {
  it("lets a matching key through", async () => {
    const res = await request(appWith({ PASSPORT_SCAN_SERVICE_KEY: KEY, PASSPORT_SCAN_REQUIRE_KEY: "true" }))
      .post("/scan")
      .set(PASSPORT_SCAN_SERVICE_KEY_HEADER, KEY);
    expect(res.status).toBe(200);
  });

  it("refuses a wrong key even before the key is required", async () => {
    const res = await request(appWith({ PASSPORT_SCAN_SERVICE_KEY: KEY }))
      .post("/scan")
      .set(PASSPORT_SCAN_SERVICE_KEY_HEADER, "wrong");
    expect(res.status).toBe(401);
  });

  it("refuses any key when none is configured", async () => {
    const res = await request(appWith({}))
      .post("/scan")
      .set(PASSPORT_SCAN_SERVICE_KEY_HEADER, KEY);
    expect(res.status).toBe(401);
  });

  it("allows a missing key until PASSPORT_SCAN_REQUIRE_KEY is true", async () => {
    const res = await request(appWith({ PASSPORT_SCAN_SERVICE_KEY: KEY })).post("/scan");
    expect(res.status).toBe(200);
  });

  it("refuses a missing key once required", async () => {
    const res = await request(appWith({ PASSPORT_SCAN_SERVICE_KEY: KEY, PASSPORT_SCAN_REQUIRE_KEY: "TRUE" })).post("/scan");
    expect(res.status).toBe(401);
  });

  it("reads the switch strictly", () => {
    expect(passportScanKeyRequired({})).toBe(false);
    expect(passportScanKeyRequired({ PASSPORT_SCAN_REQUIRE_KEY: "1" })).toBe(false);
    expect(passportScanKeyRequired({ PASSPORT_SCAN_REQUIRE_KEY: " true " })).toBe(true);
  });
});
