import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { openDb, Store } from '../../src/main/server/db'
import { meta } from '../../src/main/server/wireWorkload'
import type { SessionMeta } from '../../src/shared/events'

/** The two fixture masters of the menu bar item's proofs, and what its menu must say of them. */
export const TRAY_SEED = {
  needs: { id: 'tray-master-needs', title: 'Docket Philosophy', says: 'Pick a board look from the three' },
  works: { id: 'tray-master-works', title: 'Sky release', says: 'Landing the last three lanes, then the gate (4\u00A0min\u00A0ago)' },
  needId: 'n1'
} as const

/**
 * Writes a fresh database with two masters and no work to run. "Docket
 * Philosophy" raised a needs-you item, so it sorts first and lights the
 * glyph. "Sky release" has a batch thread queued behind a thread that never
 * ran (so nothing ever boots), which makes it a master at work: its row says
 * its own status line and that line's age.
 */
export function seedTrayMasters(dbPath: string, dataDir: string, now = Date.now()): void {
  const cwd = join(dataDir, 'workspace')
  mkdirSync(cwd, { recursive: true })
  const store = new Store(openDb(dbPath))
  const MIN = 60_000
  store.insertWorkspace({ id: 'w1', name: 'Fixtures', path: cwd, git: false, createdAt: now - 60 * MIN })
  store.insertProject({ id: 'p1', workspaceId: 'w1', name: 'Fixtures', mode: 'local', branch: 'main', cwd, archived: false, createdAt: now - 60 * MIN })

  const thread = (id: string, patch: Partial<SessionMeta>): SessionMeta =>
    meta(id, { projectId: 'p1', workspaceId: 'w1', cwd, threadType: 'chat', status: 'idle', createdAt: now - 50 * MIN, updatedAt: now - 5 * MIN, ...patch })
  const notes = (line: string): string => `## Goal\n\nA fixture master for the menu bar item's proof.\n\n## State\n\n${line}\n`

  const { needs, works, needId } = TRAY_SEED
  store.insertSession(thread(needs.id, { title: needs.title, isMaster: true }))
  store.setSessionNotes(needs.id, notes('Waiting on your pick of a board look'), now - 12 * MIN)
  store.setSetting(`batch:${needs.id}`, JSON.stringify({ masterId: needs.id, steps: [], needs: [{ id: needId, title: needs.says, at: now - 12 * MIN }] }))

  store.insertSession(thread(works.id, { title: works.title, isMaster: true }))
  store.setSessionNotes(works.id, notes('Landing the last three lanes, then the gate'), now - 4 * MIN)
  store.insertSession(thread('tray-never-ran', { title: 'Design pass' }))
  store.insertSession(thread('tray-child', { title: 'Lane C: the island menu', threadType: 'implementation', masterId: works.id, status: 'queued', after: 'tray-never-ran' }))
  store.flushEvents()
}
