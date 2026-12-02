"use client";

import { useCallback, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { findUnfinishedApplicationForDestination } from "@/app/actions/visa-application-answers";
import { buildApplicationLongFormHref } from "@/lib/client/recent-application-form";
import { useConfirmDialog } from "@/components/client/use-confirm-dialog";

export interface DestinationApplicationTarget {
  country: string;
  visaType: string;
  /** Shown in the question, e.g. "美国 B1/B2 访客签证". */
  label: string;
}

export type OpenDestinationApplicationResult =
  | { readonly status: "opened" }
  | { readonly status: "error"; readonly message: string };

/**
 * Opens the application form for a destination the client picked. When the
 * client already has an unfinished application there, it first asks
 * 继续未完成申请 / 开始新申请 in an in-page dialog, before any form is shown.
 * Starting new closes the unfinished one (kept as a `cancelled` record) and
 * opens a fresh draft prefilled only from the universal profile.
 *
 * Render `dialog` once in the calling component.
 */
export function useOpenDestinationApplication(): {
  openApplication: (target: DestinationApplicationTarget) => Promise<OpenDestinationApplicationResult>;
  dialog: ReactNode;
} {
  const router = useRouter();
  const t = useTranslations("clientStatus.resumeChoice");
  const { confirm, dialog } = useConfirmDialog();

  const openApplication = useCallback(
    async (target: DestinationApplicationTarget): Promise<OpenDestinationApplicationResult> => {
      let unfinished: { id: string; country: string; visaType: string } | null = null;
      try {
        const lookup = await findUnfinishedApplicationForDestination(target.country, target.visaType);
        unfinished = lookup.application ?? null;
      } catch {
        // The form page resolves the application on its own; a failed lookup
        // only loses the question, never the way into the form.
        unfinished = null;
      }

      if (!unfinished) {
        router.push(buildApplicationLongFormHref({ country: target.country, visaType: target.visaType }));
        return { status: "opened" };
      }

      const startNew = await confirm({
        title: t("title", { destination: target.label }),
        description: t("description"),
        confirmLabel: t("startNew"),
        cancelLabel: t("continue"),
      });
      if (!startNew) {
        router.push(
          buildApplicationLongFormHref({
            applicationId: unfinished.id,
            country: unfinished.country,
            visaType: unfinished.visaType,
          }),
        );
        return { status: "opened" };
      }

      try {
        const response = await fetch(`/api/applications/${encodeURIComponent(unfinished.id)}/new-application`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ intent: "start_fresh" }),
        });
        const body: unknown = await response.json().catch(() => null);
        const href = typeof body === "object" && body !== null && "href" in body ? body.href : null;
        if (!response.ok || typeof href !== "string") {
          return { status: "error", message: t("startNewError") };
        }
        router.push(href);
        return { status: "opened" };
      } catch {
        return { status: "error", message: t("startNewError") };
      }
    },
    [confirm, router, t],
  );

  return { openApplication, dialog };
}
