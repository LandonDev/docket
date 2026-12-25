import { execFileSync } from 'node:child_process'
import { chmodSync, readFileSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { utils, type ParsedKey } from 'ssh2'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Server, ServersParams } from '@shared/contract-servers'
import { engineRig, until, type EngineRig } from '../../../../scripts/lib/serversEngineRig'
import { delayProxy, hasSshd, startTestSshd, type TestSshd } from '../../../../scripts/lib/testSshd'
import { insideOf } from '../engine/inside'
import type { ServerConnection, ServiceCtx } from '../parts'
import { answerAs } from './agentSocket'
import { sshHome } from './config'
import { madeHome, type MadeHome } from './openssh.testkit'
import { HOST_QUESTION, readFailure, readQuestion } from './signIn'

const open: { stop(): Promise<unknown> }[] = []
const keep = <T extends { stop(): Promise<unknown> }>(thing: T): T => (open.push(thing), thing)
let home: MadeHome
beforeEach(() => {
  home = keep(madeHome())
})
afterEach(async () => {
  for (const thing of open.splice(0).reverse()) await thing.stop()
})
const rig = (o: Parameters<typeof engineRig>[0] = {}): EngineRig => keep(engineRig(o))
const sshd = async (o: Parameters<typeof startTestSshd>[0] = {}): Promise<TestSshd> => keep(await startTestSshd(o))
const add = (r: EngineRig, name: string, at: Pick<TestSshd, 'port' | 'user'>, patch: ServersParams<'servers.save'>['patch'] = {}): Promise<Server> =>
  r.call('servers.save', { patch: { name, host: '127.0.0.1', port: at.port, user: at.user, auth: { by: 'openssh', configHost: null }, ...patch } })
const svcOf = (r: EngineRig): ServiceCtx => (r.engine as unknown as { svc: ServiceCtx }).svc
const connect = (r: EngineRig, id: string): Promise<ServerConnection> => svcOf(r).connect(id)
const run = async (c: ServerConnection, command: string): Promise<{ out: string; err: string; code: number | null }> => {
  const ch = await c.exec({ command })
  let [out, err] = ['', '']
  ch.stdout.on('data', (d: Buffer) => (out += d))
  ch.stderr.on('data', (d: Buffer) => (err += d))
  ch.stdin.end()
  const { code } = await ch.ended
  return { out, err, code }
}
const live = (r: EngineRig, id: string) => r.state().live.find((l) => l.serverId === id)
/** The ssh processes of this test's servers. */
const processes = (port: number): string[] =>
  execFileSync('ps', ['-Axww', '-o', 'pid=,args='], { encoding: 'utf8' }).split('\n').filter((l) => l.includes(`-p ${port} `) && /(^|\/)ssh /.test(l) && !l.includes('sshd'))
/** All that a server is used for, over whichever way it is reached. */
async function walk(c: ServerConnection, s: TestSshd): Promise<void> {
  expect(await run(c, 'echo out; echo err >&2; exit 7')).toEqual({ out: 'out\n', err: 'err\n', code: 7 })
  // its input, and bytes that are no text
  const cat = await c.exec({ command: 'cat' })
  const sent = Buffer.from(Array.from({ length: 300_000 }, (_, i) => (i * 7) & 255))
  const got: Buffer[] = []
  cat.stdout.on('data', (d: Buffer) => got.push(d))
  cat.stdin.end(sent)
  expect((await cat.ended).code).toBe(0)
  expect(Buffer.concat(got).equals(sent)).toBe(true)
  // a terminal of a size, that hears of another
  const pty = await c.exec({ pty: { cols: 91, rows: 23 }, command: 'read x; echo "got $x"; while stty size; do sleep 0.1; done' })
  let screen = ''
  pty.stdout.on('data', (d: Buffer) => (screen += d))
  pty.stdin.write('word\n')
  await until(() => screen.includes('got word') && screen.includes('23 91'))
  pty.resize(120, 40)
  await until(() => screen.includes('40 120'))
  expect(screen).not.toContain('docket;')
  pty.close()
  await pty.ended
  // files
  const sftp = await c.sftp()
  const file = `${s.home}/note ${Math.random()}.txt`
  await new Promise<void>((resolve, reject) => sftp.writeFile(file, sent, (e) => (e ? reject(e) : resolve())))
  expect(readFileSync(file).equals(sent)).toBe(true)
  const back = await new Promise<Buffer>((resolve, reject) => sftp.readFile(file, (e, d) => (e ? reject(e) : resolve(d))))
  expect(back.equals(sent)).toBe(true)
  // a connection made from the server
  const echo = createServer((x) => x.pipe(x))
  await new Promise<void>((resolve) => echo.listen(0, '127.0.0.1', resolve))
  const far = await c.dial('127.0.0.1', (echo.address() as AddressInfo).port)
  const said = await new Promise<string>((resolve) => (far.once('data', (d: Buffer) => resolve(String(d))), far.write('through')))
  expect(said).toBe('through')
  far.destroy()
  echo.close()
}

