import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { configure } from 'aliax-core'
import type { AgentEvent, UserTextBy } from '@shared/events'
import { AccountsService } from './accounts'
import { openDb, Store } from './db'
import { givenHost } from './devices/hostRules'
import { SendStoodDown, type DriverCtx, type DriverHandle, type SendOpts } from './drivers/types'
import type { RunningServer } from './index'
import { BootResumer } from './resumeAfterBoot'
import { MAYBE_UNREAD, SessionRegistry } from './sessions'

/**
 * A first start that waited in line when the host stopped, over a start of the real server: no thread of the line goes
 * before the turns the stop cut are back, each starts once, and nobody is told that a message may not have been read.
 */
const boots: string[] = []
const sent: { id: string; text: string }[] = []
vi.mock('./drivers', async (importOriginal) => {
  const real = await importOriginal<typeof import('./drivers')>()
  return {
    ...real,
    BUILT_IN_DRIVERS: {
      ...real.BUILT_IN_DRIVERS,
      claude: {
        ...real.BUILT_IN_DRIVERS.claude,
        start: async (ctx: DriverCtx): Promise<DriverHandle> => {
          const id = ctx.session.id
          boots.push(id)
          await new Promise((r) => setTimeout(r, 30))
          ctx.setNativeId('native-' + id)
          return {
            confirmsSteers: true,
            send: async (text: string, _files?: unknown, opts?: SendOpts) => {
              await Promise.resolve()
              if (opts?.still && !opts.still()) throw new SendStoodDown()
              sent.push({ id, text })
              ctx.emit({ type: 'status', status: 'running' } as AgentEvent)
            },
            interrupt: () => ctx.emit({ type: 'status', status: 'idle' } as AgentEvent),
            alive: () => true,
            dispose: async () => {}
          }
        }
      }
    }
  }
})

/** Runs between the open socket and the resume step: his window is up by then, and the start still waits. */
let inGap: ((registry: SessionRegistry) => Promise<void>) | null = null
vi.mock('./mirror', async (importOriginal) => {
  const real = await importOriginal<typeof import('./mirror')>()
  return { ...real, clearFencedMirrors: async (registry: SessionRegistry) => (await inGap?.(registry), 0) }
})

const HIM: UserTextBy = { kind: 'owner' }
let root: string
let path: string
/** Closed when the file ends: a server's close leaves timers that read its database a little later. */
const servers: { root: string; server?: RunningServer }[] = []

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-boot-hold-'))
  path = join(root, 'app.db')
  servers.push({ root })
  boots.length = 0
  sent.length = 0
  inGap = null
  process.env.TEMP_CODE_WARM_HARNESS = '0'
  mkdirSync(join(root, 'aliax'), { recursive: true })
  configure({
    dataDir: join(root, 'aliax'),
    fetch: async () => {
      throw new Error('no network in tests')
    },
    secrets: { mode: 'chromiumKey', keychainItem: 'Test Safe Storage' },
    appName: 'temp-code-test'
  })
  mkdirSync(join(root, 'out', 'renderer'), { recursive: true })
  writeFileSync(join(root, 'out', 'renderer', 'index.html'), '<!doctype html><html><body></body></html>')
})
afterAll(async () => {
  for (const s of servers) {
    await s.server?.close()
    rmSync(s.root, { recursive: true, force: true })
  }
}, 60_000)

const until = async (met: () => boolean, ms = 10_000): Promise<void> => {
  const end = Date.now() + ms
  while (!met() && Date.now() < end) await new Promise((r) => setTimeout(r, 20))
}

/** A parent at work and its helpers, whose first messages wait behind an update's closed door; then the host stops. */
async function stopped(helpers = 2, also: { rest?: boolean; parentAtRest?: boolean } = {}): Promise<{ parent: string; line: string[]; rest?: string }> {
  const db = openDb(path)
  const registry = new SessionRegistry(new Store(db))
  const parent = await registry.create({ cwd: root, provider: 'claude' })
  if (!also.parentAtRest) await registry.send(parent.id, 'the job', { by: HIM })
  await until(() => !!also.parentAtRest || sent.length === 1)
  registry.scheduler.close('Waits for the update')
  const line: string[] = []
  for (let i = 0; i < helpers; i++) {
    const s = await registry.create({ cwd: root, provider: 'claude', parentId: parent.id })
    await registry.send(s.id, `part ${i}`, { by: { kind: 'thread', sessionId: parent.id } })
    expect(registry.get(s.id)?.status).toBe('queued')
    line.push(s.id)
  }
  const rest = also.rest ? (await registry.create({ cwd: root, provider: 'claude' })).id : undefined
  await registry.close()
  db.close()
  boots.length = 0
  sent.length = 0
  return { parent: parent.id, line, rest }
}

async function start(): Promise<RunningServer> {
  const { startServer } = await import('./index')
  return (servers.at(-1)!.server = await startServer(path, { claimShim: false, remotePort: 0, appPath: root }))
}
const said = (s: RunningServer, id: string): string[] =>
  s.store.eventsAfter(id, 0).flatMap(({ event: e }) => (e.type === 'status' ? [e.status] : e.type === 'notice' && e.message === MAYBE_UNREAD ? ['MAYBE UNREAD'] : e.type === 'user-text' ? ['message'] : []))

