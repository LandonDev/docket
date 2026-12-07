/**
 * What the output console of a running item (surfaces/RunConsole.tsx) works
 * out from its lines, pure: where a word is found, and the text Copy takes.
 * The console's xterm buffer hands its lines in as text and whether each
 * continues the one before (a long line wrapped at the panel's width).
 */

export interface ConsoleLine {
  /** The row's text. A row the next one continues is whole to its last cell; the last row of a printed line has its
   *  trailing blanks cut. */
  text: string;
  /** This row continues the row before it: one printed line, wrapped. */
  wrapped: boolean;
}

/** One place a word was found: the buffer row and the offset in that row's text where it starts, and where it ends
 *  (a word that crosses a wrap ends on a later row). Offsets are into the text, not cells: `cellAt` turns one into
 *  the cell it is drawn in. */
export interface FindHit {
  row: number;
  col: number;
  endRow: number;
  endCol: number;
}

/** A text in lower case with its length kept: a letter whose lower case is longer (a few are) stays as printed, so
 *  an offset into the result is an offset into the text. */
function lowerKept(text: string): string {
  const lower = text.toLowerCase();
  if (lower.length === text.length) return lower;
  let out = "";
  for (const ch of text) {
    const l = ch.toLowerCase();
    out += l.length === ch.length ? l : ch;
  }
  return out;
}

/** Every place `query` stands in the lines, top to bottom, letter case aside; none for an empty query. A printed
 *  line that wrapped is searched whole, so a word broken across two rows is found. Offsets are into the text as
 *  printed. */
export function findHits(lines: readonly ConsoleLine[], query: string): FindHit[] {
  if (!query) return [];
  const needle = lowerKept(query);
  const hits: FindHit[] = [];
  for (let first = 0; first < lines.length; ) {
    let last = first;
    while (last + 1 < lines.length && lines[last + 1].wrapped) last++;
    // Where each row's text starts in the printed line.
    const starts: number[] = [];
    let printed = "";
    for (let row = first; row <= last; row++) {
      starts.push(printed.length);
      printed += lines[row].text;
    }
    const hay = lowerKept(printed);
    // Matches come in order, so the row of each is found going on from the last one's.
    let k = 0;
    for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) {
      while (k + 1 < starts.length && starts[k + 1] <= at) k++;
      const end = at + needle.length;
      // An end that falls on a row's first character belongs to the row before, after its last.
      let e = k;
      while (e + 1 < starts.length && starts[e + 1] < end) e++;
      hits.push({ row: first + k, col: at - starts[k], endRow: first + e, endCol: end - starts[e] });
    }
    first = last + 1;
  }
  return hits;
}

/** One cell of a terminal row: its characters ("" for an empty cell, drawn as a blank) and how many cells wide it is
 *  (2 for a wide character, 0 for the cell a wide one covers). */
export interface ConsoleCell {
  chars: string;
  width: number;
}

/** The cell a text offset of a row is drawn in: a wide character is one piece of text and two cells, a covered
 *  cell is none. An offset past the text is the cell after the last. */
export function cellAt(cells: readonly ConsoleCell[], offset: number): number {
  let at = 0;
  for (let x = 0; x < cells.length; x++) {
    if (cells[x].width === 0) continue;
    if (at >= offset) return x;
    at += (cells[x].chars || " ").length;
  }
  return cells.length;
}

/** The hit a step lands on: the next or the one before, round the ends; from none, the last (the newest output is
 *  what a reader looks for first) going back and the first going on. -1 with no hits. */
export function stepHit(count: number, at: number, back: boolean): number {
  if (count <= 0) return -1;
  if (at < 0 || at >= count) return back ? count - 1 : 0;
  return (at + (back ? count - 1 : 1)) % count;
}

/** "3 of 17", or "No matches" for a query that finds none; nothing for no query. */
export function findCount(count: number, at: number, query: string): string {
  if (!query) return "";
  if (count === 0) return "No matches";
  return at >= 0 ? `${at + 1} of ${count}` : `${count} found`;
}

/** The lines as the command printed them: a wrapped row joined to the one before it, trailing blank lines dropped. */
export function consoleText(lines: readonly ConsoleLine[]): string {
  const out: string[] = [];
  for (const line of lines) {
    if (line.wrapped && out.length) out[out.length - 1] += line.text;
    else out.push(line.text);
  }
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out.map((line) => line.trimEnd()).join("\n");
}
