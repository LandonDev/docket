import { connect, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import { Client, type ServerHostKeyAlgorithm } from 'ssh2'
import type { Server, ServerHostKey } from '@shared/contract-servers'
import { asServersError, ServersError } from '@shared/servers/words'
import type { ServiceCtx } from '../parts'
import { fingerprintOf } from './material'
import type { Login } from './signIn'

/** The server's host key algorithms, the kind that was kept first: a server that gained a new kind of key is not a changed one. */
export function hostKeyFirst(type: string | undefined): ServerHostKeyAlgorithm[] {
  if (type === 'ssh-rsa') return ['rsa-sha2-512', 'rsa-sha2-256', 'ssh-rsa']
  return type === 'ssh-ed25519' || /^ecdsa-sha2-nistp(256|384|521)$/.test(type ?? '') ? [type as ServerHostKeyAlgorithm] : []
}

/** Its own, or that of another entry at the same address: one machine has one identity. */
function keptHostKey(svc: ServiceCtx, server: Server): ServerHostKey | undefined {
  const { hostKeys, servers } = svc.state()
  const same = servers.filter((s) => s.host === server.host && s.port === server.port && s.via === server.via && s.reachFrom === server.reachFrom).map((s) => s.id)
  return hostKeys.find((k) => k.serverId === server.id) ?? hostKeys.find((k) => same.includes(k.serverId))
}

const LIMIT_MS = 20_000

/**
 * Signs in to the server anew by `login`, on a connection of its own, and hangs up: the one proof that a way in works,
 * since the server's shared connection was opened before and shows nothing. It takes only the host key already kept.
 */
export async function trySignIn(svc: ServiceCtx, server: Server, login: Login, signal?: AbortSignal): Promise<void> {
  const trusted = keptHostKey(svc, server)
  if (!trusted) throw new ServersError('failed', {}, `Docket has not seen the identity of ${server.name} yet. Test it first.`)
  if (trusted.changed) throw new ServersError('host-key-changed', { on: server.name })
  const late = AbortSignal.any([AbortSignal.timeout(LIMIT_MS), ...(signal ? [signal] : [])])
  const client = new Client()
  let sock: Socket | Duplex | null = null
  let changed = false
  try {
    if (server.via) sock = await (await svc.connect(server.via, late)).dial(server.host, server.port, late)
    else {
      const tcp = connect({ host: server.host.replace(/^\[|\]$/g, ''), port: server.port })
      tcp.setNoDelay(true)
      sock = tcp
    }
    const line = sock
    await new Promise<void>((resolve, reject) => {
      late.addEventListener('abort', () => reject(new ServersError('timed-out', { on: server.name })), { once: true })
      line.once('error', reject)
      // an agent that refuses one key is no failure: ssh2 goes on to the next way
      client.on('error', (err) => (err as { level?: string }).level !== 'agent' && reject(err))
      client.once('close', () => reject(new ServersError('dropped', { on: server.name })))
      client.once('ready', resolve)
      client.connect({
        sock: line as Socket,
        username: server.user,
        readyTimeout: LIMIT_MS,
        algorithms: { serverHostKey: { prepend: hostKeyFirst(trusted.trusted.type), append: [], remove: [] } },
        hostVerifier: (key: Buffer) => {
          changed = fingerprintOf(key) !== trusted.trusted.fingerprint
          return !changed
        },
        authHandler: login.authHandler
      })
    })
    login.done()
  } catch (err) {
    if (changed) throw new ServersError('host-key-changed', { on: server.name })
    const why = login.failure(err)
    if (why) throw why
    if (err instanceof ServersError) throw err
    const code = (err as NodeJS.ErrnoException).code
    throw typeof code === 'string' ? new ServersError('unreachable', { on: server.name, detail: code }) : asServersError(err)
  } finally {
    client.on('error', () => {})
    client.end()
    sock?.on('error', () => {})
    sock?.destroy()
  }
}
