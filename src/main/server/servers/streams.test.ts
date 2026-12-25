import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServerActor, StreamOpenAnswer } from '@shared/contract-servers'
import { FakeServers, sampleServers } from '@shared/servers/fake'
import { STREAM_TICKET_MS, type StreamFrame } from '@shared/servers/wire'
import { openDoor, type Door } from '../../servers/door'
import type { StreamHolder } from '../remote/auth'
import { connectService, type ServersClient } from './client'
import { STREAM_CLOSE } from './streams'
import { streamHost, Window } from './streams.testkit'

/** One computer: a service behind its own socket, and the host's streams on a port. */
async function computer(where: 'local' | 'remote' = 'local') {
  const dir = mkdtempSync(join(tmpdir(), 'docket-streams-'))
  const path = process.platform === 'win32' ? `\\\\.\\pipe\\docket-streams-${process.pid}-${Math.random()}` : join(dir, 's.sock')
  const fake = new FakeServers({ state: sampleServers() })
  const door: Door = await openDoor(fake, path)
  const client: ServersClient = await connectService(path, { build: '1.0.0', env: 'env_test' })
  const { auth, streams, port, stop: shut } = await streamHost(where, 50)
  const stop = async (): Promise<void> => {
    await shut()
    client.close()
    await door.close()
    rmSync(dir, { recursive: true, force: true })
  }
  return { fake, client, door, auth, streams, port, stop }
}
type Computer = Awaited<ReturnType<typeof computer>>

const owner: ServerActor = { who: 'owner', via: 'window' }
const open: { stop(): Promise<void> }[] = []
const start = async (where?: 'local' | 'remote'): Promise<Computer> => {
  const c = await computer(where)
  open.push(c)
  return c
}
const terminal = async (c: Computer): Promise<string> => {
  const t = await c.client.call({ method: 'servers.terminal.open', params: { serverId: 'server_a', cols: 80, rows: 24 }, by: owner })
  return 'done' in t ? t.done.id : ''
}
const attach = async (c: Computer, terminalId: string, drive = true): Promise<StreamOpenAnswer> => {
  const a = await c.client.call({ method: 'servers.terminal.attach', params: { terminalId, drive }, by: owner })
  if (!('done' in a)) throw new Error('it waits')
  return a.done
}
const own = async (c: Computer, id: string, holder: StreamHolder = { local: '1' }, drive = true): Promise<StreamOpenAnswer> => {
  const a = await attach(c, id, drive)
  return c.streams.offer(a, holder, () => c.client.joinStream(a))
}

const until = (ok: () => boolean): Promise<void> => vi.waitFor(() => expect(ok()).toBe(true), { timeout: 5_000, interval: 5 })

beforeEach(() => void vi.useRealTimers())
afterEach(async () => {
  for (const c of open.splice(0).reverse()) await c.stop()
})

describe('a stream’s own socket', () => {
  it('carries a terminal both ways: the screen first, keys in, output out, sizes and pings', async () => {
    const c = await start()
    const a = await own(c, await terminal(c))
    const w = new Window(c.port, a)
    await until(() => w.frames.length >= 2)
    expect(w.frames.map((f) => f.type).slice(0, 2)).toEqual(['screen', 'driver'])
    expect(w.frames[1]).toMatchObject({ mine: true })
    w.type('echo hé\r')
    await until(() => w.text.includes('\r\nhé'))
    w.say({ type: 'resize', cols: 100, rows: 30 })
    w.say({ type: 'ping', nonce: 9 })
    await until(() => w.frames.some((f) => f.type === 'pong' && f.nonce === 9))
    expect(w.frames).toContainEqual({ type: 'size', cols: 100, rows: 30 })
    // what a window may not send is dropped here
    w.say({ type: 'screen', seq: 0, cols: 1, rows: 1, codes: 'x' })
    w.type('exit 4\r')
    await until(() => w.closed !== null)
    expect(w.frames.at(-1)).toEqual({ type: 'end', end: { code: 4, error: null, words: null } })
    expect(w.closed).toBe(STREAM_CLOSE.ended)
  })

  it('takes a ticket once, for its own stream, from the side that asked, with the subprotocol', async () => {
    const c = await start()
    const id = await terminal(c)
    const a = await own(c, id)
    expect(a.ticket).toMatch(/^ticket-/)
    const w = new Window(c.port, a)
    await until(() => w.frames.length > 0)
    const again = new Window(c.port, a)
    const guess = new Window(c.port, { stream: (await own(c, id)).stream, ticket: 'guess' })
    const other = await own(c, id)
    const crossed = new Window(c.port, { stream: (await own(c, id)).stream, ticket: other.ticket })
    const spoken = new Window(c.port, await own(c, id), 'nsl1')
    const key = new Window(c.port, await own(c, id, { keyId: 'k1' }))
    await until(() => [again, guess, crossed, spoken, key].every((x) => x.refused !== null))
    expect([again.refused, guess.refused, crossed.refused, spoken.refused, key.refused]).toEqual([404, 401, 401, 400, 403])
  })

  it('closes when the key is revoked, and lets the terminal go on', async () => {
    const c = await start('remote')
    const id = await terminal(c)
    const w = new Window(c.port, await own(c, id, { keyId: 'phone' }))
    const other = new Window(c.port, await own(c, id, { keyId: 'laptop' }, false))
    await until(() => w.frames.length > 1 && other.frames.length > 1)
    for (const fn of c.auth.listeners) fn('phone')
    await until(() => w.closed !== null)
    expect(w.closed).toBe(STREAM_CLOSE.refused)
    expect(other.closed).toBeNull()
    await until(() => c.client.state().terminals.find((t) => t.id === id)?.viewers === 1)
  })

  it('says the service went, not that the terminal ended', async () => {
    const c = await start()
    const w = new Window(c.port, await own(c, await terminal(c)))
    await until(() => w.frames.length > 1)
    await c.door.close()
    await until(() => w.closed !== null)
    expect(w.closed).toBe(STREAM_CLOSE.away)
    expect(w.frames.some((f) => f.type === 'end')).toBe(false)
  })

  it('lets go of a window that stopped answering', async () => {
    const c = await start()
    const id = await terminal(c)
    const w = new Window(c.port, await own(c, id))
    await until(() => w.frames.length > 1)
    ;(w.ws as unknown as { _socket: { pause(): void } })._socket.pause()
    await until(() => c.client.state().terminals.find((t) => t.id === id)?.viewers === 0)
  })
})

