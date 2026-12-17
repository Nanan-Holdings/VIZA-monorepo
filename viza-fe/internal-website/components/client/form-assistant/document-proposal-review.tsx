"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ClientErrorAlert } from "@/components/client/client-error-alert";
import { ApplicationCheckbox } from "@/components/ui/application-checkbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export type DocumentProposal = {
  fieldName: string;
  label: string;
  value: string;
  confidence: "high" | "medium" | "low";
};

export interface DocumentProposalReviewProps {
  documentName: string;
  proposals: DocumentProposal[];
  /** Saves the accepted values; the parent calls the confirm endpoint. */
  onConfirm: (values: Array<{ fieldName: string; value: string }>) => Promise<void>;
  onDismiss: () => void;
}

/**
 * Shows what was read from an uploaded document before anything is saved.
 * Clear readings start ticked, uncertain ones start unticked, and every value
 * can be corrected; nothing reaches the form until the applicant confirms.
 */
export function DocumentProposalReview({ documentName, proposals, onConfirm, onDismiss }: DocumentProposalReviewProps) {
  const t = useTranslations("application.formAssistant.documentReview");
  const [rows, setRows] = useState(() => proposals.map((proposal) => ({
    ...proposal,
    accepted: proposal.confidence === "high",
  })));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (rows.length === 0) {
    return (
      <section className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4" aria-live="polite">
        <p className="text-sm text-gray-700">{t("nothingFound", { document: documentName })}</p>
        <Button type="button" variant="outline" onClick={onDismiss}>{t("close")}</Button>
      </section>
    );
  }

  const accepted = rows.filter((row) => row.accepted && row.value.trim());
  const confirm = async () => {
    setSaving(true);
    setError(null);
    try {
      await onConfirm(accepted.map((row) => ({ fieldName: row.fieldName, value: row.value.trim() })));
    } catch {
      setError(t("saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      className="space-y-4 rounded-2xl border border-gray-200 bg-white p-4"
      aria-label={t("title", { document: documentName })}
      data-testid="document-proposal-review"
    >
      <div className="space-y-1">
        <h3 className="text-base font-semibold text-gray-900">{t("title", { document: documentName })}</h3>
        <p className="text-sm text-gray-600">{t("intro")}</p>
      </div>
      <ul className="space-y-3">
        {rows.map((row, index) => (
          <li key={row.fieldName} className="space-y-2">
            <ApplicationCheckbox
              checked={row.accepted}
              disabled={saving}
              onCheckedChange={(checked) => setRows((current) => current.map((item, itemIndex) =>
                itemIndex === index ? { ...item, accepted: checked } : item))}
              label={row.label}
              description={row.confidence === "high" ? undefined : t("uncertain")}
            />
            <Input
              aria-label={t("valueLabel", { field: row.label })}
              value={row.value}
              disabled={saving || !row.accepted}
              onChange={(event) => {
                const value = event.target.value;
                setRows((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, value } : item));
              }}
            />
          </li>
        ))}
      </ul>
      {error ? <ClientErrorAlert message={error} /> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => void confirm()} disabled={saving || accepted.length === 0}>
          {t("confirm", { count: accepted.length })}
        </Button>
        <Button type="button" variant="outline" onClick={onDismiss} disabled={saving}>{t("dismiss")}</Button>
      </div>
    </section>
  );
}
