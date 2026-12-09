import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import { cancelMirrors, clearFencedMirrors, fencedClearOf } from './mirror'
import type { CheckpointStore } from './checkpoint'
import type { DriverCtx } from './drivers/types'

/**
 * The boot's clearing of old fenced Work copies, as a real registry start meets it (docs/agents/workspace-links.md
 * "THE MIRROR IS A READ"; R2-S1, R2-S5): each code checkout is cleared on its own, a start there waits for its own
 * checkout alone, and a checkout is admitted only when its scan and every needed removal succeeded.
 */
const started: string[] = []
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: DriverCtx) => {
        started.push(ctx.session.cwd)
        return {
          send: async () => ctx.emit({ type: 'status', status: 'running' }),
          interrupt: () => {},
          dispose: async () => {}
        }
      }
    }
  }
}))
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return { ...fs, readdir: vi.fn(fs.readdir) }
})

let root: string
let db: ReturnType<typeof openDb>
let registry: SessionRegistry
let store: Store
const real = vi.mocked(readdir).getMockImplementation()!
beforeEach(() => {
  started.length = 0
  root = mkdtempSync(join(tmpdir(), 'tc-fenced-clear-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  registry.checkpoints = { ensure: async () => {} } as unknown as CheckpointStore
})
afterEach(async () => {
  vi.mocked(readdir).mockImplementation(real)
  cancelMirrors()
  await registry.close()
  db.close()
  for (const dir of [join(root, 'a', '.temp-code', 'refs'), join(root, 'b', '.temp-code', 'refs')]) if (existsSync(dir)) chmodSync(dir, 0o755)
  rmSync(root, { recursive: true, force: true })
})

const flush = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** The app's whole digest header for a thread, as writeThreadDigest wrote it. */
const digest = (id: string): string =>
  `---\ntitle: "Acme export"\ntype: implementation\nprovider: claude · claude-opus-5-5\nstatus: idle\nupdated: 2026-12-01T10:00:00.000Z\nsessionId: ${id}\n---\n\ninvoice total 40k`

/** Two code checkouts with a project each, and a marked build (inside the Work fence) of A's. */
async function twoCheckouts(): Promise<{ a: string; b: string; pa: string; pb: string; marked: string }> {
  const [a, b] = [join(root, 'a'), join(root, 'b')]
  mkdirSync(a)
  mkdirSync(b)
  const pa = await registry.createProject((await registry.createWorkspace(a, 'A')).id, 'A', 'local')
  const pb = await registry.createProject((await registry.createWorkspace(b, 'B')).id, 'B', 'local')
  const marked = await registry.create({ projectId: pa.id, provider: 'claude', title: 'Acme export' })
  db.prepare(`UPDATE sessions SET link_from = ? WHERE id = ?`).run(JSON.stringify({ host: '', workspaceId: 'job', by: 'thread' }), marked.id)
  // The row read back into the registry's index (as statusWake.test.ts does).
  store.updateSession(marked.id, { title: 'Acme export' })
  expect(registry.get(marked.id)?.linkFrom?.by).toBe('thread')
  await flush()
  started.length = 0
  return { a, b, pa: pa.id, pb: pb.id, marked: marked.id }
}

it("a start in B goes while A's clearing is still blocked; A's start waits for its own and goes once it is clear (R2-S5)", async () => {
  const { a, b, pa, pb } = await twoCheckouts()
  let go!: () => void
  const gate = new Promise<void>((r) => (go = r))
  vi.mocked(readdir).mockImplementation((async (...args: Parameters<typeof readdir>) => {
    if (String(args[0]).startsWith(a)) await gate
    return real(...args)
  }) as never)
  const pass = clearFencedMirrors(registry)
  const inB = await registry.create({ projectId: pb, provider: 'claude' })
  await registry.send(inB.id, 'work in B')
  await flush()
  expect(started).toEqual([b])
  const inA = await registry.create({ projectId: pa, provider: 'claude' })
  void registry.send(inA.id, 'work in A')
  await flush()
  expect(started).toEqual([b])
  go()
  await pass
  await flush()
  expect(started).toEqual([b, a])
})

it('a proven fenced copy that cannot be removed holds its checkout: the start is refused there and goes once it is cleared (R2-S1)', async () => {
  const { a, pa, marked } = await twoCheckouts()
  const refs = join(a, '.temp-code', 'refs')
  mkdirSync(refs, { recursive: true })
  writeFileSync(join(refs, `${marked}.md`), digest(marked))
  // Readable, so the copy is proven; read-only, so its removal fails.
  chmodSync(refs, 0o555)
  await clearFencedMirrors(registry)
  const inA = await registry.create({ projectId: pa, provider: 'claude' })
  await registry.send(inA.id, 'work in A')
  await flush()
  expect(started).toEqual([])
  expect(registry.eventsAfter(inA.id, 0).some((r) => r.event.type === 'error' && /could not clear/.test((r.event as { message: string }).message))).toBe(true)
  expect(existsSync(join(refs, `${marked}.md`))).toBe(true)
  chmodSync(refs, 0o755)
  await registry.send(inA.id, 'again')
  await flush()
  expect(started).toEqual([a])
  expect(existsSync(join(refs, `${marked}.md`))).toBe(false)
})

it('a folder that cannot be read holds its checkout; one that is not there is clear (R2-S1)', async () => {
  const { a, b } = await twoCheckouts()
  const refs = join(a, '.temp-code', 'refs')
  mkdirSync(refs, { recursive: true })
  chmodSync(refs, 0o000)
  await clearFencedMirrors(registry)
  expect(await fencedClearOf([a], 1_000)).toMatch(/could not clear/)
  expect(await fencedClearOf([b], 1_000)).toBeNull()
})

it('a retry after a failed clearing that hangs is still bounded by the one deadline (R2-S5)', async () => {
  const { a, marked } = await twoCheckouts()
  const refs = join(a, '.temp-code', 'refs')
  mkdirSync(refs, { recursive: true })
  writeFileSync(join(refs, `${marked}.md`), digest(marked))
  chmodSync(refs, 0o555)
  await clearFencedMirrors(registry)
  // The retry's read never answers.
  vi.mocked(readdir).mockImplementation((async (...args: Parameters<typeof readdir>) => {
    if (String(args[0]).startsWith(a)) await new Promise(() => {})
    return real(...args)
  }) as never)
  const t0 = Date.now()
  expect(await fencedClearOf([a], 200)).toMatch(/still holds old Work copies/)
  expect(Date.now() - t0).toBeLessThan(2_000)
})
