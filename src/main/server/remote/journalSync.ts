import type { JournalRow } from '@shared/contract-memory'
import { journalEntries, journalMark, takeJournalEntries } from '../mirror'

/**
 * One journal a project, on every computer that has a copy of it (docs/agents/one-project-across-hosts.md "The
 * journal"). Each checkout keeps its own `.temp-code/PROJECT.md`, which its threads read and append to as a plain
 * file; the lines cross with the memory exchange (memorySync.ts), whose switch, computers and moments are theirs too.
 * A line is only ever added: nothing a computer holds is rewritten or removed because of another.
 */

/** One linked project's checkout here. */
export interface JournalPlace {
  linkId: string
  cwd: string
}

/** Entries in one exchange, either way; the journals past it go with the next. */
const FRAME_BYTES = 1_000_000

export class JournalSync {
  /** Per computer and project: the state of the journal here it was last given, and of its own this one last took. */
  private readonly seen = new Map<string, Map<string, { mine: string; theirs: string }>>()
  /** Computers whose build answers nothing about journals: not offered again until their link comes back. */
  private readonly deaf = new Set<string>()

  constructor(
    private readonly places: () => JournalPlace[],
    private readonly log: (line: string) => void
  ) {}

  /** A link came up: its computer may run a newer build now. */
  linkUp(peer: string): void {
    this.deaf.delete(peer)
  }

  /** What the driver sends: each journal by its project's link, with its newest lines when they changed since the last time. */
  async offer(peer: string): Promise<JournalRow[]> {
    if (this.deaf.has(peer)) return []
    const seen = this.seen.get(peer)
    return this.rows(this.places(), (place) => ({ mine: seen?.get(place.linkId)?.mine, have: seen?.get(place.linkId)?.theirs }))
  }

  /** The other end: takes what is new, and answers its own lines where the driver has not seen them as they are now. */
  async answer(from: string, offered: readonly JournalRow[]): Promise<{ rows: JournalRow[]; took: number }> {
    const places: JournalPlace[] = []
    const asked = new Map(offered.map((row) => [row.linkId, row]))
    let took = 0
    for (const place of this.places()) {
      const row = asked.get(place.linkId)
      if (!row) continue
      const n = await this.take(place, row, from)
      if (n === null) continue
      took += n
      places.push(place)
    }
    return { rows: await this.rows(places, (place) => ({ mine: asked.get(place.linkId)?.have })), took }
  }

  /** The driver again: what the other end holds and this one lacks. */
  async settle(peer: string, offered: readonly JournalRow[], answered: readonly JournalRow[] | undefined): Promise<number> {
    if (!answered) {
      if (offered.length) this.deaf.add(peer)
      return 0
    }
    const places = new Map(this.places().map((p) => [p.linkId, p]))
    const mine = new Map(offered.map((row) => [row.linkId, row.mark]))
    let took = 0
    for (const row of answered) {
      const place = places.get(row.linkId)
      const given = mine.get(row.linkId)
      if (!place || given === undefined) continue
      const n = await this.take(place, row, peer)
      if (n === null) continue
      took += n
      const seen = this.seen.get(peer) ?? new Map<string, { mine: string; theirs: string }>()
      this.seen.set(peer, seen.set(row.linkId, { mine: given, theirs: row.mark }))
    }
    return took
  }

  /** `mine`: the state the reader already has, whose lines are not sent again. The state is read before the lines, so one written between goes next time. */
  private async rows(places: readonly JournalPlace[], of: (place: JournalPlace) => { mine?: string; have?: string }): Promise<JournalRow[]> {
    const rows: JournalRow[] = []
    let bytes = 0
    for (const place of places) {
      const mark = await journalMark(place.cwd)
      if (mark === null) continue
      const { mine, have } = of(place)
      const row: JournalRow = { linkId: place.linkId, mark, ...(have ? { have } : {}) }
      if (mark !== mine) {
        if (bytes >= FRAME_BYTES) continue
        row.entries = await journalEntries(place.cwd)
        for (const entry of row.entries) bytes += Buffer.byteLength(entry)
      }
      rows.push(row)
    }
    return rows
  }

  private async take(place: JournalPlace, row: JournalRow, from: string): Promise<number | null> {
    if (!row.entries?.length) return 0
    try {
      const n = await takeJournalEntries(place.cwd, row.entries)
      if (n) this.log(`${n} journal ${n === 1 ? 'line' : 'lines'} from ${from} into ${place.cwd}`)
      return n
    } catch (err) {
      this.log(`journal of ${place.cwd}: not written (${(err as Error).message})`)
      return null
    }
  }
}
