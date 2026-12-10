import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { whileInstalling } from './drivers/installGate'
import { SessionRegistry } from './sessions'

/**
 * A launch waits while its app's installer runs (drivers/installGate.ts), and each launch stamps the app version it
 * booted on the thread's row (`sessions.app_version`), which the Doctor counts for "threads still on" an older one.
 */

const started: string[] = []
const installed = { version: '2.1.280' as string | null }

vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: { session: { id: string } }) => {
        started.push(ctx.session.id)
        return { send: async () => {}, interrupt: () => {}, dispose: async () => {} }
      }
    }
  }
}))
vi.mock('./drivers/binaries', async () => ({
  ...(await vi.importActual<typeof import('./drivers/binaries')>('./drivers/binaries')),
  launchVersion: async () => installed.version
}))

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
beforeEach(async () => {
  started.length = 0
  installed.version = '2.1.280'
  root = await mkdtemp(join(tmpdir(), 'tc-app-version-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
})
afterEach(async () => {
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

it("stamps the version each launch booted, and counts live threads by it", async () => {
  const old = await registry.create({ cwd: root, provider: 'claude' })
  await registry.send(old.id, 'hi')
  await vi.waitFor(() => expect(store.sessionAppVersion(old.id)).toEqual({ provider: 'claude', version: '2.1.280' }))
  installed.version = '2.1.320'
  const fresh = await registry.create({ cwd: root, provider: 'claude' })
  await registry.send(fresh.id, 'hi')
  await vi.waitFor(() => expect(registry.liveAppVersions()).toEqual({ claude: { '2.1.280': 1, '2.1.320': 1 } }))
  // The column is the host's: the meta does not carry it, and stamping is no edit.
  expect(registry.get(old.id)).not.toHaveProperty('appVersion')
})

it('a launch waits while the app installs, and boots once the installer ends', async () => {
  let finish!: () => void
  const update = whileInstalling('claude', () => new Promise<void>((resolve) => (finish = resolve)))
  const session = await registry.create({ cwd: root, provider: 'claude' })
  const sent = registry.send(session.id, 'hi')
  await new Promise((r) => setTimeout(r, 50))
  expect(started).toEqual([])
  finish()
  await update
  await sent
  expect(started).toEqual([session.id])
})
