import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import type { BaseAgent, Client, ParsedKey } from 'ssh2'
import { ServersError } from '@shared/servers/words'
import type { OfferedKey } from '../engine/ssh'
import { keySocket, lentSocket } from './agentSocket'
import { askpass, type SshAnswer, type SshQuestion } from './askpass'
import { configArgs, expand, hasSshHome, lastWords, ownKeys, resolveHost, sshEnv, sshHome, sshProgram, type Resolved, type SshHome } from './config'
import { eachClient } from './each'
import { muxClient } from './mux'

/**
 * One sign-in to one server through the system's OpenSSH (docs/agents/servers.md "13. OpenSSH fallback and import"),
 * for what ssh2 lacks: security keys, certificates, smart cards, a config's own ways, algorithms of newer servers. It
 * answers an ssh2 `Client`, so the engine's connection, and every part over it, is the same as for any other server.
 *
 * On a Mac and on Linux it is one process a server: `ssh -M`, which signs in and then holds the connection, and which
 * mux.ts speaks to. It goes two seconds after nobody holds its socket, so a service that is killed leaves none. Windows'
 * ssh cannot share a connection: each.ts.
 */
export type AskKind = 'touch' | 'pin' | 'passphrase' | 'password' | 'code'
export interface Asked {
  kind: AskKind
  /** what it is for, in a line: the key, or the server's own question */
  what: string
}
/** Asks him where he sits. Resolves with null when he said no or did not answer in time. */
export type AskHim = (asked: Asked) => SshAnswer

export interface OpensshSignIn {
  /** names the server to ssh in place of its address, so its host key is asked for by it alone */
  id: string
  on: string
  host: string
  port: number
  user: string
  /** the `Host` of the computer's own config it goes by */
  configHost: string | null
  /** a new connection made through another server, in place of ssh's own */
  through?(): Promise<Duplex>
  keyType?: string | null
  check(key: OfferedKey): boolean
  /** null: nobody is asked, and a sign-in that needs him fails */
  ask: AskHim | null
  /** the saved password, once */
  password?(): Buffer | null
  /** a key the service holds, for a server ssh2 cannot speak to */
  key?: ParsedKey
  /** only keys: a password was tried already */
  keysOnly?: boolean
  /** the host key it is known by, as public bytes */
  known?(blob: Buffer): void
  /** answers for the keys lent to the one session this connection is for (servers/pairs) */
  lent?: BaseAgent
  signal?: AbortSignal
  /** the sign-in's limit, with the time he is asked left out */
  readyMs?: number
  /** a process a channel, as on Windows: a test's way to run it here */
  apart?: boolean
}
export interface OpensshClient {
  client: Client
  /** he was asked something, so another one like it would ask again */
  asked: boolean
}

export const READY_MS = 60_000
/** A master with nobody at its socket goes after this. */
const PERSIST_S = 2

/** The kind of a host key as ssh's question names it. */
const HOST_KINDS: Record<string, string> = { ED25519: 'ssh-ed25519', ECDSA: 'ecdsa-sha2-nistp256', RSA: 'ssh-rsa', 'ED25519-SK': 'sk-ssh-ed25519@openssh.com', 'ECDSA-SK': 'sk-ecdsa-sha2-nistp256@openssh.com' }
export const HOST_QUESTION = /The authenticity of host '([^' ]*)[^']*' can't be established\.[\s\S]*?(\S+) (?:host )?key fingerprint is:? (SHA256:[A-Za-z0-9+/]+)/

/** What ssh asks, told apart by its own fixed words. */
export function readQuestion(q: SshQuestion): Asked | null {
  const text = q.text.trim()
  if (q.notice) return /user presence/i.test(text) ? { kind: 'touch', what: keyIn(text) } : null
  if (/^Enter PIN\b/i.test(text)) return { kind: 'pin', what: keyIn(text) }
  if (/^Enter passphrase\b/i.test(text)) return { kind: 'passphrase', what: keyIn(text) }
  if (/password:?\s*$/i.test(text)) return { kind: 'password', what: '' }
  // a server's own question, as it stands: shown to him, never acted on
  return { kind: 'code', what: text.replace(/^\([^)]*\) /, '').replace(/\s*:?\s*$/, '') }
}
/** The key a question names, by its file's name. */
const keyIn = (text: string): string => {
  const path = /(?:for key|-SK key) '?((?:\/|~|[A-Za-z]:\\)[^'\n]*?)'?:?\s*$/i.exec(text)?.[1]
  return path?.split(/[/\\]/).at(-1) ?? ''
}

