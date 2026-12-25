import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServerActor } from '@shared/contract-servers'
import { FakeServers, sampleServers } from '@shared/servers/fake'
import type { ServicePush } from '@shared/servers/service'
import type { StreamFrame } from '@shared/servers/wire'
import { openDoor, type Door } from '../../servers/door'
import { connectService, type ServersClient } from './client'

const owner: ServerActor = { who: 'owner', via: 'window' }
const me = { build: '1.0.0', env: 'env_test' }
let dir: string
let path: string
let fake: FakeServers
let door: Door
const clients: ServersClient[] = []
const come = async (): Promise<ServersClient> => {
  const c = await connectService(path, me)
  clients.push(c)
  return c
}
const until = async (ok: () => boolean): Promise<void> => {
  for (let i = 0; !ok(); i++) {
    if (i > 200) throw new Error('it never came')
    await new Promise((r) => setTimeout(r, 5))
  }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'docket-servers-'))
  path = process.platform === 'win32' ? `\\\\.\\pipe\\docket-servers-${process.pid}-${Date.now()}` : join(dir, 'service.sock')
  fake = new FakeServers({ state: sampleServers() })
  door = await openDoor(fake, path)
})
afterEach(async () => {
  for (const c of clients.splice(0)) c.close()
  await door.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('Docket and the service over its own socket', () => {
  it('opens to this user alone', () => {
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600)
  })

  it('answers as the service does, keeps its state by the pushes, and says its errors in its own words', async () => {
    const c = await come()
    expect(c.welcome().protocol).toBe(1)
    expect(c.state()).toEqual(fake.state())
    const a = await c.call({ method: 'servers.run', params: { serverId: 'server_a', command: 'echo é' }, by: owner })
    expect('done' in a && a.done.exit).toBe(0)
    await until(() => c.state().rev === fake.state().rev)
    expect(c.state()).toEqual(fake.state())
    await expect(c.call({ method: 'servers.test', params: { id: 'gone' }, by: owner })).rejects.toMatchObject({ code: 'not-found' })
    await expect(c.call({ method: 'servers.secret.set', params: { of: { at: 'server', id: 'server_a' }, secret: 'x', keep: true }, by: { who: 'agent', sessionId: 't' } })).rejects.toMatchObject({ code: 'his-press' })
  })

  it('asks again for the whole state after a missed push', async () => {
    const c = await come()
    const heard: ServicePush[] = []
    c.onPush((p) => heard.push(p))
    // a change nobody was told of, then one that is
    const inside = fake as unknown as { rows: { rev: number; groups: unknown[] } }
    inside.rows = { ...inside.rows, rev: inside.rows.rev + 1, groups: [] }
    await fake.call({ method: 'servers.keys.make', params: { name: 'new' }, by: owner })
    await until(() => c.state().rev === fake.state().rev)
    expect(c.state().groups).toEqual([])
    expect(heard.at(-1)).toMatchObject({ push: 'servers', change: { groups: [] } })
  })

  it('keeps how an act ended while no Docket was there, and says it to the next one', async () => {
    const c = await come()
    const w = await c.call({ method: 'servers.run', params: { serverId: 'server_a', command: 'echo hi' }, by: { who: 'agent', sessionId: 't1' } })
    if (!('waits' in w)) throw new Error('it ran')
    c.close()
    await until(() => !door.held())
    await fake.call({ method: 'servers.waits.decide', params: { waitId: w.waits.id, allow: true }, by: owner })
    const heard: ServicePush[] = []
    ;(await come()).onPush((p) => heard.push(p))
    await until(() => heard.length > 0)
    expect(heard).toEqual([expect.objectContaining({ push: 'settled', allowed: true, wait: expect.objectContaining({ id: w.waits.id }) })])
  })

  it('answers that it ends before it does', async () => {
    let ended = false
    await door.close()
    door = await openDoor(new FakeServers({ onEnd: () => (ended = true) }), path)
    await (await come()).end()
    await until(() => ended)
  })

  it("takes home's rows whole", async () => {
    const c = await come()
    const { servers, groups } = c.state()
    await c.mirror({ servers: servers.slice(0, 1), groups })
    expect(fake.state().servers.map((s) => s.id)).toEqual(['server_a'])
  })

  it('takes one Docket at a time, and the next when it goes', async () => {
    const first = await come()
    await expect(connectService(path, me)).rejects.toThrow(/service-busy/)
    first.close()
    await until(() => !door.held())
    await come()
  })

  it('carries a terminal on a connection of its own, its first bytes with the claim', async () => {
    const c = await come()
    const t = await c.call({ method: 'servers.terminal.open', params: { serverId: 'server_a', cols: 80, rows: 24 }, by: owner })
    if (!('done' in t)) throw new Error()
    const a = await c.call({ method: 'servers.terminal.attach', params: { terminalId: t.done.id, drive: true }, by: owner })
    if (!('done' in a)) throw new Error()
    const stream = await c.joinStream(a.done)
    const frames: StreamFrame[] = []
    let closed = false
    stream.onClose(() => (closed = true))
    stream.onFrame((f) => frames.push(f))
    // newlines in the first bytes are bytes, not lines
    stream.send({ type: 'input', bytes: new TextEncoder().encode('echo one\necho two\n') })
    await until(() => frames.some((f) => f.type === 'output' && new TextDecoder().decode(f.bytes).includes('two\r\n')))
    expect(frames[0]).toMatchObject({ type: 'screen', cols: 80 })
    stream.send({ type: 'input', bytes: new TextEncoder().encode('exit\r') })
    await until(() => closed)
    expect(frames.at(-1)).toMatchObject({ type: 'end', end: { code: 0 } })
    // the ticket was for one use
    const again = await c.joinStream(a.done)
    let refused = false
    again.onClose(() => (refused = true))
    again.onFrame(() => {})
    await until(() => refused)
  })

  it('gives a call up, and tells whoever holds it when the service goes', async () => {
    const c = await come()
    fake.hold()
    const abort = new AbortController()
    const run = c.call({ method: 'servers.run', params: { serverId: 'server_a', command: 'ls' }, by: owner }, abort.signal)
    abort.abort()
    await expect(run).rejects.toThrow()
    const waiting = c.call({ method: 'servers.test', params: { id: 'server_a' }, by: owner })
    let lost = false
    c.onLost(() => (lost = true))
    const failed = expect(waiting).rejects.toMatchObject({ code: 'service-away' })
    await door.close()
    await failed
    expect(lost).toBe(true)
    fake.release()
    expect(fake.state().runs).toEqual([])
    await expect(connectService(path, me)).rejects.toMatchObject({ code: 'service-away' })
  })

  it('holds little of a stranger, and lets Docket in however many there are', async () => {
    const strangers: Socket[] = []
    const gone = new Set<Socket>()
    const stranger = async (): Promise<Socket> => {
      const s = connect(path)
      strangers.push(s)
      s.on('error', () => {}).once('close', () => gone.add(s))
      await new Promise((r) => s.once('connect', r))
      return s
    }
    const loud = await stranger()
    loud.write(Buffer.alloc(200_000, 'x'))
    await expect.poll(() => gone.has(loud)).toBe(true)
    for (let i = 0; i < 100; i++) await stranger()
    await expect.poll(() => gone.size).toBeGreaterThanOrEqual(36)
    expect((await come()).welcome().protocol).toBeGreaterThan(0)
    for (const s of strangers) s.destroy()
  })

  it('drops a stranger, and never takes a live service’s place', async () => {
    const said = await new Promise<string>((resolve) => {
      const s = connect(path)
      s.on('error', () => {})
      s.on('close', () => resolve('closed'))
      s.write('{"id":1,"op":"call","call":{"method":"servers.state","params":{},"by":{"who":"service"}}}\n')
    })
    expect(said).toBe('closed')
    if (process.platform === 'win32') return
    await expect(openDoor(fake, path)).rejects.toThrow(/already listens/)
    await door.close()
    writeFileSync(path, '')
    door = await openDoor(fake, path)
    await come()
  })
})
