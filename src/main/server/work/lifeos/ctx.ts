import { standInHome } from '../../jobAuthority'
import { hostname } from 'node:os'
import type { AddonInput, AddonRow } from '@shared/contract-addons'
import type { LifeosStatus } from '@shared/contract-work-lifeos'
import type { WorkspaceMeta } from '@shared/domain'
import { shortHostName } from '@shared/hostNames'
import { WORK_HOME, workspaceKindOf, type HostId, type SectorKey } from '@shared/work'
import { ownerTag, bindingMatches, saveBinding } from './bindings'
import { requireScreen } from './directory'
import { builtInSector } from '@shared/work/sectors'
import { keySectorsOf, linksOfCode } from '../links/rule'
import { allLinks, onLinksChange } from '../links/store'
import { vaultGrantSource } from '../../addons/grants'
import type { CtxPart, WorkPartDeps } from '../ctx'
import type { WorkCtx } from '../modules'
import { hostReadOf } from '../peer'
import { WORK_OWNER_NAME_SETTING } from '../preamble'
import { isWorker } from '../../../worker'
import { vaultDeviceToken, type DeviceTokenStore } from './deviceToken'
import { SectorDirectory } from './directory'
import { SectorKeys, type WantedKey } from './keys'
import { FarLifeos } from './far'
import { Links } from './links'
import { LifeosSession, LifeosUnavailable } from './session'
import { convexTransport, faultWords, redact, type LifeosTransport } from './transport'

/**
 * `ctx.lifeos` and `ctx.links`: the host's side of LifeOS
 * (docs/agents/work-lifeos.md). One `LifeosHost` per host: the session
 * (sign-in, JWTs, the owner's live connection), the sector keys of the
 * linked scopes, and the thread links. Made at boot with Work on or off;
 * it connects only while Work is on.
 */

/** The host's device session against LifeOS's Convex, as a pillar calls it. Function names are Convex's, `module:function`. */
export interface LifeosClient {
  query<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<T>
  mutation<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<T>
  action<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<T>
}

/** A LifeOS `workLinks` row: the link between a thread and its task, mail or event. TempCode keeps no copy. */
export interface WorkLink {
  sector: SectorKey
  entity: { table: string; id: string }
  host: HostId
  threadId: string
  title: string
  state: 'open' | 'done'
  at: number
}

// The real LifeOS, and the rule for which one an isolated instance talks to, live with the page
// policy (src/shared/pagePolicy.ts): whatever serves the renderer writes the same address into it.
import { lifeosAddress } from '@shared/pagePolicy'
export { LIFEOS_MCP_URL, LIFEOS_URL, lifeosAddress } from '@shared/pagePolicy'

/** Other people may hold root on a worker, so it keeps no sign-in of his, whatever the Work switch says: with none, no
 *  sector key is made there either (keys.ts). */
export const NOT_ON_A_WORKER = 'This computer is a worker: it keeps no LifeOS sign-in and no sector key. Sign in on the computer that keeps the job.'

/** Seams a test passes in place of the real LifeOS and vault. */
export interface LifeosSeams {
  transport?: LifeosTransport
  tokens?: DeviceTokenStore
  hasGrant?: (addonId: string) => boolean
  address?: { url: string; mcpUrl: string }
  hostName?: string
  reconcileMs?: number
  session?: Partial<ConstructorParameters<typeof LifeosSession>[0]>
}

export interface LifeosHost {
  session: LifeosSession
  directory: SectorDirectory
  /** LifeOS's Convex address, which a screen's own client opens with the JWT it was given */
  url: string
  /** An open call, with no identity (`auth:enrollRedeem`: devices/setup/workSignIn.ts) */
  open: LifeosTransport['open']
  keys: SectorKeys
  links: Links
  /** What a screen draws; the pairing code only for a caller that may see it. */
  status(withCode: boolean): LifeosStatus
  onStatus(fn: () => void): () => void
  reconcile(): Promise<void>
  workspaces(): WorkspaceMeta[]
  sectorGrant(id: string, key: string): string | undefined
  validSector(sector: string): Promise<boolean>
  setSector(workspaceId: string, sector: string | null): void
  /** the host that holds a workspace's add-ons, or null for this one */
  homeOf(workspaceId: string): string | null
}

