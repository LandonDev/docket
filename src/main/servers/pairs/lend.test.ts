import { execFile } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Server, ServerRun } from '@shared/contract-servers'
import { agentTap, askAgent, joinAgent, type AgentTap } from '../../../../scripts/lib/agentTap'
import { engineRig, HIM, thread, until, type EngineRig } from '../../../../scripts/lib/serversEngineRig'
import { hasSshd, startTestSshd, type TestSshd } from '../../../../scripts/lib/testSshd'
import { LentAgent, USES_A_MINUTE } from './agent'
import { namesItself } from './lend'
import { Reader, str } from './wire'

const open: { stop(): Promise<unknown> }[] = []
const keep = <T extends { stop(): Promise<unknown> }>(thing: T): T => (open.push(thing), thing)
let oldAgent: string | undefined
beforeEach(() => {
  oldAgent = process.env.SSH_AUTH_SOCK
  delete process.env.SSH_AUTH_SOCK
})
afterEach(async () => {
  for (const thing of open.splice(0).reverse()) await thing.stop()
  if (oldAgent !== undefined) process.env.SSH_AUTH_SOCK = oldAgent
})

/** `ssh` that reads nothing of the machine's own: no config, no key, no list of hosts. */
const OPTIONS = ['-F', 'none', '-o', 'IdentityFile=none', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR']
const ssh = (to: TestSshd, command: string, more: string[] = []): string => ['ssh', ...OPTIONS, ...more, '-p', String(to.port), `${to.user}@127.0.0.1`, `'${command}'`].join(' ')
/** The same, run by whoever is on the first server and holds `socket`. */
const attack = (socket: string, to: TestSshd, more: string[] = []): Promise<{ ok: boolean; said: string }> =>
  new Promise((resolve) => execFile('ssh', [...OPTIONS, ...more, '-p', String(to.port), `${to.user}@127.0.0.1`, 'echo in'], { env: { PATH: process.env.PATH, SSH_AUTH_SOCK: socket }, timeout: 15_000 }, (err, out, e) => resolve({ ok: !err && out.trim() === 'in', said: e })))

interface Three {
  r: EngineRig
  a: Server
  b: Server
  c: Server
  on: { a: TestSshd; b: TestSshd; c: TestSshd }
}
/** Three servers of his; one key opens the second and the third, which is what a hostile first one would use. */
async function three(): Promise<Three> {
  const [a, b, c] = await Promise.all([1, 2, 3].map(async () => keep(await startTestSshd())))
  c.allow(b.userPublicKey)
  const r = keep(engineRig())
  return { r, on: { a, b, c }, a: await r.add('web-1', a), b: await r.add('db-1', b), c: await r.add('vault', c) }
}
const ran = async (r: EngineRig, serverId: string, command: string, lend?: string[]): Promise<{ row: ServerRun; text: string }> => {
  const { id } = await r.call('servers.run', { serverId, command, lend })
  const row = await until(() => r.state().runs.find((x) => x.id === id && x.endedAt !== null))
  return { row, text: (await r.call('servers.run.output', { runId: id })).text }
}
/** A session on the first server that stays, and where its agent is. */
async function held({ r, a, b }: Three): Promise<{ socket: string; end(): Promise<void> }> {
  const { id } = await r.call('servers.run', { serverId: a.id, command: 'echo "at $SSH_AUTH_SOCK"; sleep 60', lend: [b.id] })
  const text = await (async () => {
    for (;;) {
      const got = await r.call('servers.run.output', { runId: id, waitMs: 5_000 })
      if (got.text.includes('\n') || got.run.endedAt) return got.text
    }
  })()
  const socket = /^at (\S+)/.exec(text)?.[1]
  if (!socket) throw new Error(`no agent there: ${text} ${JSON.stringify(r.state().runs.at(-1))}`)
  return {
    socket,
    end: async () => {
      await r.call('servers.run.stop', { runId: id })
      await until(() => r.state().runs.find((x) => x.id === id)?.endedAt)
    }
  }
}
const lines = async (r: EngineRig, act: string) => (await r.call('servers.record', { limit: 500 })).rows.filter((l) => l.act === act)

describe.skipIf(!hasSshd)('a key lent for one session', () => {
  it('signs in to the server he chose, in a command and in a terminal, and each use is in the record', async () => {
    const all = await three()
    const { r, a, b, on } = all
    const { row, text } = await ran(r, a.id, `${ssh(on.b, 'echo "$SSH_CONNECTION" | cut -d" " -f4')}; ssh-add -l 2>&1`, [b.id])
    // an ordinary look at the agent names no server, so it is shown no key
    expect([text, row.exit]).toEqual([`${on.b.port}\nThe agent has no identities.\n`, 1])
    expect(row.lends).toEqual([b.id])
    const t = await r.call('servers.terminal.open', { serverId: a.id, cols: 200, rows: 20, lend: [b.id] })
    expect([t.lends, t.tmux]).toEqual([[b.id], false])
    await r.call('servers.terminal.type', { terminalId: t.id, text: `${ssh(on.b, 'echo got-$((40+2))')}\r` })
    await until(() => r.state().terminals.length)
    for (let i = 0; !(await r.call('servers.terminal.text', { terminalId: t.id })).text.includes('got-42'); i++) {
      if (i > 200) throw new Error((await r.call('servers.terminal.text', { terminalId: t.id })).text)
      await new Promise((done) => setTimeout(done, 50))
    }
    expect((await lines(r, 'lend')).map((l) => [l.serverId, l.what, l.outcome, l.by])).toEqual([1, 2].map(() => [a.id, 'db-1', 'ok', HIM]))
    // nothing of the key was put on the first server
    const secret = on.b.userKey.split('\n').slice(2, 5)
    const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]))
    for (const f of files(on.a.home)) for (const part of secret) expect(readFileSync(f, 'latin1')).not.toContain(part)
  }, 60_000)

  it('opens no other server, though the very same key would', async () => {
    const all = await three()
    const { r, a, b, on } = all
    // it would: the third takes that key from whoever holds it
    expect((await attack('/nowhere', on.c, ['-o', 'IdentitiesOnly=yes', '-o', `IdentityFile=${on.b.userKeyFile}`])).ok).toBe(true)
    const { text } = await ran(r, a.id, `${ssh(on.c, 'echo in')} 2>&1`, [b.id])
    expect(text).toMatch(/Permission denied/)

    const { socket, end } = await held(all)
    expect((await attack(socket, on.b)).ok).toBe(true)
    const key = Buffer.from(on.b.userPublicKey.split(' ')[1], 'base64')
    const LISTED = Buffer.concat([Buffer.from([12, 0, 0, 0, 1]), str(key), str('b')])
    const tap = async (twist: Parameters<typeof agentTap>[1]): Promise<AgentTap> => keep(await agentTap(socket, twist))
    // its own agent names the key, so ssh asks for the signature: everything is passed on as it is
    const plain = await tap(async (m, ask) => (m[0] === 11 ? LISTED : ask(m)))
    expect((await attack(plain.socket, on.c)).ok).toBe(false)
    expect(plain.heard.map((m) => m[0])).toEqual([27, 11, 13])
    // it hides which server it is
    const silent = await tap(async (m, ask) => (m[0] === 11 ? LISTED : m[0] === 27 ? Buffer.from([6]) : ask(m)))
    expect((await attack(silent.socket, on.c)).ok).toBe(false)
    // it names the server it may use, with that server's own proof, and asks for a signature for the other
    const seen = await tap((m, ask) => ask(m))
    expect((await attack(seen.socket, on.b)).ok).toBe(true)
    const [bound, , asked] = seen.heard
    const lying = await tap(async (m, ask) => (m[0] === 11 ? LISTED : ask(m[0] === 27 ? bound : m)))
    expect((await attack(lying.socket, on.c)).ok).toBe(false)
    // it names both, one after the other
    const both = await tap(async (m, ask) => (m[0] === 11 ? LISTED : m[0] === 27 ? (await ask(bound), ask(m)) : ask(m)))
    expect((await attack(both.socket, on.c)).ok).toBe(false)
    // it puts the good server's host key on the other's connection
    const forged = await tap(async (m, ask) => {
      if (m[0] !== 27) return m[0] === 11 ? LISTED : ask(m)
      const [c, good] = [new Reader(m), new Reader(bound)]
      for (const x of [c, good]) [x.byte(), x.text()]
      const [, id, signature] = [c.string(), c.string(), c.string()]
      return ask(Buffer.concat([Buffer.from([27]), str('session-bind@openssh.com'), str(good.string()), str(id), str(signature), Buffer.from([0])]))
    })
    expect((await attack(forged.socket, on.c)).ok).toBe(false)

    // what it got to sign for one connection is of no use for another: the same words again are the same connection's
    const line = await joinAgent(socket)
    expect((await askAgent(line, bound))[0]).toBe(6)
    expect((await askAgent(line, asked))[0]).toBe(14)
    const other = Buffer.from(asked)
    other[other.length - 10] ^= 1
    expect((await askAgent(line, other))[0]).toBe(5)
    // half a message, nonsense and a flood are answered with no, or not at all
    for (const m of [Buffer.from([13]), asked.subarray(0, 60), Buffer.from([27, 0, 0, 0, 99]), Buffer.from([1]), Buffer.from([17, 1, 2])]) expect((await askAgent(line, m))[0]).toBe(5)

    const said = await lines(r, 'lend-refused')
    // one line a minute at most, whatever it asks
    expect(said.map((l) => [l.serverId, l.outcome])).toEqual([[a.id, 'failed']])
    expect(said[0].why).toMatch(/not lent for/)

    // the session ends, and so does the agent, for programs that hold it still
    await end()
    expect((await askAgent(line, asked)).length).toBe(0)
    expect((await attack(socket, on.b)).ok).toBe(false)
  }, 90_000)

  it('stops with his word: a server set to Off for a thread, moved, or used too often', async () => {
    const all = await three()
    const { r, a, b, on } = all
    for (const s of [a, b]) await r.call('servers.access.set', { of: { at: 'server', id: s.id }, access: 'free' })
    const mine = thread('t1')
    const asked = await r.ask('servers.run', { serverId: a.id, command: 'echo "at $SSH_AUTH_SOCK"; sleep 60', lend: [b.id] }, mine)
    if (!('done' in asked)) throw new Error('it waits')
    const runId = (asked.done as ServerRun).id
    let socket = ''
    await until(() => r.state().runs.find((x) => x.id === runId)?.bytes)
    socket = /at (\S+)/.exec((await r.call('servers.run.output', { runId })).text)![1]
    expect((await attack(socket, on.b)).ok).toBe(true)
    await r.call('servers.access.set', { of: { at: 'server', id: b.id }, access: 'off' })
    expect((await attack(socket, on.b)).ok).toBe(false)
    await r.call('servers.access.set', { of: { at: 'server', id: b.id }, access: 'free' })
    expect((await attack(socket, on.b)).ok).toBe(true)

    const seen = keep(await agentTap(socket, (m, ask) => ask(m)))
    await attack(seen.socket, on.b)
    const line = await joinAgent(socket)
    await askAgent(line, seen.heard[0])
    const answers: number[] = []
    for (let i = 0; i < USES_A_MINUTE; i++) answers.push((await askAgent(line, seen.heard[2]))[0])
    expect([answers[0], answers.at(-1)]).toEqual([14, 5])
    line.destroy()
  }, 60_000)

  it('is refused in words where it cannot be kept to its server', async () => {
    const all = await three()
    const { r, a, b, c, on } = all
    const fails = async (lend: string[], from = a.id): Promise<string | null> => (await ran(r, from, 'true', lend)).row.error
    expect(await fails([a.id])).toBe('web-1 needs no key to itself.')
    // a machine made from another's image
    const twin = await r.add('db-2', { ...on.c, port: on.c.port })
    expect(await fails([c.id])).toBe(null)
    await r.call('servers.save', { id: twin.id, patch: { auth: { by: 'password' } } })
    expect(await fails([twin.id])).toBe('Docket signs in to db-2 with a password, and only a key it keeps can be lent. Give db-2 one first.')
    const closed = await r.add('closed', keep(await startTestSshd({ config: ['Match all', 'AllowAgentForwarding no'] })))
    const said = await fails([b.id], closed.id)
    expect(said).toMatch(/closed takes no lent key/)
  }, 60_000)

  it('waits for his word when a thread asks, for the server and for each one lent', async () => {
    const { r, a, b } = await three()
    await r.call('servers.access.set', { of: { at: 'server', id: a.id }, access: 'free' })
    await r.call('servers.access.set', { of: { at: 'server', id: b.id }, access: 'ask' })
    const asked = await r.ask('servers.terminal.open', { serverId: a.id, cols: 80, rows: 24, lend: [b.id] }, thread('t1'))
    if (!('waits' in asked)) throw new Error('it ran')
    expect([asked.waits.act, asked.waits.serverIds]).toEqual(['link', [a.id, b.id]])
    expect(asked.waits.exactly).toMatch(/^Open a terminal\nweb-1 may sign in to db-1 \(.*\) while it is open, with a key it never holds$/)
    await r.call('servers.access.set', { of: { at: 'server', id: b.id }, access: 'off' })
    await expect(r.ask('servers.run', { serverId: a.id, command: 'true', lend: [b.id] }, thread('t1'))).rejects.toThrow(/agents-off: Agents may not use db-1/)
  }, 60_000)
})

