/**
 * End-to-end sweep of the curated travel cities against a running portal.
 *
 *   npm run test:travel-sweep                        # every city, Chinese
 *   npm run test:travel-sweep -- --locale en         # English
 *   npm run test:travel-sweep -- --mode pairs        # two cities per country
 *   npm run test:travel-sweep -- --mode trios        # three cities per country
 *   npm run test:travel-sweep -- --mode cross        # cross-country trips
 *   npm run test:travel-sweep -- --limit 10 --base http://localhost:3000
 *
 * For each trip it asks the portal for the itinerary, flights, hotels and the
 * Word export, then geocodes every city. It needs the portal and travel-service
 * running (scripts/start-viza-dev.ps1 -AiCheck). With the Google fallback off
 * (TRAVEL_GOOGLE_FALLBACK_ENABLED=false, which -AiCheck sets) nothing is written
 * to the database. Exit code 1 when any trip has a problem.
 */
import { writeFileSync } from "node:fs";
import { CURATED_CITIES_BY_COUNTRY, type CuratedCity } from "../lib/travel/locations";

type Locale = "zh" | "en";
type Mode = "single" | "pairs" | "trios" | "cross";
type City = { country: string; en: string; zh: string };
type Trip = { id: string; cities: City[]; days: number[] };
type ItineraryDay = { day: number; city: string; activities?: string[] };

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const base = argument("base") ?? "http://localhost:3105";
const locale: Locale = argument("locale") === "en" ? "en" : "zh";
const mode = (argument("mode") ?? "single") as Mode;
const limit = Number(argument("limit")) || Infinity;
const outPath = argument("out");
const concurrency = Number(argument("concurrency")) || 4;

const toCity = (country: string, city: CuratedCity): City => ({ country, en: city.en, zh: city.zh ?? city.en });
const byCountry = Object.entries(CURATED_CITIES_BY_COUNTRY).map(([country, cities]) =>
  cities.map((city) => toCity(country, city))
);
const findCity = (en: string): City => {
  const city = byCountry.flat().find((item) => item.en === en);
  if (!city) throw new Error(`Unknown curated city ${en}`);
  return city;
};

const CROSS_COUNTRY: string[][] = [
  ["Paris", "Rome"],
  ["London", "Paris"],
  ["Tokyo", "Seoul"],
  ["Bangkok", "Singapore"],
  ["Barcelona", "Lisbon"],
  ["Vienna", "Zurich"],
  ["Dubai", "Istanbul"],
  ["New York", "Toronto"],
];

function trips(): Trip[] {
  const name = (cities: City[]) => cities.map((city) => city.en).join("+");
  if (mode === "pairs") {
    return byCountry.filter((cities) => cities.length >= 2).map((cities) => ({ id: name(cities.slice(0, 2)), cities: cities.slice(0, 2), days: [3, 2] }));
  }
  if (mode === "trios") {
    return byCountry.filter((cities) => cities.length >= 3).map((cities) => ({ id: name(cities.slice(0, 3)), cities: cities.slice(0, 3), days: [3, 2, 2] }));
  }
  if (mode === "cross") {
    return CROSS_COUNTRY.map((names) => names.map(findCity)).map((cities) => ({ id: name(cities), cities, days: [3, 2] }));
  }
  return byCountry.flat().map((city) => ({ id: city.en, cities: [city], days: [3] }));
}

