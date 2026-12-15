"use server";

import { getImpersonationSession } from "@/lib/impersonation-session";
import { getClientSessionWithFallback } from "@/lib/client-session";
import { signVisaChatTicket } from "@/lib/visa-chat-ticket";

/**
 * Mint a short-lived ticket the chat socket presents to the agent backend.
 * Resolves the user exactly like the chat page does (impersonation first), so
 * an admin viewing as a user chats as that user. Returns null when signed out.
 */
export async function getVisaChatTicket(): Promise<string | null> {
  const impersonation = await getImpersonationSession();
  const userId = impersonation?.userId ?? (await getClientSessionWithFallback())?.userId ?? null;
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!userId || !secret) return null;
  return signVisaChatTicket(userId, secret);
}