it('takes no ssh that does not name its connection', () => {
  expect(['OpenSSH_8.9p1 Ubuntu-3', 'OpenSSH_10.6p1, LibreSSL 3.3.6', 'OpenSSH_for_Windows_9.5p1'].map(namesItself)).toEqual([true, true, true])
  expect(['OpenSSH_8.8p1', 'OpenSSH_7.4p1', 'Dropbear v2022.83', 'sh: ssh: not found', ''].map(namesItself)).toEqual([false, false, false, false, false])
})

describe('a server that asks the lent agent and never reads', () => {
  it('is answered no further than what waits for it, and in order once it reads', async () => {
    const agent = new LentAgent({ to: [], shut: () => null, used: () => {}, refused: () => {} })
    const stream = await new Promise<import('node:stream').Duplex>((resolve, reject) => agent.getStream((err, s) => (s ? resolve(s) : reject(err))))
    const LIST = Buffer.from([0, 0, 0, 1, 11])
    const chunk = Buffer.concat(Array.from({ length: 4000 }, () => LIST))
    let taken = 0
    for (let i = 0; i < 50; i++) stream.write(chunk, () => void taken++)
    await new Promise((r) => setTimeout(r, 50))
    // nine bytes an answer: of 1.8 MB of them only the first piece's stand here
    expect(taken).toBeLessThan(5)
    expect(stream.readableLength).toBeLessThan(100_000)
    let got = 0
    stream.on('data', (d: Buffer) => void (got += d.length))
    await until(() => got === 50 * 4000 * 9)
    agent.end()
  })
})
