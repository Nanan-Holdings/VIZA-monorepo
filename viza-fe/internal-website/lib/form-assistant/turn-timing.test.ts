import { describe, expect, it } from "vitest";
import { createTurnTiming } from "./turn-timing";

describe("createTurnTiming", () => {
  it("records each phase since the previous mark and the total", async () => {
    let clock = 0;
    const timing = createTurnTiming(() => clock);
    clock = 120;
    timing.mark("authMs");
    const load = timing.track("documentsLoadMs", Promise.resolve().then(() => {
      clock = 500;
    }));
    await load;
    timing.mark("contextMs");
    expect(timing.summary()).toEqual({
      authMs: 120,
      documentsLoadMs: 380,
      contextMs: 380,
      totalMs: 500,
    });
  });
});