const hosts = new WeakMap<WorkCtx, LifeosHost>()
/** The host's LifeOS, for the module's own methods (work/lifeos/index.ts). */
export const lifeosHostOf = (ctx: WorkCtx): LifeosHost | undefined => hosts.get(ctx)
/** The LifeOS account this host is signed in to, as a mark that tells one from another; null when none is known. The host's own context: a tool's copy of it has none. */
export const accountTag = (ctx: WorkCtx): string | null => {
  const account = lifeosHostOf(ctx)?.directory.account()
  return account ? ownerTag(account) : null
}

/** Each time this host's Work session reaches LifeOS: a Remove's owed enrollment revokes go then (devices/giverDevices.ts `revokeOwed`). */
export const lifeosConnectedHooks = new Set<() => void>()

export function makeLifeosHost(ctx: WorkCtx, deps: WorkPartDeps, seams: LifeosSeams = {}): LifeosHost {
  const log = (line: string): void => ctx.log(redact(line))
  const address = seams.address ?? lifeosAddress()
  const hostName = (): string => seams.hostName ?? shortHostName(hostname())
  const transport = seams.transport ?? convexTransport(address.url, log)
  const session = new LifeosSession({
    transport,
    tokens: seams.tokens ?? vaultDeviceToken,
    url: address.url,
    host: deps.environmentId,
    hostName,
    refusal: isWorker() ? NOT_ON_A_WORKER : null,
    log,
    ...seams.session
  })
  const owner = () => (session.connected() ? session.owner() : null)
  const wanted = (): WantedKey[] => {
    if (!ctx.enabled()) return []
    const rows = allLinks(deps.db)
    // A linked code workspace's sectors are its jobs' (links/rule.ts); with no link, its own `work.lifeos.link` sector.
    const out: WantedKey[] = deps.registry.listWorkspaces().flatMap((w) => {
      const work = workspaceKindOf(w) === 'work'
      const linked = work ? [] : linksOfCode(rows, { host: deps.environmentId, workspaceId: w.id, linkId: w.linkId })
      const sectors = keySectorsOf({ ...w, work }, rows, deps.environmentId).filter(key => {
        if (builtInSector(key)) return true
        const account = directory.account()
        if (!account) return false
        return linked.length ? linked.some(l => l.workSector === key && l.sectorOwner === ownerTag(account))
          : bindingMatches(ctx.db, w.id, key, account)
      })
      return sectors.length ? [{ scope: w.id, sectors, label: w.name }] : []
    })
    // The key's name in LifeOS, kept as it was minted; he reads the place as CROSS_JOB_CHATS (health.ts).
    out.push({ scope: WORK_HOME, sectors: 'all', label: 'Work Chats' })
    return out
  }
  const local = { kind: 'local' } as const
  const hasGrant = seams.hasGrant ?? ((id: string) => !!vaultGrantSource.readSync(id)?.fields.Authorization)
  // A job another computer keeps, where this one can make no key: its LifeOS is answered by that computer.
  const far = deps.homeRoute && deps.addons && deps.addonHost ? new FarLifeos({ ctx, registry: deps.registry, addons: deps.addons, host: deps.addonHost, hasGrant }) : null
  if (far) deps.addonHost!.setCarrier(far)
  const keys = new SectorKeys({
    db: deps.db,
    host: deps.environmentId,
    hostName,
    owner,
    sessionId: () => session.ownSessionId(),
    localProof: () => session.localProof(),
    mcpUrl: address.mcpUrl,
    wanted,
    async mintCustom(args) {
      const account = directory.account()
      const result = await directory.read()
      if (!account || !directory.current(account) || !result.ok || !result.value.canManage ||
        !(args.sectors as string[]).every(key => result.value.rows.some(r => r.key === key && r.archivedAt === null)))
        throw new Error('LifeOS sector is unavailable')
      return session.authorized<string>('action', 'bots:mint', args, 1)
    },
    homeOf: (scope) => deps.storeSync?.homeFor(scope)?.name ?? null,
    ...(far ? { carried: { standIn: (scope: string) => !!standInHome(deps.db, scope), refresh: (id: string) => far.refresh(id) } } : {}),
    addons: {
      get: (id) => deps.addons?.get(id) ?? null,
      byName: (scope, name) => deps.addons?.byName(scope, name) ?? null,
      async set(input: AddonInput): Promise<AddonRow> {
        if (!wanted().some(w => w.scope === input.workspaceId)) throw new Error('LifeOS binding changed')
        if (deps.addons && standInHome(deps.db, input.workspaceId)) return deps.addons.installJobLifeos(input)
        if (!deps.addonRpc) throw new Error('the add-on registry is not running on this host')
        return ((await deps.addonRpc.handle({ method: 'addons.set', params: { addon: input } }, local)) as { addon: AddonRow }).addon
      },
      async remove(id) {
        if (deps.addons && standInHome(deps.db, deps.addons.get(id)?.workspaceId)) {
          deps.addons.removeJobLifeos(id)
          deps.addonGrants?.onAddonRemoved(id)
          return
        }
        await deps.addonRpc?.handle({ method: 'addons.remove', params: { id } }, local)
      },
      role: (id) => deps.addons?.workMarks(id)?.role ?? null,
      setRole: (id) => void deps.addons?.setWorkMarks(id, { role: 'lifeos' })
    },
    grants: deps.addonGrants
      ? {
          has: hasGrant,
          set: async (id, authorization) => void (await deps.addonGrants!.setFields(id, { Authorization: authorization }))
        }
      : null,
    log
  })
  const links = new Links({ db: deps.db, host: deps.environmentId, owner, sectorOf: (id) => ctx.scopeOf(id)?.sector ?? null, log })
  const listeners = new Set<() => void>()
  const changed = (): void => {
    for (const fn of [...listeners]) fn()
  }
  const directory = new SectorDirectory(session, address.url, changed)
  session.onChange(changed)
  keys.onChange(changed)
  session.onChange(({ state }) => {
    if (state === 'signed-out' || state === 'refused') ctx.clock?.set('lifeos', null)
  })
  session.subscribe<{ timezone?: unknown } | null>('settings:get', {}, (v) => ctx.clock?.set('lifeos', v?.timezone))

  const reconcile = (): Promise<void> => keys.reconcile()
  let soon: NodeJS.Timeout | null = null
  const reconcileSoon = (): void => {
    if (soon) return
    soon = setTimeout(() => {
      soon = null
      void reconcile()
    }, 500)
    soon.unref?.()
  }

  /** The owner's name for the preamble, from his default mail identity, when the host has none yet. */
  const learnOwnerName = async (): Promise<void> => {
    if (deps.store.getSetting(WORK_OWNER_NAME_SETTING)) return
    try {
      const accounts = await session.owner().query<{ identities?: { name?: string; isDefault: boolean }[] }[]>('mail:accounts', {})
      const name = accounts?.flatMap((a) => a.identities ?? []).find((i) => i.isDefault && i.name?.trim())?.name?.trim()
      if (name) deps.store.setSetting(WORK_OWNER_NAME_SETTING, name.slice(0, 80))
    } catch (err) {
      log(`lifeos: the owner's name was not read: ${faultWords(err)}`)
    }
  }

  deps.whileOn(() => {
    session.start()
    const offConnected = session.onConnected(() => {
      for (const fn of lifeosConnectedHooks) fn()
      void reconcile()
      void links.flush()
      void learnOwnerName()
    })
    const offCatalog = deps.registry.onCatalog?.((kind) => kind === 'workspaces' && reconcileSoon())
    const offLinks = onLinksChange(reconcileSoon)
    const offReach = far ? hostReadOf(ctx)?.onReach?.(() => far.retry()) : undefined
    // A build before Work resets a row's marks when it rewrites it; the next pass puts the mark back.
    const offAddons = deps.addons?.onChange(reconcileSoon)
    const every = setInterval(() => void reconcile(), seams.reconcileMs ?? 5 * 60_000)
    every.unref?.()
    void reconcile()
    return () => {
      offConnected()
      offCatalog?.()
      offLinks()
      offReach?.()
      offAddons?.()
      clearInterval(every)
      if (soon) clearTimeout(soon)
      soon = null
      session.stop()
    }
  })

  const host: LifeosHost = {
    session,
    directory,
    keys,
    links,
    url: address.url,
    open: (fn, args) => transport.open(fn, args),
    status(withCode) {
      const state = session.state()
      const lifeos = state.state === 'pairing' && !withCode ? { state: 'pairing' as const, expiresAt: state.expiresAt } : state
      return { lifeos, keys: keys.list(), ...(directory.generation ? { sectorGeneration: directory.generation } : {}) }
    },
    onStatus(fn) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    reconcile,
    workspaces: () => deps.registry.listWorkspaces(),
    sectorGrant(id, key) {
      const account = directory.account()
      if (!account || !wanted().some(w => w.scope === id && w.sectors !== 'all' && w.sectors.includes(key))) return
      const held = keys.list().find(k => k.workspaceId === id && k.state === 'ready')
      return held?.sectors.includes(key) ? ownerTag(account) : undefined
    },
    async validSector(sector) {
      const list = await session.owner().query<{ key: string }[]>('sectors:list', {})
      return (list ?? []).some((s) => s.key === sector)
    },
    setSector: (workspaceId, sector) => deps.registry.setWorkspaceSector(workspaceId, sector),
    homeOf: (workspaceId) => deps.storeSync?.homeFor(workspaceId)?.name ?? null
  }
  return host
}

