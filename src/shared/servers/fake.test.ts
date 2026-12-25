import { describe, expect, it } from 'vitest'
import { SERVERS_ANSWERS, SERVERS_METHODS, ServersStateSchema, type ServerActor, type ServersAnswer, type ServersMethod, type ServersParams } from '../contract-servers'
import { FakeServers, fromBase64, sampleServers, toBase64 } from './fake'
import type { ServicePush } from './service'
import type { StreamFrame } from './wire'

const owner: ServerActor = { who: 'owner', via: 'window' }
const agent: ServerActor = { who: 'agent', sessionId: 't1' }
const start = () => {
  let now = 1000
  const fake = new FakeServers({ state: sampleServers(), now: () => ++now })
  const pushes: ServicePush[] = []
  fake.onPush((p) => pushes.push(p))
  const as = async <M extends ServersMethod>(by: ServerActor, method: M, params: ServersParams<M>): Promise<ServersAnswer<M>> => {
    const a = await fake.call({ method, params, by })
    if (!('done' in a)) throw new Error('it waits')
    return SERVERS_ANSWERS[method].parse(a.done) as ServersAnswer<M>
  }
  return { fake, pushes, me: <M extends ServersMethod>(m: M, p: ServersParams<M>) => as(owner, m, p), it: <M extends ServersMethod>(m: M, p: ServersParams<M>) => as(agent, m, p) }
}
const text = (frames: StreamFrame[]): string => frames.map((f) => (f.type === 'output' ? new TextDecoder().decode(f.bytes) : '')).join('')

