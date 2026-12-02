import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getClientSessionWithFallbackMock = vi.hoisted(() => vi.fn());
const consumeRateLimitMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/client-session", () => ({
  getClientSessionWithFallback: getClientSessionWithFallbackMock,
}));
vi.mock("@/lib/form-assistant/rate-limit", () => ({
  consumeFormAssistantRateLimit: consumeRateLimitMock,
}));

import { POST } from "./route";

const fetchMock = vi.fn();

function post(body: unknown) {
  return POST(new Request("http://localhost/api/address-lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

function geocodeResponse(components: Array<{ long_name: string; short_name: string; types: string[] }>, status = "OK") {
  return new Response(JSON.stringify({
    status,
    results: status === "OK" ? [{ address_components: components }] : [],
  }), { status: 200 });
}

function geocodeUrl(): URL {
  return new URL(String(fetchMock.mock.calls[0]?.[0]));
}

describe("POST /api/address-lookup", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("GOOGLE_MAPS_API_KEY", "test-maps-key");
    getClientSessionWithFallbackMock.mockResolvedValue({ userId: "user-1", email: "a@example.test" });
    consumeRateLimitMock.mockReturnValue(true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("requires a signed-in applicant", async () => {
    getClientSessionWithFallbackMock.mockResolvedValue(null);
    const response = await post({ country: "US", query: "1 Market St" });
    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rate-limits per user", async () => {
    consumeRateLimitMock.mockReturnValue(false);
    const response = await post({ country: "US", query: "1 Market St" });
    expect(response.status).toBe(429);
    expect(consumeRateLimitMock).toHaveBeenCalledWith("address-lookup:user-1", expect.any(Object));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [{ country: "DE", query: "Hotel Adlon" }],
    [{ country: "US", query: "x".repeat(201) }],
    [{ country: "US", postcode: "ABC" }],
    [{ country: "FR", query: "" }],
  ])("rejects invalid input %j", async (body) => {
    const response = await post(body);
    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns the US state short code, city and ZIP from the address", async () => {
    fetchMock.mockResolvedValue(geocodeResponse([
      { long_name: "San Francisco", short_name: "SF", types: ["locality", "political"] },
      { long_name: "California", short_name: "CA", types: ["administrative_area_level_1", "political"] },
      { long_name: "94105", short_name: "94105", types: ["postal_code"] },
    ]));

    const response = await post({ country: "US", query: "1 Market St" });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      ok: true, city: "San Francisco", state: "CA", postcode: "94105",
    });
    const url = geocodeUrl();
    expect(url.searchParams.get("address")).toBe("1 Market St");
    expect(url.searchParams.get("components")).toBe("country:US");
    expect(url.searchParams.get("key")).toBe("test-maps-key");
  });

  it("looks up a UK postcode alone and reads postal_town as the city", async () => {
    fetchMock.mockResolvedValue(geocodeResponse([
      { long_name: "SW1A 1AA", short_name: "SW1A 1AA", types: ["postal_code"] },
      { long_name: "London", short_name: "London", types: ["postal_town"] },
      { long_name: "England", short_name: "England", types: ["administrative_area_level_1", "political"] },
    ]));

    const response = await post({ country: "GB", postcode: "sw1a 1aa" });
    await expect(response.json()).resolves.toEqual({
      ok: true, city: "London", state: "England", postcode: "SW1A 1AA",
    });
    const url = geocodeUrl();
    expect(url.searchParams.get("address")).toBeNull();
    expect(url.searchParams.get("components")).toBe("country:GB|postal_code:SW1A 1AA");
  });

  it("combines a France hotel name and postcode into one query", async () => {
    fetchMock.mockResolvedValue(geocodeResponse([
      { long_name: "Paris", short_name: "Paris", types: ["locality", "political"] },
      { long_name: "75001", short_name: "75001", types: ["postal_code"] },
    ]));

    await post({ country: "FR", query: "Hôtel du Louvre", postcode: "75001" });
    const url = geocodeUrl();
    expect(url.searchParams.get("address")).toBe("Hôtel du Louvre, 75001");
    expect(url.searchParams.get("components")).toBe("country:FR");
  });

  it("returns 404 when the geocoder finds nothing", async () => {
    fetchMock.mockResolvedValue(geocodeResponse([], "ZERO_RESULTS"));
    const response = await post({ country: "FR", query: "Nowhere hotel" });
    expect(response.status).toBe(404);
  });

  it("returns 502 without leaking the address when the geocoder fails", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
    fetchMock.mockRejectedValue(new Error("network down"));
    const response = await post({ country: "US", query: "1 Secret Lane" });
    expect(response.status).toBe(502);
    expect(JSON.stringify(await response.json())).not.toContain("Secret");
    expect(consoleError).not.toHaveBeenCalled();
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it("returns 503 when no Maps key is configured", async () => {
    vi.stubEnv("GOOGLE_MAPS_API_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_GOOGLE_MAPS_API_KEY", "");
    const response = await post({ country: "US", query: "1 Market St" });
    expect(response.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
