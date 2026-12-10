import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Live run checkpoints for the applicant's progress bar.
 *
 * A queue worker wraps a portal run in `withRunProgress(reporter, run)`;
 * anything inside that run (screenshot helpers, page loops) calls
 * `reportRunProgress(step)` without needing the queue row. Outside a
 * wrapped run the call does nothing, so smoke scripts and tests are
 * unaffected. Reports are serialized and never throw into the run.
 */
export type RunProgressReporter = (step: string) => Promise<void>;

interface RunProgressContext {
  reporter: RunProgressReporter;
  last: string | null;
  chain: Promise<void>;
}

const storage = new AsyncLocalStorage<RunProgressContext>();

export function withRunProgress<T>(reporter: RunProgressReporter, run: () => Promise<T>): Promise<T> {
  return storage.run({ reporter, last: null, chain: Promise.resolve() }, run);
}

/** Normalizes a step label (screenshot name, page slug) into a stage key. */
export function runProgressStepKey(step: string): string {
  return step
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function reportRunProgress(step: string): void {
  const context = storage.getStore();
  if (!context) return;
  const key = runProgressStepKey(step);
  if (!key || key === context.last) return;
  context.last = key;
  context.chain = context.chain
    .then(() => context.reporter(key))
    .catch((error: unknown) => {
      console.warn(`[run-progress] report ${key} failed: ${error instanceof Error ? error.message : String(error)}`);
    });
}
