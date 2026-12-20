import type { DatabaseSync } from 'node:sqlite'

/**
 * A page's title, as its `html_render` call gave it (docs/agents/resources.md "Pages"). The stored page holds no
 * title of its own, so the host reads its threads' results once: each session's events in windows of WINDOW rows,
 * yielding between windows so the loop stays free, then only rows newer than the last read. Kept in memory; nothing
 * is written. A session whose events moved to the cold file names no titles, and its pages keep their thread's.
 */

const WINDOW = 2000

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

export function createPageTitles(db: DatabaseSync, between: () => Promise<void> = () => new Promise((done) => setImmediate(done))) {
  const titles = new Map<string, Map<string, string>>()
  const readTo = new Map<string, number>()
  const reading = new Map<string, Promise<void>>()

  async function catchUp(sessionId: string): Promise<void> {
    const last = (db.prepare('SELECT max(seq) AS seq FROM events WHERE session_id = ?').get(sessionId) as { seq: number | null } | undefined)?.seq ?? 0
    const window = db.prepare("SELECT payload FROM events WHERE session_id = ? AND seq > ? AND seq <= ? AND instr(payload, 'pageId') > 0")
    let from = readTo.get(sessionId) ?? 0
    while (from < last) {
      const to = Math.min(last, from + WINDOW)
      for (const row of window.all(sessionId, from, to) as { payload: string }[]) {
        for (const [pageId, title] of titlesIn(row.payload)) {
          let pages = titles.get(sessionId)
          if (!pages) titles.set(sessionId, (pages = new Map()))
          pages.set(pageId, title)
        }
      }
      from = to
      readTo.set(sessionId, from)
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
