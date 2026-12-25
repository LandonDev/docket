import type { DatabaseSync } from 'node:sqlite'
import type { AwayCursor, AwayHistoryRow } from '@shared/contract-awayHistory'
import { AwayNoticeSchema } from '@shared/events'
import { VISIBLE, type Store } from './db'
import type { EventReader } from './dbWorkers'
import type { SessionRegistry } from './sessions'

// Index only coordinates. Read the notice itself and its current owner at
// delivery, so a move, deletion or rename cannot leave a second copy here.
const ranges = `SELECT id, max(
  coalesce((SELECT max(seq) FROM events WHERE session_id=s.id),0),
  coalesce((SELECT max(seq) FROM cold.events WHERE session_id=s.id),0)
) AS hi FROM sessions s WHERE ${VISIBLE}`

const scan = (table: string) => `
  SELECT e.session_id sessionId, e.seq, e.ts FROM json_each(?) r
  CROSS JOIN ${table} e ON e.session_id = r.key
    AND e.seq > r.value ->> 0 AND e.seq <= r.value ->> 1
  WHERE instr(e.payload, '"away"') AND json_valid(e.payload)
    AND json_extract(e.payload,'$.type') = 'notice'
    AND json_extract(e.payload,'$.kind') = 'away'`

const read = `SELECT s.title, s.thread_type threadType, s.provider, s.model,
    w.name workspace, p.name project, coalesce(e.payload, c.payload) payload
  FROM sessions s LEFT JOIN workspaces w ON w.id=s.workspace_id
  LEFT JOIN projects p ON p.id=s.project_id
  LEFT JOIN events e ON e.session_id=s.id AND e.seq=?2 AND e.ts=?3
  LEFT JOIN cold.events c ON c.session_id=s.id AND c.seq=?2 AND c.ts=?3
  WHERE s.id=?1 AND ${VISIBLE}`

const order = (a: AwayCursor, b: AwayCursor) =>
  b.ts - a.ts || (a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : b.seq - a.seq)

export function createAwayHistory(
  db: DatabaseSync,
  reader: Pick<EventReader, 'available' | 'query'>,
  host: string,
  store: Pick<Store, 'flushEvents'>,
  registry: Pick<SessionRegistry, 'knows'>
) {
  let through = new Map<string, number>()
  let index: AwayCursor[] = []
  let loading: Promise<void> | undefined

  // The first explicit open reads both files on a worker. Further opens
  // scan only appended ranges. A hot/cold transfer can expose both copies.
  async function refresh() {
    store.flushEvents()
    if (!reader.available) throw Error('Away history reader unavailable')
    const high = new Map(
      (await reader.query<{ id: string; hi: number }>(ranges, [], { read: 'away-history' })).map((r) => [r.id, r.hi])
    )
    const changes = new Map<string, number[]>()
    for (const [id, hi] of high) {
      const old = through.get(id) ?? 0
      if (hi !== old) changes.set(id, [hi < old ? 0 : old, hi])
    }
    const keep = index.filter(
      (r) => high.has(r.sessionId) && high.get(r.sessionId)! >= through.get(r.sessionId)!
    )
    if (changes.size) {
      const params = JSON.stringify(Object.fromEntries(changes))
      const rows = await reader.query<AwayCursor>(
        `${scan('events')} UNION ${scan('cold.events')}`,
        [params, params],
        { read: 'away-history' }
      )
      keep.push(...rows)
      keep.sort(order)
    }
    index = keep
    through = high
  }

  return async (before?: AwayCursor) => {
    if (!before || !through.size) {
      loading ??= refresh().finally(() => {
        loading = undefined
      })
      await loading
    }
    const rows: AwayHistoryRow[] = []
    const stmt = db.prepare(read)
    let last: AwayCursor | null = null
    for (const ref of index) {
      if (before && order(ref, before) <= 0) continue
      const { sessionId, seq, ts } = ref
      if (!registry.knows(sessionId)) continue
      const source = stmt.get({ 1: sessionId, 2: seq, 3: ts })
      if (!source?.payload) continue
      const { payload, ...meta } = source
      const event = JSON.parse(String(payload))
      if (event?.type !== 'notice' || event.kind !== 'away') continue
      const away = AwayNoticeSchema.safeParse(event.away)
      if (!away.success) continue
      if (rows.length === 100) return { host, rows, next: last }
      rows.push({ ...ref, ...meta, away: away.data } as AwayHistoryRow)
      last = ref
    }
    return { host, rows, next: null }
  }
}
