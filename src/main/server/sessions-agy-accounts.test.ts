import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '@shared/events'
import { openDb, Store } from './db'
import { LIMIT_CONTINUE_DELAY_MS, SessionRegistry, type AccountRouter } from './sessions'

/**
 * An Antigravity thread's Google account (docs/agents/antigravity.md "Holding and switching"): it keeps the account it has through a
 * quota stop and resumes there at the reset; it moves only by his pick, or by the switch he turned on, never off a pin.
 * Fake windows only: no agy, no Google account.
 */
const emits = new Map<string, (event: AgentEvent) => void>()
const sends: { id: string; text: string }[] = []
vi.mock('./drivers', () => {
  const driver = (id: string) => ({
    id,
    start: async (ctx: { session: { id: string }; emit: (event: AgentEvent) => void }) => {
      emits.set(ctx.session.id, ctx.emit)
      return {
        send: async (text: string) => void sends.push({ id: ctx.session.id, text }),
        interrupt: () => {},
        dispose: async () => {}
      }
    }
  })
  return { BUILT_IN_DRIVERS: { claude: driver('claude'), antigravity: driver('antigravity') } }
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const settle = () => sleep(LIMIT_CONTINUE_DELAY_MS + 200)
const WORK = 'work@env_box'
const HOME = 'home@env_box'

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let now: number
/** Which of this host's two Google accounts has room. */
let room: Record<string, boolean>
const failovers: string[] = []
const signedOut: string[] = []

/** This host's accounts as the registry asks them: the thread's own, else the first with room the pick does not avoid. */
const router = (): AccountRouter => ({
  routeFor: (meta, pin, opts) => {
    const account = pin?.name ?? [meta.account, WORK, HOME].find((a) => a && !opts?.avoid?.includes(a) && (a === meta.account ? !opts?.avoid : room[a])) ?? null
    return { route: account ? { account, pin: pin !== null } : null, current: account }
  },
  failover: async (id) => {
    failovers.push(id)
    return null
  },
  hasRoom: (_p, _m, account) => room[account ?? ''] === true,
  roomElsewhere: (_p, _m, account) => Object.entries(room).some(([name, has]) => name !== account && has),
  capLiftsAt: () => null,
  opensAt: () => now + 3_600_000
})

beforeEach(async () => {
  emits.clear()
  sends.length = 0
  failovers.length = 0
  signedOut.length = 0
  room = { [WORK]: false, [HOME]: true }
  now = Date.now()
  root = await mkdtemp(join(tmpdir(), 'tc-agy-accounts-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  registry.limitClock = () => now
  registry.limits = router()
  registry.accountKnown = (provider, name) => provider === 'antigravity' && (name === WORK || name === HOME)
  registry.agySignedOut = (account) => void signedOut.push(account)
})
afterEach(async () => {
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

/** An Antigravity thread on the work account, settled after its first turn. */
async function agyThread(provider: 'antigravity' | 'claude' = 'antigravity'): Promise<string> {
  const session = await registry.create({ cwd: root, provider, model: provider === 'antigravity' ? 'gemini-3-pro' : 'claude-sonnet-5-5' })
  store.updateSession(session.id, { account: WORK })
  await registry.send(session.id, 'hello')
  emits.get(session.id)!({ type: 'status', status: 'idle' })
  return session.id
}

async function fail(id: string, error: AgentEvent): Promise<void> {
  const emit = emits.get(id)!
  emit({ type: 'status', status: 'running' })
  emit(error)
  emit({ type: 'status', status: 'idle' })
  await settle()
}

const QUOTA: AgentEvent = { type: 'error', message: "You've reached your quota", limit: { window: '5h' } }
const continues = (id: string) => sends.filter((s) => s.id === id && s.text.includes('<continue-run>'))

describe('an Antigravity quota stop', () => {
  it('with the switch off keeps its account, asks no failover, and resumes there at the reset', async () => {
    registry.setLimitSettings({ agySwitch: false })
    const id = await agyThread()
    await fail(id, QUOTA)
    expect(failovers).toEqual([])
    expect(store.getSession(id)?.account).toBe(WORK)
    // Another account has room, which the strip offers him, but the thread may not move there: nothing goes on yet.
    expect(registry.get(id)?.failure).toMatchObject({ roomElsewhere: true, resume: { state: 'owed' } })
    await registry.resumer.tick()
    expect(continues(id)).toHaveLength(0)
    // The work account's window resets: the thread goes on, on it.
    room[WORK] = true
    await registry.resumer.tick()
    expect(continues(id)).toHaveLength(1)
    expect(store.getSession(id)?.account).toBe(WORK)
  })

  it('with the switch unset moves to the account with room and goes on', async () => {
    const id = await agyThread()
    await fail(id, QUOTA)
    await sleep(100)
    expect(failovers).toEqual([])
    expect(store.getSession(id)?.account).toBe(HOME)
    expect(continues(id)).toHaveLength(1)
  })

  it('with the switch on never leaves a pin', async () => {
    const id = await agyThread()
    registry.pinOf = () => ({ name: WORK, level: 'project' })
    await fail(id, QUOTA)
    expect(store.getSession(id)?.account).toBe(WORK)
    expect(continues(id)).toHaveLength(0)
  })

  it('the switch is on until he turns it off, and his off stays off', () => {
    expect(registry.limitSettings().agySwitch).toBe(true)
    expect(registry.setLimitSettings({ agySwitch: false }).agySwitch).toBe(false)
    expect(registry.limitSettings().agySwitch).toBe(false)
  })
})

describe('his pick of a Google account', () => {
  it('moves an unpinned Antigravity thread to it for its next start', async () => {
    const id = await agyThread()
    expect(await registry.reroute(id, HOME)).toEqual({ account: HOME, moved: true })
    expect(store.getSession(id)?.account).toBe(HOME)
  })

  it('is refused for an account this computer does not hold, under a pin, or on another provider', async () => {
    const id = await agyThread()
    await expect(registry.reroute(id, 'home@env_mac')).rejects.toThrow('no Google account home@env_mac on this computer')
    registry.pinOf = () => ({ name: WORK, level: 'workspace' })
    await expect(registry.reroute(id, HOME)).rejects.toThrow('a pin applies to this thread')
    const claude = await agyThread('claude')
    await expect(registry.reroute(claude, HOME)).rejects.toThrow('only an Antigravity thread takes a picked account')
    expect(store.getSession(id)?.account).toBe(WORK)
  })
})

it('agy refusing the account marks it signed out at once', async () => {
  const id = await agyThread()
  await fail(id, { type: 'error', message: 'Authentication required' })
  expect(registry.get(id)?.failure?.kind).toBe('oauth_expired')
  expect(signedOut).toEqual([WORK])
})
