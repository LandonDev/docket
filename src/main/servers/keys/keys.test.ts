import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect as dial, type AddressInfo, type Socket } from 'node:net'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Client, Server as SshServer, utils, type ClientChannel, type ParsedKey } from 'ssh2'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyServersState, SERVERS_ANSWERS, type Server, type ServerActor, type ServerKey, type ServersAnswer, type ServersMethod, type ServersParams, type ServersState } from '@shared/contract-servers'
import { judge } from '@shared/servers/rules'
import { asServersError, ServersError } from '@shared/servers/words'
import { delayProxy, hasSshd, startTestSshd, type TestSshd, type TestSshdOptions } from '../../../../scripts/lib/testSshd'
import type { ServerConnection, ServiceCtx } from '../parts'
import { fingerprintOf } from './material'
import { keysPart } from './part'
import { boxProtection, openSecretStore } from './secretStore'
import { loginSteps } from './signIn'

const HIM: ServerActor = { who: 'owner', via: 'window' }
const AGENT: ServerActor = { who: 'agent', sessionId: 'root' }
const PASSWORD = 'Tr0ub4dor-and-3-horses'
const PHRASE = 'open-sesame-passphrase'
const oldAgent = process.env.SSH_AUTH_SOCK

/**
 * The engine's part in small: the state, one connection a server signed in by `loginSteps`, the first host key kept.
 * Everything it says, stores or answers goes to `said`, where the last test looks for the secrets.
 */
class Service {
  readonly dir = mkdtempSync(join(tmpdir(), 'docket-servers-'))
  readonly said: string[] = []
  rows: ServersState = emptyServersState({ state: 'ready', why: null, build: 'test', updateWaits: false, startedAt: 1 })
  private readonly open = new Map<string, Client>()
  private n = 0
  private clock = Date.now()
  ctx!: ServiceCtx
  private db!: DatabaseSync
  constructor() {
    this.start()
  }
  start(): void {
    this.db = new DatabaseSync(join(this.dir, 'servers.db'))
    this.db.exec('PRAGMA journal_mode = WAL')
    this.ctx = {
      now: () => ++this.clock,
      id: (kind) => `${kind}_${++this.n}`,
      db: this.db,
      dir: this.dir,
      state: () => this.rows,
      change: (patch) => {
        this.rows = { ...this.rows, ...patch, rev: this.rows.rev + 1 }
        this.said.push(JSON.stringify(patch))
      },
      push: (push) => void this.said.push(JSON.stringify(push)),
      note: (row) => void this.said.push(JSON.stringify(row)),
      secrets: openSecretStore({ db: this.db, dir: this.dir, protection: boxProtection(this.dir, userInfo().username) }),
      connect: (id, signal) => this.connect(id, signal),
      grant: () => {
        throw new Error('no streams here')
      }
    }
    void keysPart.start?.(this.ctx)
  }
  restart(): void {
    this.hangUp()
    this.db.close()
    this.start()
  }
  hangUp(): void {
    for (const c of this.open.values()) c.destroy()
    this.open.clear()
  }
  stop(): void {
    this.hangUp()
    this.db.close()
    rmSync(this.dir, { recursive: true, force: true })
  }
  add(name: string, port: number, patch: Partial<Server> = {}): Server {
    const s: Server = {
      id: `server_${++this.n}`, name, host: '127.0.0.1', port, user: userInfo().username, auth: { by: 'password' }, hasPassword: false, groupId: null, access: null,
      reachFrom: null, via: null, startIn: null, facts: null, position: 0, createdBy: HIM, createdAt: 1, updatedAt: 1, ...patch
    }
    this.ctx.change({ servers: [...this.rows.servers, s] })
    return s
  }
  server = (id: string): Server => this.rows.servers.find((s) => s.id === id)!
  key = (id: string): ServerKey => this.rows.keys.find((k) => k.id === id)!
  /** A call as the engine makes it: judged first, its answer held to the contract. */
  async call<M extends ServersMethod>(method: M, params: ServersParams<M>, by: ServerActor = HIM): Promise<ServersAnswer<M>> {
    try {
      const verdict = judge({ method, params, by }, this.rows)
      if (verdict.verdict === 'refuse') throw verdict.error
      if (verdict.verdict === 'wait') throw new Error(`waits: ${verdict.exactly}`)
      const answer = await keysPart.handlers[method]!(params as never, { by, signal: new AbortController().signal }, this.ctx)
      this.said.push(JSON.stringify(answer))
      return SERVERS_ANSWERS[method].parse(answer) as ServersAnswer<M>
    } catch (err) {
      this.said.push(String((err as Error).stack), asServersError(err).message)
      throw err
    }
  }
  private async connect(id: string, signal?: AbortSignal): Promise<ServerConnection> {
    const server = this.server(id)
    let client = this.open.get(id)
    if (!client) {
      const c = new Client()
      const sock = server.via ? await (await this.connect(server.via)).dial(server.host, server.port) : dial(server.port, server.host).setNoDelay(true)
      const login = loginSteps(this.ctx, server)
      let changed = false
      await new Promise<void>((resolve, reject) => {
        sock.on('error', reject)
        signal?.addEventListener('abort', () => reject(new Error('aborted')))
        c.on('error', (err) => (err as { level?: string }).level !== 'agent' && reject(err))
        c.once('close', () => reject(new Error('closed')))
        c.once('ready', resolve)
        c.connect({
          sock: sock as Socket,
          username: server.user,
          debug: (line) => void this.said.push(line),
          authHandler: login.authHandler,
          hostVerifier: (key: Buffer) => {
            const fingerprint = fingerprintOf(key)
            const had = this.rows.hostKeys.find((k) => k.serverId === id)
            if (!had) this.ctx.change({ hostKeys: [...this.rows.hostKeys, { serverId: id, trusted: { type: (utils.parseKey(key) as ParsedKey).type, fingerprint, at: 1, by: 'first' }, changed: null }] })
            changed = !!had && had.trusted.fingerprint !== fingerprint
            return !changed
          }
        })
      }).catch((err: unknown) => {
        c.destroy()
        throw changed ? new ServersError('host-key-changed', { on: server.name }) : (login.failure(err) ?? err)
      })
      login.done()
      c.once('close', () => this.open.get(id) === c && this.open.delete(id))
      client = c
      this.open.set(id, c)
    }
    const live = client
    return {
      serverId: id,
      exec: async ({ command }) => {
        const ch = await new Promise<ClientChannel>((resolve, reject) => live.exec(command!, (err, channel) => (err ? reject(err) : resolve(channel))))
        const ended = new Promise<{ code: number | null; signal: string | null }>((resolve) => ch.once('close', (code: number | null, sig: string | null) => resolve({ code: code ?? null, signal: sig ?? null })))
        return { stdin: ch, stdout: ch, stderr: ch.stderr, resize: () => {}, signal: () => {}, ended, close: () => ch.close() }
      },
      sftp: () => Promise.reject(new Error('no files here')),
      dial: (host, port) => new Promise((resolve, reject) => live.forwardOut('127.0.0.1', 0, host, port, (err, ch) => (err ? reject(err) : resolve(ch)))),
      onClose: () => () => {}
    }
  }
}