describe('the made-up home', () => {
  it('is all a test may read: the real one is refused, and so is none at all', () => {
    expect(sshHome()).toEqual({ dir: home.dir, made: true })
    expect(() => sshHome({ VITEST: 'true' })).toThrow(/made-up home/)
    expect(() => sshHome({ DOCKET_SSH_HOME: process.env.HOME })).toThrow(/real home/)
  })
})

describe("what ssh says, in ssh's own words", () => {
  it('is told apart', () => {
    expect(HOST_QUESTION.exec("The authenticity of host 'docket-s1 (10.0.0.1)' can't be established.\nED25519 key fingerprint is: SHA256:abc+/9\nThis key is not known by any other names.\nAre you sure you want to continue connecting (yes/no/[fingerprint])? ")?.slice(1)).toEqual(['docket-s1', 'ED25519', 'SHA256:abc+/9'])
    expect(HOST_QUESTION.exec("The authenticity of host 'h' can't be established.\nRSA key fingerprint is SHA256:abc.\n")?.slice(1)).toEqual(['h', 'RSA', 'SHA256:abc'])
    const q = (text: string, notice = false) => readQuestion({ text, notice })
    expect(q('Confirm user presence for key ED25519-SK SHA256:x', true)).toEqual({ kind: 'touch', what: '' })
    expect(q('Enter PIN for ED25519-SK key /h/.ssh/id_sk: ')).toEqual({ kind: 'pin', what: 'id_sk' })
    expect(q("Enter passphrase for key '/h/.ssh/id_ed25519': ")).toEqual({ kind: 'passphrase', what: 'id_ed25519' })
    expect(q("deploy@10.0.0.1's password: ")).toEqual({ kind: 'password', what: '' })
    expect(q('(deploy@10.0.0.1) Verification code: ')).toEqual({ kind: 'code', what: 'Verification code' })
  })
  it('is an error of ours', () => {
    expect(readFailure('ssh: Could not resolve hostname x: nodename', 'web')).toMatchObject({ code: 'unreachable' })
    expect(readFailure('debug1: Offering public key: x\nu@h: Permission denied (publickey).', 'web').code).toBe('wrong-login')
    expect(readFailure('u@h: Permission denied (publickey).', 'web').code).toBe('no-login')
    expect(readFailure('sign_and_send_pubkey: signing failed for ED25519-SK "/x": device not found\nu@h: Permission denied', 'web').words).toMatch(/not plugged in/)
  })
})

describe("a stored key's own agent", () => {
  it('answers for that key alone, and refuses what it does not know without losing its place', () => {
    const req = (type: number, ...parts: Buffer[]): Buffer => Buffer.concat([Buffer.from([type]), ...parts])
    const str = (b: Buffer | string): Buffer => {
      const bytes = Buffer.from(b as string)
      const n = Buffer.alloc(4)
      n.writeUInt32BE(bytes.length)
      return Buffer.concat([n, bytes])
    }
    for (const [type, bits] of [['ed25519', undefined], ['rsa', 2048], ['ecdsa', 256], ['ecdsa', 521]] as const) {
      const [mine, other] = [0, 1].map(() => utils.parseKey(utils.generateKeyPairSync(type, { bits } as never).private) as ParsedKey)
      expect(answerAs(mine, req(27, str('session-bind@openssh.com')))).toEqual(Buffer.from([5]))
      expect(answerAs(mine, req(11)).includes(mine.getPublicSSH())).toBe(true)
      expect(answerAs(mine, req(13, str(mine.getPublicSSH()), str('data'), Buffer.from([0, 0, 0, 4])))[0]).toBe(14)
      expect(answerAs(mine, req(13, str(other.getPublicSSH()), str('data'), Buffer.alloc(4)))).toEqual(Buffer.from([5]))
      expect(answerAs(mine, req(13, Buffer.from([0, 0, 9, 9])))).toEqual(Buffer.from([5]))
    }
  })
})

