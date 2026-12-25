import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HOST_FEATURES } from '@shared/capabilities'
import { ClientRequestSchema } from '@shared/contract'
import type { MemoryExchangeParams } from '@shared/contract-memory'
import { MEMORY_LAG_MAX_WAIT_MS, MemorySync, handleMemory, type MemorySyncDeps } from './memorySync'

/**
 * An unchanged list crosses as its digest (docs/box.md "Memory: synced both ways"): the box compares every file as
 * always, over the list it holds. Two drivers and the box, over a link that round-trips each request through the
 * contract's schema.
 */

const T0 = Date.UTC(2026, 9, 21, 12, 0, 0)
const PLAN = '.claude/plans/one.md'
let root = ''
let boxHome = ''
let macHome = ''
let box: MemorySync

const put = (home: string, rel: string, body: string, mtime: number): void => {
  mkdirSync(dirname(join(home, rel)), { recursive: true })
  writeFileSync(join(home, rel), body)
  utimesSync(join(home, rel), new Date(mtime), new Date(mtime))
}
const read = (home: string, rel: string): string => readFileSync(join(home, rel), 'utf8')

const sync = (id: string, home: string, over: Partial<MemorySyncDeps> = {}): MemorySync => {
  const rows = new Map<string, string>()
  return new MemorySync({
    environmentId: id,
    store: { getSetting: (key) => rows.get(key) ?? null, setSetting: (key, value) => void (value === null ? rows.delete(key) : rows.set(key, value)) },
    peers: { get: () => undefined, all: () => [] },
    dataDir: join(root, `data-${id}`),
    pathMap: () => ({ roots: {}, prefixes: {} }),
    home: () => home,
    hostName: () => id,
    pressure: async () => null,
    lag: () => 0,
    log: () => {},
    ...over
  })
}

/** A computer that drives a round with the box; `rounds` holds what each `memory.exchange` of it carried. */
const driver = (id: string, home: string, features: readonly string[] | null = HOST_FEATURES, over: Partial<MemorySyncDeps> = {}) => {
  const sent: MemoryExchangeParams[] = []
  const hook: { before?: () => void } = {}
  let seq = 0
  const link = {
    id: 'env_box',
    env: { name: 'box' },
    connected: true,
    features,
    request: async (method: string, params: unknown) => {
      if (method === 'memory.exchange') {
        sent.push(params as MemoryExchangeParams)
        hook.before?.()
      }
      const out = await handleMemory(ClientRequestSchema.parse(JSON.parse(JSON.stringify({ id: `r${++seq}`, method, params }))), box)
      return JSON.parse(JSON.stringify(out.handled ? out.result : null)) as unknown
    }
  }
  const mine = sync(id, home, { peers: { get: () => link as never, all: () => [link as never] }, ...over })
  /** One sync, and what its exchanges carried: `whole` or `digest`. */
  const round = async (): Promise<string[]> => {
    sent.length = 0
    await mine.syncWith('env_box')
    expect((await mine.status()).environments[0].error).toBeNull()
    return sent.map((p) => (p.entries ? 'whole' : 'digest'))
  }
  return { round, sent, hook }
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'tc-memdigest-')))
  boxHome = join(root, 'box')
  macHome = join(root, 'mac')
  box = sync('env_box', boxHome)
  put(macHome, PLAN, 'a plan', T0)
  put(boxHome, '.codex/AGENTS.md', 'rules', T0)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** The Mac in step with the box: its last round sent the digest alone. */
const settled = async (over: Partial<MemorySyncDeps> = {}) => {
  const mac = driver('env_mac', macHome, HOST_FEATURES, over)
  expect(await mac.round()).toEqual(['whole'])
  expect(await mac.round()).toEqual(['whole'])
  expect(await mac.round()).toEqual(['digest'])
  return mac
}

