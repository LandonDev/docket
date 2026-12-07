import { useCallback, useState } from "react";

/**
 * How he left a master's board (docs/LAYOUT.md "Master"), per master for
 * the app's run, so a tab switch that unmounts the view keeps it: whether
 * the board is folded away, which of the two folds he opened, and how he
 * left the Updates section (the threads' lines shown, the unseen updates
 * past the newest few open, what he has seen open). A relaunch starts each
 * board shown, folds closed. When he last looked is the host's to keep
 * (feedSeen.ts), so every screen agrees on what is new to him.
 */

export type BoardView = {
  /** The board shows; false while he has folded it away. */
  board: boolean;
  /** The queue's tail is open. */
  queue: boolean;
  /** The landings he has seen are open. */
  landed: boolean;
  /** The Updates section shows the threads' lines between the master's updates. */
  lines: boolean;
  /** The unseen updates past the newest few are open. */
  more: boolean;
  /** "Earlier updates" is open. */
  earlier: boolean;
};

const START: BoardView = { board: true, queue: false, landed: false, lines: false, more: false, earlier: false };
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