describe.skipIf(!hasSshd)("a server through the system's ssh", () => {
  it('is used for everything over one process, and leaves none', async () => {
    const s = await sshd()
    s.allow(readFileSync(`${home.key('work')}.pub`, 'utf8'))
    home.put('config', `Host web\n  IdentityFile ~/.ssh/work\n  RemoteCommand echo never\n  RequestTTY yes\n`)
    const r = rig({ limits: { keepaliveMs: 40 } })
    const web = await add(r, 'web', s, { auth: { by: 'openssh', configHost: 'web' } })
    expect(await r.call('servers.test', { id: web.id })).toMatchObject({ ok: true, hostKey: { trusted: { type: 'ssh-ed25519', fingerprint: s.hostFingerprint, by: 'first' } } })
    const c = await connect(r, web.id)
    await walk(c, s)
    // the shared connection, and the one for bytes in bulk that a copy asks for
    expect(processes(s.port)).toHaveLength(1)
    const before = processes(s.port)
    // forty looks at it later the same process runs, and no other came
    await new Promise((r) => setTimeout(r, 1600))
    expect(processes(s.port)).toEqual(before)
    expect(live(r, web.id)).toMatchObject({ state: 'ready', latencyMs: expect.any(Number) })
    await r.call('servers.disconnect', { id: web.id })
    await until(() => processes(s.port).length === 0, 8000)
  })

  it('takes a certificate of an authority the server trusts, by a password row that never named one', async () => {
    const s = await sshd({ config: [`TrustedUserCAKeys ${home.key('ca')}.pub`] })
    home.certify(`${home.ssh}/ca`, home.key('id_ed25519'), s.user)
    const r = rig()
    const web = await add(r, 'web', s, { auth: { by: 'password' } })
    expect(await r.call('servers.test', { id: web.id })).toMatchObject({ ok: true })
    expect((await run(await connect(r, web.id), 'echo in')).out).toBe('in\n')
    // it goes there at once from now on, after a restart too
    await r.restart()
    expect(insideOf(svcOf(r)).connections).toBeTruthy()
    expect(await r.call('servers.test', { id: web.id })).toMatchObject({ ok: true })
    expect(r.state().servers[0].auth).toEqual({ by: 'password' })
  })

  it('speaks to a server whose algorithms ssh2 lacks, with a key the service holds', async () => {
    const s = await sshd({ config: ['KexAlgorithms mlkem768x25519-sha256'] })
    const r = rig()
    const web = await r.add('web', s)
    expect((await r.call('servers.test', { id: web.id })).error).toBeNull()
    await walk(await connect(r, web.id), s)
    for (const [type, bits] of [['rsa', 2048], ['ecdsa', 256]] as const) {
      const pair = utils.generateKeyPairSync(type, { bits } as never)
      s.allow(pair.public)
      const other = await r.add(type, { ...s, userKey: pair.private })
      expect((await r.call('servers.test', { id: other.id })).error).toBeNull()
    }
  })

  it('goes through another server, whose own address nobody needs to reach', async () => {
    const [a, b] = [await sshd(), await sshd()]
    for (const s of [a, b]) s.allow(readFileSync(`${s === a ? home.key('id_ed25519') : `${home.ssh}/id_ed25519`}.pub`, 'utf8'))
    const r = rig()
    const hop = await add(r, 'hop', a)
    const far = await add(r, 'far', b, { via: hop.id })
    expect(await r.call('servers.test', { id: far.id })).toMatchObject({ ok: true })
    expect((await run(await connect(r, far.id), 'echo far')).out).toBe('far\n')
    expect(r.state().hostKeys.map((k) => k.trusted.fingerprint).sort()).toEqual([a.hostFingerprint, b.hostFingerprint].sort())
    // the hop goes, and with it what stood on it
    await r.call('servers.disconnect', { id: hop.id })
    await until(() => live(r, far.id)?.state === 'failed')
  })

  it('stops at another host key until he takes it, and at a line that dropped', async () => {
    const s = await sshd()
    s.allow(readFileSync(`${home.key('id_ed25519')}.pub`, 'utf8'))
    const line = keep(await delayProxy(s.port, 1))
    const r = rig()
    const web = await add(r, 'web', { ...s, port: line.port })
    expect(await r.call('servers.test', { id: web.id })).toMatchObject({ ok: true })
    line.cut()
    await until(() => live(r, web.id)?.error?.code === 'dropped')
    line.heal()
    const next = await s.newHostKey()
    expect(await r.call('servers.test', { id: web.id })).toMatchObject({ ok: false, error: { code: 'host-key-changed' }, hostKey: { changed: { fingerprint: next, type: 'ssh-ed25519' } } })
    await r.call('servers.hostKey.accept', { serverId: web.id, fingerprint: next })
    expect(await r.call('servers.test', { id: web.id })).toMatchObject({ ok: true })
  })

  it('has more sessions than a server gives one connection', async () => {
    const s = await sshd({ config: ['MaxSessions 3'] })
    s.setAllowed([readFileSync(`${home.key('id_ed25519')}.pub`, 'utf8').trim()])
    const r = rig()
    // the later line counts for nothing in sshd: the first of a word does
    const c = await connect(r, (await add(r, 'web', s)).id)
    const many = await Promise.all(Array.from({ length: 12 }, (_, i) => run(c, `sleep 0.3; echo ${i}`)))
    expect(many.map((m) => m.out.trim())).toEqual(Array.from({ length: 12 }, (_, i) => String(i)))
  })

  it('says why it could not sign in', async () => {
    const s = await sshd()
    home.key('id_ed25519')
    const r = rig()
    const [web, shut] = [await add(r, 'web', s), await add(r, 'shut', { ...s, port: 1 })]
    expect(await r.call('servers.test', { id: web.id })).toMatchObject({ ok: false, error: { code: 'wrong-login' } })
    expect(await r.call('servers.test', { id: shut.id })).toMatchObject({ ok: false, error: { code: 'unreachable' } })
  })
})