describe('the far leg', () => {
  const data = (offset: number, bytes: Uint8Array): StreamFrame => ({ type: 'data', offset, bytes })

  it('is one stream with an end on each computer, of any kind, both ways and in order', async () => {
    const home = await start('remote')
    const far = await start()
    const { up, stream } = home.streams.expect('env_mac', 'file')
    const there = await far.streams.dial(`ws://127.0.0.1:${home.port}/ws?x=1`, up, 'file')
    // what it sends before anyone listens here waits
    const piece = new Uint8Array(1024 * 1024)
    let room = true
    for (let i = 0; i < 12; i++) room = there.send(data(i * piece.length, piece.fill(i).slice())) && room
    // a sender that fills the line is told, and told again when there is room
    expect(room).toBe(false)
    let drained = 0
    there.onDrain(() => drained++)
    const here = await stream
    expect([here.kind, there.kind]).toEqual(['file', 'file'])
    const got: number[] = []
    here.onFrame((f) => {
      if (f.type !== 'data') return
      got.push(f.offset / piece.length, f.bytes[0], f.bytes.at(-1)!)
      here.send({ type: 'ack', upTo: f.offset + f.bytes.length })
    })
    const back: StreamFrame[] = []
    there.onFrame((f) => back.push(f))
    await until(() => back.length === 12 && drained > 0)
    expect(got).toEqual(Array.from({ length: 12 }, (_, i) => [i, i, i]).flat())
    here.send(data(0, new Uint8Array([1, 2])))
    await until(() => back.at(-1)?.type === 'data')
    let gone = false
    there.onClose(() => (gone = true))
    here.close()
    await until(() => gone)
  })

  it('takes only the computer it was made for, once, and is let go when nobody comes', async () => {
    const home = await start('remote')
    const far = await start()
    const url = `ws://127.0.0.1:${home.port}/`
    const leg = home.streams.expect('env_mac', 'tcp')
    await expect(far.streams.dial(url, { ...leg.up, ticket: 'guess' }, 'tcp')).rejects.toMatchObject({ code: 'unreachable' })
    const next = home.streams.expect('env_mac', 'tcp')
    await far.streams.dial(url, next.up, 'tcp')
    await expect(far.streams.dial(url, next.up, 'tcp')).rejects.toMatchObject({ code: 'unreachable' })
    // a window's ticket opens no computer's end
    const a = await own(home, await terminal(home), { keyId: 'k' })
    const w = new Window(home.port, { stream: leg.up.stream, ticket: a.ticket })
    await until(() => w.refused !== null)
    expect(w.refused).toBe(401)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const late = home.streams.expect('env_mac', 'terminal')
    const said = expect(late.stream).rejects.toMatchObject({ code: 'timed-out' })
    vi.advanceTimersByTime(STREAM_TICKET_MS + 1_000)
    await said
  })
})
