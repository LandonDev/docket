import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { configure } from 'aliax-core'
import { WebSocket } from 'ws'
import type { ServersState, StreamOpenAnswer } from '@shared/contract-servers'
import { FakeServers } from '@shared/servers/fake'
import { windowText } from '@shared/windowProof'
import { delayProxy, type DelayProxy } from '../../../../scripts/lib/testSshd'
import { openDoor, type Door } from '../../servers/door'
import type { RunningServer } from '../index'
import { Window } from './streams.testkit'

/**
 * A terminal of a server a Mac reaches, for a window on that Mac, on two real hosts whose link has a real key: the box,
 * which is home, 50 ms away and back as his is, and the Mac. Each has the fake service behind its real door.
 */
const SECRET = 'isolated-near-test-window'
const AWAY = 50
let root: string
let box: RunningServer
let mac: RunningServer
let line: DelayProxy
const there = new FakeServers({ ids: 'mac_' })
const doors: Door[] = []
const lines: WebSocket[] = []

type Answer = { ok: boolean; result?: any; error?: string }
interface Line {
  ws: WebSocket
  request(method: string, params?: unknown): Promise<Answer>
}
async function dial(url: string, first?: string): Promise<Line> {
  const ws = new WebSocket(url)
  lines.push(ws)
  await new Promise((resolve, reject) => ws.once('open', resolve).once('error', reject))
  if (first) ws.send(first)
  const waiting = new Map<string, (a: Answer) => void>()
  let n = 0
  ws.on('message', (d) => {
    const f = JSON.parse(String(d))
    if (!f.push) waiting.get(f.id)?.(f)
  })
  return { ws, request: (method, params = {}) => new Promise((r) => (waiting.set(`${++n}`, r), ws.send(JSON.stringify({ id: `${n}`, method, params })))) }
}
/** A window's or a phone's socket to the box, as the app opens one: a ticket for the saved key. */
async function keyed(token: string): Promise<Line> {
  const res = await fetch(`http://127.0.0.1:${line.port}/api/ticket`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
  return dial(`ws://127.0.0.1:${line.port}/ws?ticket=${((await res.json()) as { ticket: string }).ticket}`)
}
const key = async (name: string, caps: string[]) => box.remoteAuth.createKey({ name, audience: 'client', caps: caps as never, createdBy: 'local' })
const until = (ok: () => unknown, ms = 20_000): Promise<void> => expect.poll(async () => !!(await ok()), { timeout: ms }).toBe(true) as unknown as Promise<void>

async function host(name: string, fake: FakeServers): Promise<RunningServer> {
  const dir = join(root, name)
  mkdirSync(join(dir, 'servers'), { recursive: true })
  const socket = join(dir, 'servers', 's.sock')
  doors.push(await openDoor(fake, socket))
  const { startServer } = await import('../index')
  return startServer(join(dir, 'app.db'), {
    claimShim: false, remotePort: 0, appPath: root, desktop: true, windowSecret: SECRET, operator: () => false, workAfter: new Promise<void>(() => {}),
    servers: { place: { by: 'docket', socket, dir: join(dir, 'servers') }, carried: () => null }
  })
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'tc-near-'))
  // a computer without a screen is always home; here the Mac has one, and the box is home because it has no other
  vi.stubEnv('TEMP_CODE_HEADLESS', '0')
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
  for (const to of ['log', 'warn', 'error'] as const) vi.spyOn(console, to).mockImplementation(() => {})
  await import('../work/ctx')
  box = await host('box', new FakeServers({ ids: 'box_' }))
  await box.remotePublished
  line = await delayProxy(box.remote!.port, AWAY / 2)
  mac = await host('mac', there)
}, 180_000)
afterAll(async () => {
  // a host that closes waits for every socket of its own, and the line between holds some open
  for (const ws of lines) ws.terminate()
  await line?.stop()
  await mac?.close()
  await box?.close()
  for (const d of doors) await d.close()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}, 90_000)

/** Milliseconds from each key to its echo, sorted. */
async function echoes(w: Window): Promise<number[]> {
  const out: number[] = []
  for (let i = 0; i < 30; i++) {
    const had = w.frames.length
    const from = performance.now()
    w.type('k')
    while (w.frames.length === had && performance.now() - from < 5_000) await new Promise((r) => setImmediate(r))
    if (w.frames.length === had) throw new Error('no echo')
    out.push(performance.now() - from)
  }
  return out.sort((a, b) => a - b)
}

describe('a server the Mac reaches, in a window on that Mac', () => {
  it('comes straight, spares each key both trips to the box, and ends with the key it was asked with', async () => {
    const own = await key('Mac', ['read', 'operate', 'approve', 'admin'])
    const local = await dial(`ws://127.0.0.1:${mac.port}`, windowText(SECRET))
    const saved = await local.request('remote.environments.add', { url: `http://127.0.0.1:${line.port}`, key: own.token, name: 'Box' })
    expect(saved).toMatchObject({ ok: true })
    const win = await keyed(own.token)
    const phone = await keyed((await key('Phone', ['read', 'operate', 'approve'])).token)
    // a window on the Mac with every right, on another key than the Mac's link
    const other = await keyed((await key('Mac again', ['read', 'operate', 'approve', 'admin'])).token)
    const state = async (): Promise<ServersState> => (await win.request('servers.state')).result
    await until(async () => (await win.request('servers.state')).result?.service.state === 'ready')
    const server = (await win.request('servers.save', { patch: { host: '10.0.0.7', user: 'root', name: 'studio', reachFrom: mac.environmentId, auth: { by: 'openssh', configHost: null } } })).result.id
    await until(() => there.state().servers.some((s) => s.id === server))
    const opened = await win.request('servers.terminal.open', { serverId: server, cols: 80, rows: 24 })
    expect(opened).toMatchObject({ ok: true })
    const terminalId = opened.result.id as string
    await until(async () => (await state()).terminals.some((t) => t.id === terminalId))
    const ask = async (c: Line, near?: string, drive = true): Promise<StreamOpenAnswer> => (await c.request('servers.terminal.attach', { terminalId, drive, ...(near ? { near } : {}) })).result
    const live = async (port: number, a: Pick<StreamOpenAnswer, 'stream' | 'ticket'>): Promise<Window> => {
      const w = new Window(port, a)
      await until(() => w.frames.length > 1)
      return w
    }

    const far = await live(line.port, await ask(win))
    const through = await echoes(far)
    far.ws.close()
    await until(() => there.state().terminals.find((t) => t.id === terminalId)?.driver === null)
    // the box knows which key the Mac's link holds: whoever asks with another comes through home, whatever they say
    for (const c of [phone, other]) {
      const home = await ask(c, mac.environmentId, false)
      expect([home.near, !!home.ticket, home.on]).toEqual([undefined, true, mac.environmentId])
    }
    const a = await ask(win, mac.environmentId)
    expect(a.near).toBeTruthy()
    const w = await live(mac.port, a.near!)
    const straight = await echoes(w)
    if (process.env.NEAR_TIMES) process.stderr.write(`through home ${through[15].toFixed(1)} / ${through[28].toFixed(1)} ms, straight ${straight[15].toFixed(1)} / ${straight[28].toFixed(1)} ms\n`)
    // each key and its echo cross the link twice by home's way: no load makes that less, and none of it is on the other
    expect(through[0]).toBeGreaterThanOrEqual(AWAY * 2 - 2)
    expect(straight[15]).toBeLessThan(through[15])

    box.remoteAuth.revokeKey(own.key.id)
    await until(() => w.closed !== null)
    await until(() => win.ws.readyState === WebSocket.CLOSED)
  }, 60_000)
})
