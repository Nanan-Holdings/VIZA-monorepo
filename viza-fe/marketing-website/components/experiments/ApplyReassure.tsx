"use client";

import { useRef } from "react";
import { useTranslations } from "next-intl";
import { APPLY_REASSURE_FLAG, isApplyReassureVariant } from "@/lib/experiments/applyReassure";
import { useExperiment, useExposure, useSeen } from "@/lib/experiments/useExperiment";

/**
 * Test `apply-reassure` (see lib/experiments/applyReassure.ts): one line under
 * the passport dropzone on /apply step 1. The slot keeps its height in both
 * arms, so the page does not move when the flag arrives.
 */
export default function ApplyReassure() {
  const t = useTranslations("apply");
  const ref = useRef<HTMLDivElement>(null);
  const { variant, assigned } = useExperiment(APPLY_REASSURE_FLAG, isApplyReassureVariant, "control");
  const seen = useSeen(ref);
  useExposure(APPLY_REASSURE_FLAG, isApplyReassureVariant, assigned, seen);

  return (
    <div className="apply-reassure" ref={ref}>
      {variant === "reassure" ? t("reassureCheck") : null}
    </div>
  );
}
