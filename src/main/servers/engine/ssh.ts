import { createHash } from 'node:crypto'
import { connect as dial, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import { Client, type BaseAgent, type ConnectConfig, type ParsedKey } from 'ssh2'
import { ServersError } from '@shared/servers/words'
import type { Login } from '../keys/signIn'

/**
 * One sign-in to one server through ssh2 (docs/agents/servers.md "The engine"). The TCP socket is ours, with Nagle off:
 * the library's own leaves it on, which added 42 ms to every keystroke. Everything that goes wrong comes out as a
 * `ServersError`, and nothing here keeps, logs or repeats a secret.
 */

export const DIAL_MS = 10_000
export const READY_MS = 20_000

export interface OfferedKey {
  type: string
  /** `SHA256:…`, as ssh-keygen -l prints it */
  fingerprint: string
}

export interface SignIn {
  /** the server's name, for the words of an error */
  on: string
  host: string
  port: number
  user: string
  /** the ways in, and the words when none opened (keys/signIn.ts) */
  login: Login
  /** a connection made through another server, in place of a socket of our own */
  through?: Duplex
  /** the host key kept for it: its kind is asked for first, so a server that gains another kind has not changed */
  keyType?: string | null
  /** whether this host key may stand; the caller remembers what it said */
  check(key: OfferedKey): boolean
  /** each host key it is known by, as public bytes: the one it showed, then the others it proved it holds */
  known?(blob: Buffer): void
  /** answers for keys to a session that asks for it (servers/pairs) */
  agent?: BaseAgent
  signal?: AbortSignal
  readyMs?: number
}

/** The kind and the fingerprint of a host key's blob. */
export function readHostKey(blob: Buffer): OfferedKey {
  const length = blob.length >= 4 ? blob.readUInt32BE(0) : 0
  return { type: blob.subarray(4, 4 + Math.min(length, 60)).toString('latin1'), fingerprint: `SHA256:${createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}` }
}

const HOST_KEYS = ['ssh-ed25519', 'ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521', 'rsa-sha2-512', 'rsa-sha2-256', 'ssh-rsa']
/** What to ask for, the kept key's own kind first. */
export function hostKeyOrder(kept?: string | null): string[] {
  const first = kept === 'ssh-rsa' ? HOST_KEYS.slice(4) : HOST_KEYS.filter((k) => k === kept)
  return [...first, ...HOST_KEYS.filter((k) => !first.includes(k))]
}

const DIAL_WORDS: Record<string, string> = {
  ECONNREFUSED: 'it refused the connection',
  ECONNRESET: 'it closed the connection',
  EPIPE: 'it closed the connection',
  ENOTFOUND: 'no machine has that name',
  EAI_AGAIN: 'its name could not be looked up',
  EHOSTUNREACH: 'there is no way to it from here',
  ENETUNREACH: 'there is no way to it from here',
  EHOSTDOWN: 'there is no way to it from here'
}

/** What ssh2 or the socket says of a sign-in that failed, as Servers' own error. */
export function signInError(err: Error & { level?: string; code?: unknown }, on: string): ServersError {
  if (err instanceof ServersError) return err
  if (err.level === 'client-timeout' || err.code === 'ETIMEDOUT') return new ServersError('timed-out', { on })
  const known = typeof err.code === 'string' ? DIAL_WORDS[err.code] : undefined
  if (known) return new ServersError('unreachable', { on, detail: known })
  if (/before handshake|Socket closed|ended/i.test(err.message)) return new ServersError('unreachable', { on, detail: 'it closed the connection' })
  return new ServersError('failed', { what: `Signing in to ${on}`, detail: err.message })
}

/** An address as a socket takes it: an IPv6 one loses its brackets. */
const bare = (host: string): string => host.replace(/^\[(.*)\]$/, '$1')

function openSocket(host: string, port: number, signal?: AbortSignal): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = dial({ host: bare(host), port, noDelay: true })
    const done = (err?: Error): void => {
      clearTimeout(late)
      signal?.removeEventListener('abort', stop)
      socket.removeListener('error', done)
      if (!err) return resolve(socket)
      socket.on('error', () => {})
      socket.destroy()
      reject(err)
    }
    const stop = (): void => done(new Error('stopped'))
    const late = setTimeout(() => done(Object.assign(new Error('no answer'), { code: 'ETIMEDOUT' })), DIAL_MS)
    signal?.addEventListener('abort', stop, { once: true })
    socket.once('error', done).once('connect', () => done())
  })
}

/** Signs in, or throws a `ServersError`. The client is the caller's to end; its `error` events are held already. */
export async function signIn(o: SignIn): Promise<Client> {
  const { login, on } = o
  o.signal?.throwIfAborted()
  let sock: Duplex
  try {
    sock = o.through ?? (await openSocket(o.host, o.port, o.signal))
  } catch (err) {
    throw signInError(err as Error, on)
  }
  sock.setMaxListeners(0)
  const client = new Client()
  if (o.known) client.on('hostkeys' as never, ((keys: ParsedKey[]) => keys.forEach((k) => o.known!(k.getPublicSSH()))) as never)
  let refused = false
  try {
    await new Promise<void>((resolve, reject) => {
      const stop = (): void => reject(new ServersError('ended'))
      o.signal?.addEventListener('abort', stop, { once: true })
      // stays for the client's life: a later error with nobody listening would end the whole service. One of the
      // computer's own agent is no failure: ssh2 goes on to the next way in
      client.on('error', (err: Error & { level?: string }) => void (err.level !== 'agent' && reject(err)))
      client.once('close', () => reject(new Error('Socket closed')))
      client.once('ready', () => {
        o.signal?.removeEventListener('abort', stop)
        resolve()
      })
      const config: ConnectConfig = {
        sock: sock as ConnectConfig['sock'],
        username: o.user,
        authHandler: login.authHandler,
        // the agent answers sessions that ask for it: a sign-in uses what this login holds and nothing else, and
        // `agentForward` here would lend it to every command
        ...(o.agent ? { agent: o.agent } : {}),
        algorithms: { serverHostKey: hostKeyOrder(o.keyType) as never },
        hostVerifier: (blob: Buffer) => {
          refused = !o.check(readHostKey(blob))
          if (!refused) o.known?.(Buffer.from(blob))
          return !refused
        },
        // ours, so the round trip is measured too (connection.ts)
        keepaliveInterval: 0,
        readyTimeout: o.readyMs ?? READY_MS
      }
      client.connect(config)
    })
    login.done()
    return client
  } catch (err) {
    client.destroy()
    sock.destroy()
    if (refused) throw new ServersError('host-key-changed', { on })
    throw login.failure(err) ?? signInError(err as Error, on)
  }
}

/** The round trip of one keepalive, in ms; rejects when the connection ends first. */
export function ping(client: Client): Promise<number> {
  // ssh2 has no call for it: this is what its own keepalive does, and the package is pinned (connection.test.ts)
  const inside = client as unknown as { _callbacks: ((err?: Error | boolean) => void)[]; _protocol: { ping(): void } }
  const at = performance.now()
  return new Promise((resolve, reject) => {
    // a server that does not know the request refuses it, which is as good an answer
    inside._callbacks.push((err) => (err instanceof Error ? reject(err) : resolve(performance.now() - at)))
    inside._protocol.ping()
  })
}
