import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyVisaChatTicket } from './visa-chat-ticket.js';

const SECRET = 'service-role-secret';
const NOW = 1_700_000_000_000;

// Mirrors the portal signer (viza-fe/internal-website/lib/visa-chat-ticket.ts).
function sign(userId: string, expiresAt: number, secret = SECRET): string {
  const key = createHmac('sha256', secret).update('visa-chat-ticket-v1').digest();
  const payload = `v1.${userId}.${expiresAt}`;
  return `${payload}.${createHmac('sha256', key).update(payload).digest('hex')}`;
}

describe('verifyVisaChatTicket', () => {
  it('returns the user id for a valid ticket', () => {
    expect(verifyVisaChatTicket(sign('user-1', NOW + 60_000), SECRET, NOW)).toBe('user-1');
  });

  it('rejects missing, malformed and expired tickets', () => {
    expect(verifyVisaChatTicket(undefined, SECRET, NOW)).toBeNull();
    expect(verifyVisaChatTicket('v1.user-1.123', SECRET, NOW)).toBeNull();
    expect(verifyVisaChatTicket(sign('user-1', NOW - 1), SECRET, NOW)).toBeNull();
    expect(verifyVisaChatTicket(sign('user-1', NOW + 60_000), undefined, NOW)).toBeNull();
  });

  it('rejects tickets signed with another key or altered after signing', () => {
    expect(verifyVisaChatTicket(sign('user-1', NOW + 60_000, 'other'), SECRET, NOW)).toBeNull();
    const forged = sign('user-1', NOW + 60_000).replace('user-1', 'user-2');
    expect(verifyVisaChatTicket(forged, SECRET, NOW)).toBeNull();
  });

  it('rejects tickets that claim to live longer than the portal ever mints', () => {
    expect(verifyVisaChatTicket(sign('user-1', NOW + 11 * 60_000), SECRET, NOW)).toBeNull();
  });
});