describe.skipIf(!hasSshd)('a sign-in that needs him', () => {
  const locked = async (o: Parameters<typeof engineRig>[0] = {}) => {
    const s = await sshd()
    s.allow(readFileSync(`${home.key('id_ed25519', { passphrase: 'open sesame' })}.pub`, 'utf8'))
    const r = rig(o)
    const web = await add(r, 'web', s)
    return { s, r, web, asked: () => until(() => live(r, web.id)?.asks) }
  }
  it('asks beside the server, takes what he types, and asks no second time for the same connection', async () => {
    const { s, r, web, asked } = await locked()
    const test = r.call('servers.test', { id: web.id })
    const ask = await asked()
    expect(ask).toMatchObject({ kind: 'passphrase', what: 'id_ed25519', until: expect.any(Number) })
    await expect(r.call('servers.signIn.answer', { serverId: web.id, ask: 'another', answer: 'x' })).rejects.toThrow(/^servers\/not-found/)
    await r.call('servers.signIn.answer', { serverId: web.id, ask: ask.id, answer: 'open sesame' })
    expect(await test).toMatchObject({ ok: true })
    expect(live(r, web.id)?.asks).toBeUndefined()
    await walk(await connect(r, web.id), s)
    // bytes in bulk have no connection of their own here: that would ask again
    const bulk = await (await connect(r, web.id)).bulkSftp!()
    bulk.end()
    expect(processes(s.port)).toHaveLength(1)
    expect(r.said.map((p) => JSON.stringify(p)).join()).not.toContain('open sesame')
  })
  it('ends when he says no, and when he does not answer', async () => {
    const { r, web, asked } = await locked({ limits: { askMs: 300 } })
    const test = r.call('servers.test', { id: web.id })
    await r.call('servers.signIn.answer', { serverId: web.id, ask: (await asked()).id, answer: null })
    expect(await test).toMatchObject({ ok: false, error: { code: 'not-answered', words: 'The passphrase for web was not given.' } })
    expect(await r.call('servers.test', { id: web.id })).toMatchObject({ ok: false, error: { code: 'not-answered' } })
    expect(live(r, web.id)).toMatchObject({ state: 'failed' })
    expect(live(r, web.id)?.asks).toBeUndefined()
  })
})

