/**
 * The home hero button order A/B test (flag `home-hero-order`, started 2026-12).
 *
 * Question: do more visitors start an application when "Browse destinations"
 * leads the hero? Today the white "Start your free application" button comes
 * first and "Browse" sits beside it as a glass button. Visitors who are not
 * ready to apply may be skipping both.
 *
 *   control  "Start your free application" first (white), "Browse" second (glass).
 *   browse   "Browse" first (white), "Start your free application" second (glass).
 *            Same two buttons, same links, same size: only the order and the
 *            emphasis swap.
 *
 * The swap is a CSS order change on the same two buttons, so nothing moves
 * size. Exposure is recorded in both arms when the hero mounts.
 *
 * Primary metric: `apply_start` (the click on the Start button, reported by
 * the page's click tracker).
 */
export const HOME_HERO_ORDER_FLAG = "home-hero-order";

export type HomeHeroOrderVariant = "control" | "browse";

export function isHomeHeroOrderVariant(value: unknown): value is HomeHeroOrderVariant {
  return value === "control" || value === "browse";
}
