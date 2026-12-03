"use client";

import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

function formatRemaining(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * "Still there?" prompt shown after 30 idle minutes. 继续 keeps the session;
 * 登出 signs out now; doing nothing signs out when the countdown ends.
 */
export function IdleLogoutDialog({
  deadline,
  onContinue,
  onLogout,
}: {
  deadline: number | null;
  onContinue: () => void;
  onLogout: () => void;
}) {
  const isZh = useLocale().toLowerCase().startsWith("zh");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (deadline === null) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [deadline]);

  const remaining = formatRemaining((deadline ?? now) - now);

  return (
    <AlertDialog open={deadline !== null}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {isZh ? "已经 30 分钟没有操作，是否继续？" : "You've been inactive for 30 minutes. Continue?"}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {isZh
              ? `为了保护你的资料，${remaining} 后将自动登出。`
              : `To protect your information, you'll be signed out in ${remaining}.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onLogout}>{isZh ? "登出" : "Sign out"}</AlertDialogCancel>
          <AlertDialogAction onClick={onContinue}>{isZh ? "继续" : "Continue"}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