let svc: Service
const ends: (() => unknown)[] = []
beforeEach(() => {
  delete process.env.SSH_AUTH_SOCK
  svc = new Service()
})
afterEach(async () => {
  svc.stop()
  for (const end of ends.splice(0)) await end()
  if (oldAgent === undefined) delete process.env.SSH_AUTH_SOCK
  else process.env.SSH_AUTH_SOCK = oldAgent
})

/** The system's sshd, and the list of keys in its login's home. */
async function sshd(options: TestSshdOptions = {}): Promise<TestSshd & { list(): string }> {
  const s = await startTestSshd(options)
  ends.push(() => s.stop())
  // the fields that change are getters
  return Object.assign(Object.create(s) as TestSshd, { list: () => (existsSync(join(s.home, '.ssh/authorized_keys')) ? readFileSync(join(s.home, '.ssh/authorized_keys'), 'utf8') : '') })
}

/** A server that takes a password too, which the system's sshd cannot check for a user who is not root. Its login has a home of its own. */
async function passwordServer(ask: 'password' | 'keyboard-interactive' = 'password'): Promise<{ port: number; home: string; list(): string; tries: string[]; turnOffPassword(): void; refuse(when: () => boolean): void }> {
  const home = mkdtempSync(join(tmpdir(), 'docket-home-'))
  const list = (): string => (existsSync(join(home, '.ssh/authorized_keys')) ? readFileSync(join(home, '.ssh/authorized_keys'), 'utf8') : '')
  const tries: string[] = []
  let takesPassword = true
  let refuses = (): boolean => false
  const server = new SshServer({ hostKeys: [utils.generateKeyPairSync('ed25519').private] }, (client) => {
    client.on('error', () => {})
    client.on('authentication', (auth) => {
      tries.push(auth.method)
      const no = (): void => auth.reject(['publickey', ...(takesPassword ? [ask] : [])] as never)
      if (auth.method === 'password' && ask === 'password' && takesPassword && auth.password === PASSWORD) return auth.accept()
      if (auth.method === 'keyboard-interactive' && ask === 'keyboard-interactive') return auth.prompt([{ prompt: 'Password: ', echo: false }], (answers) => (answers[0] === PASSWORD ? auth.accept() : no()))
      if (auth.method === 'publickey') {
        const line = `${auth.key.algo} ${auth.key.data.toString('base64')}`
        const key = utils.parseKey(line.replace(/^rsa-sha2-\d+/, 'ssh-rsa')) as ParsedKey
        const known = list().split('\n').some((l) => !l.startsWith('#') && l.includes(auth.key.data.toString('base64')))
        if (known && !refuses() && (!auth.signature || key.verify(auth.blob!, auth.signature, auth.hashAlgo) === true)) return auth.accept()
      }
      no()
    })
    client.on('ready', () =>
      client.on('session', (accept) =>
        accept().on('exec', (take, _no, info) => {
          const channel = take()
          const child = spawn('sh', ['-c', info.command], { env: { HOME: home, PATH: process.env.PATH } })
          channel.pipe(child.stdin)
          child.stdout.pipe(channel, { end: false })
          child.stderr.pipe(channel.stderr, { end: false })
          child.on('close', (code) => (channel.exit(code ?? 1), channel.end()))
        })
      )
    )
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  ends.push(() => new Promise((resolve) => (server.close(resolve), resolve(null))), () => rmSync(home, { recursive: true, force: true }))
  return { port: (server.address() as AddressInfo).port, home, list, tries, turnOffPassword: () => void (takesPassword = false), refuse: (when) => void (refuses = when) }
}

const keygen = (dir: string, ...args: string[]): string => {
  const file = join(dir, `k${readdirSync(dir).length}`)
  execFileSync('ssh-keygen', ['-q', '-C', 'his', '-f', file, ...args])
  return file
}
/** The server of `s`, signed in to with the key it made, imported. */
async function withKey(s: TestSshd, name = 'web'): Promise<{ server: Server; key: ServerKey }> {
  const had = svc.rows.keys.find((k) => k.name === 'his')
  const key = had ?? (await svc.call('servers.keys.import', { name: 'his', privateKey: s.userKey }))
  return { server: svc.add(name, s.port, { auth: { by: 'key', keyId: key.id } }), key }
}

describe('keys', () => {
  it('makes Ed25519 and RSA keys that ssh-keygen reads the same, and keeps them over a restart', async () => {
    for (const kind of ['ed25519', 'rsa'] as const) {
      const key = await svc.call('servers.keys.make', { name: `Main ${kind}!`, kind }, AGENT)
      expect(key).toMatchObject({ kind, from: 'made', locked: false, installs: [], createdBy: AGENT })
      expect(key.publicKey).toMatch(new RegExp(`^ssh-${kind} [A-Za-z0-9+/=]+ docket-main-${kind}$`))
      const file = join(svc.dir, `${kind}.pub`)
      writeFileSync(file, key.publicKey)
      const [bits, print] = execFileSync('ssh-keygen', ['-l', '-f', file], { encoding: 'utf8' }).split(' ')
      expect([print, bits]).toEqual([key.fingerprint, kind === 'rsa' ? '4096' : '256'])
    }
    await svc.call('servers.keys.rename', { id: svc.rows.keys[0].id, name: 'Other' })
    const before = svc.rows.keys
    svc.restart()
    expect(svc.rows.keys).toEqual(before)
    expect(before[0].name).toBe('Other')
  }, 30_000)

  it('reads the formats people have, and says plainly what it cannot read', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'docket-k-'))
    ends.push(() => rmSync(dir, { recursive: true, force: true }))
    const forms = [
      keygen(dir, '-t', 'ed25519', '-N', ''),
      keygen(dir, '-t', 'ed25519', '-N', PHRASE),
      keygen(dir, '-t', 'rsa', '-b', '2048', '-m', 'PEM', '-N', PHRASE),
      keygen(dir, '-t', 'rsa', '-b', '2048', '-m', 'PKCS8', '-N', PHRASE),
      keygen(dir, '-t', 'ecdsa', '-m', 'PKCS8', '-N', '')
    ]
    const ed = join(dir, 'ed.pem')
    execFileSync('openssl', ['genpkey', '-algorithm', 'ed25519', '-out', ed])
    writeFileSync(`${ed}.pub`, execFileSync('sh', ['-c', `cp ${ed} ${ed}.x; chmod 600 ${ed}.x; ssh-keygen -y -f ${ed}.x 2>/dev/null || true`]))
    for (const [i, file] of forms.entries()) {
      const key = await svc.call('servers.keys.import', { name: `k${i}`, privateKey: readFileSync(file, 'utf8'), passphrase: PHRASE })
      expect(execFileSync('ssh-keygen', ['-l', '-f', `${file}.pub`], { encoding: 'utf8' })).toContain(key.fingerprint)
      expect(key).toMatchObject({ from: 'imported', locked: false })
    }
    expect((await svc.call('servers.keys.import', { name: 'openssl', privateKey: readFileSync(ed, 'utf8') })).kind).toBe('ed25519')

    const no = async (privateKey: string, words: RegExp, passphrase?: string): Promise<void> => void (await expect(svc.call('servers.keys.import', { name: 'x', privateKey, passphrase })).rejects.toThrow(words))
    await no(readFileSync(forms[0], 'utf8'), /^servers\/exists: This key, as k0, is already there/)
    for (const sealed of forms.slice(1, 4)) {
      await no(readFileSync(sealed, 'utf8'), /^servers\/key-locked: This key needs its passphrase\.$/)
      await no(readFileSync(sealed, 'utf8'), /^servers\/key-locked: That passphrase does not open this key\.$/, 'wrong')
    }
    await no(readFileSync(`${forms[0]}.pub`, 'utf8'), /That is the public half/)
    await no('hello', /^servers\/bad-request: That is not a private key/)
    await no('-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----', /not a private key/)
    await expect(svc.call('servers.keys.import', { name: 'x', privateKey: 'x' }, AGENT)).rejects.toThrow(/^servers\/his-press/)
  }, 60_000)

  it('locks an imported key again when the service ends, unless he let it keep the passphrase', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'docket-k-'))
    ends.push(() => rmSync(dir, { recursive: true, force: true }))
    const key = await svc.call('servers.keys.import', { name: 'mine', privateKey: readFileSync(keygen(dir, '-t', 'ed25519', '-N', PHRASE), 'utf8'), passphrase: PHRASE })
    svc.restart()
    expect(svc.key(key.id).locked).toBe(true)
    const of = { at: 'key', id: key.id } as const
    await expect(svc.call('servers.secret.set', { of, secret: 'wrong', keep: true })).rejects.toThrow(/does not open this key/)
    await svc.call('servers.secret.set', { of, secret: PHRASE, keep: true })
    svc.restart()
    expect(svc.key(key.id).locked).toBe(false)
    await svc.call('servers.secret.set', { of, secret: null, keep: true })
    expect(svc.key(key.id).locked).toBe(true)
  })
})