export const lifeosPart: CtxPart<'lifeos' | 'links'> = (ctx, deps) => {
  const host = makeLifeosHost(ctx, deps, lifeosSeamsFor.current ?? {})
  hosts.set(ctx, host)
  const { session, links } = host
  return {
    lifeos: {
      async authorizeSector(by, key, account) {
        requireScreen(by, 'admin')
        const check = await host.directory.active(account, key)
        const verify = () => {
          requireScreen(by, 'admin')
          check()
        }
        return {
          check: verify,
          matches(id, operation) {
            verify()
            return bindingMatches(ctx.db, id, key, account, operation)
          },
          save(id, operation) {
            verify()
            saveBinding(ctx.db, id, key, account, operation)
          }
        }
      },
      sectorGrant: host.sectorGrant,
      connected: () => session.connected(),
      state: () => session.state().state,
      owner: () => session.owner(),
      jwt: async (sector) => (await session.jwt(sector ? [sector] : undefined)).jwt,
      subscribe: (fn, args, on) => session.subscribe(fn, args, on)
    },
    links: {
      link: (about, sessionId, title) => links.link(about, sessionId, title),
      forThread: async (sessionId) => links.forThread(sessionId, liveOwner(session)),
      completeFor: async (sessionId, reason) => links.completeFor(sessionId, reason, liveOwner(session)),
      onChange: (fn) => links.onChange(fn)
    }
  }
}

/** The owner's client, or the typed reason there is none. */
function liveOwner(session: LifeosSession) {
  if (!session.connected()) {
    const state = session.state().state
    throw new LifeosUnavailable(state === 'connected' ? 'connecting' : state)
  }
  return session.owner()
}

/** Test seams for the part as `buildWorkCtx` makes it: set before `startWork`, cleared after. */
export const lifeosSeamsFor: { current: LifeosSeams | null } = { current: null }
