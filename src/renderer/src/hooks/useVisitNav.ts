import { usePlaceSteps } from "../stores/placeVisits";
import { threadsCovered, useShell } from "../stores/shell";

/** Whether Back and Forward have somewhere to go: Back leaves a page over a place (Settings, the Inbox…) before it walks the places he saw. */
export function useVisitNav(): { canGoBack: boolean; canGoForward: boolean } {
  const { canBack, canForward } = usePlaceSteps();
  const covered = useShell(threadsCovered);
  return { canGoBack: canBack || covered, canGoForward: canForward };
}