/** Why it did not sign in, from what ssh said of itself. */
export function readFailure(stderr: string, on: string): ServersError {
  const unreachable = (detail: string): ServersError => new ServersError('unreachable', { on, detail })
  if (/device not found|No FIDO|no authenticator|couldn't find.*authenticator|FIDO_ERR_NO_CREDENTIALS|requested key not found/i.test(stderr)) return new ServersError('no-login', {}, `The security key for ${on} is not plugged in to the computer it is reached from.`)
  if (/unsupported (key type|feature)|No FIDO SecurityKeyProvider|internal security key support not enabled/i.test(stderr)) return new ServersError('no-login', {}, `The OpenSSH of this computer cannot use a USB security key. On a Mac, install OpenSSH with Homebrew.`)
  if (/Could not resolve hostname/i.test(stderr)) return unreachable('no machine has that name')
  if (/Connection refused/i.test(stderr)) return unreachable('it refused the connection')
  if (/(Operation|Connection) timed out|Connection to .* timed out/i.test(stderr)) return new ServersError('timed-out', { on })
  if (/No route to host|Network is unreachable|Host is down/i.test(stderr)) return unreachable('there is no way to it from here')
  if (/Permission denied \(|Too many authentication failures|No more authentication methods/i.test(stderr)) return new ServersError(/Offering public key|Next authentication method: (password|keyboard)/i.test(stderr) ? 'wrong-login' : 'no-login', { on })
  if (/Connection (closed|reset) by|kex_exchange_identification|Broken pipe/i.test(stderr)) return unreachable('it closed the connection')
  return new ServersError('failed', { what: `Signing in to ${on}`, detail: lastWords(stderr) || 'OpenSSH ended' })
}

const NOT_ANSWERED: Record<AskKind, (on: string) => string> = {
  touch: (on) => `The security key for ${on} was not touched in time.`,
  pin: (on) => `The PIN for ${on} was not given.`,
  passphrase: (on) => `The passphrase for ${on} was not given.`,
  password: (on) => `The password for ${on} was not given.`,
  code: (on) => `${on} asked for a code and got none.`
}

export interface SshRun {
  program: string
  /** every option, up to the host's name */
  args: string[]
  target: string
  env: NodeJS.ProcessEnv
  dir: string
}

/**
 * ssh's own options for a connection Docket holds: the config's are kept but for what Docket does itself. An address,
 * port or login the config names by itself is not named again: with `HostName` or `-l` given, a `Match host` or `Match
 * user` that sets the key is judged by that one, and may match no more. Where it must be another, the keys come along.
 */
function optionsOf(o: OpensshSignIn, dir: string, at: { host: string; port: number; lend: string | null; agent: string | null; own: Resolved | null; home: SshHome }): string[] {
  const kept = o.keyType === 'ssh-rsa' ? 'rsa-sha2-512,rsa-sha2-256' : o.keyType
  const says = (name: string): string => at.own?.get(name)?.[0]?.toLowerCase() ?? ''
  const same = { host: says('hostname') === at.host.toLowerCase(), port: says('port') === String(at.port), user: at.own?.get('user')?.[0] === o.user }
  const moved = at.own && !(same.host && same.port && same.user)
  const there = (name: string): string[] => (at.own?.get(name) ?? []).map((v) => expand(v, at.home))
  const files = (name: string): string[] => there(name.toLowerCase()).filter((f) => existsSync(f) || existsSync(`${f}.pub`)).map((f) => `${name}="${f}"`)
  const keys = moved ? [...files('IdentityFile'), ...files('CertificateFile'), ...(at.agent ? [] : there('identityagent').map((a) => `IdentityAgent="${a}"`))].flatMap((k) => ['-o', k]) : []
  const set: Record<string, string | null> = {
    HostName: same.host ? null : at.host,
    HostKeyAlias: aliasOf(o.id),
    HostKeyAlgorithms: kept ? `^${kept}` : null,
    // new for each sign-in, so its key is always asked about; ssh writes there the one that was let stand
    UserKnownHostsFile: `"${knownIn(dir)}"`,
    HashKnownHosts: 'no',
    GlobalKnownHostsFile: process.platform === 'win32' ? 'NUL' : '/dev/null',
    KnownHostsCommand: 'none',
    CheckHostIP: 'no',
    UpdateHostKeys: 'no',
    VerifyHostKeyDNS: 'no',
    ConnectTimeout: '10',
    ServerAliveInterval: '15',
    ServerAliveCountMax: '3',
    ClearAllForwardings: 'yes',
    ForwardAgent: at.lend ?? 'no',
    ForwardX11: 'no',
    PermitLocalCommand: 'no',
    RemoteCommand: 'none',
    RequestTTY: 'no',
    Tunnel: 'no',
    ...(o.through ? { ProxyJump: 'none', ProxyCommand: 'none' } : {}),
    ...(at.agent ? { IdentityAgent: at.agent } : {}),
    ...(o.key ? { IdentityFile: 'none' } : {}),
    ...(o.keysOnly || o.key ? { PreferredAuthentications: 'publickey' } : {})
  }
  return [...Object.entries(set).flatMap(([k, v]) => (v === null ? [] : ['-o', `${k}=${v}`])), ...keys, ...(same.user ? [] : ['-l', o.user]), ...(same.port ? [] : ['-p', String(at.port)])]
}
export const aliasOf = (id: string): string => `docket-${id}`
export const knownIn = (dir: string): string => join(dir, 'known')
/** The host keys ssh wrote down for this server, and for none on the way to it. */
export function readKnownBy(dir: string, id: string): Buffer[] {
  const file = knownIn(dir)
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8').split('\n').flatMap((line) => {
    const [name, , blob] = line.split(' ')
    return blob && name.replace(/^\[(.*)\]:\d+$/, '$1') === aliasOf(id) ? [Buffer.from(blob, 'base64')] : []
  })
}