const quiet = (ms = 2_000): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** Each thread of the line went once, with its own message, and nobody was told to doubt it. */
function onceEach(s: RunningServer, { parent, line }: { parent: string; line: string[] }): void {
  for (const [i, id] of line.entries()) {
    expect(boots.filter((b) => b === id)).toHaveLength(1)
    expect(sent.filter((m) => m.id === id).map((m) => m.text)).toEqual([expect.stringContaining(`part ${i}`)])
    expect(said(s, id)).not.toContain('MAYBE UNREAD')
  }
  expect(sent.filter((m) => m.id === parent).map((m) => m.text).join()).not.toContain('may not have been read')
}
const allWent = (line: string[]): Promise<void> => until(() => line.every((id) => sent.some((m) => m.id === id)))

describe('a first start held over a restart', () => {
  it('goes once, after the cut turns are back, and nothing is said to be in doubt', async () => {
    const was = await stopped()
    const s = await start()
    await allWent(was.line)
    await quiet()
    onceEach(s, was)
    expect(boots[0]).toBe(was.parent)
  }, 60_000)

  it('goes when no turn was cut', async () => {
    const was = await stopped(1, { parentAtRest: true })
    const s = await start()
    await allWent(was.line)
    await quiet()
    onceEach(s, was)
    expect(boots).toEqual(was.line)
  }, 60_000)

  it('goes when the resume throws', async () => {
    const was = await stopped()
    const run = vi.spyOn(BootResumer.prototype, 'run').mockRejectedValue(new Error('no resume'))
    try {
      const s = await start()
      await allWent(was.line)
      onceEach(s, was)
    } finally {
      run.mockRestore()
    }
  }, 60_000)

  it('goes when the accounts are not read in time', async () => {
    const was = await stopped()
    const read = vi.spyOn(AccountsService.prototype, 'routeNow').mockReturnValue(new Promise<void>(() => {}))
    let given: { mockRestore: () => void } | null = null
    inGap = async () => {
      given = vi.spyOn(givenHost, 'current').mockReturnValue(true as never)
    }
    try {
      const s = await start()
      expect(read).toHaveBeenCalled()
      given!.mockRestore()
      await allWent(was.line)
      await quiet()
      onceEach(s, was)
    } finally {
      read.mockRestore()
    }
  }, 60_000)

  it('stays in line when the server fails part way, and goes once at the next start', async () => {
    const was = await stopped()
    const fail = vi.spyOn(SessionRegistry.prototype, 'startLivenessSweep').mockImplementationOnce(() => {
      throw new Error('no server')
    })
    await expect(start()).rejects.toThrow('no server')
    fail.mockRestore()
    // The process ends here (index.ts `onServerFailed`): nothing it started would have lived.
    await quiet(500)
    expect(boots).toEqual([])
    const s = await start()
    await allWent(was.line)
    await quiet()
    onceEach(s, was)
  }, 60_000)
})

describe('what he does before the resume step', () => {
  /** One act of his while the socket is open and the resume waits: the harness has it at once, and once. */
  async function atOnce(words: string, act: (r: SessionRegistry, ids: { line: string[]; rest: string }) => Promise<string>): Promise<void> {
    const was = await stopped(1, { rest: true })
    let id = ''
    let went = false
    inGap = async (r) => {
      id = await act(r, { line: was.line, rest: was.rest! })
      await until(() => sent.some((m) => m.id === id), 1_500)
      went = sent.some((m) => m.id === id)
    }
    const s = await start()
    await quiet()
    expect(went).toBe(true)
    expect(boots.filter((b) => b === id)).toHaveLength(1)
    expect(sent.filter((m) => m.id === id).map((m) => m.text)).toEqual([expect.stringContaining(words)])
    expect(said(s, id)).not.toContain('MAYBE UNREAD')
    // The turn that was cut still comes back.
    expect(sent.filter((m) => m.id === was.parent).map((m) => m.text)).toEqual([expect.stringContaining('<host-restarted>')])
  }

  it('a message to a thread at rest', () => atOnce('by hand', async (r, { rest }) => (await r.send(rest, 'by hand', { by: HIM }), rest)), 60_000)
  it('Start now on a thread in line', () => atOnce('part 0', async (r, { line }) => (await r.startQueued(line[0]!), line[0]!)), 60_000)
  it('a new thread', () =>
    atOnce('by hand', async (r) => {
      const s = await r.create({ cwd: root, provider: 'claude' })
      await r.send(s.id, 'by hand', { by: HIM })
      return s.id
    }), 60_000)

  it('a message to a thread in line waits behind its first one', async () => {
    const was = await stopped(1)
    inGap = async (r) => void (await r.send(was.line[0]!, 'by hand', { by: HIM }))
    const s = await start()
    await allWent(was.line)
    await quiet()
    onceEach(s, was)
    expect(s.registry.queueList(was.line[0]!).map((m) => m.text)).toEqual(['by hand'])
  }, 60_000)
})