describe('signing in', () => {
  it('starts with a password he typed, puts a key on, and needs the password no more', async () => {
    const far = await passwordServer()
    const server = svc.add('old box', far.port)
    const key = await svc.call('servers.keys.make', { name: 'main' })
    await expect(svc.call('servers.keys.install', { id: key.id, serverId: server.id })).rejects.toThrow(/^servers\/no-login: There is no key or password for old box yet/)
    await svc.call('servers.secret.set', { of: { at: 'server', id: server.id }, secret: 'wrong', keep: false })
    await expect(svc.call('servers.keys.install', { id: key.id, serverId: server.id })).rejects.toThrow(/^servers\/wrong-login/)
    await svc.call('servers.secret.set', { of: { at: 'server', id: server.id }, secret: PASSWORD, keep: false })
    expect(svc.server(server.id).hasPassword).toBe(false)
    const put = await svc.call('servers.keys.install', { id: key.id, serverId: server.id, use: true })
    expect(put.installs).toMatchObject([{ serverId: server.id, user: server.user }])
    expect(far.list()).toBe(`${key.publicKey}\n`)
    svc.restart()
    far.turnOffPassword()
    far.tries.length = 0
    await svc.ctx.connect(server.id)
    expect(far.tries.every((t) => t === 'publickey')).toBe(true)
    expect(svc.key(key.id).lastUsedAt).not.toBeNull()
  }, 30_000)

  it('answers a server that asks for the password as a question, with a kept one, after a restart', async () => {
    const far = await passwordServer('keyboard-interactive')
    const server = svc.add('pam', far.port)
    await svc.call('servers.secret.set', { of: { at: 'server', id: server.id }, secret: PASSWORD, keep: true })
    expect(svc.server(server.id).hasPassword).toBe(true)
    svc.restart()
    await svc.ctx.connect(server.id)
    await svc.call('servers.secret.set', { of: { at: 'server', id: server.id }, secret: null, keep: true })
    expect(svc.server(server.id).hasPassword).toBe(false)
    svc.hangUp()
    await expect(svc.ctx.connect(server.id)).rejects.toThrow(/^servers\/no-login/)
    await expect(svc.call('servers.secret.set', { of: { at: 'server', id: server.id }, secret: 'x', keep: true }, AGENT)).rejects.toThrow(/^servers\/his-press/)
  }, 30_000)

  it.skipIf(!hasSshd)("tries the key, then the computer's agent, then the password", async () => {
    const far = await passwordServer()
    const dir = mkdtempSync(join(tmpdir(), 'docket-a-'))
    const agent = spawn('ssh-agent', ['-D', '-a', join(dir, 'sock')], { stdio: 'ignore' })
    ends.push(() => agent.kill(), () => rmSync(dir, { recursive: true, force: true }))
    await vi.waitFor(() => expect(existsSync(join(dir, 'sock'))).toBe(true))
    process.env.SSH_AUTH_SOCK = join(dir, 'sock')
    const mine = keygen(dir, '-t', 'ed25519', '-N', '')
    execFileSync('ssh-add', ['-q', mine], { stdio: 'ignore' })
    const key = await svc.call('servers.keys.make', { name: 'not there' })
    const server = svc.add('web', far.port, { auth: { by: 'key', keyId: key.id } })
    await svc.call('servers.secret.set', { of: { at: 'server', id: server.id }, secret: PASSWORD, keep: true })
    await svc.ctx.connect(server.id)
    expect(far.tries).toEqual(['publickey', 'publickey', 'password'])
    svc.hangUp()
    far.tries.length = 0
    mkdirSync(join(far.home, '.ssh'))
    writeFileSync(join(far.home, '.ssh/authorized_keys'), readFileSync(`${mine}.pub`))
    await svc.ctx.connect(server.id)
    expect(far.tries).not.toContain('password')
    // a dead agent is no error
    svc.hangUp()
    process.env.SSH_AUTH_SOCK = join(dir, 'gone')
    await svc.ctx.connect(server.id)
    expect(far.tries.at(-1)).toBe('password')
  }, 30_000)
})

