"use client";

/* Every event here is sent to GA4 with gtag("event", ...) and pushed onto window.dataLayer, where
   components/PostHogAnalytics.tsx mirrors it to PostHog. A plain {event: ...} object on the dataLayer
   is only read by Google Tag Manager, and this site loads gtag.js directly, so the gtag call is what
   puts the event in GA4 (checked live 8 Dec 2026: dataLayer-only pushes never reached GA4).
   GA4 also gets the standard name for the same action: lead_submit -> generate_lead (a form is a
   lead) and contact_channel_click -> contact_click (a chat or call is a contact, never a lead). */
export const MARKETING_EVENTS = [
  "apply_start",
  "passport_scan_start",
  "passport_scan_complete",
  "lead_submit",
  "application_handoff",
  "portal_click",
  "contact_channel_click",
  "visa_page_view",
] as const;

export type MarketingEvent = (typeof MARKETING_EVENTS)[number];

type EventParams = Record<string, string | number | boolean | null | undefined>;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

const GA4_STANDARD_NAME: Partial<Record<MarketingEvent, string>> = {
  lead_submit: "generate_lead",
  contact_channel_click: "contact_click",
};

/** Send one event to GA4. Queues on the dataLayer if gtag.js is still loading. */
function sendGa4(name: string, params: EventParams) {
  const w = window;
  w.dataLayer = w.dataLayer ?? [];
  if (!w.gtag) {
    w.gtag = function () {
      // gtag.js only understands the Arguments object, not an array.
      // eslint-disable-next-line prefer-rest-params
      (w.dataLayer as unknown[]).push(arguments);
    };
  }
  w.gtag("event", name, params);
}

export function trackEvent(event: MarketingEvent, params: EventParams = {}) {
  if (typeof window === "undefined") return;
  window.dataLayer = window.dataLayer ?? [];
  const full = {
    page_path: window.location.pathname,
    page_location: window.location.href,
    ...params,
  };
  window.dataLayer.push({ event, ...full });
  try {
    sendGa4(event, full);
    const standard = GA4_STANDARD_NAME[event];
    if (standard) sendGa4(standard, full);
  } catch {
    // Measurement must never break the click or submit that triggered it.
  }
}
