import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDb, Store } from '../db'
import { SessionRegistry } from '../sessions'
import { generateText, generateTitle } from './title'

/** A registry test that fakes the drivers and forgets the title call, as most do (modelSetup.ts). */
const spawned = vi.hoisted(() => vi.fn())
vi.mock('../drivers', () => ({ BUILT_IN_DRIVERS: {} }))
vi.mock('../childPriority', async (original) => ({
  ...(await original<typeof import('../childPriority')>()),
  spawnClean: (command: string) => {
    spawned(command)
    throw new Error('no process in this test')
  }
}))

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-model-setup-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
})
afterEach(async () => {
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

it('titles a thread without starting a CLI', async () => {
  const s = await registry.create({ provider: 'claude', cwd: root, title: 'Fix the parser' })
  registry.titleFromTask(s.id, 'Fix the parser so that it reads a trailing comma')
  // The real call answers only after it has tried to start the CLI, so a start would be seen by now.
  expect(await generateTitle('Fix the parser')).toBeNull()
  expect(await generateText('Write a commit message')).toBeNull()
  expect(spawned).not.toHaveBeenCalled()
  expect(store.getSession(s.id)?.title).toBe('Fix the parser')
})
