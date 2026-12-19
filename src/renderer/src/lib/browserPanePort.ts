// What a layout may add beside a thread: the in-app browser's pane (docs/agents/browser.md). One Docket fills it
// (oneDocket/features/browser); Classic leaves it empty, and a thread draws as it always did and a port's Open goes to
// the system browser.
import type { ComponentType, ReactNode } from "react";
import type { Session } from "./tcserver/types";

export type BrowserSeatProps = { session: Session; children: ReactNode };

type Listener = () => void;
let focused = false;
const listeners = new Set<Listener>();

export const browserPanePort: {
  /** Seats the thread's view beside its pages. */
  Seat: ComponentType<BrowserSeatProps> | null;
  /** Opens a thread's server in its pane; false where the pane cannot (no pane here, or pages do not open on this computer). */
  openPort: ((threadId: string, port: number) => boolean) | null;
} = { Seat: null, openPort: null };

/** A page holds the keyboard: main says so, since the window cannot see a view's focus. The menu gives the page ⌘F, ⌘P, ⌘S, ⌘R. */
export const pageFocused = (): boolean => focused;
export function setPageFocused(next: boolean): void {
  if (next === focused) return;
  focused = next;
  for (const fn of listeners) fn();
}
export function subscribePageFocus(fn: Listener): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
