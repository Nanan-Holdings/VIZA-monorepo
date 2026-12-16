/**
 * Milliseconds spent in each phase of one form-assistant turn, logged once per
 * turn so slow turns show where their time went. Holds no message content.
 */
export type TurnTiming = {
  mark: (phase: string) => void;
  /** Records how long one of several parallel loads took on its own. */
  track: <T>(phase: string, work: Promise<T>) => Promise<T>;
  summary: () => Record<string, number>;
};

export function createTurnTiming(now: () => number = () => performance.now()): TurnTiming {
  const startedAt = now();
  let last = startedAt;
  const phases: Record<string, number> = {};
  return {
    mark(phase) {
      const current = now();
      phases[phase] = (phases[phase] ?? 0) + Math.round(current - last);
      last = current;
    },
    track(phase, work) {
      const begun = now();
      return work.finally(() => {
        phases[phase] = Math.round(now() - begun);
      });
    },
    summary() {
      return { ...phases, totalMs: Math.round(now() - startedAt) };
    },
  };
}
