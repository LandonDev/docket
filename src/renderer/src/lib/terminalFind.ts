import type { Terminal } from "@xterm/xterm";
import { cellAt, type ConsoleCell, type ConsoleLine, type FindHit } from "./runConsole";

/** An xterm's rows as text, top to bottom, for Find and Copy. */
export function terminalLines(term: Terminal): ConsoleLine[] {
  const buffer = term.buffer.active;
  const out: ConsoleLine[] = [];
  for (let i = 0; i < buffer.length; i++) {
    const line = buffer.getLine(i);
    // A row the next one continues is kept whole, a printed blank at its end with it; a cell left unused there (a
    // wide character that did not fit went to the next row) was never printed and is cut.
    const continued = !!buffer.getLine(i + 1)?.isWrapped;
    let text = line?.translateToString(!continued) ?? "";
    if (line && continued) {
      let unused = 0;
      for (let x = line.length - 1; x >= 0 && line.getCell(x)?.getChars() === "" && line.getCell(x)?.getWidth() === 1; x--) unused++;
      if (unused) text = text.slice(0, text.length - unused);
    }
    out.push({ text, wrapped: !!line?.isWrapped });
  }
  return out;
}

/** The cell a text offset of a row stands in. */
export function terminalCell(term: Terminal, row: number, offset: number): number {
  const line = term.buffer.active.getLine(row);
  const cells: ConsoleCell[] = [];
  for (let x = 0; line && x < term.cols; x++) {
    const c = line.getCell(x);
    cells.push({ chars: c?.getChars() ?? "", width: c?.getWidth() ?? 1 });
  }
  return cellAt(cells, offset);
}

/** Selects a hit, from its first cell to its last (a wide character is two; a hit may run on to the next row), and
 *  brings it to the middle of the screen. */
export function selectHit(term: Terminal, found: FindHit): void {
  const from = terminalCell(term, found.row, found.col);
  const to = terminalCell(term, found.endRow, found.endCol);
  term.select(from, found.row, (found.endRow - found.row) * term.cols + to - from);
  term.scrollToLine(Math.max(0, found.row - Math.floor(term.rows / 2)));
}