/**
 * OpenSSH's own software security key (`regress/misc/sk-dummy`), where one was built: docs/agents/servers.md "13" says
 * how. Its helper is held back a while here, as a finger is.
 */
const SK = process.env.DOCKET_SK_DUMMY
describe.skipIf(!hasSshd || !SK)('a security key, in software', () => {
  const keyed = async (o: { waits: number; pin?: boolean }, more: Parameters<typeof engineRig>[0] = {}) => {
    const helper = home.put('helper', `#!/bin/sh\nsleep ${o.waits}\nexec ${SK}/ssh-sk-helper "$@"\n`)
    chmodSync(helper, 0o700)
    process.env.DOCKET_SSH_PROGRAM = `${SK}/ssh`
    process.env.SSH_SK_HELPER = helper
    keep({ stop: async () => void delete process.env.SSH_SK_HELPER })
    const provider = `${SK}/regress/misc/sk-dummy/sk-dummy.so`
    const file = `${home.ssh}/token`
    execFileSync(`${SK}/ssh-keygen`, ['-q', '-t', 'ed25519-sk', '-w', provider, '-N', '', '-f', file, ...(o.pin ? ['-O', 'verify-required'] : [])], { stdio: 'pipe', env: { ...process.env, SSH_SK_HELPER: `${SK}/ssh-sk-helper` } })
    home.put('config', `Host web\n  IdentityFile ~/.ssh/token\n  SecurityKeyProvider ${provider}\n`)
    const s = await sshd()
    s.allow(readFileSync(`${file}.pub`, 'utf8'))
    const r = rig(more)
    const web = await add(r, 'web', s, { auth: { by: 'openssh', configHost: 'web' } })
    return { s, r, web }
  }
  it('is asked for by a touch, and then used for everything with no second one', async () => {
    const { s, r, web } = await keyed({ waits: 1 })
    const test = r.call('servers.test', { id: web.id })
    expect(await until(() => live(r, web.id)?.asks)).toMatchObject({ kind: 'touch' })
    expect(await test).toMatchObject({ ok: true })
    expect(live(r, web.id)?.asks).toBeUndefined()
    await walk(await connect(r, web.id), s)
    expect(processes(s.port)).toHaveLength(1)
  })
  it('gives up when it is not touched in time, and when he says no', async () => {
    const { s, r, web } = await keyed({ waits: 30 }, { limits: { askMs: 400 } })
    expect(await r.call('servers.test', { id: web.id })).toMatchObject({ ok: false, error: { code: 'not-answered', words: 'The security key for web was not touched in time.' } })
    await until(() => processes(s.port).length === 0)
  })
  it('is asked for its PIN where it wants one', async () => {
    const { r, web } = await keyed({ waits: 0.5, pin: true })
    const test = r.call('servers.test', { id: web.id })
    // ssh offers the key without one first, in case it reads a finger by itself
    const pin = await until(() => [live(r, web.id)?.asks].find((a) => a?.kind === 'pin'))
    await r.call('servers.signIn.answer', { serverId: web.id, ask: pin.id, answer: '1234' })
    expect(await test).toMatchObject({ ok: true })
  })
})

describe.skipIf(!hasSshd)('where ssh cannot share a connection, as on Windows', () => {
  it('does the same with a process for each', async () => {
    const s = await sshd()
    s.allow(readFileSync(`${home.key('id_ed25519')}.pub`, 'utf8'))
    const r = rig({ limits: { apart: true } })
    const web = await add(r, 'web', s)
    expect(await r.call('servers.test', { id: web.id })).toMatchObject({ ok: true, hostKey: { trusted: { fingerprint: s.hostFingerprint } } })
    await walk(await connect(r, web.id), s)
    await r.call('servers.disconnect', { id: web.id })
    await until(() => processes(s.port).length === 0, 8000)
    await s.newHostKey()
    expect(await r.call('servers.test', { id: web.id })).toMatchObject({ ok: false, error: { code: 'host-key-changed' } })
  })
})
