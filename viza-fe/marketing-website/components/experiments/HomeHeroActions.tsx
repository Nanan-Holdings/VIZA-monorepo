"use client";

import Button from "@/design-system/ui/Button";
import { HOME_HERO_ORDER_FLAG, isHomeHeroOrderVariant } from "@/lib/experiments/homeHeroOrder";
import { useExperiment, useExposure } from "@/lib/experiments/useExperiment";

type Cta = { label: string; href: string };

/**
 * Test `home-hero-order` (see lib/experiments/homeHeroOrder.ts): the two hero
 * buttons, with "Browse" leading in the `browse` arm. Each button keeps its
 * own link and icon, so only the order and the emphasis swap.
 */
export default function HomeHeroActions({ start, browse }: { start: Cta; browse: Cta }) {
  const { variant, assigned } = useExperiment(HOME_HERO_ORDER_FLAG, isHomeHeroOrderVariant, "control");
  useExposure(HOME_HERO_ORDER_FLAG, isHomeHeroOrderVariant, assigned, true);

  const browseFirst = variant === "browse";
  return (
    <>
      <Button href={start.href} variant={browseFirst ? "glass" : "light"} className={browseFirst ? "ds-hero-btn--second" : undefined}>
        {start.label}
      </Button>
      <Button href={browse.href} variant={browseFirst ? "light" : "glass"} icon={false} className={browseFirst ? "ds-hero-btn--first" : undefined}>
        {browse.label}
      </Button>
    </>
  );
}
