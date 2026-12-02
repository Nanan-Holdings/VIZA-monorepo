"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowCounterClockwise as RotateCcw, CircleNotch as Loader2 } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { ClientErrorAlert } from "@/components/client/client-error-alert";
import { useConfirmDialog } from "@/components/client/use-confirm-dialog";

export interface RestartApplicationCopy {
  title: string;
  body: string;
  button: string;
  loading: string;
  confirmTitle: string;
  confirmBody: string;
  confirm: string;
  cancel: string;
  error: string;
}

/**
 * "Abandon and start new" for an application VIZA stopped on: after an in-page
 * confirm, the server marks this application abandoned and copies its answers
 * and documents into a new draft, which then opens.
 */
export function RestartApplicationBlock({
  applicationId,
  copy,
  testId,
}: {
  applicationId: string;
  copy: RestartApplicationCopy;
  testId: string;
}) {
  const router = useRouter();
  const { confirm, dialog } = useConfirmDialog();
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    if (starting) return;
    const confirmed = await confirm({
      title: copy.confirmTitle,
      description: copy.confirmBody,
      confirmLabel: copy.confirm,
      cancelLabel: copy.cancel,
    });
    if (!confirmed) return;
    setStarting(true);
    setError(null);
    try {
      const response = await fetch(`/api/applications/${applicationId}/new-application`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const payload = (await response.json().catch(() => null)) as { href?: unknown; error?: unknown } | null;
      if (!response.ok || typeof payload?.href !== "string") {
        throw new Error(typeof payload?.error === "string" ? payload.error : copy.error);
      }
      router.push(payload.href);
    } catch (startError) {
      setError(startError instanceof Error ? startError.message : copy.error);
      setStarting(false);
    }
  };

  return (
    <div className="space-y-2 rounded-md border border-input bg-background p-4" data-testid={testId}>
      <p className="text-sm font-semibold text-foreground">{copy.title}</p>
      <p className="text-xs leading-relaxed text-muted-foreground">{copy.body}</p>
      <Button type="button" variant="outline" className="w-full" onClick={() => void start()} disabled={starting}>
        {starting ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
        )}
        {starting ? copy.loading : copy.button}
      </Button>
      {error ? <ClientErrorAlert message={error} /> : null}
      {dialog}
    </div>
  );
}

/** France copy (the France cards use inline Chinese/English text). */
export function franceRestartCopy(isZh: boolean): RestartApplicationCopy {
  return isZh
    ? {
        title: "放弃这份申请，重新开始",
        body: "如果你不想继续这份法国申请，可以把答案和材料复制到一份新申请，修改后再提交。新申请提交时会在 France-Visas 创建新的在线申请。",
        button: "放弃并开始新申请",
        loading: "正在创建新申请…",
        confirmTitle: "放弃这份法国申请？",
        confirmBody: "这份申请会标记为已放弃，你仍然可以查看它和它的 France-Visas 账号。它在 France-Visas 上没有定稿提交，不会被递交。",
        confirm: "放弃并开始新申请",
        cancel: "取消",
        error: "无法开始新的法国申请，请稍后重试。",
      }
    : {
        title: "Abandon this application and start again",
        body: "If you no longer want this France application, copy its answers and documents into a new one, change what you need, then submit. Submitting the new one creates a new online application on France-Visas.",
        button: "Abandon and start new",
        loading: "Creating the new application…",
        confirmTitle: "Abandon this France application?",
        confirmBody: "This application will be marked abandoned; you can still view it and its France-Visas account. Nothing on it was finalized on France-Visas, so it is never filed.",
        confirm: "Abandon and start new",
        cancel: "Cancel",
        error: "Could not start a new France application. Try again later.",
      };
}
