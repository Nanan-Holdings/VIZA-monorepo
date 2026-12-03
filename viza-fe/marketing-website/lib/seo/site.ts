export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://viza.it.com").replace(/\/$/, "");
export const SITE_NAME = "VIZA";
export const BRAND_SUFFIX = " | VIZA";

/** Registered address, used by the Organization schema and the contact page. */
export const ADDRESS = {
  streetAddress: "60 Paya Lebar Road, #06-28 Paya Lebar Square",
  addressLocality: "Singapore",
  postalCode: "409051",
  addressCountry: "SG",
} as const;

/**
 * Social profiles for the Organization schema. Empty until VIZA has profiles that are confirmed to exist;
 * the earlier list could not be verified, so neither the schema nor the footer links to any.
 */
export const SAME_AS: readonly string[] = [];
