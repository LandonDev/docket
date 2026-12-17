import { samePlace, type Place, type PlaceVisits } from "../../lib/placeVisits";
import { placeNow, placeVisitsStore } from "../../stores/placeVisits";
import type { Mode, Route } from "./routes";

/** Let the native recorder own pushes. On return keep Forward and the original item anchor. */
export function revisit(history: PlaceVisits, destination: Place, mode: Mode): PlaceVisits | null {
  if (mode === "push" || history.restoring || history.cursor < 0) return null;
  const entries = history.entries.slice();
  if (mode === "restore") {
    for (let cursor = history.cursor; cursor >= 0; cursor--) {
      if (samePlace(entries[cursor]!, destination)) return { ...history, cursor };
    }
    return null;
  }
  if (samePlace(entries[history.cursor]!, destination)) return null;
  entries[history.cursor] = destination;
  return { ...history, entries };
}

/** Capture before a native action. Consume once at the matching screen commit, even across a theme change. */
export function pendingVisit(next: Route, mode: Mode) {
  if (mode === "push" || next.kind === "overview") return null;
  const prior = placeVisitsStore.getState();
  return (actual: Route) => {
    if (next.kind === "thread" && (actual.kind !== "thread" || actual.thread.host !== next.thread.host || actual.thread.sessionId !== next.thread.sessionId)) return;
    if (next.kind === "page" && (actual.kind !== "page" || actual.page.view !== next.page.view)) return;
    if (next.kind === "utility" && (actual.kind !== "utility" || actual.utility !== next.utility)) return;
    if (next.kind !== "thread" && "workspaceKey" in next && next.workspaceKey &&
        (!("workspaceKey" in actual) || actual.workspaceKey !== next.workspaceKey)) return;
    const destination = placeNow();
    if (!destination || placeVisitsStore.getState().restoring) return;
    const history = revisit(prior, destination, mode);
    if (history) placeVisitsStore.setState(history, true);
  };
}
