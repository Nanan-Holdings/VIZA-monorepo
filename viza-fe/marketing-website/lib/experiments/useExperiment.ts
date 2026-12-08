"use client";

import { useEffect, useState, type RefObject } from "react";
import { exposeClientVariant, forcedVariant, readClientVariant, subscribeClientFlags } from "./clientFlag";

type State<V extends string> = { variant: V; assigned: boolean };

/**
 * The visitor's variant for a flag. Server render and first paint are always
 * control; the variant arrives once PostHog's flags have loaded, so a visitor
 * with no flags (blocked, offline, flag off) stays on control. `assigned` is
 * true only when the variant came from real flags, which is what exposure needs.
 */
export function useExperiment<V extends string>(flag: string, isVariant: (v: unknown) => v is V, control: V): State<V> {
  const [state, setState] = useState<State<V>>({ variant: control, assigned: false });

  useEffect(() => {
    const forced = forcedVariant(flag, isVariant);
    if (forced) {
      setState({ variant: forced, assigned: false });
      return;
    }
    const read = () => {
      const value = readClientVariant(flag, isVariant);
      setState(value ? { variant: value, assigned: true } : { variant: control, assigned: false });
    };
    return subscribeClientFlags(read);
  }, [flag, isVariant, control]);

  return state;
}

/** Record the exposure once the visitor holds a real variant and `active` is true. */
export function useExposure<V extends string>(flag: string, isVariant: (v: unknown) => v is V, assigned: boolean, active: boolean): void {
  useEffect(() => {
    if (assigned && active) exposeClientVariant(flag, isVariant);
  }, [flag, isVariant, assigned, active]);
}

/** True once at least `threshold` of the element has been on screen. Stays true. */
export function useSeen(ref: RefObject<Element | null>, threshold = 0.5): boolean {
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    const holder = ref.current;
    if (!holder || seen) return;
    // A `display: contents` wrapper has no box of its own, so watch its child.
    const el = holder.firstElementChild && getComputedStyle(holder).display === "contents" ? holder.firstElementChild : holder;
    if (typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setSeen(true);
          observer.disconnect();
        }
      },
      { threshold },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, seen, threshold]);

  return seen;
}
