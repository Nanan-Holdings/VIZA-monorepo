import { afterEach, describe, expect, it, vi } from "vitest";

const captureServerEvent = vi.hoisted(() => vi.fn(async () => undefined));
const getUser = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (fn: () => unknown) => void fn() }));
vi.mock("@/lib/analytics/server", () => ({ captureServerEvent }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser } }),
}));

import { recordSignupCompleted } from "@/app/actions/signup-analytics";
import { EVENT } from "@/lib/analytics/taxonomy";

afterEach(() => {
  captureServerEvent.mockClear();
  getUser.mockReset();
});

describe("sign-up tracking", () => {
  it("declares the three sign-up funnel events", () => {
    expect(EVENT.signup_started).toBe("signup_started");
    expect(EVENT.signup_email_verified).toBe("signup_email_verified");
    expect(EVENT.signup_completed).toBe("signup_completed");
  });

  it("captures signup_completed against the auth uid with coarse properties only", async () => {
    getUser.mockResolvedValue({
      data: { user: { id: "9b2f6c1e-1111-4c2b-8e1f-0a1b2c3d4e5f", email: "someone@example.com" } },
    });

    await recordSignupCompleted({ hasReferral: true, locale: "zh-CN" });

    expect(captureServerEvent).toHaveBeenCalledWith(
      "9b2f6c1e-1111-4c2b-8e1f-0a1b2c3d4e5f",
      "signup_completed",
      { has_referral: true, locale: "zh-cn", source: "/client/signup" },
    );
    expect(JSON.stringify(captureServerEvent.mock.calls)).not.toContain("someone@example.com");
  });

  it("does nothing without a signed-in user", async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    await recordSignupCompleted({ hasReferral: false, locale: "en" });
    expect(captureServerEvent).not.toHaveBeenCalled();
  });

  it("never throws when the session lookup fails", async () => {
    getUser.mockRejectedValue(new Error("auth down"));
    await expect(recordSignupCompleted({ hasReferral: false, locale: "en" })).resolves.toBeUndefined();
  });
});
