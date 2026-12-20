import type { Route } from "../../../navigation/routes";
import { heldPorts } from "../place";

/**
 * The board he has open (docs/agents/resources.md "Boards"): one at a time, over the pane like Resources, and it
 * belongs to the route it was opened on, so any move of the route takes it away. A board a thread made opens beside
 * that thread: the move to the thread's route is the one move that keeps it, and the thread's route becomes its own.
 */
export type BoardThread = { sessionId: string; title: string; provider: string; model: string };
export type OpenBoard = {
  environmentId: string;
  id: string;
  /** The row's title: the one name for the board and its row. */
  title: string;
  owner: string;
  /** The thread that made it, beside which it opens. */
  thread?: BoardThread;
  /** When it was made, said in the header. */
  madeAt?: number;
  /** A new board opens with its name ready to type over. */
  naming?: boolean;
};

/**
 * How the board shares the pane, for the shell under it (OneLayout): `beside` keeps the thread live on the right,
 * `over` shows the thread under the board's header in a pane too narrow for both; null is the board alone.
 */
export type BoardLayout = "beside" | "over" | null;

let board: OpenBoard | null = null;
let layout: BoardLayout = null;
const listeners = new Set<() => void>();
const emit = (): void => listeners.forEach((f) => f());

export const subscribeBoard = (f: () => void): (() => void) => (listeners.add(f), () => void listeners.delete(f));
export const boardNow = (): OpenBoard | null => board;
export const boardLayoutNow = (): BoardLayout => layout;

export function openBoard(next: Omit<OpenBoard, "owner">): void {
  board = { ...next, owner: JSON.stringify(heldPorts()?.getRoute() ?? null) };
  emit();
}

export function closeBoard(): void {
  if (!board && !layout) return;
  board = null;
  layout = null;
  emit();
}

/** Whether the route is the board's thread: the route it moves to on open, and keeps. */
export const atBoardThread = (b: OpenBoard, route: Route | null): boolean => !!b.thread && route?.kind === "thread" && route.thread.sessionId === b.thread.sessionId;

/** The board now belongs to `owner` (its thread's route, once the route reached it). */
export function adoptBoard(owner: string): void {
  if (!board || board.owner === owner) return;
  board = { ...board, owner };
  emit();
}

export function renameBoard(id: string, title: string): void {
  if (!board || board.id !== id) return;
  board = { ...board, title, naming: false };
  emit();
}

export function setBoardLayout(next: BoardLayout): void {
  if (layout === next) return;
  layout = next;
  emit();
}