describe('the digest of an unchanged list', () => {
  it('an unchanged round sends no entries and no tombstones; its generation and the journals still go', async () => {
    const cwd = join(root, 'repo')
    put(cwd, '.temp-code/PROJECT.md', '# Project\n\n## Log\n- 2026-10-21 — a line\n', T0)
    const mac = await settled({ journals: () => [{ linkId: 'link-1', cwd }] })
    const [first] = mac.sent
    expect(first).not.toHaveProperty('entries')
    expect(first).not.toHaveProperty('tombstones')
    expect(first.journals).toMatchObject([{ linkId: 'link-1' }])
    expect(await mac.round()).toEqual(['digest'])
    expect(mac.sent[0].generation).not.toBe(first.generation)
    expect(mac.sent[0].digest).toBe(first.digest)
  })

  it('a change on the driver goes whole, and lands', async () => {
    const mac = await settled()
    put(macHome, PLAN, 'a new plan', T0 + 1000)
    expect(await mac.round()).toEqual(['whole'])
    expect(read(boxHome, PLAN)).toBe('a new plan')
    expect(await mac.round()).toEqual(['digest'])
  })

  it('a change on the box reaches the driver in a digest round, as does a third computer\'s note', async () => {
    const mac = await settled()
    put(boxHome, PLAN, 'the box\'s plan', T0 + 1000)
    expect(await mac.round()).toEqual(['digest'])
    expect(read(macHome, PLAN)).toBe('the box\'s plan')
    await mac.round()
    const otherHome = join(root, 'other')
    put(otherHome, '.claude/plans/third.md', 'from the third', T0)
    await driver('env_other', otherHome).round()
    expect(await mac.round()).toEqual(['digest'])
    expect(read(macHome, '.claude/plans/third.md')).toBe('from the third')
  })

  it('a deletion crosses both ways', async () => {
    const mac = await settled()
    rmSync(join(macHome, PLAN))
    expect(await mac.round()).toEqual(['whole'])
    expect(mac.sent[0].tombstones).toMatchObject([{ relPath: PLAN }])
    expect(existsSync(join(boxHome, PLAN))).toBe(false)
    expect(await mac.round()).toEqual(['digest'])
    rmSync(join(boxHome, '.codex/AGENTS.md'))
    // The round after it, for the copy the box kept of the note it deleted, has a new list.
    expect(await mac.round()).toEqual(['digest', 'whole'])
    expect(existsSync(join(macHome, '.codex/AGENTS.md'))).toBe(false)
  })

  it('a file changed while its digest is on the way goes in the next round', async () => {
    const mac = await settled()
    mac.hook.before = () => put(macHome, PLAN, 'written meanwhile', T0 + 1000)
    expect(await mac.round()).toEqual(['digest'])
    mac.hook.before = undefined
    expect(read(boxHome, PLAN)).toBe('a plan')
    expect(await mac.round()).toEqual(['whole'])
    expect(read(boxHome, PLAN)).toBe('written meanwhile')
  })

  it('a box that restarted, or dropped its lists when a computer was unlinked, gets the whole list in the same round', async () => {
    const mac = await settled()
    box.close()
    box = sync('env_box', boxHome)
    put(boxHome, PLAN, 'written while it was down', T0 + 1000)
    expect(await mac.round()).toEqual(['digest', 'whole'])
    expect(read(macHome, PLAN)).toBe('written while it was down')
    await mac.round()
    expect(await mac.round()).toEqual(['digest'])
    box.dropHeld()
    expect(await mac.round()).toEqual(['digest', 'whole'])
    expect(await mac.round()).toEqual(['digest'])
  })

  it('an old box, which names no such feature, is sent the whole list every round', async () => {
    for (const features of [null, HOST_FEATURES.filter((f) => f !== 'memory.digest')]) {
      const mac = driver('env_mac', macHome, features)
      for (let i = 0; i < 3; i++) expect(await mac.round()).toEqual(['whole'])
      expect(mac.sent[0]).not.toHaveProperty('digest')
    }
  })
})

describe('the box', () => {
  const sha256 = 'a'.repeat(64)
  const params = (over: Partial<MemoryExchangeParams>): MemoryExchangeParams => ({ from: 'env_mac', home: '/Users/him', generation: 'g', ...over })
  const list = { entries: [{ relPath: PLAN, size: 1, sha256, mode: 0o644, mtime: T0 }], tombstones: [] }

  it('answers an old sender, which names no digest, every round', async () => {
    for (let i = 0; i < 2; i++) expect(await box.handleExchange(params(list))).toMatchObject({ pull: [PLAN], push: [{ relPath: '.codex/AGENTS.md' }] })
  })

  it('asks for the whole list on a digest that does not match, and never takes a sender\'s word for one', async () => {
    const told = 'f'.repeat(64)
    expect(await box.handleExchange(params({ digest: told }))).toEqual({ sendWhole: true })
    await box.handleExchange(params({ ...list, digest: told }))
    expect(await box.handleExchange(params({ digest: told }))).toEqual({ sendWhole: true })
    await expect(box.handleExchange(params({}))).rejects.toThrow('neither a list nor a digest')
  })

  it('a busy box that takes an exchange after 15 minutes takes the whole list that follows a digest it could not use', async () => {
    let now = T0
    box = sync('env_box', boxHome, { now: () => now, lag: () => 500 })
    now += MEMORY_LAG_MAX_WAIT_MS
    expect(await box.handleExchange(params({ digest: 'f'.repeat(64) }))).toEqual({ sendWhole: true })
    expect(await box.handleExchange(params(list))).toMatchObject({ pull: [PLAN] })
    await expect(box.handleExchange(params(list))).rejects.toThrow('later')
  })
})
