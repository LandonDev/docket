import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { configure } from 'aliax-core'
import type { SessionMeta } from '@shared/events'
import { PUSH_COALESCE_MS } from '@shared/wireBudgets'
import type { RunningServer } from './index'
import { localUrl, openClient, seedConnectHost, type ProbeClient, type ProbeSeed } from '../../../scripts/lib/connectProbe'

/**
 * A thread's meta over a real socket of a real server: one that says what the socket was last sent is not sent again
 * (wire.ts `PushCoalescer.unsent`), and every answer to the socket makes the next one go whatever it says, since the
 * answer may hold a newer meta than the last push. The thread list is answered by its own send, not `sendFrame`: it
 * is held to the same rule here, on the server's own wiring.
 */
let root: string
let server: RunningServer
let seed: ProbeSeed
let window: ProbeClient
const got: SessionMeta[] = []

/** Long enough for a waiting meta's window to close and its frame to cross the loopback socket. */
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, PUSH_COALESCE_MS * 3))
/** The registry says the thread's meta again, as it does for a change that does not reach its row. */
const sayAgain = (): void => server.registry.refreshOwnMeta([seed.unfocused])
const told = (): number => got.filter((m) => m.id === seed.unfocused).length

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'tc-status-pushes-'))
  process.env.TEMP_CODE_WARM_HARNESS = '0'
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
  const { startServer } = await import('./index')
  server = await startServer(join(root, 'app.db'), { claimShim: false, remotePort: 0, appPath: root })
  seed = await seedConnectHost(server, root)
  window = await openClient(localUrl(server), 10_000, {
    onPush: (frame) => {
      const push = frame as { push?: string; session?: SessionMeta; sessions?: SessionMeta[] }
      if (push.push === 'session' && push.session) got.push(push.session)
      if (push.push === 'sessions') got.push(...(push.sessions ?? []))
    }
  })
  // The seed's own metas and boot's leave the socket first.
  await settle()
  await settle()
}, 60_000)

afterAll(async () => {
  window?.close()
  await server?.close()
  if (root) rmSync(root, { recursive: true, force: true })
}, 30_000)

describe('a thread\'s meta over the server\'s own socket', () => {
  it('is sent once when it is said again unchanged, and again after any answer to the socket', async () => {
    sayAgain()
    await settle()
    const first = told()
    expect(first).toBeGreaterThanOrEqual(1)

    // Said again, the same bytes, with nothing answered between: not sent.
    sayAgain()
    sayAgain()
    await settle()
    expect(told()).toBe(first)

    // The thread list answered (its own send, past `sendFrame`): the window may hold a newer meta than the last
    // push, so the same meta goes again.
    const list = await window.request('session.list', {}, 10_000)
    expect(list.frame?.ok).toBe(true)
    sayAgain()
    await settle()
    expect(told()).toBe(first + 1)
    sayAgain()
    await settle()
    expect(told()).toBe(first + 1)

    // An ordinary answer through `sendFrame` does the same.
    const away = await window.request('away.get', {}, 10_000)
    expect(away.frame?.ok).toBe(true)
    sayAgain()
    await settle()
    expect(told()).toBe(first + 2)
    sayAgain()
    await settle()
    expect(told()).toBe(first + 2)
  })

  it('a meta that changed is sent with no answer between', async () => {
    const before = told()
    await server.registry.rename(seed.unfocused, 'Tidy the lane gate again')
    await settle()
    expect(told()).toBeGreaterThan(before)
    expect(got.filter((m) => m.id === seed.unfocused).at(-1)?.title).toBe('Tidy the lane gate again')
  })
})
