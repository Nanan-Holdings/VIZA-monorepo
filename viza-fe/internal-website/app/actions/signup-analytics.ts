"use server";

import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { captureServerEvent } from "@/lib/analytics/server";
import { eventCode } from "@/lib/analytics/taxonomy";

export interface SignupCompletedInput {
  hasReferral: boolean;
  locale: string;
}

/**
 * Records `signup_completed` once the new applicant has set a password.
 *
 * Captured on the server because the sign-up page signs the visitor out and
 * navigates away straight after this step, which can drop a queued browser
 * event. The distinct id is the Supabase auth uid read from the session, so
 * the event joins the person the browser identified at the email-code step.
 * Never throws: sign-up must finish even if analytics is down.
 */
export async function recordSignupCompleted(input: SignupCompletedInput): Promise<void> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;
    const distinctId = user.id;
    const properties = {
      has_referral: Boolean(input.hasReferral),
      locale: eventCode(input.locale),
      source: "/client/signup",
    };
    after(() => captureServerEvent(distinctId, "signup_completed", properties));
  } catch {
    // Analytics must never block account creation.
  }
}
