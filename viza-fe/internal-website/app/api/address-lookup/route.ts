import { NextResponse } from "next/server";
import {
  ADDRESS_LOOKUP_COUNTRIES,
  ADDRESS_LOOKUP_QUERY_MAX_LENGTH,
  normalizeLookupPostcode,
  parseAddressComponents,
  type AddressLookupCountry,
  type GoogleAddressComponent,
} from "@/lib/address-lookup";
import { getClientSessionWithFallback } from "@/lib/client-session";
import { consumeFormAssistantRateLimit } from "@/lib/form-assistant/rate-limit";

export const dynamic = "force-dynamic";

const GOOGLE_GEOCODE_ENDPOINT = "https://maps.googleapis.com/maps/api/geocode/json";
const RATE_LIMIT = { limit: 20, windowMs: 60_000 };
const NO_STORE = { "Cache-Control": "private, no-store" };

type GoogleGeocodeResponse = {
  status?: string;
  results?: Array<{ address_components?: GoogleAddressComponent[] }>;
};

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

function isLookupCountry(value: unknown): value is AddressLookupCountry {
  return typeof value === "string" && (ADDRESS_LOOKUP_COUNTRIES as readonly string[]).includes(value);
}

/**
 * Geocode an accommodation address (or a hotel name, or a postcode) inside one
 * country and return its city, state and postcode. The address is never
 * logged or stored.
 */
export async function POST(request: Request) {
  const session = await getClientSessionWithFallback();
  if (!session) return json({ error: "Not authenticated" }, 401);
  if (!consumeFormAssistantRateLimit(`address-lookup:${session.userId}`, RATE_LIMIT)) {
    return json({ error: "Too many requests." }, 429);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON request body." }, 400);
  }
  const payload = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const country = payload.country;
  if (!isLookupCountry(country)) return json({ error: "Unsupported country." }, 400);

  const query = typeof payload.query === "string" ? payload.query.trim().replace(/\s+/g, " ") : "";
  if (query.length > ADDRESS_LOOKUP_QUERY_MAX_LENGTH) return json({ error: "Address is too long." }, 400);
  const rawPostcode = typeof payload.postcode === "string" ? payload.postcode.trim() : "";
  const postcode = rawPostcode ? normalizeLookupPostcode(country, rawPostcode) : "";
  if (postcode === null) return json({ error: "Invalid postcode." }, 400);
  if (query.length < 3 && !postcode) return json({ error: "Enter an address, hotel name or postcode." }, 400);

  const apiKey = process.env.GOOGLE_MAPS_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "";
  if (!apiKey) return json({ error: "Address lookup is not configured." }, 503);

  const components = [`country:${country}`];
  if (postcode && !query) components.push(`postal_code:${postcode}`);
  const params = new URLSearchParams({
    components: components.join("|"),
    key: apiKey,
    language: "en",
    region: country === "GB" ? "uk" : country.toLowerCase(),
  });
  if (query) params.set("address", postcode ? `${query}, ${postcode}` : query);

  let geocode: GoogleGeocodeResponse;
  try {
    const response = await fetch(`${GOOGLE_GEOCODE_ENDPOINT}?${params.toString()}`, { cache: "no-store" });
    if (!response.ok) return json({ error: "Address lookup is temporarily unavailable." }, 502);
    geocode = (await response.json()) as GoogleGeocodeResponse;
  } catch {
    return json({ error: "Address lookup is temporarily unavailable." }, 502);
  }

  if (geocode.status === "ZERO_RESULTS") return json({ error: "Address not found." }, 404);
  const first = geocode.results?.[0];
  if (geocode.status !== "OK" || !first?.address_components) {
    return json({ error: "Address lookup is temporarily unavailable." }, 502);
  }

  const result = parseAddressComponents(country, first.address_components);
  if (!result.city && !result.state && !result.postcode) return json({ error: "Address not found." }, 404);
  return json({ ok: true, ...result });
}