/** Signs in, or throws a `ServersError`. The client is the caller's to end; its `error` events are held already. */
export async function opensshSignIn(o: OpensshSignIn): Promise<OpensshClient> {
  o.signal?.throwIfAborted()
  const home = homeFor()
  // short, since a socket's path has 104 bytes and ssh writes a longer name first; the service's own folder is too deep
  const dir = mkdtempSync(join(tmpdir(), 'dkt-'))
  const stops: (() => void)[] = []
  const apart = o.apart ?? process.platform === 'win32'
  const clean = (): void => {
    for (const stop of stops.splice(0)) stop()
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // Windows keeps a folder while a process stands in it, and an ssh that was just ended still does
      void rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }).catch(() => {})
    }
  }
  try {
    const agent = o.key ? join(dir, 'k') : null
    if (o.key) stops.push((await keySocket(agent!, o.key)).stop)
    const lend = o.lent ? join(dir, 'l') : null
    const lender = o.lent ? await lentSocket(lend!, o.lent) : null
    // ssh lends nothing where it finds no agent for itself; the lent one shows a sign-in no key
    const asked = agent ?? (lend && !(await hasAgent(o.configHost ?? o.host, home, dir)) ? lend : null)
    const at = o.through ? { host: '127.0.0.1', port: await wayOf(o.through, stops, apart) } : { host: o.host.replace(/^\[(.*)\]$/, '$1'), port: o.port }
    const target = o.configHost ?? at.host
    const own = o.configHost && !o.key ? await resolveHost(o.configHost, home, dir).catch(() => null) : null
    const program = sshProgram({ securityKey: await wantsUsbKey(target, home, dir) })
    const run: SshRun = { program, args: [...configArgs(home, dir, program), ...optionsOf(o, dir, { ...at, lend, agent: asked, own, home })], target, env: sshEnv(home), dir }
    const made = apart ? { client: await eachClient(o, run), asked: false } : await shared(o, run)
    for (const blob of readKnownBy(dir, o.id)) o.known?.(blob)
    if (lender) made.client.once('close', lender.stop)
    // its sockets are open and need no name now: nobody else finds a way onto this connection by one
    if (!lend && !apart) clean()
    else made.client.once('close', clean)
    return made
  } catch (err) {
    clean()
    throw err
  }
}
/** Where there is no ssh setup of his, as on the box, none is read: a stored key or a password signs in. */
const homeFor = (): SshHome => (hasSshHome() ? sshHome() : { dir: '/nonexistent', made: true })
async function wantsUsbKey(target: string, home: SshHome, dir: string): Promise<boolean> {
  if (process.platform !== 'darwin' || sshProgram() === sshProgram({ securityKey: true })) return false
  const own = await resolveHost(target, home, dir).then((r) => ownKeys(r, home), () => null)
  return !!own && !own.device && own.files.some((f) => f.kind === 'security-key')
}

/** Whether an agent answers where this host's sign-in would ask for one. */
async function hasAgent(target: string, home: SshHome, dir: string): Promise<boolean> {
  const said = await resolveHost(target, home, dir).then((r) => r.get('identityagent')?.[0] ?? 'SSH_AUTH_SOCK', () => 'none')
  const env = sshEnv(home)
  const path = said === 'none' ? null : said === 'SSH_AUTH_SOCK' ? env.SSH_AUTH_SOCK : said.startsWith('$') ? env[said.replace(/[${}]/g, '')] : expand(said, home)
  if (!path) return false
  return new Promise((resolve) => {
    const socket = connect(path)
    const done = (yes: boolean): void => (socket.destroy(), resolve(yes))
    socket.once('connect', () => done(true)).once('error', () => done(false)).setTimeout(2_000, () => done(false))
  })
}

