import { useCallback, useEffect, useState } from "react";
import { usePaneVisible } from "../../../hooks/paneVisibility";
import type { BoardMode } from "./boardParts";

/**
 * How he left a master's board (docs/LAYOUT.md "Master"), per master for
 * the app's run, so a tab switch that unmounts the view keeps it: which
 * reading shows (Threads or Timeline), whether the board is folded away,
 * and which of the two folds he opened. A relaunch starts each board on
 * Threads, shown, folds closed. And when he last looked at it, kept across
 * launches in the window's storage: a landing after that is new to him.
 */

export type BoardView = {
  mode: BoardMode;
  /** The board shows; false while he has folded it away. */
  board: boolean;
  /** The queue's tail is open. */
  queue: boolean;
  /** The landings he has seen are open. */
  landed: boolean;
};

const START: BoardView = { mode: "threads", board: true, queue: false, landed: false };
const views = new Map<string, BoardView>();

export function useBoardView(masterId: string): [BoardView, (patch: Partial<BoardView>) => void] {
  const [state, setState] = useState(() => ({ id: masterId, view: views.get(masterId) ?? START }));
  if (state.id !== masterId) setState({ id: masterId, view: views.get(masterId) ?? START });
  const set = useCallback(
    (patch: Partial<BoardView>) => {
      const next = { ...(views.get(masterId) ?? START), ...patch };
      views.set(masterId, next);
      setState({ id: masterId, view: next });
    },
    [masterId],
  );
  return [state.id === masterId ? state.view : (views.get(masterId) ?? START), set];
}

/** Test seam. */
export function resetBoardViews(): void {
  views.clear();
}

const lookedKey = (masterId: string): string => `docket.board.looked.${masterId}`;

/** When he last looked at this master's board; null before the first look in this window's storage. */
export function readLooked(masterId: string): number | null {
  try {
    const at = Number(localStorage.getItem(lookedKey(masterId)));
    return Number.isFinite(at) && at > 0 ? at : null;
  } catch {
    return null;
  }
}

export function writeLooked(masterId: string, at: number): void {
  try {
    localStorage.setItem(lookedKey(masterId), String(at));
  } catch {
    // No storage (a locked-down preview): every look then starts with nothing new.
  }
}

/**
 * The time of his last look, held for this one: read when the rows come on
 * screen and written when they leave, so what lands while he watches stays
 * new until he comes back. `shown` is whether the Threads list is drawn: a
 * look at the timeline, at a child's view or at the chat with the board
 * folded sees no landing, so it marks none seen. A board never looked at
 * starts with nothing new: a first open of a long batch is not a wall of
 * bright rows.
 */
export function useLookedAt(masterId: string, shown = true, now: () => number = Date.now): number {
  const visible = usePaneVisible() && shown;
  const [looked, setLooked] = useState(() => ({ id: masterId, at: readLooked(masterId) ?? now() }));
  if (looked.id !== masterId) setLooked({ id: masterId, at: readLooked(masterId) ?? now() });
  useEffect(() => {
    if (!visible) return;
    const at = readLooked(masterId) ?? now();
    setLooked((prev) => (prev.id === masterId && prev.at === at ? prev : { id: masterId, at }));
    return () => writeLooked(masterId, now());
    // `now` is a test's clock: the look's bounds are the pane showing and leaving.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, masterId]);
  return looked.at;
}
