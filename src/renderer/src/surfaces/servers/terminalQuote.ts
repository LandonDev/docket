import type { Terminal } from "@xterm/xterm";
import { cellSize } from "../../lib/terminalLayout";

/** What he selected in a terminal, for the message to its thread. */
export interface TerminalSelection {
  text: string;
  rect: DOMRect;
}

/** A shell's selection is whole cells: the blanks at each line's end were never printed. */
export const quoteText = (text: string): string =>
  text
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/^\n+|\n+$/g, "");

/** The message's words for it: whose screen it is, then the lines as a quote. */
export const quoteOf = (server: string, text: string): string =>
  `${server}:\n${quoteText(text)
    .split("\n")
    .map((line) => (line ? `> ${line}` : ">"))
    .join("\n")}`;

/** Says each selection once the pointer lets go of it, and its end. `to` is read when it is said, so the listener may change. */
export function watchSelection(term: Terminal, host: HTMLElement, to: { current: ((selection: TerminalSelection | null) => void) | undefined }): () => void {
  let held = false;
  const say = (): void => {
    const at = term.getSelectionPosition();
    const text = quoteText(term.getSelection());
    const cell = cellSize(term);
    const screen = host.querySelector(".xterm-screen")?.getBoundingClientRect();
    if (!at || !text || !cell || !screen) return void to.current?.(null);
    const top = term.buffer.active.viewportY;
    const oneRow = at.start.y === at.end.y;
    // the rows of it that are on screen
    const from = Math.min(Math.max(at.start.y - top, 0), term.rows);
    const until = Math.min(Math.max(at.end.y - top + 1, 0), term.rows);
    const left = oneRow ? at.start.x : 0;
    const right = oneRow ? at.end.x : term.cols;
    to.current?.({ text, rect: new DOMRect(screen.left + left * cell.width, screen.top + from * cell.height, (right - left) * cell.width, Math.max(1, until - from) * cell.height) });
  };
  const changed = term.onSelectionChange(() => {
    if (!held || !term.hasSelection()) say();
  });
  const down = (): void => {
    held = true;
    to.current?.(null);
  };
  const up = (): void => {
    if (!held) return;
    held = false;
    // xterm settles a double or triple press's selection in its own listener
    setTimeout(say);
  };
  host.addEventListener("pointerdown", down);
  window.addEventListener("pointerup", up);
  return () => {
    changed.dispose();
    host.removeEventListener("pointerdown", down);
    window.removeEventListener("pointerup", up);
  };
}
