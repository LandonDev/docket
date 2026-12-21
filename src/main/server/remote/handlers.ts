import { HOST_NAME_KEY, chosenHostName, defaultHostLabel, hostLabel, setChosenHostName } from '../../hostLabel'
import type { ClientRequest } from '@shared/contract'
import { CONTRACT_VERSION, type Capability } from '@shared/capabilities'
import type { HostName, RemoteStatus } from '@shared/contract-remote'
import type { Store } from '../db'
import type { RemoteAuth } from './auth'
import type { PushRegistry } from './push'
import { STUCK_MINUTES_DEFAULT } from './notifier'
import { addEnvironment, listEnvironments, mintTicket, pairEnvironment, removeEnvironment, ticketRoute, updateEnvironment } from './environments'
import { WINDOW_TICKET_HTTPS_TIMEOUT_MS, windowTicket } from './windowTicket'

/** The remote listener's fixed loopback port behind the Cloudflare tunnel. */
export const REMOTE_DEFAULT_PORT = 7677

/** What the settings table says about the listener. */
export interface RemoteSettings {
  enabled: boolean
  port: number
  /** The pairing link base the user typed; empty means "learn it from the proxy". */
  publicOrigin: string
  /** The last `X-Forwarded-Proto` + `Host` the proxy sent. */
  learnedOrigin: string | null
  /** Minutes a working thread may stay silent before the notifier calls it stuck. */
  stuckMinutes: number
}

const KEYS = {
  enabled: 'remote.enabled',
  port: 'remote.port',
  publicOrigin: 'remote.publicOrigin',
  learnedOrigin: 'remote.learnedOrigin',
  stuckMinutes: 'remote.stuckMinutes'
} as const

export function readRemoteSettings(store: Pick<Store, 'getSetting'>): RemoteSettings {
  const port = Number(store.getSetting(KEYS.port))
  const stuck = Number(store.getSetting(KEYS.stuckMinutes))
  return {
    enabled: store.getSetting(KEYS.enabled) !== '0',
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : REMOTE_DEFAULT_PORT,
    publicOrigin: store.getSetting(KEYS.publicOrigin) ?? '',
    learnedOrigin: store.getSetting(KEYS.learnedOrigin),
    stuckMinutes: Number.isInteger(stuck) && stuck > 0 ? stuck : STUCK_MINUTES_DEFAULT
  }
}

export function writeRemoteSettings(
  store: Pick<Store, 'setSetting'>,
  patch: Partial<Pick<RemoteSettings, 'enabled' | 'port' | 'publicOrigin' | 'learnedOrigin' | 'stuckMinutes'>>
): void {
  if (patch.stuckMinutes !== undefined) store.setSetting(KEYS.stuckMinutes, String(patch.stuckMinutes))
  if (patch.enabled !== undefined) store.setSetting(KEYS.enabled, patch.enabled ? '1' : '0')
  if (patch.port !== undefined) store.setSetting(KEYS.port, String(patch.port))
  if (patch.publicOrigin !== undefined) store.setSetting(KEYS.publicOrigin, patch.publicOrigin.trim().replace(/\/+$/, '') || null)
  if (patch.learnedOrigin !== undefined) store.setSetting(KEYS.learnedOrigin, patch.learnedOrigin)
}

/** The base pairing links use: configured, else learned from the proxy, else loopback. */
export function pairingOrigin(settings: RemoteSettings, port: number): string {
  return settings.publicOrigin || settings.learnedOrigin || `http://127.0.0.1:${port || settings.port}`
}

/** What the `remote.*` RPCs reach. */
export interface RemoteContext {
  environmentId: string
  auth: RemoteAuth
  store: Store
  /** The phones' push registrations (thread L6). */
  push: PushRegistry
  /** The live listener's state; `port` is 0 while it is off. */
  status: () => { running: boolean; port: number; error: string | null }
  /** Settings changed: start, stop or move the listener. */
  onSettingsChanged?: () => void
  /** The caller's own caps; a key never widens its creator. Absent for the local socket. */
  ceiling?: Capability[]
  createdBy?: string
  /** Setup links' pairings (devices/setupPairings.ts): remote.pairings.create with `setup`. */
  setup?: Pick<import('../devices/setupPairings').SetupPairings, 'create'>
  /**
   * A given computer's window ticket for its box (devices/given.ts `windowTicket`): minted on the main
   * process's proved link, so the window's socket starts proved. Null for any other environment.
   */
  ticketFor?: (id: string) => Promise<{ ticket: string; expiresIn: number }> | null
  /** The peer link's ask to saved host `id`, when it is up and its host offers `remote.ticket` (windowTicket.ts). */
  peerAsk?: (id: string) => ((method: string, params: unknown, opts: { timeoutMs: number; heardWithinMs?: number }) => Promise<unknown>) | null
  /** Where each window ticket's `ticket` line goes (stalls.log). */
  logTicket?: (line: string) => void
  /** Test seam for the calls to other hosts (hello, ticket). */
  fetch?: typeof fetch
}

type Handled = { handled: true; result: unknown } | { handled: false }
const result = (value: unknown): Handled => ({ handled: true, result: value })