async function post(path: string, payload: unknown, timeoutMs = 180_000) {
  const started = Date.now();
  try {
    const response = await fetch(base + path, {
      method: "POST",
      headers: { "content-type": "application/json", "accept-language": locale === "zh" ? "zh-CN" : "en-US" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const type = response.headers.get("content-type") ?? "";
    const data: Record<string, unknown> = type.includes("json")
      ? await response.json()
      : { bytes: (await response.arrayBuffer()).byteLength };
    return { status: response.status, ms: Date.now() - started, data };
  } catch (error) {
    return { status: -1, ms: Date.now() - started, data: { error: String(error) } as Record<string, unknown> };
  }
}

const normalize = (value: unknown) => String(value ?? "").toLowerCase().replace(/[^a-z0-9一-鿿]/gu, "");
const sameCity = (value: unknown, city: City) =>
  [city.en, city.zh].some((name) => {
    const [a, b] = [normalize(value), normalize(name)];
    return a === b || a.includes(b) || b.includes(a);
  });

async function sweep(trip: Trip) {
  const label = (city: City) => (locale === "zh" ? city.zh : city.en);
  const names = trip.cities.map(label);
  const home = trip.cities.some((city) => city.en === "Singapore")
    ? { country: "Malaysia", city: locale === "zh" ? "吉隆坡" : "Kuala Lumpur" }
    : { country: "Singapore", city: locale === "zh" ? "新加坡" : "Singapore" };
  const totalDays = trip.days.reduce((sum, days) => sum + days, 0);
  const countries = [...new Set(trip.cities.map((city) => city.country))];
  const plan = {
    country: countries[0],
    countries,
    cities: names,
    city_days: Object.fromEntries(names.map((name, index) => [name, trip.days[index]])),
    departure_date: "2027-03-01",
    date_flexibility: "fixed",
    travel_days: totalDays,
    travelers: 1,
    budget: 8000 * trip.cities.length,
    travel_order: names,
    origin_country: home.country,
    origin_city: home.city,
    return_country: home.country,
    return_city: home.city,
    locale,
  };
  const issues: string[] = [];
  const extras = { selected_flights: [], selected_hotels: [], final_note: "", attached_files: [] };
  const [itinerary, flights, hotels] = await Promise.all([
    post("/api/travel/itinerary", { ...plan, ...extras }),
    post("/api/travel/flights", plan, 60_000),
    post("/api/travel/hotels", plan, 60_000),
  ]);

  const days = (Array.isArray(itinerary.data.itinerary) ? itinerary.data.itinerary : []) as ItineraryDay[];
  if (itinerary.status !== 200 || !itinerary.data.success) {
    issues.push(`itinerary ${itinerary.status}: ${JSON.stringify(itinerary.data.error ?? itinerary.data).slice(0, 160)}`);
  } else {
    if (days.length !== totalDays) issues.push(`itinerary has ${days.length} days, expected ${totalDays}`);
    const plannedCity = (index: number) => {
      let remaining = index;
      for (let cityIndex = 0; cityIndex < trip.cities.length; cityIndex += 1) {
        if (remaining < trip.days[cityIndex]) return trip.cities[cityIndex];
        remaining -= trip.days[cityIndex];
      }
      return trip.cities.at(-1) as City;
    };
    const wrong = days.flatMap((item, index) => (sameCity(item.city, plannedCity(index)) ? [] : [`day ${index + 1}=${item.city}`]));
    if (wrong.length) issues.push(`days in the wrong city: ${wrong.join(", ")}`);
    const thin = days.filter((item) => (item.activities ?? []).filter(Boolean).length < 2).length;
    if (thin) issues.push(`${thin} day(s) with fewer than 2 activities`);
  }

  const legs = (flights.data.legs ?? []) as Array<{ options?: unknown[] }>;
  if (flights.status !== 200) issues.push(`flights ${flights.status}`);
  else if (legs.length !== names.length + 1) issues.push(`flights returned ${legs.length} legs, expected ${names.length + 1}`);
  else if (legs.some((leg) => !leg.options?.length)) issues.push("a flight leg has no options");

  // A stay lasts the city's days, except the last city, left on the final day.
  const stays = (hotels.data.stays ?? []) as Array<{ nights?: number; options?: unknown[] }>;
  const expectedNights = trip.days.map((days, index) => (index === trip.days.length - 1 ? days - 1 : days)).join("+");
  if (hotels.status !== 200) issues.push(`hotels ${hotels.status}`);
  else if (stays.length !== names.length || stays.some((stay) => !stay.options?.length)) issues.push(`hotels returned ${stays.length} stays`);
  else if (stays.map((stay) => stay.nights).join("+") !== expectedNights) {
    issues.push(`hotel nights ${stays.map((stay) => stay.nights).join("+")}, expected ${expectedNights}`);
  }

  let wordMs: number | null = null;
  if (days.length) {
    const word = await post("/api/travel/download-word", { ...plan, ...extras, itinerary: days, export_language: locale }, 120_000);
    wordMs = word.ms;
    if (word.status !== 200 || Number(word.data.bytes ?? 0) < 5_000) issues.push(`word export ${word.status} ${JSON.stringify(word.data).slice(0, 120)}`);
  }
  const diagnostics = (itinerary.data.diagnostics ?? {}) as { finalSource?: string };
  return { id: trip.id, issues, source: diagnostics.finalSource ?? null, itineraryMs: itinerary.ms, wordMs };
}

async function main() {
  const list = trips().slice(0, limit);
  console.log(`Sweeping ${list.length} trip(s), mode ${mode}, locale ${locale}, against ${base}`);
  const results: Array<Awaited<ReturnType<typeof sweep>>> = [];
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const trip = list[next++];
      const result = await sweep(trip);
      results.push(result);
      console.log(`${results.length}/${list.length} ${result.id} ${result.issues.length ? `FAIL ${result.issues.join("; ")}` : "ok"} (${result.source}, ${result.itineraryMs}ms)`);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));

  const cities = [...new Map(list.flatMap((trip) => trip.cities).map((city) => [city.en, city])).values()];
  const geocodeMisses: string[] = [];
  for (let index = 0; index < cities.length; index += 40) {
    const batch = cities.slice(index, index + 40);
    const response = await post("/api/travel/geocode", { locale, items: batch.map((city) => ({ key: city.en, query: `${city.en}, ${city.country}` })) }, 120_000);
    const found = new Map(((response.data.results ?? []) as Array<{ key: string; latitude?: number }>).map((item) => [item.key, item]));
    for (const city of batch) {
      if (response.status !== 200 || typeof found.get(city.en)?.latitude !== "number") geocodeMisses.push(city.en);
    }
  }

  if (outPath) writeFileSync(outPath, JSON.stringify({ mode, locale, results, geocodeMisses }, null, 2));
  const failed = results.filter((result) => result.issues.length);
  const times = results.map((result) => result.itineraryMs).sort((a, b) => a - b);
  const sources = results.reduce<Record<string, number>>((acc, result) => ({ ...acc, [String(result.source)]: (acc[String(result.source)] ?? 0) + 1 }), {});
  console.log(`\nDONE ${results.length} trip(s), ${failed.length} with problems, ${geocodeMisses.length} geocode misses`);
  for (const result of failed) console.log(` - ${result.id}: ${result.issues.join("; ")}`);
  if (geocodeMisses.length) console.log(` geocode misses: ${geocodeMisses.join(", ")}`);
  console.log(`itinerary ms p50 ${times[Math.floor(times.length / 2)]} p90 ${times[Math.floor(times.length * 0.9)]} max ${times.at(-1)}`);
  console.log(`sources ${JSON.stringify(sources)}`);
  process.exitCode = failed.length || geocodeMisses.length ? 1 : 0;
}

void main();
