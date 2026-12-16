import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadAssistantSchema } from "@/lib/form-assistant/server-context";
import { getAssistantProgress } from "@/lib/form-assistant/validator";
import type { WizardStep } from "@/types/visa-form-fields";

export interface RequiredFormProgress {
  completed: number;
  total: number;
}

interface ProgressApplication {
  id: string;
  country: string;
  visa_type: string;
}

interface ProgressAnswer {
  field_name: string;
  value_text: string | null;
}

/** The form's steps, or null when they cannot be loaded. */
export function loadFormStepsOrNull(
  admin: SupabaseClient,
  country: string,
  visaType: string,
): Promise<WizardStep[] | null> {
  return loadAssistantSchema(admin, country, visaType).catch(() => null);
}

/** Required fields filled in these answers, or null without a usable form. */
export function requiredFormProgress(
  steps: WizardStep[] | null,
  answerRows: ProgressAnswer[],
): RequiredFormProgress | null {
  if (!steps?.length) return null;
  const answers: Record<string, string> = {};
  for (const row of answerRows) {
    if (row.value_text?.trim()) answers[row.field_name] = row.value_text;
  }
  const result = getAssistantProgress(steps, answers);
  return result.total > 0 ? result : null;
}

/**
 * Required fields filled per application, counted against the form itself the
 * same way the form page does. A raw count of saved answers is misleading:
 * profile prefill stores the same fact under many names (passportNumber,
 * passport_no_en, UK and UAE fields), so 188 saved answers can mean 22 of 119
 * required DS-160 fields. Applications whose form cannot be loaded are left
 * out, and the caller keeps its plain count for them.
 */
export async function loadRequiredFormProgress(
  admin: SupabaseClient,
  applications: ProgressApplication[],
  answersByApplication: Map<string, ProgressAnswer[]>,
): Promise<Map<string, RequiredFormProgress>> {
  const stepsByProduct = new Map<string, Promise<WizardStep[] | null>>();
  const productKey = (application: ProgressApplication) =>
    `${application.country}|${application.visa_type}`;
  for (const application of applications) {
    const key = productKey(application);
    if (!stepsByProduct.has(key)) {
      stepsByProduct.set(key, loadFormStepsOrNull(admin, application.country, application.visa_type));
    }
  }

  const progress = new Map<string, RequiredFormProgress>();
  for (const application of applications) {
    const result = requiredFormProgress(
      await stepsByProduct.get(productKey(application)) ?? null,
      answersByApplication.get(application.id) ?? [],
    );
    if (result) progress.set(application.id, result);
  }
  return progress;
}