describe.skipIf(!hasSshd)('on a real sshd', () => {
  it('installs once, over the way in there is, and through another server', async () => {
    const s = await sshd()
    const { server: hop } = await withKey(s, 'hop')
    const { server } = await withKey(s, 'inside')
    svc.ctx.change({ servers: svc.rows.servers.map((x) => (x.id === server.id ? { ...x, via: hop.id } : x)) })
    const key = await svc.call('servers.keys.make', { name: 'main' })
    await svc.call('servers.keys.install', { id: key.id, serverId: server.id, use: true })
    await svc.call('servers.keys.install', { id: key.id, serverId: server.id, use: true })
    expect(s.list().split('\n').filter((l) => l === key.publicKey)).toHaveLength(1)
    expect(s.list()).toContain(s.userPublicKey)
    svc.hangUp()
    s.setAllowed([key.publicKey, s.userPublicKey])
    await svc.ctx.connect(server.id)
    await expect(svc.call('servers.keys.install', { id: key.id, serverId: server.id }, AGENT)).rejects.toThrow('waits: Install the key main')
  }, 30_000)

  it('puts one key on many servers at once, and two on one, losing no line', async () => {
    const s = await sshd()
    const { server: a } = await withKey(s, 'a')
    const { server: b } = await withKey(s, 'b')
    const keys = await Promise.all(['one', 'two', 'three'].map((name) => svc.call('servers.keys.make', { name })))
    await Promise.all(keys.flatMap((k) => [a, b].map((x) => svc.call('servers.keys.install', { id: k.id, serverId: x.id }))))
    expect(s.list().trim().split('\n').sort()).toEqual([s.userPublicKey, ...keys.map((k) => k.publicKey)].sort())
    expect(svc.key(keys[0].id).installs.map((i) => i.serverId).sort()).toEqual([a.id, b.id].sort())
  }, 30_000)

  it('takes the line off again where sshd reads its keys from another place, and says so', async () => {
    const s = await sshd({ keysElsewhere: true })
    const { server } = await withKey(s)
    const key = await svc.call('servers.keys.make', { name: 'main' })
    await expect(svc.call('servers.keys.install', { id: key.id, serverId: server.id, use: true })).rejects.toThrow('servers/wrong-login: web did not take the key after it was added. Its SSH server may read its keys from another place.')
    expect(s.list()).toBe('')
    expect(svc.key(key.id).installs).toEqual([])
    expect(svc.server(server.id).auth).not.toMatchObject({ keyId: key.id })
  }, 30_000)

  it('refuses a key kept on another computer, and one that is locked', async () => {
    const s = await sshd()
    const { server } = await withKey(s)
    const far = await svc.call('servers.keys.make', { name: 'mac', heldAt: 'env_mac' })
    await expect(svc.call('servers.keys.install', { id: far.id, serverId: server.id })).rejects.toThrow(/^servers\/key-elsewhere/)
    const sealed = await svc.call('servers.keys.import', { name: 'sealed', privateKey: readFileSync(keygen(s.home, '-t', 'ed25519', '-N', PHRASE), 'utf8'), passphrase: PHRASE })
    svc.restart()
    await expect(svc.call('servers.keys.install', { id: sealed.id, serverId: server.id })).rejects.toThrow(/^servers\/key-locked: sealed needs its passphrase/)
    expect(s.list()).toBe(`${s.userPublicKey}\n`)
  }, 30_000)

  it('replaces a key everywhere, server by server, and keeps the old one where one failed', async () => {
    const [one, two] = await Promise.all([sshd(), sshd()])
    two.allow(one.userPublicKey)
    const far = await delayProxy(two.port, 0)
    ends.push(() => far.stop())
    const { server: a, key: his } = await withKey(one, 'a')
    const { server: b } = await withKey({ ...two, port: far.port }, 'b')
    const old = await svc.call('servers.keys.make', { name: 'main' })
    for (const s of [a, b]) await svc.call('servers.keys.install', { id: old.id, serverId: s.id, use: true })
    svc.hangUp()
    far.cut()
    const first = await svc.call('servers.keys.replace', { id: old.id })
    expect(first.places).toEqual([{ serverId: a.id, ok: true, error: null }, { serverId: b.id, ok: false, error: expect.any(String) }])
    expect(one.list()).not.toContain(old.publicKey)
    expect(one.list()).toContain(first.key.publicKey)
    expect(two.list()).toContain(old.publicKey)
    expect(svc.server(a.id).auth).toEqual({ by: 'key', keyId: first.key.id })
    expect(svc.server(b.id).auth).toEqual({ by: 'key', keyId: old.id })
    expect(svc.key(old.id).installs.map((i) => i.serverId)).toEqual([b.id])

    // nowhere: the old one is what is left, and no new key lies about
    const none = await svc.call('servers.keys.replace', { id: old.id })
    expect(none).toMatchObject({ key: { id: old.id }, places: [{ serverId: b.id, ok: false }] })
    expect(svc.rows.keys.map((k) => k.id).sort()).toEqual([his.id, old.id, first.key.id].sort())

    // both are in his list until the last server has the new one, so their names tell them apart
    expect([svc.key(old.id).name, svc.key(first.key.id).name]).toEqual(['main (old)', 'main'])
    expect(svc.rows.keys).toHaveLength(3)

    far.heal()
    const last = await svc.call('servers.keys.replace', { id: old.id, with: first.key.id })
    expect(last.key.id).toBe(first.key.id)
    expect(svc.server(b.id).auth).toEqual({ by: 'key', keyId: first.key.id })
    expect(last.places).toEqual([{ serverId: b.id, ok: true, error: null }])
    expect(two.list()).not.toContain(old.publicKey)
    expect(svc.key(old.id)).toBeUndefined()
    expect(svc.ctx.secrets.get(`key:${old.id}`)).toBeNull()
    svc.hangUp()
    await Promise.all([svc.ctx.connect(a.id), svc.ctx.connect(b.id)])
  }, 60_000)

  it('replaces a key used where Docket never put it, for him; an agent waits on every server that uses it', async () => {
    const s = await sshd()
    const { server, key } = await withKey(s)
    const { server: twin } = await withKey(s, 'the same login again')
    await expect(svc.call('servers.keys.replace', { id: key.id }, AGENT)).rejects.toThrow('waits: Replace the key his')
    const done = await svc.call('servers.keys.replace', { id: key.id })
    expect(done.places).toEqual([server, twin].map((x) => ({ serverId: x.id, ok: true, error: null })))
    expect(s.list()).toBe(`${done.key.publicKey}\n`)
    expect(svc.rows.keys.map((k) => k.id)).toEqual([done.key.id])
    svc.hangUp()
    await Promise.all([svc.ctx.connect(server.id), svc.ctx.connect(twin.id)])
  }, 30_000)

  it('never takes off the last way in: a remove is refused whole until another works', async () => {
    const s = await sshd()
    const { server, key: his } = await withKey(s)
    const key = await svc.call('servers.keys.make', { name: 'main' })
    await svc.call('servers.keys.install', { id: key.id, serverId: server.id, use: true })
    await expect(svc.call('servers.keys.remove', { id: key.id })).rejects.toThrow('servers/no-login: This key is the only way in to web. Give it another key or a password first.')
    await svc.call('servers.secret.set', { of: { at: 'server', id: server.id }, secret: 'a wrong one', keep: true })
    await expect(svc.call('servers.keys.remove', { id: key.id })).rejects.toThrow(/is the only way in/)
    expect(s.list()).toContain(key.publicKey)
    expect(svc.key(key.id).installs).toHaveLength(1)
    await expect(svc.call('servers.keys.remove', { id: key.id }, AGENT)).rejects.toThrow(/^waits: Delete the key/)

    svc.ctx.change({ servers: svc.rows.servers.map((x) => ({ ...x, auth: { by: 'key', keyId: his.id } })) })
    svc.hangUp()
    await svc.call('servers.keys.remove', { id: key.id })
    expect(s.list()).toBe(`${s.userPublicKey}\n`)
    expect(svc.key(key.id)).toBeUndefined()
    expect(svc.ctx.secrets.get(`key:${key.id}`)).toBeNull()
  }, 30_000)

  it('takes one key off one server alone, whoever put it there, and never the last way in', async () => {
    const [s, far] = [await sshd(), await sshd()]
    const { server, key: his } = await withKey(s)
    far.allow(s.userPublicKey)
    const other = await withKey(far)
    const twin = svc.add('web again', server.port, { auth: { by: 'key', keyId: his.id } })
    const key = await svc.call('servers.keys.make', { name: 'main' })
    for (const x of [server, other.server]) await svc.call('servers.keys.install', { id: key.id, serverId: x.id })
    // another entry of the same login has no other way in
    svc.ctx.change({ servers: svc.rows.servers.map((x) => (x.id === twin.id ? { ...x, auth: { by: 'key', keyId: key.id } } : x)) })
    await expect(svc.call('servers.keys.uninstall', { id: key.id, serverId: server.id })).rejects.toThrow('This key is the only way in to web again.')
    expect(s.list()).toContain(key.publicKey)
    await svc.call('servers.keys.install', { id: his.id, serverId: twin.id })
    expect((await svc.call('servers.keys.uninstall', { id: key.id, serverId: server.id })).installs.map((i) => i.serverId)).toEqual([other.server.id])
    expect([s.list().includes(key.publicKey), far.list().includes(key.publicKey)]).toEqual([false, true])
    // it signs in with the key that is left
    expect(svc.server(twin.id).auth).toEqual({ by: 'key', keyId: his.id })
    await expect(svc.call('servers.keys.uninstall', { id: his.id, serverId: server.id })).rejects.toThrow(/is the only way in to web\./)
    expect(s.list()).toBe(`${s.userPublicKey}\n`)
    await expect(svc.call('servers.keys.uninstall', { id: key.id, serverId: other.server.id }, AGENT)).rejects.toThrow(/^waits: Take the key main off/)
  }, 30_000)

  it("leaves a line that stood there before Docket, which his own machine may use", async () => {
    const s = await sshd()
    const { server } = await withKey(s)
    const his = await svc.call('servers.keys.import', { name: 'laptop', privateKey: readFileSync(keygen(s.home, '-t', 'ed25519', '-N', ''), 'utf8') })
    s.allow(his.publicKey)
    await svc.call('servers.keys.install', { id: his.id, serverId: server.id })
    await svc.call('servers.keys.remove', { id: his.id })
    expect(s.list()).toContain(his.publicKey)
    expect(svc.rows.keys.map((k) => k.name)).toEqual(['his'])
  }, 30_000)

  it('proves no key to a machine with another identity, and changes nothing there', async () => {
    const s = await sshd()
    const { server } = await withKey(s)
    await svc.ctx.connect(server.id)
    expect(svc.rows.hostKeys[0].trusted).toMatchObject({ type: 'ssh-ed25519', fingerprint: s.hostFingerprint, by: 'first' })
    await s.newHostKey()
    svc.hangUp()
    const key = await svc.call('servers.keys.make', { name: 'main' })
    await expect(svc.call('servers.keys.install', { id: key.id, serverId: server.id })).rejects.toThrow(/^servers\/host-key-changed/)
    expect(s.list()).not.toContain(key.publicKey)
    expect(svc.rows.hostKeys[0].trusted.fingerprint).not.toBe(s.hostFingerprint)
    expect(judge({ method: 'servers.hostKey.accept', params: { serverId: server.id, fingerprint: s.hostFingerprint }, by: AGENT }, svc.rows)).toMatchObject({ verdict: 'wait', act: 'owner' })
  }, 30_000)
})

