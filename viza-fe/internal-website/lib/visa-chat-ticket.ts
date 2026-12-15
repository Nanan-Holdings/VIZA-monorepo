import { createHmac } from "node:crypto";

// A short-lived proof that the browser opening the /visa chat socket belongs to
// this user. The agent backend verifies it with the same derived key; both
// services already hold SUPABASE_SERVICE_ROLE_KEY, so no new secret is needed.
// Keep this format in step with viza-be/agent-backend/src/socket/visa-chat-ticket.ts.
const TICKET_VERSION = "v1";
const KEY_CONTEXT = "visa-chat-ticket-v1";
export const VISA_CHAT_TICKET_TTL_MS = 10 * 60 * 1000;

function deriveTicketKey(secret: string): Buffer {
  return createHmac("sha256", secret).update(KEY_CONTEXT).digest();
}

export function signVisaChatTicket(
  userId: string,
  secret: string,
  now: number = Date.now(),
): string {
  if (!userId || userId.includes(".")) throw new Error("Invalid chat ticket user id");
  if (!secret) throw new Error("Chat ticket secret is not configured");
  const expiresAt = now + VISA_CHAT_TICKET_TTL_MS;
  const payload = `${TICKET_VERSION}.${userId}.${expiresAt}`;
  const signature = createHmac("sha256", deriveTicketKey(secret)).update(payload).digest("hex");
  return `${payload}.${signature}`;
}
