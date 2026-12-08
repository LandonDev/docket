import { useCallback, useState } from "react";
import { isWorkingSort, type WorkingSort } from "./boardModel";

/**
 * How he left a master's board (docs/LAYOUT.md "Master"), per master for
 * the app's run, so a tab switch that unmounts the view keeps it: whether
 * the board is folded away, which of the two folds he opened, and how he
 * left the Updates section (the threads' lines shown, the unseen updates
 * past the newest few open, what he has seen open). A relaunch starts each
 * board shown, folds closed. When he last looked is the host's to keep
 * (feedSeen.ts), so every screen agrees on what is new to him. How he
 * ordered a board's Working rows (`sort`), and whether its Updates list
 * his own messages (`messages`), are his choices for that board on this
 * device, kept across a relaunch (localStorage, one small entry each):
 * preferences of the view, not facts of the batch, so not on the wire.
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
  /** How Working is ordered: the board's own order, or by finish. */
  sort: WorkingSort;
  /** The Updates section lists his own messages ("You …"); false while he has hidden them. */
  messages: boolean;
};

const START: BoardView = { board: true, queue: false, landed: false, lines: false, more: false, earlier: false, sort: "board", messages: true };
const views = new Map<string, BoardView>();

/** Where the boards' sorts are kept: master id to "soonest" or "latest", "most" or "least" (the board's own order is no entry). */
export const BOARD_SORT_KEY = "docket.boardSort";
/** The most boards whose sort is kept; the oldest choice goes first. */
const SORTS_KEPT = 200;

function savedSorts(): Record<string, WorkingSort> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(BOARD_SORT_KEY) ?? "{}");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, WorkingSort] => isWorkingSort(entry[1]) && entry[1] !== "board"));
  } catch {
    return {};
  }
}

function saveSort(masterId: string, sort: WorkingSort): void {
  try {
    // Its new choice goes last, the newest; the board's own order is no entry.
    const rest = Object.entries(savedSorts()).filter(([id]) => id !== masterId);
    const next = (sort === "board" ? rest : [...rest, [masterId, sort] as const]).slice(-SORTS_KEPT);
    if (next.length) localStorage.setItem(BOARD_SORT_KEY, JSON.stringify(Object.fromEntries(next)));
    else localStorage.removeItem(BOARD_SORT_KEY);
  } catch {
    // A full or closed store: the choice holds for this run.
  }
}

/** Where the boards whose Updates hide his own messages are kept: a list of master ids (shown, the default, is no entry). */
export const BOARD_MESSAGES_KEY = "docket.boardNoMessages";

function hiddenMessages(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(BOARD_MESSAGES_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function saveMessages(masterId: string, shown: boolean): void {
  try {
    const rest = hiddenMessages().filter((id) => id !== masterId);
    const next = (shown ? rest : [...rest, masterId]).slice(-SORTS_KEPT);
    if (next.length) localStorage.setItem(BOARD_MESSAGES_KEY, JSON.stringify(next));
    else localStorage.removeItem(BOARD_MESSAGES_KEY);
  } catch {
    // A full or closed store: the choice holds for this run.
  }
}

/** The order he last chose for a board: its own entry alone (a master's id is any string, "constructor" among them). */
const savedSort = (masterId: string): WorkingSort => {
  const sorts = savedSorts();
  return Object.hasOwn(sorts, masterId) ? sorts[masterId]! : "board";
};
/** The view held for a master: its folds for this run, and the order kept for it, read again at each sight of the
 *  board so a choice made in another window is the one a press cycles from. */
function viewOf(masterId: string, fresh = false): BoardView {
  let view = views.get(masterId);
  if (!view) views.set(masterId, (view = { ...START, sort: savedSort(masterId), messages: !hiddenMessages().includes(masterId) }));
  else if (fresh) {
    const sort = savedSort(masterId);
    const messages = !hiddenMessages().includes(masterId);
    if (sort !== view.sort || messages !== view.messages) views.set(masterId, (view = { ...view, sort, messages }));
  }
  return view;
}

export function useBoardView(masterId: string): [BoardView, (patch: Partial<BoardView>) => void] {
  const [state, setState] = useState(() => ({ id: masterId, view: viewOf(masterId, true) }));
  if (state.id !== masterId) setState({ id: masterId, view: viewOf(masterId, true) });
  const set = useCallback(
    (patch: Partial<BoardView>) => {
      const was = viewOf(masterId);
      const next = { ...was, ...patch };
      views.set(masterId, next);
      if (next.sort !== was.sort) saveSort(masterId, next.sort);
      if (next.messages !== was.messages) saveMessages(masterId, next.messages);
      setState({ id: masterId, view: next });
    },
    [masterId],
  );
  return [state.id === masterId ? state.view : viewOf(masterId), set];
}

/** Test seam. */
export function resetBoardViews(): void {
  views.clear();
}
