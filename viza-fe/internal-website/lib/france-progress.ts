/**
 * France-Visas run checkpoints, the France counterpart of `ds160-progress.ts`.
 * The France worker writes how far it has got to
 * `submission_queue.current_stage` (`loading_official_account`,
 * `account_registration`, `running_official_portal`, `fv_stage:step1` …
 * `fv_stage:finalize`); this table turns that into a progress percentage and a
 * label for the applicant.
 */
import type { Ds160Checkpoint, Ds160ProgressInfo } from "@/lib/ds160-progress";

export type FranceCheckpoint = Ds160Checkpoint;
export type FranceProgressInfo = Ds160ProgressInfo;

/** Live France-Visas runs take about 2 minutes on the portal, plus account set-up. */
export const FRANCE_TYPICAL_RUN_MINUTES = 4;

const step = (
  id: string,
  progress: number,
  labelEn: string,
  labelZh: string,
): FranceCheckpoint => ({ key: `fv_stage:${id}`, progress, labelEn, labelZh, phase: "filling" });

export const FRANCE_CHECKPOINTS: readonly FranceCheckpoint[] = [
  { key: "loading_official_account", progress: 8, labelEn: "Preparing your France-Visas account", labelZh: "正在准备 France-Visas 账户", phase: "preparing" },
  { key: "account_registration", progress: 12, labelEn: "Creating your France-Visas account", labelZh: "正在创建 France-Visas 账户", phase: "preparing" },
  { key: "running_official_portal", progress: 18, labelEn: "Signing in to France-Visas", labelZh: "正在登录 France-Visas 官网", phase: "preparing" },
  step("start_application", 24, "Starting a new application", "正在新建申请"),
  step("step1", 32, "Your plans", "行程计划"),
  step("step2", 44, "Your information", "个人信息"),
  step("step3", 56, "Your last visa", "以往签证"),
  step("step4", 66, "Your stay", "停留信息"),
  step("step5", 76, "Your contacts", "联系人与资金"),
  step("step6", 86, "Checking the application", "核对申请"),
  { key: "fv_stage:finalize", progress: 94, labelEn: "Confirming the application", labelZh: "正在确认申请", phase: "confirming" },
];

/** Stages that mean the same as a checkpoint above. */
const ALIASES: Record<string, string> = {
  official_portal_opened: "running_official_portal",
  "fv_stage:signin": "running_official_portal",
};

export function franceProgressForStage(stage: string | null | undefined): FranceProgressInfo | null {
  const raw = stage?.trim().toLowerCase();
  if (!raw) return null;
  const key = ALIASES[raw] ?? raw;
  const index = FRANCE_CHECKPOINTS.findIndex((checkpoint) => checkpoint.key === key);
  if (index < 0) return null;
  const checkpoint = FRANCE_CHECKPOINTS[index];
  const next = FRANCE_CHECKPOINTS[index + 1];
  return {
    ...checkpoint,
    step: index + 1,
    totalSteps: FRANCE_CHECKPOINTS.length,
    ceiling: next ? next.progress - 1 : 99,
    minutesLeft: Math.max(1, Math.ceil(((100 - checkpoint.progress) / 100) * FRANCE_TYPICAL_RUN_MINUTES)),
  };
}
