"use client";

import { useTranslations } from "next-intl";
import { portalUrl } from "@/lib/utils";

interface Props {
  /** Internal country code (matches the portal application route). */
  country: string;
  /** Internal visa-type code (matches the portal application route). */
  visaType: string;
  /** Button text; defaults to "Start your free application". */
  label?: string;
  /** Secondary renders as an outlined button for a non-default route. */
  variant?: "primary" | "secondary";
  className?: string;
}

/**
 * Final-step CTA on `/apply`. VIZA's service is free, so this hands the
 * visitor straight to the portal application for the chosen destination.
 * Signed-out visitors are sent to portal login first and returned here.
 * Plain <a>: the marketing site has no auth or payment SDK imports.
 */
export function StartApplicationButton({ country, visaType, label, variant = "primary", className }: Props) {
  const t = useTranslations("cta");
  const href = portalUrl(
    `/client/application?country=${encodeURIComponent(country)}` +
      `&visaType=${encodeURIComponent(visaType)}`,
  );
  const tone = variant === "secondary"
    ? "border border-brand-500 text-brand-500 hover:bg-brand-500/10"
    : "bg-brand-500 text-white hover:bg-brand-400";

  return (
    <a
      href={href}
      data-country={country}
      data-visa-type={visaType}
      data-cta="start-application"
      className={`inline-flex items-center justify-center gap-2 w-full rounded-full px-5 py-3 text-sm font-medium transition-colors ${tone} ${className ?? ""}`}
    >
      <span>{label ?? t("startFreeApplication")}</span>
    </a>
  );
}
