/** One line of at most `max` characters, cut at a word with an ellipsis when longer, never mid-word. */
export function fitLine(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length <= max) return line
  // never half of a character outside the basic plane
  const head = line.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')
  const space = head.lastIndexOf(' ')
  return `${(space > 0 ? head.slice(0, space) : head).replace(/[\s,;:.-]+$/, '')}…`
}