describe('when the server fails half way', () => {
  it('puts the old line back if the new key stops working once the old one is off', async () => {
    const far = await passwordServer()
    const server = svc.add('odd', far.port)
    await svc.call('servers.secret.set', { of: { at: 'server', id: server.id }, secret: PASSWORD, keep: true })
    const old = await svc.call('servers.keys.make', { name: 'main' })
    await svc.call('servers.keys.install', { id: old.id, serverId: server.id, use: true })
    far.refuse(() => !far.list().includes(old.publicKey))
    const { key, places } = await svc.call('servers.keys.replace', { id: old.id })
    expect(places).toEqual([{ serverId: server.id, ok: false, error: 'The new key works there, and the old one is still in its list of keys: odd did not accept this login.' }])
    expect(far.list().trim().split('\n').sort()).toEqual([old.publicKey, key.publicKey].sort())
    expect(svc.key(old.id).installs.map((i) => i.serverId)).toEqual([server.id])
    expect(svc.server(server.id).auth).toEqual({ by: 'key', keyId: key.id })
  }, 30_000)
})

describe.skipIf(!hasSshd)('no secret anywhere', () => {
  it('no log, database, file, push, record, error or answer holds a private key, a password or a passphrase', async () => {
    const consoleSaid: string[] = []
    const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void consoleSaid.push(a.map(String).join(' '))))
    const kept: { at: string; bytes: Buffer }[] = []
    const real = svc.ctx.secrets.set
    vi.spyOn(svc.ctx.secrets, 'set').mockImplementation((ref, value, keep) => (kept.push({ at: ref, bytes: Buffer.from(value) }), real(ref, value, keep)))

    const s = await sshd()
    const { server } = await withKey(s)
    const far = await passwordServer()
    const other = svc.add('other', far.port)
    await svc.call('servers.secret.set', { of: { at: 'server', id: other.id }, secret: PASSWORD, keep: true })
    const imported = await svc.call('servers.keys.import', { name: 'sealed', privateKey: readFileSync(keygen(far.home, '-t', 'ed25519', '-N', PHRASE), 'utf8'), passphrase: PHRASE })
    await svc.call('servers.secret.set', { of: { at: 'key', id: imported.id }, secret: PHRASE, keep: true })
    await svc.call('servers.secret.set', { of: { at: 'key', id: imported.id }, secret: `${PHRASE}x`, keep: true }).catch(() => {})
    const broken = readFileSync(s.userKeyFile, 'utf8').replace(/\n(.{20})/, '\n$1AAAA')
    await svc.call('servers.keys.import', { name: 'broken', privateKey: broken }).catch(() => {})
    const made = await svc.call('servers.keys.make', { name: 'main', kind: 'rsa' })
    for (const x of [server, other]) await svc.call('servers.keys.install', { id: made.id, serverId: x.id, use: true })
    await svc.call('servers.keys.install', { id: imported.id, serverId: other.id })
    const files = (dir: string): string[] => readdirSync(dir, { recursive: true, encoding: 'utf8' }).flatMap((f) => {
      try {
        return [readFileSync(join(dir, f), 'latin1')]
      } catch {
        return []
      }
    })
    const disk = files(svc.dir)
    await svc.call('servers.keys.replace', { id: made.id })
    svc.hangUp()
    await svc.call('servers.keys.remove', { id: imported.id })
    disk.push(...files(svc.dir), s.log(), s.list(), far.list())
    svc.restart()
    disk.push(...files(svc.dir))
    for (const spy of spies) spy.mockRestore()

    // the text he gave, each line of it, and the numbers inside: the seed of an Ed25519 key, the primes of an RSA one
    const secrets = new Map<string, Buffer>([['password', Buffer.from(PASSWORD)], ['passphrase', Buffer.from(PHRASE)], ['broken', Buffer.from(broken.split('\n')[2])]])
    for (const { at, bytes } of kept.filter((k) => k.at.startsWith('key:'))) {
      const text = bytes.toString()
      for (const [i, line] of text.split('\n').filter((l) => l.length > 40 && !l.startsWith('-')).entries()) {
        // the head of an OpenSSH file holds only its public half
        if (i > 0 && !made.publicKey.includes(line)) secrets.set(`${at} line ${i}`, Buffer.from(line))
      }
      const body = Buffer.from(text.replace(/-----[^\n]*-----/g, ''), 'base64')
      secrets.set(`${at} inside`, body.subarray(body.length - 80, body.length - 48))
    }
    expect(kept.filter((k) => k.at.startsWith('key:')).length).toBeGreaterThanOrEqual(4)
    const everything = [...disk, ...svc.said, ...consoleSaid].map((t) => Buffer.from(t, 'latin1'))
    expect(everything.length).toBeGreaterThan(50)
    const found = [...secrets].filter(([, bytes]) => [bytes, Buffer.from(bytes.toString('base64').replace(/=+$/, '')), Buffer.from(bytes.toString('hex'))].some((form) => everything.some((t) => t.includes(form))))
    expect(found.map(([name]) => name)).toEqual([])
    // the look itself finds what is there
    expect(everything.some((t) => t.includes(Buffer.from(made.publicKey)))).toBe(true)
  }, 60_000)
})
