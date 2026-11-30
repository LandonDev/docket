import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";

/**
 * Whether Back and Forward have somewhere to go, for the first paint's buttons. The trail itself
 * (stores/placeVisits.ts) loads off the first paint, right after boot, and keeps this in step.
 */
export const placeStepsStore = createStore<{ canBack: boolean; canForward: boolean }>()(() => ({ canBack: false, canForward: false }));

export function usePlaceSteps(): { canBack: boolean; canForward: boolean } {
  const canBack = useStore(placeStepsStore, (s) => s.canBack);
  const canForward = useStore(placeStepsStore, (s) => s.canForward);
  return { canBack, canForward };
}

/** The trail, and its recorder, loaded on first ask. */
export const placeVisitsModule = () => import("./placeVisits");
