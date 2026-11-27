// Form fields show sample values as placeholders ("e.g., +62 812 3456 7890").
// When a sample gets saved as an answer it is prefilled into every later form
// and looks filled in, so these values are treated as empty everywhere.
//
// Only samples that cannot plausibly be real are matched. Sample names, cities
// and jobs ("Zhang", "New York", "Software Engineer") are real answers for
// many applicants and stay valid.

// RFC 2606 reserves these domains for documentation.
const RESERVED_EXAMPLE_EMAIL = /@(?:[a-z0-9-]+\.)*example\.(?:com|net|org)$/i;

// Phone, passport and reference numbers: a few letters at most, then digits
// and separators. Free text (itineraries, addresses) never matches, so a
// "Day 1 … Day 7" list is not mistaken for a sample number.
const IDENTIFIER_LIKE = /^[+(]?[a-z]{0,4}[\d\s().\-/+]*\d[\d\s().\-/]*[a-z]{0,2}$/i;
const MAX_IDENTIFIER_LENGTH = 24;

// "123456789", "E12345678", "+62 812 3456 7890". Eight digits, so a real
// eight-digit number such as 6123 4567 stays valid.
const ASCENDING_SAMPLE_RUN = "12345678";
// Form samples without that run, as plain digits.
const KNOWN_SAMPLE_NUMBERS = new Set(["639171234567"]); // +63 917 123 4567
// Ofcom reserves 020 7946 0000–0999 for drama and examples.
const UK_FICTION_PHONE = /2079460\d{3}$/;

export function isExampleAnswerValue(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (RESERVED_EXAMPLE_EMAIL.test(trimmed)) return true;
  if (trimmed.length > MAX_IDENTIFIER_LENGTH || !IDENTIFIER_LIKE.test(trimmed)) {
    return false;
  }
  const digits = trimmed.replace(/\D/g, "");
  return (
    digits.includes(ASCENDING_SAMPLE_RUN) ||
    KNOWN_SAMPLE_NUMBERS.has(digits) ||
    UK_FICTION_PHONE.test(digits)
  );
}

/** Blank out sample values so a save also clears any stored copy. */
export function clearExampleAnswers(
  answers: Record<string, string>,
): Record<string, string> {
  let result = answers;
  for (const [key, value] of Object.entries(answers)) {
    if (key.startsWith("__") || !isExampleAnswerValue(value)) continue;
    if (result === answers) result = { ...answers };
    result[key] = "";
  }
  return result;
}

/** Drop sample values, e.g. before prefilling or counting completion. */
export function omitExampleAnswers<T>(answers: Record<string, T>): Record<string, T> {
  const entries = Object.entries(answers);
  const kept = entries.filter(([, value]) => !isExampleAnswerValue(value));
  return kept.length === entries.length ? answers : Object.fromEntries(kept);
}
