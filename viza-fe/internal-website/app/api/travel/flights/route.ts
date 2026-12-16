import { forwardJsonToTravelBackend } from "@/lib/travel/backend";
import { buildPlaceholderFlightLegs } from "@/lib/travel/placeholder-options";
import { resolveRequestLocale } from "@/lib/travel/travel-locale";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

/**
 * Placeholder options when the travel service is unreachable or failing, so
 * the planner can still be completed. They are marked as estimates.
 */
function placeholderResponse(payload: unknown, locale: "zh" | "en") {
  return Response.json(buildPlaceholderFlightLegs(payload, locale), {
    status: 200,
    headers: { "X-Travel-Placeholder": "1" },
  });
}

export async function POST(request: Request) {
  let locale = resolveRequestLocale(request, undefined);
  let payload: unknown;
  let payloadRead = false;
  try {
    payload = await request.json();
    payloadRead = true;
    locale = resolveRequestLocale(
      request,
      isRecord(payload) ? payload.locale : undefined
    );
    const candidatePaths = [
      "/flight-options",
      "/flights",
      "/api/flight-options",
      "/api/flights",
    ];

    for (const path of candidatePaths) {
      const response = await forwardJsonToTravelBackend(path, payload);
      const text = await response.text();

      if (response.ok) {
        try {
          return Response.json(JSON.parse(text), { status: 200 });
        } catch {
          return Response.json({ legs: [] }, { status: 200 });
        }
      }

      // The travel service is down or failing: keep the planner usable.
      if (response.status >= 500) return placeholderResponse(payload, locale);
      if (response.status !== 404) {
        return Response.json(
          {
            error:
              locale === "en"
                ? "Flight options are temporarily unavailable. Please try again shortly."
                : "暂时无法加载航班候选，请稍后再试。",
            debug: { path, status: response.status, detail: text || undefined },
          },
          { status: response.status }
        );
      }
    }

    return placeholderResponse(payload, locale);
  } catch (error) {
    // Unreachable or timed out: placeholders, unless the request itself was unreadable.
    if (payloadRead) return placeholderResponse(payload, locale);
    return Response.json(
      {
        error:
          locale === "en"
            ? "Flight options are temporarily unavailable. Please try again shortly."
            : "暂时无法加载航班候选，请稍后再试。",
        debug: error instanceof Error ? error.message : undefined,
      },
      { status: 500 }
    );
  }
}