/** A port of this computer whose connections go through another server: one for a master, one a process where each signs in. */
async function wayOf(through: () => Promise<Duplex>, stops: (() => void)[], many: boolean): Promise<number> {
  const server = createServer((socket) => {
    if (!many) server.close()
    socket.setNoDelay(true).on('error', () => {})
    through().then(
      (far) => {
        for (const [a, b] of [[socket, far], [far, socket]] as const) {
          a.on('error', () => b.destroy())
          a.on('close', () => b.destroy())
          a.pipe(b)
        }
      },
      () => socket.destroy()
    )
  })
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  stops.push(() => server.close())
  return (server.address() as { port: number }).port
}

/** One master process, and ssh2's client over it. */
async function shared(o: OpensshSignIn, run: SshRun): Promise<OpensshClient> {
  const socket = join(run.dir, 'm')
  let asked = false
  let refused: ServersError | null = null
  let stderr = ''
  let waiting = 0
  let spent: Buffer | null | undefined
  const give = (error: ServersError): SshAnswer => {
    refused ??= error
    return { said: Promise.resolve(null) }
  }
  const answer = (q: SshQuestion): SshAnswer => {
    const host = HOST_QUESTION.exec(q.text)
    if (host) {
      const [, name, kind, fingerprint] = host
      // the way there goes through a machine this list does not hold: nobody vouched for it
      if (name !== aliasOf(o.id)) return give(new ServersError('failed', { what: `Reaching ${o.on}`, detail: `${name.replace(/^docket-/, '')}, which it goes through, is not known here. Add it as a server and set Go through` }))
      const type = [...stderr.matchAll(/Server host key: (\S+) (SHA256:\S+)/g)].find((m) => m[2] === fingerprint)?.[1] ?? HOST_KINDS[kind] ?? kind
      return o.check({ type, fingerprint }) ? { said: Promise.resolve(fingerprint) } : give(new ServersError('host-key-changed', { on: o.on }))
    }
    const him = readQuestion(q)
    if (!him) return { said: Promise.resolve(null) }
    if (him.kind === 'password' && spent === undefined) {
      spent = o.password?.() ?? null
      if (spent) {
        const said = spent.toString('utf8')
        spent.fill(0)
        return { said: Promise.resolve(said) }
      }
    }
    const none = new ServersError(him.kind === 'password' && !o.ask ? 'no-login' : 'not-answered', { on: o.on }, him.kind === 'password' && !o.ask ? undefined : NOT_ANSWERED[him.kind](o.on))
    if (!o.ask) return give(none)
    asked = true
    waiting++
    const put = o.ask(him)
    let on = true
    const off = (): void => {
      if (on) waiting--
      on = false
    }
    return {
      said: put.said.then((said) => {
        off()
        // a key that was not touched holds ssh for good: it is ended here
        if (said === null && !ended) {
          refused ??= none
          child.kill()
        }
        return said
      }),
      over: () => (off(), put.over?.())
    }
  }
  const asks = askpass(run.dir, answer)
  let ended = false
  const child = spawn(run.program, [...run.args, '-v', '-f', '-N', '-M', '-S', socket, '-o', `ControlPersist=${PERSIST_S}`, '--', run.target], { env: { ...run.env, ...asks.env }, stdio: ['ignore', 'ignore', 'pipe'], cwd: run.dir })
  child.stderr.on('error', () => {}).setEncoding('utf8').on('data', (d: string) => {
    if (!ended) stderr = (stderr + d).slice(-200_000)
  })
  const stop = (): void => void child.kill()
  o.signal?.addEventListener('abort', stop, { once: true })
  let left = o.readyMs ?? READY_MS
  // the clock stands while he is asked, which has a limit of its own
  const clock = setInterval(() => {
    if (waiting || (left -= 250) > 0) return
    refused ??= new ServersError('timed-out', { on: o.on })
    child.kill()
  }, 250)
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once('error', (err: NodeJS.ErrnoException) => reject(new ServersError('failed', { what: `Signing in to ${o.on}`, detail: err.code === 'ENOENT' ? 'this computer has no OpenSSH' : err.message })))
      child.once('exit', resolve)
    })
    ended = true
    o.signal?.throwIfAborted()
    if (code !== 0) {
      // the last of what it said may still be on its way
      await new Promise((r) => (child.stderr.readableEnded ? r(null) : (child.stderr.once('end', r), setTimeout(r, 500))))
      throw refused ?? readFailure(stderr, o.on)
    }
    return { client: await muxClient(socket, /remote software version (\S+)/.exec(stderr)?.[1] ?? null, o.on, o.lent), asked }
  } finally {
    ended = true
    clearInterval(clock)
    asks.stop()
    o.signal?.removeEventListener('abort', stop)
    // its words have been read: they name keys and addresses, and are kept nowhere
    stderr = ''
    child.stderr.resume()
  }
}
