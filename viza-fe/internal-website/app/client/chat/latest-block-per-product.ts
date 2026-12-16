import type { ApplicationBlockPayload } from "@/components/client/companion/block-message";

/**
 * Cards are shown together below the conversation, and the backend repeats a
 * product's card on every turn that recommends it. Keep only the newest card
 * for each product so the same "开始填写" card is not stacked two or three times.
 */
export function latestBlockPerProduct<
  T extends { payload: ApplicationBlockPayload; timestamp: number },
>(blocks: T[]): T[] {
  const latest = new Map<string, T>();
  for (const block of blocks) {
    const { payload } = block;
    const key =
      payload.redirectUrl ||
      [payload.country, payload.visaType ?? payload.productCode, payload.title].join("|");
    const current = latest.get(key);
    if (!current || current.timestamp <= block.timestamp) latest.set(key, block);
  }
  return [...latest.values()].sort((left, right) => left.timestamp - right.timestamp);
}
