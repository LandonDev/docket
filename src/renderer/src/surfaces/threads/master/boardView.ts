import { useCallback, useState } from "react";
import { isWorkingSort, type WorkingSort } from "./boardModel";

/**
 * How he left a master's board (docs/LAYOUT.md "Master"), per master for
 * the app's run, so a tab switch that unmounts the view keeps it: whether
 * the board is folded away, which of the two folds he opened, and how he
 * left the Updates section (the threads' lines shown, the unseen updates
 * past the newest few open, what he has seen open). A relaunch starts each
 * board shown, folds closed. When he last looked is the host's to keep
 * (feedSeen.ts), so every screen agrees on what is new to him. Each device
 * remembers the Working sort, whether to show Updates and whether to
 * include his own messages in that list. These choices live in localStorage.
 */

export type BoardView = {
  /** The board shows; false while he has folded it away. */
  board: boolean;
  /** The queue's tail is open. */
  queue: boolean;
  /** The landings he has seen are open. */
  landed: boolean;
  /** Whether the whole Updates section shows, independent of its filters. */
  updates: boolean;
  /** The Updates section shows the threads' lines between the master's updates. */
  lines: boolean;
  /** The unseen updates past the newest few are open. */
  more: boolean;
  /** "Earlier updates" is open. */
  earlier: boolean;
  /** The stretches of updates he opened, by their fold's key (accountModel.ts `stretchesOf`). */
  stretches: readonly string[];
  /** How Working is ordered: the board's own order, or by finish. */
  sort: WorkingSort;
  /** The Updates section lists his own messages ("You …"); false while he has hidden them. */
  messages: boolean;
};

const START: BoardView = { board: true, queue: false, landed: false, lines: false, more: false, earlier: false, stretches: [], sort: "board", updates: true, messages: true };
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

/** Each list holds only the master ids where he hid this part of the board. */
export const BOARD_MESSAGES_KEY = "docket.boardNoMessages";
export const BOARD_UPDATES_KEY = "docket.boardNoUpdates";

function hiddenBoards(key: string): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function saveVisibility(key: string, masterId: string, shown: boolean): void {
  try {
    const rest = hiddenBoards(key).filter((id) => id !== masterId);
    const next = (shown ? rest : [...rest, masterId]).slice(-SORTS_KEPT);
    if (next.length) localStorage.setItem(key, JSON.stringify(next));
    else localStorage.removeItem(key);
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
  if (!view || fresh) {
    const sort = savedSort(masterId);
    const messages = !hiddenBoards(BOARD_MESSAGES_KEY).includes(masterId);
    const updates = !hiddenBoards(BOARD_UPDATES_KEY).includes(masterId);
    if (!view || sort !== view.sort || messages !== view.messages || updates !== view.updates) {
      view = { ...(view ?? START), sort, messages, updates };
      views.set(masterId, view);
    }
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
      if (next.messages !== was.messages) saveVisibility(BOARD_MESSAGES_KEY, masterId, next.messages);
      if (next.updates !== was.updates) saveVisibility(BOARD_UPDATES_KEY, masterId, next.updates);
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
