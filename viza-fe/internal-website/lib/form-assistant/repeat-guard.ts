import { createHash } from "node:crypto";

/**
 * Stops the form assistant from sending the same prompt turn after turn.
 *
 * When the prompt the assistant would send equals the one it sent last turn
 * and the saved answers have not changed, chatting again will not move the
 * application forward: something outside the chat is blocking it (a field
 * the model cannot fill, a required upload). The guard then says what is
 * blocking and where to fix it, instead of repeating itself.
 *
 * State lives in the session's `state_json.repeatGuard`; `counts` keeps how
 * many times in a row each blocker has repeated.
 */

export type RepeatBlocker =
  | { kind: "field"; key: string; label: string; section?: string | null }
  | { kind: "correction"; key: string; label: string }
  | { kind: "documents"; labels: string[] }
  | { kind: "none" };

export interface RepeatGuardState {
  lastPrompt: string;
  answersFingerprint: string;
  blockerKey: string;
  counts: Record<string, number>;
}

export function fingerprintAnswers(values: Record<string, string | null | undefined>): string {
  const entries = Object.entries(values)
    .map(([key, value]) => [key, value?.trim() ?? ""] as const)
    .filter(([, value]) => value)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex");
}

export function readRepeatGuardState(stateJson: Record<string, unknown> | null | undefined): RepeatGuardState | null {
  const raw = stateJson?.repeatGuard;
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Partial<RepeatGuardState>;
  if (
    typeof candidate.lastPrompt !== "string" ||
    typeof candidate.answersFingerprint !== "string" ||
    typeof candidate.blockerKey !== "string"
  ) {
    return null;
  }
  const counts: Record<string, number> = {};
  if (candidate.counts && typeof candidate.counts === "object") {
    for (const [key, value] of Object.entries(candidate.counts)) {
      if (typeof value === "number" && Number.isFinite(value) && value > 0) counts[key] = value;
    }
  }
  return {
    lastPrompt: candidate.lastPrompt,
    answersFingerprint: candidate.answersFingerprint,
    blockerKey: candidate.blockerKey,
    counts,
  };
}

export function blockerKey(blocker: RepeatBlocker): string {
  if (blocker.kind === "field") return `field:${blocker.key}`;
  if (blocker.kind === "correction") return `correction:${blocker.key}`;
  return blocker.kind;
}

function blockingMessage(blocker: RepeatBlocker, repeatCount: number, locale: string): string | null {
  const zh = locale.startsWith("zh");
  const firstTime = repeatCount <= 1;
  switch (blocker.kind) {
    case "field": {
      const where = blocker.section
        ? zh ? `（位于“${blocker.section}”部分）` : ` (in the “${blocker.section}” section)`
        : "";
      if (zh) {
        return firstTime
          ? `我们在“${blocker.label}”这一项上卡住了：我还没能从你的回复中保存一个有效答案。请直接在下方表格中填写“${blocker.label}”${where}，或者告诉我准确的内容。填好后我会继续下一项。`
          : `仍在等待“${blocker.label}”${where}。请直接在下方表格中填写，保存后我会继续。`;
      }
      return firstTime
        ? `We seem to be stuck on “${blocker.label}”: I haven't been able to save a valid answer from your replies. Please fill in “${blocker.label}” directly in the form below${where}, or tell me the exact value. I'll continue with the next question once it's saved.`
        : `Still waiting on “${blocker.label}”${where}. Please fill it in directly in the form below; I'll continue once it's saved.`;
    }
    case "correction":
      if (zh) {
        return firstTime
          ? `我仍然无法确定“${blocker.label}”的新答案。请直接在下方表格中修改“${blocker.label}”，修改会立即保存。`
          : `“${blocker.label}”仍未修改。请直接在下方表格中修改。`;
      }
      return firstTime
        ? `I still can't identify one exact new answer for “${blocker.label}”. Please change “${blocker.label}” directly in the form below; your edit is saved right away.`
        : `“${blocker.label}” is unchanged. Please edit it directly in the form below.`;
    case "documents": {
      const list = blocker.labels.join(zh ? "、" : ", ");
      if (zh) {
        return firstTime
          ? `表单问题已全部完成，现在只差必需材料${list ? `：${list}` : ""}。这些材料无法通过聊天提供，请在下方的材料上传框中上传。上传完成后即可运行最终检查。`
          : `仍在等待上传必需材料${list ? `：${list}` : ""}。请使用下方的材料上传框。`;
      }
      return firstTime
        ? `The form questions are done; what's left is the required ${blocker.labels.length === 1 ? "document" : "documents"}${list ? `: ${list}` : ""}. These can't be provided through chat, so please upload them in the document box below. You can run the final check once they're uploaded.`
        : `Still waiting for the required ${blocker.labels.length === 1 ? "document" : "documents"}${list ? `: ${list}` : ""}. Please use the document box below.`;
    }
    case "none":
      return null;
  }
}

/**
 * Returns the message to send and the guard state to save. `prompt` is the
 * message the assistant would send without the guard.
 */
export function applyRepeatGuard(input: {
  previous: RepeatGuardState | null;
  prompt: string;
  answersFingerprint: string;
  blocker: RepeatBlocker;
  locale: string;
}): { message: string; state: RepeatGuardState; repeated: boolean } {
  const key = blockerKey(input.blocker);
  const counts = { ...(input.previous?.counts ?? {}) };
  const repeated = Boolean(
    input.previous &&
    input.blocker.kind !== "none" &&
    input.previous.lastPrompt === input.prompt &&
    input.previous.answersFingerprint === input.answersFingerprint &&
    input.previous.blockerKey === key,
  );
  if (repeated) {
    counts[key] = (counts[key] ?? 0) + 1;
  } else {
    delete counts[key];
  }
  const state: RepeatGuardState = {
    // Keep comparing against the unguarded prompt, so the guard keeps
    // holding while the same blocker stays in place.
    lastPrompt: input.prompt,
    answersFingerprint: input.answersFingerprint,
    blockerKey: key,
    counts,
  };
  const guarded = repeated ? blockingMessage(input.blocker, counts[key] ?? 1, input.locale) : null;
  return { message: guarded ?? input.prompt, state, repeated };
}