describe('the fake service', () => {
  it('answers every method as the contract says', async () => {
    const { fake, me } = start()
    const asked = new Set<string>()
    const ask = async <M extends ServersMethod>(m: M, p: ServersParams<M>): Promise<ServersAnswer<M>> => (asked.add(m), me(m, p))
    await ask('servers.state', {})
    await ask('servers.service.restart', {})
    const group = await ask('servers.group.save', { name: 'New' })
    const server = await ask('servers.save', { patch: { host: '10.0.0.5', user: 'root', groupId: group.id } })
    await ask('servers.secret.set', { of: { at: 'server', id: server.id }, secret: 'hunter2', keep: true })
    expect((await ask('servers.test', { id: server.id })).ok).toBe(true)
    const waiting = fake.state().live.map((l) => (l.serverId === server.id ? { ...l, state: 'connecting' as const, asks: { id: 'ask_1', kind: 'touch' as const, what: 'id_ed25519_sk', until: 9e12 } } : l))
    fake['put']({ live: waiting })
    await ask('servers.signIn.answer', { serverId: server.id, ask: 'ask_1', answer: null })
    expect(fake.state().live.find((l) => l.serverId === server.id)).toMatchObject({ state: 'failed', error: { code: 'not-answered' } })
    await ask('servers.access.set', { of: { at: 'server', id: server.id }, access: 'free' })
    const key = await ask('servers.keys.make', { name: 'k' })
    await ask('servers.keys.import', { name: 'old', privateKey: '-----BEGIN OPENSSH PRIVATE KEY-----' })
    await ask('servers.keys.rename', { id: key.id, name: 'k2' })
    await ask('servers.keys.install', { id: key.id, serverId: server.id, use: true })
    const replaced = await ask('servers.keys.replace', { id: key.id })
    expect(replaced.places).toEqual([{ serverId: server.id, ok: true, error: null }])
    const pair = await ask('servers.pairs.add', { fromId: server.id, toId: 'server_a' })
    await ask('servers.pairs.test', { id: pair.id })
    await ask('servers.pairs.remove', { id: pair.id })
    const t = await ask('servers.terminal.open', { serverId: server.id, cols: 80, rows: 24 })
    const a = await ask('servers.terminal.attach', { terminalId: t.id, drive: true })
    fake.join(a.stream, a.ticket)
    await ask('servers.terminal.drive', { terminalId: t.id, stream: a.stream, take: true })
    await ask('servers.terminal.rename', { terminalId: t.id, title: 'logs' })
    await ask('servers.terminal.type', { terminalId: t.id, text: 'whoami\r' })
    expect((await ask('servers.terminal.text', { terminalId: t.id })).text).toContain('root\n')
    await ask('servers.terminal.close', { terminalId: t.id })
    const run = await ask('servers.run', { serverId: server.id, command: 'echo hello' })
    expect((await ask('servers.run.output', { runId: run.id })).text).toBe('hello\n')
    await ask('servers.run.stop', { runId: run.id })
    expect((await ask('servers.run.each', { serverIds: [server.id], command: 'echo hello' })).runs).toMatchObject([{ state: 'done', exit: 0 }])
    await ask('servers.secret.ask', { of: { at: 'server', id: server.id } })
    await ask('servers.files.change', { serverId: server.id, change: { op: 'folder', at: '~/site' } })
    const made = await ask('servers.files.write', { serverId: server.id, file: '~/site/a.txt', data: toBase64(new TextEncoder().encode('one')), base: null })
    const read = await ask('servers.files.read', { serverId: server.id, file: '~/site/a.txt' })
    await ask('servers.files.change', { serverId: server.id, change: { op: 'link', at: '~/site/b.txt', to: 'a.txt' } })
    expect((await ask('servers.files.stat', { serverId: server.id, file: '~/site/b.txt' })).entry).toMatchObject({ kind: 'link', target: 'a.txt' })
    expect((await ask('servers.files.find', { serverId: server.id, folder: '~', name: 'B.TX' })).files.map((f) => f.file)).toEqual(['/home/fake/site/b.txt'])
    await ask('servers.files.space', { serverId: server.id, folder: '~' })
    await ask('servers.files.change', { serverId: server.id, change: { op: 'delete', at: ['~/site/b.txt'], all: false } })
    expect([new TextDecoder().decode(fromBase64(read.data)), read.version]).toEqual(['one', made.version])
    expect((await ask('servers.files.list', { serverId: server.id, folder: '~/site' })).files.map((f) => f.name)).toEqual(['a.txt'])
    const copy = await ask('servers.transfers.start', { from: [{ at: 'server', serverId: server.id, file: '~/site' }], to: { at: 'server', serverId: 'server_a', file: '~' } })
    expect([copy.state, fake.readFile('server_a', '/home/fake/site/a.txt')]).toEqual(['done', 'one'])
    await ask('servers.transfers.act', { id: copy.id, act: 'clear' })
    const web = await ask('servers.web.open', { serverId: server.id, port: 3000 })
    await ask('servers.web.save', { id: web.id, name: 'Site' })
    await ask('servers.web.close', { id: web.id })
    expect(fake.state().web).toMatchObject([{ name: 'Site', kept: true, open: false }])
    expect((await ask('servers.web.ports', { serverId: server.id })).ports.length).toBeGreaterThan(0)
    await ask('servers.web.remove', { id: web.id })
    await ask('servers.import.read', { env: null })
    await ask('servers.import.take', { env: null, hosts: ['old-box'], withKeys: false })
    await ask('servers.record', {})
    fake.offerHostKey(server.id, 'SHA256:new')
    expect((await me('servers.test', { id: server.id })).error?.code).toBe('host-key-changed')
    await ask('servers.hostKey.accept', { serverId: server.id, fingerprint: 'SHA256:new' })
    await ask('servers.disconnect', { id: server.id })
    const waits = await fake.call({ method: 'servers.run', params: { serverId: 'server_a', command: 'pwd' }, by: agent })
    await ask('servers.waits.decide', { waitId: (waits as { waits: { id: string } }).waits.id, allow: true, thread: true })
    await ask('servers.pass.end', { id: fake.state().passes[0]!.id })
    await ask('servers.jobs.set', { of: { at: 'group', id: group.id }, jobs: ['ws_1'] })
    expect((await ask('servers.keys.uninstall', { id: replaced.key.id, serverId: server.id })).installs).toEqual([])
    await ask('servers.keys.remove', { id: replaced.key.id })
    await ask('servers.remove', { id: server.id })
    await ask('servers.group.remove', { id: group.id })
    expect([...asked].sort()).toEqual([...SERVERS_METHODS].sort())
    expect(ServersStateSchema.safeParse(fake.state()).success).toBe(true)
  })

  it("keeps an agent's command on Ask until he decides, then runs it once and says so", async () => {
    const { fake, pushes, me } = start()
    const a = await fake.call({ method: 'servers.run', params: { serverId: 'server_a', command: 'echo hi' }, by: agent })
    if (!('waits' in a)) throw new Error('it ran')
    expect([a.waits.act, a.waits.exactly, a.waits.serverIds]).toEqual(['run', 'echo hi', ['server_a']])
    expect(fake.state().runs.map((r) => r.state)).toEqual(['waiting'])
    await expect(fake.call({ method: 'servers.waits.decide', params: { waitId: a.waits.id, allow: true }, by: agent })).rejects.toThrow(/^servers\/his-press/)
    await me('servers.waits.decide', { waitId: a.waits.id, allow: true })
    expect(fake.state().waits).toEqual([])
    expect(fake.state().runs.map((r) => [r.state, r.exit])).toEqual([['done', 0]])
    expect(pushes.filter((p) => p.push === 'settled').map((p) => p.push === 'settled' && [p.allowed, p.error])).toEqual([[true, null]])
    await expect(me('servers.waits.decide', { waitId: a.waits.id, allow: true })).rejects.toThrow(/^servers\/not-found/)
  })

  it('runs nothing he allowed after he set the server to Off', async () => {
    const { fake, pushes, me } = start()
    const a = await fake.call({ method: 'servers.files.change', params: { serverId: 'server_a', change: { op: 'folder', at: '/new' } }, by: agent })
    await me('servers.access.set', { of: { at: 'server', id: 'server_a' }, access: 'off' })
    await me('servers.waits.decide', { waitId: (a as { waits: { id: string } }).waits.id, allow: true })
    expect((await me('servers.files.list', { serverId: 'server_a', folder: '/' })).files.map((f) => f.name)).not.toContain('new')
    expect(pushes.some((p) => p.push === 'settled' && /agents-off/.test(p.error ?? ''))).toBe(true)
  })

  it('refuses an agent a server set to Off, one behind it, and another thread’s terminal', async () => {
    const { fake, me, it: agentAsks } = start()
    await expect(agentAsks('servers.files.list', { serverId: 'server_b', folder: '/' })).rejects.toThrow(/^servers\/agents-off: Agents may not use db-1/)
    await me('servers.save', { id: 'server_c', patch: { via: 'server_b' } })
    await expect(agentAsks('servers.files.list', { serverId: 'server_c', folder: '/' })).rejects.toThrow(/db-1/)
    const his = await me('servers.terminal.open', { serverId: 'server_a', cols: 80, rows: 24 })
    await expect(fake.call({ method: 'servers.terminal.text', params: { terminalId: his.id }, by: agent })).rejects.toThrow(/^servers\/not-found/)
  })

  it('gives a late viewer the screen, then each byte once; one drives and the others watch', async () => {
    const { fake, me } = start()
    const t = await me('servers.terminal.open', { serverId: 'server_a', cols: 80, rows: 24 })
    const join = async (drive: boolean) => {
      const a = await me('servers.terminal.attach', { terminalId: t.id, drive })
      const stream = fake.join(a.stream, a.ticket)!
      const frames: StreamFrame[] = []
      stream.onFrame((f) => frames.push(f))
      expect(fake.join(a.stream, a.ticket)).toBeNull()
      return { a, stream, frames }
    }
    const first = await join(true)
    first.stream.send({ type: 'input', bytes: new TextEncoder().encode('echo one\r') })
    const second = await join(true)
    expect([first.a.drive, second.a.drive]).toEqual([true, false])
    const screen = second.frames[0]
    expect(screen.type === 'screen' && screen.codes).toContain('one\r\n')
    second.stream.send({ type: 'input', bytes: new TextEncoder().encode('echo no\r') })
    first.stream.send({ type: 'input', bytes: new TextEncoder().encode('echo two\r') })
    expect(text(second.frames)).toContain('two\r\n')
    expect(text(first.frames)).not.toContain('no')
    await me('servers.terminal.drive', { terminalId: t.id, stream: second.a.stream, take: true })
    expect(first.frames.filter((f) => f.type === 'driver').at(-1)).toMatchObject({ mine: false })
    expect(fake.state().terminals[0].viewers).toBe(2)
    first.stream.close()
    second.stream.send({ type: 'input', bytes: new TextEncoder().encode('exit 3\r') })
    expect(second.frames.at(-1)).toEqual({ type: 'end', end: { code: 3, error: null, words: null } })
  })

  it('opens a terminal in the folder he names, and its row follows the shell', async () => {
    const { fake, me } = start()
    fake.file('server_a', '/var/www/index.html', 'hi')
    const t = await me('servers.terminal.open', { serverId: 'server_a', cols: 80, rows: 24, folder: '/var/www' })
    expect(t.folder).toBe('/var/www')
    await me('servers.terminal.type', { terminalId: t.id, text: 'cd /var\r' })
    expect(fake.state().terminals[0].folder).toBe('/var')
  })

  it('counts each change and pushes the lists that moved, whole', async () => {
    const { fake, pushes, me } = start()
    const before = fake.state().rev
    await me('servers.group.save', { name: 'Third' })
    expect(pushes).toEqual([{ push: 'servers', rev: before + 1, change: { groups: fake.state().groups } }])
  })

  it('refuses a stale save and asks at a clash', async () => {
    const { fake, me } = start()
    fake.file('server_a', '/home/fake/a.txt', 'one')
    fake.file('server_c', '/home/fake/a.txt', 'other')
    const read = await me('servers.files.read', { serverId: 'server_a', file: '~/a.txt' })
    const save = (base: string) => me('servers.files.write', { serverId: 'server_a', file: '~/a.txt', data: toBase64(new TextEncoder().encode('two')), base })
    await save(read.version)
    await expect(save(read.version)).rejects.toThrow(/^servers\/changed-since/)
    const t = await me('servers.transfers.start', { from: [{ at: 'server', serverId: 'server_a', file: '~/a.txt' }], to: { at: 'server', serverId: 'server_c', file: '~' } })
    expect([t.state, t.clashes]).toEqual(['clash', ['a.txt']])
    expect((await me('servers.transfers.act', { id: t.id, act: 'answer', clash: 'replace' }))?.state).toBe('done')
    expect(fake.readFile('server_c', '/home/fake/a.txt')).toBe('two')
  })
})
