"use client";

import { useState, useTransition } from "react";
import { useLocale } from "next-intl";
import {
  CheckCircle as CheckCircle2,
  CircleNotch as Loader2,
  Minus,
  Warning as AlertTriangle,
} from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { runOcrConsistencyCheck } from "@/app/actions/ocr-consistency";
import { saveDynamicAnswers } from "@/app/actions/visa-application-answers";
import { isChineseLocale } from "@/lib/i18n/locale";
import { applyOcrValue, type ConsistencyEntry, type ConsistencyResult } from "@/lib/passport/ocr-consistency";

interface OcrConsistencyPanelProps {
  applicationId: string;
  initialResult?: ConsistencyResult | null;
  onApply?: (fieldName: string, value: string) => void;
}

const COPY = {
  en: {
    title: "Passport check",
    run: "Run check",
    rerun: "Re-run",
    intro: "After you upload your passport, compare your answers with what was read from the passport page.",
    failed: "The check could not run.",
    allMatch: "Your answers match the passport.",
    mismatches: (count: number) => (count === 1 ? "1 answer differs from the passport." : `${count} answers differ from the passport.`),
    typed: "Your answer",
    read: "Passport",
    match: "Matches",
    mismatch: "Differs",
    notAnswered: "Not answered yet",
    notRead: "Not read from the scan",
    uncertain: "The scan was unclear here; check the passport itself before changing anything.",
    useOcr: "Use passport value",
    labels: {
      surname: "Surname",
      given_names: "Given names",
      date_of_birth: "Date of birth",
      passport_number: "Passport number",
      passport_expiry_date: "Passport expiry",
    } as Record<string, string>,
  },
  zh: {
    title: "护照核对",
    run: "开始核对",
    rerun: "重新核对",
    intro: "上传护照后，把你填的答案和护照资料页上识别出的信息对一下。",
    failed: "核对没有完成。",
    allMatch: "你填的信息与护照一致。",
    mismatches: (count: number) => `有 ${count} 项与护照不一致。`,
    typed: "你填的",
    read: "护照上",
    match: "一致",
    mismatch: "不一致",
    notAnswered: "还没填写",
    notRead: "扫描件上没有读到",
    uncertain: "扫描件这一项不清楚，请先看护照原件再决定是否修改。",
    useOcr: "改用护照上的值",
    labels: {
      surname: "姓",
      given_names: "名",
      date_of_birth: "出生日期",
      passport_number: "护照号码",
      passport_expiry_date: "护照有效期至",
    } as Record<string, string>,
  },
} as const;

type Copy = (typeof COPY)[keyof typeof COPY];

function StatusBadge({ entry, copy }: { entry: ConsistencyEntry; copy: Copy }) {
  if (entry.status === "match") {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-brand-500">
        <CheckCircle2 className="h-4 w-4" /> {copy.match}
      </span>
    );
  }
  if (entry.status === "mismatch") {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-destructive">
        <AlertTriangle className="h-4 w-4" /> {copy.mismatch}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      <Minus className="h-4 w-4" /> {entry.status === "not_answered" ? copy.notAnswered : copy.notRead}
    </span>
  );
}

export function OcrConsistencyPanel({ applicationId, initialResult = null, onApply }: OcrConsistencyPanelProps) {
  const isZh = isChineseLocale(useLocale());
  const copy = isZh ? COPY.zh : COPY.en;
  const [result, setResult] = useState<ConsistencyResult | null>(initialResult);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [applyingField, setApplyingField] = useState<string | null>(null);

  const runCheck = (): void => {
    setError(null);
    startTransition(async () => {
      const res = await runOcrConsistencyCheck(applicationId);
      if (res.error || !res.result) {
        setError(res.error ?? copy.failed);
        return;
      }
      setResult(res.result);
    });
  };

  const takeOcrValue = (key: string, entry: ConsistencyEntry): void => {
    if (!entry.ocr) return;
    const value = entry.ocr;
    setApplyingField(key);
    startTransition(async () => {
      const res = await saveDynamicAnswers(applicationId, { [entry.answerField]: value });
      if (res.error) {
        setError(res.error);
      } else {
        onApply?.(entry.answerField, value);
        setResult((current) => (current ? applyOcrValue(current, key) : current));
      }
      setApplyingField(null);
    });
  };

  return (
    <div className="rounded-xl border border-input bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold text-foreground">{copy.title}</h2>
        <Button type="button" variant="outline" size="sm" onClick={runCheck} disabled={pending}>
          {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          {result ? copy.rerun : copy.run}
        </Button>
      </div>
      {error ? (
        <p className="mt-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      {!result ? (
        <p className="mt-2 text-sm text-muted-foreground">{copy.intro}</p>
      ) : (
        <>
          <p
            className={`mt-2 text-sm ${result.mismatchCount > 0 ? "text-destructive" : "text-muted-foreground"}`}
            data-testid="ocr-consistency-summary"
          >
            {result.mismatchCount > 0 ? copy.mismatches(result.mismatchCount) : copy.allMatch}
          </p>
          <ul className="mt-3 space-y-2 text-sm">
            {Object.entries(result.fields).map(([key, entry]) => (
              <li
                key={key}
                data-status={entry.status}
                className="flex items-center justify-between gap-3 rounded-md border border-input/60 bg-[#fafafa] px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="font-medium text-foreground">{copy.labels[key] ?? key}</p>
                  <p className="text-xs text-muted-foreground">
                    {copy.typed}: <span className="font-mono">{entry.typed || "—"}</span>
                    {" · "}
                    {copy.read}: <span className="font-mono">{entry.ocr || "—"}</span>
                  </p>
                  {entry.ocrUncertain && entry.status === "mismatch" ? (
                    <p className="mt-1 text-xs text-amber-700">{copy.uncertain}</p>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <StatusBadge entry={entry} copy={copy} />
                  {(entry.status === "mismatch" || entry.status === "not_answered") && entry.ocr ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => takeOcrValue(key, entry)}
                      disabled={applyingField === key}
                    >
                      {copy.useOcr}
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
