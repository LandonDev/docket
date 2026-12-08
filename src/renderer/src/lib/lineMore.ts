/** A line's count of the rest at its end ("Running the commit-tier gate and 2 more"), apart from the words before it:
 *  a line too long for its row cuts those words and keeps the count, which an ellipsis would make say nothing. */
export function splitMore(line: string): { head: string; more: string | null } {
  const found = /^(.*\S) (and \d+ more)$/.exec(line);
  return found ? { head: found[1], more: found[2] } : { head: line, more: null };
}