export function remoteStatus(ctx: RemoteContext): RemoteStatus {
  const settings = readRemoteSettings(ctx.store)
  const live = ctx.status()
  return {
    environmentId: ctx.environmentId,
    name: hostLabel(),
    enabled: settings.enabled,
    port: live.running ? live.port : 0,
    configuredPort: settings.port,
    running: live.running,
    error: live.error,
    origin: pairingOrigin(settings, live.port),
    publicOrigin: settings.publicOrigin,
    learnedOrigin: settings.learnedOrigin,
    contract: CONTRACT_VERSION,
    stuckMinutes: settings.stuckMinutes
  }
}

/** The key a push call is for: the caller's own. The local socket has none. */
function pushKey(ctx: RemoteContext): string {
  if (!ctx.createdBy) throw new Error('push registration needs a paired key')
  return ctx.createdBy
}

function hostName(): HostName {
  return { name: hostLabel(), chosen: chosenHostName(), fallback: defaultHostLabel() }
}

export async function handleRemote(req: ClientRequest, ctx: RemoteContext): Promise<Handled> {
  const createdBy = ctx.createdBy ?? 'local'
  switch (req.method) {
    case 'remote.push.register':
      return result(await ctx.push.register(pushKey(ctx), req.params))
    case 'remote.push.unregister':
      return result(await ctx.push.unregister(pushKey(ctx)))
    case 'remote.push.status':
      return result(ctx.push.status(pushKey(ctx)))
    case 'remote.push.activity':
      await ctx.push.setActivity(pushKey(ctx), req.params)
      return result(null)
    case 'remote.status':
      return result(remoteStatus(ctx))
    case 'host.name.get':
      return result(hostName())
    case 'host.name.set': {
      const name = req.params.name?.trim() || null
      ctx.store.setSetting(HOST_NAME_KEY, name)
      setChosenHostName(name)
      return result(hostName())
    }
    case 'remote.keys.list':
      return result(ctx.auth.listKeys())
    case 'remote.keys.create':
      return result(await ctx.auth.createKey({ ...req.params, createdBy, ceiling: ctx.ceiling }))
    case 'remote.keys.revoke':
      // A given computer's key ends by Remove, which wipes it and revokes LifeOS (RemoteAuth's guard, HTTP alike).
      return result(ctx.auth.revokeByOwner(req.params.id))
    case 'remote.keys.revokeWithMade':
      // For a stolen giver: his phone or /ui on the box ends its key and everything it minted.
      return result(ctx.auth.revokeWithMade(req.params.id, ctx.createdBy ?? null))
    case 'remote.pairings.create': {
      const { ttlMinutes, setup, ...rest } = req.params
      if (setup) {
        if (!ctx.setup) throw new Error('this host makes no setup links')
        const made = ctx.setup.create({ ...setup, createdBy })
        const origin = pairingOrigin(readRemoteSettings(ctx.store), ctx.status().port)
        return result({ ...made, origin })
      }
      const { pairing, code } = ctx.auth.createPairing({
        ...rest,
        createdBy,
        ceiling: ctx.ceiling,
        ttlMs: ttlMinutes ? ttlMinutes * 60_000 : undefined
      })
      const origin = pairingOrigin(readRemoteSettings(ctx.store), ctx.status().port)
      return result({ pairing, code, url: `${origin}/pair#${code}` })
    }
    case 'remote.pairings.list':
      return result(ctx.auth.listPairings())
    case 'remote.pairings.revoke':
      return result(ctx.auth.revokePairing(req.params.id))
    case 'remote.sessions.list':
      return result(ctx.auth.listSessions())
    case 'remote.sessions.revoke':
      return result(ctx.auth.revokeSession(req.params.id))
    case 'remote.settings.set':
      writeRemoteSettings(ctx.store, req.params)
      ctx.onSettingsChanged?.()
      return result(remoteStatus(ctx))
    case 'remote.environments.list':
      return result(listEnvironments(ctx.store))
    case 'remote.environments.add':
      return result(await addEnvironment(hostContext(ctx), req.params))
    case 'remote.environments.update':
      return result(updateEnvironment(ctx.store, req.params))
    case 'remote.environments.remove':
      return result(removeEnvironment(ctx.store, req.params.id))
    case 'remote.environments.pair':
      return result(await pairEnvironment(hostContext(ctx), req.params))
    case 'remote.environments.ticket': {
      const given = ctx.ticketFor?.(req.params.id)
      if (given) return result(await given)
      const { id, url, waitedMs } = req.params
      ticketRoute(ctx.store, id, url)
      return result(
        await windowTicket(id, waitedMs, {
          peer: () => ctx.peerAsk?.(id) ?? null,
          https: (timing) => mintTicket({ ...hostContext(ctx), timeoutMs: WINDOW_TICKET_HTTPS_TIMEOUT_MS }, id, url, timing),
          log: ctx.logTicket ?? (() => {})
        })
      )
    }
    default:
      return { handled: false }
  }
}

const hostContext = (ctx: RemoteContext) => ({
  store: ctx.store,
  environmentId: ctx.environmentId,
  ...(ctx.fetch ? { fetch: ctx.fetch } : {})
})
