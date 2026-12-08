"use client";

import { useRef } from "react";
import { useTranslations } from "next-intl";
import { VISA_CTA_FREE_FLAG, isVisaCtaFreeVariant } from "@/lib/experiments/visaCtaFree";
import { useExperiment, useExposure, useSeen } from "@/lib/experiments/useExperiment";

/**
 * Test `visa-cta-free` (see lib/experiments/visaCtaFree.ts). Put `ref` on the
 * element that holds the price card button; `freeLabel` is the label to show
 * instead of the usual one when `free` is true. `enabled` is false for
 * consult-only destinations, which stay out of the test.
 */
export function useVisaCtaFree(enabled: boolean) {
  const tCta = useTranslations("cta");
  const ref = useRef<HTMLDivElement>(null);
  const { variant, assigned } = useExperiment(VISA_CTA_FREE_FLAG, isVisaCtaFreeVariant, "control");
  const seen = useSeen(ref);
  useExposure(VISA_CTA_FREE_FLAG, isVisaCtaFreeVariant, assigned, enabled && seen);
  return { ref, free: enabled && variant === "free", freeLabel: tCta("startFreeApplication") };
}
