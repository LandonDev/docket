import type { DatabaseSync } from 'node:sqlite'

/**
 * A page's title, as its `html_render` call gave it (docs/agents/resources.md "Pages"). The stored page holds no
 * title of its own, so the host reads its threads' results once, then only rows newer than the last read. Kept in
 * memory; nothing is written. A session whose events moved to the cold file names no titles, and its pages keep
 * their thread's.
 *
 * The read is on the host's loop, so each slice of it is held to SLICE_MS of work: a slice is a run of event rows by
 * `seq`, and the run is halved when a slice ran long (big payloads) and doubled when it ran short, between MIN_STEP
 * and MAX_STEP rows. The loop is given back after every slice.
 */

/** How long one slice of the read may hold the loop, about. */
export const SLICE_MS = 8
const FIRST_STEP = 200
const MIN_STEP = 25
const MAX_STEP = 2000

/** Every `pageId … title` pair a result names, the title decoded from however many layers of escaping it sits in. */
export function titlesIn(payload: string): [string, string][] {
  const out: [string, string][] = []
  const pair = /pageId\\*"\s*:\s*\\*"([A-Za-z0-9_-]{1,64})\\*"\s*,\s*\\*"title\\*"\s*:\s*\\*"((?:(?!\\*").){0,400})\\*"/g
  for (const match of payload.matchAll(pair)) {
    let title = match[2]!
    for (let layer = 0; layer < 4 && title.includes('\\'); layer++) {
      try {
        title = JSON.parse(`"${title}"`) as string
      } catch {
        title = title.replace(/\\(.)/g, '$1')
      }
    }
    if (title.trim()) out.push([match[1]!, title.trim().slice(0, 200)])
  }
  return out
}

export function createPageTitles(
  db: DatabaseSync,
  between: () => Promise<void> = () => new Promise((done) => setImmediate(done)),
  clock: () => number = () => performance.now()
) {
  const titles = new Map<string, Map<string, string>>()
  const readTo = new Map<string, number>()
  const reading = new Map<string, Promise<void>>()
  // The run of rows a slice reads, learned across sessions: one thread's payloads are much like the next's.
  let step = FIRST_STEP

  async function catchUp(sessionId: string): Promise<void> {
    const last = (db.prepare('SELECT max(seq) AS seq FROM events WHERE session_id = ?').get(sessionId) as { seq: number | null } | undefined)?.seq ?? 0
    const slice = db.prepare("SELECT payload FROM events WHERE session_id = ? AND seq > ? AND seq <= ? AND instr(payload, 'pageId') > 0")
    let from = readTo.get(sessionId) ?? 0
    while (from < last) {
      const started = clock()
      const to = Math.min(last, from + step)
      for (const row of slice.all(sessionId, from, to) as { payload: string }[]) {
        for (const [pageId, title] of titlesIn(row.payload)) {
          let pages = titles.get(sessionId)
          if (!pages) titles.set(sessionId, (pages = new Map()))
          pages.set(pageId, title)
        }
      }
      from = to
      readTo.set(sessionId, from)
      const took = clock() - started
      if (took > SLICE_MS) step = Math.max(MIN_STEP, Math.floor(step / 2))
      else if (took < SLICE_MS / 4) step = Math.min(MAX_STEP, step * 2)
      await between()
    }
  }

  return {
    /** The titles of a session's pages by page id, read up to now. */
    async of(sessionId: string): Promise<ReadonlyMap<string, string>> {
      let run = reading.get(sessionId)
      if (!run) {
        run = catchUp(sessionId)
          .catch(() => {})
          .finally(() => reading.delete(sessionId))
        reading.set(sessionId, run)
      }
      await run
      return titles.get(sessionId) ?? new Map()
    }
  }
}
