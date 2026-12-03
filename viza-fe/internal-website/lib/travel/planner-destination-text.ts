/**
 * Pure text helpers the travel coordinator uses to recover destination facts
 * from the user's own message. Kept outside the route so the exact templates
 * emitted by the planner form (see `createTravelFormMessage`) stay in sync
 * with the server-side parser and can be regression-tested.
 */

export interface PlannerDestinationSelection {
  countries: string[];
  cities: string[];
  evidence: string;
}

export function splitPlannerDestinationValues(value: string): string[] {
  return value
    .replace(/[。.!！？?]+$/u, "")
    .split(/\s*(?:、|,|，|和|\band\b)\s*/iu)
    .map((item) => item.trim())
    .filter(Boolean);
}

const UPDATED_DESTINATIONS_PATTERN =
  /^(?:我更新了目的地|destinations? updated|I updated the destinations?)[：:]\s*(?:城市|cities?)\s*(.+?)\s*[；;]\s*(?:国家|countries?)\s*(.+?)(?:[。.!！？?])?$/iu;
const SELECTED_COUNTRIES_PATTERN =
  /^(?:我选择了国家|我选了国家|已选择国家|(?:I\s+)?selected\s+(?:these\s+|the\s+following\s+)?countries?)[：:]\s*(.+?)(?:[。.!！？?])?$/iu;
const SELECTED_CITIES_PATTERN =
  /^(?:我选择了城市|我选了城市|已选择城市|(?:I\s+)?selected\s+(?:these\s+|the\s+following\s+)?cities?)[：:]\s*(.+?)(?:[。.!！？?])?$/iu;

/**
 * Parses the exact sentence the planner form sends for a country/city
 * selection, in either interface language.
 */
export function parsePlannerDestinationSelection(
  text: string
): PlannerDestinationSelection | null {
  const normalized = text.trim();

  const updated = normalized.match(UPDATED_DESTINATIONS_PATTERN);
  if (updated) {
    return {
      cities: splitPlannerDestinationValues(updated[1]),
      countries: splitPlannerDestinationValues(updated[2]),
      evidence: updated[0],
    };
  }

  const countries = normalized.match(SELECTED_COUNTRIES_PATTERN);
  if (countries) {
    return {
      countries: splitPlannerDestinationValues(countries[1]),
      cities: [],
      evidence: countries[0],
    };
  }

  const cities = normalized.match(SELECTED_CITIES_PATTERN);
  if (cities) {
    return {
      countries: [],
      cities: splitPlannerDestinationValues(cities[1]),
      evidence: cities[0],
    };
  }

  return null;
}

const BARE_ANSWER_MAX_LENGTH = 80;
const BARE_ANSWER_PART_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M}\s'’.-]*$/u;

/**
 * When the planner asks "which countries?", users often reply with just the
 * names ("波兰", "Poland and Germany"). Such a reply is an explicit answer
 * even though it has no verb. Returns the listed names, or null when the
 * message is anything more than a plain list (a question, a sentence, a
 * number, a removal).
 */
export function bareDestinationAnswerParts(text: string): string[] | null {
  const normalized = text
    .normalize("NFKC")
    .trim()
    .replace(/[。.!！~～]+$/u, "")
    .replace(/(?:吧|啊|呀|哦|噢)$/u, "")
    .trim();
  if (
    !normalized ||
    normalized.length > BARE_ANSWER_MAX_LENGTH ||
    /[?？]/u.test(normalized)
  ) {
    return null;
  }
  const parts = splitPlannerDestinationValues(normalized);
  if (!parts.length) return null;
  return parts.every((part) => BARE_ANSWER_PART_PATTERN.test(part))
    ? parts
    : null;
}
