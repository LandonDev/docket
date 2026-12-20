import { heldPorts } from "../place";

/**
 * The board he has open (docs/agents/resources.md "Boards"): one at a time, over the pane like Resources, and it
 * belongs to the route it was opened on, so any move of the route takes it away.
 */
export type OpenBoard = { environmentId: string; id: string; title: string; owner: string };

let board: OpenBoard | null = null;
const listeners = new Set<() => void>();
const emit = (): void => listeners.forEach((f) => f());

export const subscribeBoard = (f: () => void): (() => void) => (listeners.add(f), () => void listeners.delete(f));
export const boardNow = (): OpenBoard | null => board;

export function openBoard(next: Omit<OpenBoard, "owner">): void {
  board = { ...next, owner: JSON.stringify(heldPorts()?.getRoute() ?? null) };
  emit();
}

export function closeBoard(): void {
  if (!board) return;
  board = null;
  emit();
}
