import { describe, expect, it } from "vitest";
import type { ApplicationBlockPayload } from "@/components/client/companion/block-message";
import { latestBlockPerProduct } from "./latest-block-per-product";

function block(id: string, timestamp: number, payload: Partial<ApplicationBlockPayload>) {
  return {
    id,
    timestamp,
    payload: { blockType: "application_redirect", title: "Card", fields: [], ...payload } as ApplicationBlockPayload,
  };
}

describe("latestBlockPerProduct", () => {
  it("keeps only the newest card for a product the backend repeated", () => {
    const france = { country: "france", visaType: "EU_SCHENGEN_C_SHORT_STAY" };
    const result = latestBlockPerProduct([
      block("turn-1", 1, france),
      block("turn-2", 2, france),
      block("turn-3", 3, france),
    ]);
    expect(result.map((item) => item.id)).toEqual(["turn-3"]);
  });

  it("keeps cards for different products in time order", () => {
    const result = latestBlockPerProduct([
      block("arrival-card", 5, { redirectUrl: "/client/application?country=singapore&visaType=SG_ARRIVAL_CARD" }),
      block("france", 3, { country: "france", visaType: "EU_SCHENGEN_C_SHORT_STAY" }),
    ]);
    expect(result.map((item) => item.id)).toEqual(["france", "arrival-card"]);
  });
});
