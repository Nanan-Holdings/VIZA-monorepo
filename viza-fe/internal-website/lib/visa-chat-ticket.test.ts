// @vitest-environment node
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { VISA_CHAT_TICKET_TTL_MS, signVisaChatTicket } from "./visa-chat-ticket";

describe("signVisaChatTicket", () => {
  it("signs user id and expiry with a key derived from the secret", () => {
    const ticket = signVisaChatTicket("user-1", "secret", 1_000);
    const [version, userId, expiresAt, signature] = ticket.split(".");
    expect(version).toBe("v1");
    expect(userId).toBe("user-1");
    expect(Number(expiresAt)).toBe(1_000 + VISA_CHAT_TICKET_TTL_MS);
    const key = createHmac("sha256", "secret").update("visa-chat-ticket-v1").digest();
    expect(signature).toBe(createHmac("sha256", key).update(`v1.user-1.${expiresAt}`).digest("hex"));
  });

  it("refuses ids that would break the format and a missing secret", () => {
    expect(() => signVisaChatTicket("a.b", "secret")).toThrow();
    expect(() => signVisaChatTicket("user-1", "")).toThrow();
  });
});
