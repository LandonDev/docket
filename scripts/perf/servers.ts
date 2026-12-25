/**
 * What `bun run perf --family servers` holds Servers to (docs/agents/servers.md "Speed budgets"). The numbers come from
 * scripts/e2e-servers-speed.ts. No row here fails because the machine is busy: each is a count, a size, or Docket's time
 * less that of the bare SSH library, pressed in the same moments.
 */

/** What a run saw: by what, whose code, and round. */
export type Seen = Map<string, { unit: string; by: Map<string, number[][]>; load: number[] }>

export interface ServersBudget {
  id: string
  words: string
  most: number
  unit: string
  /** the number held to `most`, or null when its part did not run */
  of(seen: Seen, whose: string): number | null
}
export interface Verdict {
  id: string
  words: string
  ok: boolean
  saw: number | null
  most: number
  unit: string
}

/** Nearest rank. */
export function at(all: readonly number[], p: number): number {
  const sorted = [...all].sort((a, b) => a - b)
  return sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] ?? NaN
}
const samples = (seen: Seen, what: string, whose: string): number[] => seen.get(what)?.by.get(whose)?.flat() ?? []
const middle =
  (what: string) =>
  (seen: Seen, whose: string): number | null => {
    const all = samples(seen, what, whose)
    return all.length ? at(all, 0.5) : null
  }
/** The quietest round's middle over the quietest of what it is set beside: a machine that slows both slows neither out of bounds. */
const over =
  (what: string, beside: string) =>
  (seen: Seen, whose: string): number | null => {
    const least = (who: string): number => Math.min(...(seen.get(what)?.by.get(who) ?? []).flatMap((round) => (round?.length ? [at(round, 0.5)] : [])))
    const d = least(whose) - least(beside)
    return Number.isFinite(d) ? d : null
  }
/**
 * Round trips: how much longer the same thing takes 150 ms away than 40 ms away, in round trips. The machine's own time
 * is in both and falls out.
 */
const trips =
  (what: string) =>
  (seen: Seen, whose: string): number | null => {
    const [near, far] = [40, 150].map((away) => Math.min(...samples(seen, `${what}, ${away} ms away`, whose)))
    return Number.isFinite(near!) && Number.isFinite(far!) ? (far! - near!) / 110 : null
  }

export const SERVERS_BUDGETS: readonly ServersBudget[] = [
  { id: 'S01', words: "what Docket adds to a key's echo", most: 5, unit: 'ms', of: over('a key to its echo, near', 'ssh2') },
  { id: 'S02', words: 'the same, ten others printing without end', most: 20, unit: 'ms', of: over('a key to its echo, ten others print on another server', 'ssh2') },
  { id: 'S03', words: 'a second terminal of a server', most: 2.5, unit: 'round trips', of: trips('a second one on it') },
  { id: 'S04', words: 'a command on an open connection', most: 2.5, unit: 'round trips', of: trips('a command on an open connection') },
  { id: 'S05', words: 'the first terminal of a server', most: 10, unit: 'round trips', of: trips('the first terminal of a server, to its prompt') },
  { id: 'S06', words: 'rows written in a minute at rest, 50 connected', most: 2, unit: 'rows', of: middle('at rest for a minute: rows written') },
  { id: 'S07', words: 'pushes in a minute at rest, 50 connected', most: 5, unit: 'pushes', of: middle('at rest for a minute: pushes') },
  { id: 'S08', words: 'the service with nothing open', most: 90, unit: 'MB', of: middle('nothing open: memory of the service') },
  { id: 'S09', words: 'a terminal of 120 columns and 5,000 lines', most: 6, unit: 'MB', of: middle('30 terminals of 5,000 lines: held for each') },
  { id: 'S10', words: 'told to Docket of one command on 50 servers', most: 1024, unit: 'kB', of: middle('  what Docket is told of it, near') }
]

/** One that was not measured is no pass: its part broke, or was renamed. */
export function judge(seen: Seen, whose: string): Verdict[] {
  return SERVERS_BUDGETS.map(({ id, words, most, unit, of }) => {
    const saw = of(seen, whose)
    return { id, words, most, unit, saw, ok: saw !== null && saw <= most }
  })
}
