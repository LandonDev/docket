/**
 * The sign's words on a watched computer (docs/agents/live-video.md "The sign"). A leaf with no imports: the rail's
 * row draws it at first paint (scripts/entryGraph.test.ts).
 */

/** The watchers by name, each once in the order they came ("Mac mini, MacBook Pro and iPhone"), and how many. */
function watcherList(names: readonly string[]): { list: string; n: number } | null {
  const unique = [...new Set(names)]
  if (!unique.length) return null
  return { list: unique.length === 1 ? unique[0]! : `${unique.slice(0, -1).join(', ')} and ${unique.at(-1)}`, n: unique.length }
}

/** The menu bar's "Being watched from MacBook Pro" (and his phone), or null when nobody watches. */
export function watchedLine(names: readonly string[]): string | null {
  const w = watcherList(names)
  return w ? `Being watched from ${w.list}` : null
}

/**
 * The rail's row, its names first so a narrow rail cuts the verb and keeps who: "MacBook Pro is watching". One who
 * drives this computer's screen says so instead: "MacBook Pro is driving" (docs/agents/live-video.md "A whole screen").
 */
export function watchingLine(names: readonly string[], drivers: readonly string[] = []): string | null {
  const d = watcherList(drivers)
  if (d) return `${d.list} ${d.n > 1 ? 'are' : 'is'} driving`
  const w = watcherList(names)
  return w ? `${w.list} ${w.n > 1 ? 'are' : 'is'} watching` : null
}
