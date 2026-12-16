import { getCuratedCityLabel } from "@/lib/travel/locations";
import type { TravelLocale } from "@/lib/travel/travel-locale";

/**
 * Placeholder flights and hotels for when the travel service cannot be
 * reached at all. They follow the travel service's own leg and stay rules
 * (viza-be/travel-service/main.py: _build_flight_legs, _build_hotel_stays)
 * and its fallback shapes, so the planner can still be completed end to end.
 * Every option is marked as an estimate; the UI labels it as such and never
 * presents it as a live, bookable offer.
 */

interface PlanningInput {
  cities: string[];
  travelOrder: string[];
  cityDays: Record<string, unknown>;
  travelDays: number | null;
  travelers: number;
  originCity: string;
  returnCity: string;
  departureDate: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function readInput(payload: unknown): PlanningInput {
  const record = isRecord(payload) ? payload : {};
  const travelDays = Number(record.travel_days);
  const travelers = Number(record.travelers);
  return {
    cities: stringList(record.cities),
    travelOrder: stringList(record.travel_order),
    cityDays: isRecord(record.city_days) ? record.city_days : {},
    travelDays: Number.isFinite(travelDays) && travelDays > 0 ? Math.floor(travelDays) : null,
    travelers: Number.isFinite(travelers) && travelers >= 1 ? Math.floor(travelers) : 1,
    originCity: typeof record.origin_city === "string" ? record.origin_city.trim() : "",
    returnCity: typeof record.return_city === "string" ? record.return_city.trim() : "",
    departureDate: typeof record.departure_date === "string" ? record.departure_date : null,
  };
}

function normalizedCities(input: PlanningInput): string[] {
  const chosen = input.cities.map((city) => city.trim()).filter(Boolean);
  if (!input.travelOrder.length) return chosen;
  const ordered: string[] = [];
  for (const city of [...input.travelOrder.map((item) => item.trim()), ...chosen]) {
    if (city && !ordered.includes(city)) ordered.push(city);
  }
  return ordered;
}

function normalizedCityDays(input: PlanningInput, cities: string[]): Map<string, number> {
  const days = new Map<string, number>();
  if (cities.length && !Object.keys(input.cityDays).length && input.travelDays) {
    const total = Math.max(cities.length, input.travelDays);
    const base = Math.floor(total / cities.length);
    const extra = total % cities.length;
    cities.forEach((city, index) => days.set(city, base + (index < extra ? 1 : 0)));
    return days;
  }
  for (const city of cities) {
    const count = Number.parseInt(String(input.cityDays[city] ?? 1), 10);
    days.set(city, Number.isFinite(count) ? Math.max(1, count) : 1);
  }
  return days;
}

function parseIsoDate(value: string | null): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The trip's first day, or two months from today when none is given. */
function travelStartDate(value: string | null): Date {
  const parsed = parseIsoDate(value);
  if (parsed) return parsed;
  const today = new Date();
  const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 2, 1));
  const lastDay = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
  start.setUTCDate(Math.min(today.getUTCDate(), lastDay));
  return start;
}

function addDays(date: Date, days: number): string {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

function cityLabel(city: string, locale: TravelLocale): string {
  return getCuratedCityLabel(city, locale) ?? city;
}

export function buildPlaceholderFlightLegs(payload: unknown, locale: TravelLocale) {
  const input = readInput(payload);
  const cities = normalizedCities(input);
  if (!cities.length) return { legs: [] };

  const origin = input.originCity || cities[0];
  const returnTo = input.returnCity || origin;
  const route = [origin, ...cities, returnTo];
  const cityDays = normalizedCityDays(input, cities);
  const start = travelStartDate(input.departureDate);
  const isEnglish = locale === "en";
  const message = isEnglish
    ? "Live flight data is unavailable. These are sample estimates for planning only and cannot be booked."
    : "实时航班数据暂不可用，以下为供规划使用的示例估算，不可预订。";
  const airline = isEnglish ? "To be confirmed" : "待确认航司";

  const legs = [];
  for (let index = 0; index < route.length - 1; index += 1) {
    const from = route[index];
    const to = route[index + 1];
    if (from === to) continue;
    let departureDate: string;
    if (index === route.length - 2) {
      // City-day totals include the departure day, so a 4-day trip returns on day 4.
      const totalDays = input.travelDays ?? [...cityDays.values()].reduce((sum, days) => sum + days, 0);
      departureDate = addDays(start, Math.max(totalDays - 1, 0));
    } else {
      const offset = cities.slice(0, index).reduce((sum, city) => sum + (cityDays.get(city) ?? 1), 0);
      departureDate = addDays(start, offset);
    }
    const shared = {
      provider: "unavailable-estimate",
      estimated: true,
      provider_status: "unavailable",
      provider_reason: "travel_service_unreachable",
      provider_message: message,
      airline,
      currency: "USD",
      from: cityLabel(from, locale),
      to: cityLabel(to, locale),
      stops: 0,
      flight_number: null,
      departure_airport: cityLabel(from, locale),
      arrival_airport: cityLabel(to, locale),
      cabin_class: "ECONOMY",
    };
    legs.push({
      from,
      to,
      departure_date: departureDate,
      options: [
        { ...shared, price: "500.00", departure: `${departureDate}T08:00:00`, arrival: `${departureDate}T14:30:00`, duration: "6h 30m" },
        { ...shared, price: "200.00", departure: `${departureDate}T18:00:00`, arrival: `${departureDate}T23:50:00`, duration: "5h 50m" },
      ],
      provider_unavailable: true,
      estimated: true,
      provider_message: message,
    });
  }
  return { legs };
}

export function buildPlaceholderHotelStays(payload: unknown, locale: TravelLocale) {
  const input = readInput(payload);
  const cities = normalizedCities(input);
  const cityDays = normalizedCityDays(input, cities);
  const start = travelStartDate(input.departureDate);
  const isEnglish = locale === "en";
  const stays = [];
  let elapsed = 0;

  for (const [index, city] of cities.entries()) {
    const dayCount = cityDays.get(city) ?? 1;
    // The last day is the departure day, so it adds no hotel night.
    const nights = index === cities.length - 1 ? dayCount - 1 : dayCount;
    if (nights <= 0) {
      elapsed += dayCount;
      continue;
    }
    const name = cityLabel(city, locale);
    const hotels = isEnglish
      ? [[`${name} city-centre hotel`, `${name} city centre`], [`${name} comfort hotel`, `near ${name} station`]]
      : [[`${name}市中心酒店`, `${name}市中心区域`], [`${name}舒适酒店`, `${name}车站附近`]];
    stays.push({
      city,
      check_in: addDays(start, elapsed),
      check_out: addDays(start, elapsed + nights),
      nights,
      adults: input.travelers,
      options: hotels.map(([hotelName, address], hotelIndex) => ({
        provider: "api-default",
        estimated: true,
        city: name,
        name: hotelName,
        price_per_night: hotelIndex === 0 ? "120.00" : "60.00",
        currency: "USD",
        // A placeholder, not a real hotel: no rating or phone to show.
        rating: null,
        adults: input.travelers,
        address,
        contact_phone: null,
        check_in_time: "15:00",
        check_out_time: "11:00",
      })),
    });
    elapsed += dayCount;
  }
  return { stays };
}
