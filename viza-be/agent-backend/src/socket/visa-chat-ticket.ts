import { createHmac, timingSafeEqual } from 'node:crypto';

// Verifies the short-lived ticket the portal signs for the /visa chat socket.
// Keep this format in step with viza-fe/internal-website/lib/visa-chat-ticket.ts:
//   v1.<userId>.<expiresAtMs>.<hex HMAC-SHA256 over "v1.<userId>.<expiresAtMs>">
// The HMAC key is HMAC-SHA256(SUPABASE_SERVICE_ROLE_KEY, "visa-chat-ticket-v1").
const TICKET_VERSION = 'v1';
const KEY_CONTEXT = 'visa-chat-ticket-v1';
// A ticket is minted for at most 10 minutes; anything claiming to live longer
// was not minted by the portal.
const MAX_TICKET_LIFETIME_MS = 10 * 60 * 1000;
const SIGNATURE_PATTERN = /^[0-9a-f]{64}$/;

function deriveTicketKey(secret: string): Buffer {
  return createHmac('sha256', secret).update(KEY_CONTEXT).digest();
}

/**
 * Returns the user id a valid, unexpired ticket was signed for, else null.
 */
export function verifyVisaChatTicket(
  ticket: unknown,
  secret: string | undefined,
  now: number = Date.now(),
): string | null {
  if (typeof ticket !== 'string' || !secret) return null;
  const parts = ticket.split('.');
  if (parts.length !== 4) return null;
  const [version, userId, expiresAtText, signature] = parts;
  if (version !== TICKET_VERSION || !userId || !SIGNATURE_PATTERN.test(signature)) return null;
  if (!/^\d+$/.test(expiresAtText)) return null;
  const expiresAt = Number(expiresAtText);
  if (expiresAt <= now || expiresAt - now > MAX_TICKET_LIFETIME_MS) return null;

  const expected = createHmac('sha256', deriveTicketKey(secret))
    .update(`${version}.${userId}.${expiresAtText}`)
    .digest();
  const provided = Buffer.from(signature, 'hex');
  return timingSafeEqual(expected, provided) ? userId : null;
}
