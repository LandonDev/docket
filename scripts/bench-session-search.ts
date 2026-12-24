/**
 * What one plain search (`session.search`) costs the host's main loop, and how many message rows it answers
 * (docs/agents/search-across-hosts.md):
 *
 *   bun run script:bench-session-search
 *
 * It makes its own store in the temp folder (24,000 threads, 6,000 notes of about 2 kB, 10,000 messages) and drops it
 * at the end. `loop` is the time the loop was busy, waits on the reader worker left out; `wall` is the whole answer.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import type { SessionMeta } from '../src/shared/events'
import { openDb, Store } from '../src/main/server/db'
import { EventReader } from '../src/main/server/dbWorkers'

const THREADS = 24_000
const NOTES = 6_000
const RUNS = 40

const root = mkdtempSync(join(tmpdir(), 'bench-session-search-'))
const path = join(root, 'bench.db')
const db = openDb(path)
const reader = new EventReader(path)
const keepAlive = setInterval(() => {}, 60_000)
try {
  await reader.ready
  const store = new Store(db, { reader })
  const filler = 'Decisions kept, State moves on, Pointers name a file and a branch. '.repeat(30)
  db.exec('BEGIN')
  for (let i = 0; i < THREADS; i++) {
    store.insertSession({
      id: `t${i}`, parentId: null, projectId: null, workspaceId: 'w', threadType: 'chat', planPath: null, provider: 'claude', model: 'm', reasoning: 'high',
      agentType: 'implementer', title: `Thread ${i}`, cwd: '/tmp', status: 'idle', pinned: false, archived: false, fast: false, ultrafast: false, context1m: false,
      busySince: null, pausedAt: null, frozenActiveElapsed: null, threadRules: null, permission: 'edits', nativeId: null, createdAt: i, updatedAt: i
    } as unknown as SessionMeta)
    // `common` is in 300 notes, `rare` in one.
    if (i < NOTES) store.setSessionNotes(`t${i}`, `${filler}${i % 20 === 0 ? 'common' : ''} ${i === 7 ? 'rare' : ''}`, i)
  }
  db.exec('COMMIT')
  for (let i = 0; i < 10_000; i++) store.appendEvent(`t${i}`, { type: 'user-text', text: `A message about item ${i} ${i % 10 === 0 ? 'common' : ''} ${i === 9 ? 'rare' : ''}` })
  store.flushEvents()

  const median = (xs: number[]): number => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]!
  for (const [query, limit] of [['common', 200], ['common', 60], ['rare', 200], ['nowhere', 200]] as const) {
    const loop: number[] = []
    const wall: number[] = []
    let found = await store.searchEvents({ query, limit })
    for (let i = 0; i < RUNS; i++) {
      await new Promise((r) => setTimeout(r, 5))
      const from = performance.eventLoopUtilization()
      const at = performance.now()
      found = await store.searchEvents({ query, limit })
      wall.push(performance.now() - at)
      loop.push(performance.eventLoopUtilization(from).active)
    }
    const notes = found.hits.filter((h) => h.source === 'notes').length
    console.log(`${query.padEnd(8)} limit ${String(limit).padEnd(4)} loop ${median(loop).toFixed(1).padStart(5)} ms  wall ${median(wall).toFixed(1).padStart(5)} ms  notes ${notes}  messages ${found.hits.length - notes}  truncated ${found.truncated}`)
  }
} finally {
  clearInterval(keepAlive)
  await reader.stop()
  db.close()
  rmSync(root, { recursive: true, force: true })
}
