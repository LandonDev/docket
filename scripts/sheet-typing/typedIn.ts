/**
 * A letter typed into a cell's text after a double-click: the caret lands where the press did, as in Excel and
 * Google Sheets, and that place inside or past the text changes with a platform's font metrics (and End moves no
 * caret on a Mac). So the cell is right when it holds its text whole with the letter added once, anywhere.
 * A grid that takes no typed key leaves the text alone, which this refuses.
 */
export function typedIn(shown: string | null, text: string, letter: string): boolean {
  if (shown === null || shown.length !== text.length + letter.length) return false
  for (let at = 0; at <= text.length; at++) {
    if (shown === text.slice(0, at) + letter + text.slice(at)) return true
  }
  return false
}
