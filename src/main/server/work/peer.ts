import { jobFileLink, JOB_DOCS, JOB_FILES, JOB_LIFEOS, TAKE_JOB_FILES } from './files/jobLink'
import { METHOD_CAPABILITY, type Capability } from '@shared/capabilities'
import { ClientRequestSchema, type ClientRequest } from '@shared/contract'
import { CROSS_HOST_CALL_MS, CROSS_HOST_OFFER, workAskArgs, type CrossHostCaller, type ThreadWork, type WorkCallResult, type WorkProbeResult } from '@shared/contract-crosshost'
import type { MacBridgePolicy } from '@shared/contract-macbridge'
import type { SessionMeta } from '@shared/events'
import { filesPaneWorkspace, isPillarId, NotBuilt, PILLAR_MILESTONE, projectPressRequired, workspaceKindOf, type HostId, type PillarId, type WorkScope } from '@shared/work'
import { HostLinks, type HostTransport } from '../remote/hostLinks'
import type { LinkRequest } from '../remote/peerCalls'
import { setMovingTo } from '../sessionMove'
import { workRoot } from '../workRoot'
import type { CtxPart } from './ctx'
import { WORK_MODULES, type Caller, type WorkCtx, type WorkModule } from './modules'
import { jobOf, scopeFactsOf, WORK_OFF, workHomeOf, workHomeOfSession } from './scope'
import { withRequestMemo } from '../requestMemo'
import { OpLost } from './files/write'
import { VmUnreachable } from './office/vm/link'

/**
 * `ctx.peer(host)`: a Work tool's route to the same module on another host
 * (docs/agents/work.md "Across hosts"). The office module on the box writes
 * a range through Excel on the Mac with
 * `ctx.peer(mac).call('office', 'rangeWrite', args)`: the Mac runs its own
 * module's `handle` for `work.office.rangeWrite`.
 *
 * Two gates, one on each host:
 *  - here, the workspace's own setting: the host must be in the workspace's
 *    `mayUseDesktop` ("May use this Mac"). The workspace is the calling
 *    thread's, so `peer` is called on a tool's own `ctx` (`ctx.peer(host)`),
 *    which carries its scope; called any other way it is refused.
 *  - there, that host's bridge policy for this one (Settings → Hosts): off
 *    refuses every call, read allows a method a read key may call, read+run
 *    and full allow one an operate key may. Nothing a peer sends carries the
 *    owner's press, so a method that needs `approve`, `admin` or this
 *    machine's own window is refused whatever the policy.
 *
 * The call rides `thread.start` (contract-crosshost.ts): the one method a
 * host from before Work refuses when it carries Work's envelope, and the one
 * both directions of a host link already carry.
 *
 * This part also answers a move: whether another host would keep a Work
 * thread a Work thread (SessionRegistry.workMove).
 */

/** The capabilities a peer's call holds under a host's bridge policy for it. Never `approve` or `admin`: the press is the owner's. */
export function peerCaps(policy: MacBridgePolicy): Capability[] {
  if (policy === 'off') return []
  return policy === 'read' ? ['read'] : ['read', 'operate']
}

export interface ServePeerDeps {
  ctx: Pick<WorkCtx, 'enabled'> & WorkCtx
  modules: readonly WorkModule[]
  /** This host's bridge policy for the calling host. */
  policyOf(from: string): MacBridgePolicy
  /** The capability a method needs; undefined: no such method. */
  capabilityOf?(method: string): Capability | 'local' | undefined
  /** The request as the contract reads it, or a refusal in words. */
  parse?(method: string, params: unknown): ClientRequest | string
}

const contractRequest = (method: string, params: unknown): ClientRequest | string => {
  const parsed = ClientRequestSchema.safeParse({ id: 'peer', method, params })
  // Two returns, not a ?: whose union of the whole request type tsc will not spell out.
  if (parsed.success) return parsed.data
  return `the arguments do not fit ${method}: ${parsed.error.issues[0]?.message ?? 'invalid'}`
}

/** A Work call from another host, run here: this host's own module, under this host's bridge policy for the caller. */
export async function servePeerWork(deps: ServePeerDeps, from: string, call: Extract<ThreadWork, { kind: 'call' }>): Promise<unknown> {
  if (!deps.ctx.enabled()) throw new Error(WORK_OFF)
  const liveDefault = call.module === 'office' && call.verb === 'live.libraryDefault'
  if (!isPillarId(call.module) || (!liveDefault && !/^[A-Za-z][A-Za-z0-9]*$/.test(call.verb))) throw new Error(`unknown Work method: ${call.module}.${call.verb}`)
  const method = `work.${call.module}.${call.verb}`
  const need = (deps.capabilityOf ?? ((m: string) => (METHOD_CAPABILITY as Record<string, Capability | 'local' | undefined>)[m]))(method)
  if (!need) throw new Error(`unknown Work method: ${method}`)
  const policy = deps.policyOf(from)
  const caps = peerCaps(policy)
  if (policy === 'off') throw new Error(`this host's bridge is off for that host (Settings → Hosts): ${method} was not run`)
  if (need === 'local' || !caps.includes(need))
    throw new Error(
      need === 'read' || need === 'operate'
        ? `this host's bridge policy for that host is "${policy}", and ${method} needs ${need} (Settings → Hosts)`
        : `${method} needs ${need}, which no call from another host carries`
    )
  const module = deps.modules.find((m) => m.id === call.module)
  const req = (deps.parse ?? contractRequest)(method, call.args)
  if (typeof req === 'string') throw new Error(req)
  const by: Caller = { kind: 'remote', caps, peer: from }
  // Another host's call is one request here too: a path its checks resolve is resolved once for it.
  let answer: { handled: boolean; result?: unknown }
  try {
    answer = module?.handle ? await withRequestMemo(() => module.handle!(req, deps.ctx, by)) : { handled: false as const }
  } catch (err) {
    // A writer's unknown outcome keeps its kind across the Work reply (Sol R14-S1): marked here, carried by the
    // call reply as `lost`, so the caller keeps its forward record under the op id it sent — never a sentence match.
    if (err instanceof OpLost || err instanceof VmUnreachable) throw Object.assign(err, { unknownOutcome: true })
    throw err
  }
  if (!answer.handled) throw new NotBuilt(method, PILLAR_MILESTONE[call.module as PillarId])
  return answer.result
}

/** An error as one short line: a schema refusal arrives as pages of JSON. */
export const oneLine = (err: unknown): string => {
  const text = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim()
  return text.length > 160 ? `${text.slice(0, 160)}…` : text
}

/** What a move needs to know of the destination, in words when it would not keep the thread a Work thread. */
export async function moveRefusal(ask: (work: Extract<ThreadWork, { kind: 'probe' }>) => Promise<WorkProbeResult>, home: ReturnType<typeof workHomeOf>, hostName: string, project = false): Promise<string | null> {
  let answer: WorkProbeResult
  try {
    answer = await ask({ kind: 'probe', ...home })
  } catch (err) {
    // A build from before Work reads the probe as a thread start with no message and refuses it.
    return `${hostName} does not answer for Work (${oneLine(err)}): it runs an older build, or is out of reach. The thread would lose its job there.`
  }
  if (!answer?.work || typeof answer.work.enabled !== 'boolean') return `${hostName} runs an older build; the thread would lose its job there.`
  if (answer.work.codeOnly) return `${hostName} is a worker, and a job's threads go there only from its repos.`
  if (!answer.work.enabled) return `Work is off on ${hostName}.`
  if (project && answer.work.projectMove !== 1) return `Update Docket on ${hostName} and use one of your own computers.`
  if (!answer.work.home) return answer.work.why ? `${hostName}: ${answer.work.why}.` : `${hostName} has no workspace for this thread's job.`
  return null
}

/** A host's own read of another host's module (`hostReadOf`). */
export interface HostRead {
  /** every other host with a live link to this one, whichever side dialed */
  hosts(): string[]
  read<T>(host: string, module: PillarId, verb: string, args: unknown): Promise<T>
  /** another host as he names it, when this host has a link to it */
  name?(host: string): string | null
  /** a host that dialed this one registered again or went: its link came back or dropped */
  onReach?(listener: (host: string) => void): () => void
  /** A workspace links ask of another host, outside the bridge policy: the link is the grant (links/index.ts). */
  link?<T>(host: string, op: Omit<Extract<ThreadWork, { kind: 'link' }>, 'kind'>): Promise<T>
}
const hostReads = new WeakMap<WorkCtx, HostRead>()
export const hostReadOf = (ctx: WorkCtx): HostRead | undefined => hostReads.get(ctx)
/** A test's stand-in for a host's own reads. */
export const setHostRead = (ctx: WorkCtx, read: HostRead): void => void hostReads.set(ctx, read)

export const peerPart: CtxPart<'peer'> = (ctx, deps) => {
  const facts = scopeFactsOf(deps.registry)
  // How another host is reached, whichever way the socket runs: the transport the thread.* calls use.
  const linkTo = (id: string): LinkRequest | null => {
    const link = deps.peers?.get(id)
    return link?.connected ? (method, params, opts) => link.request(method, params, opts) : null
  }
  const links: HostTransport | null = deps.peerCalls ? new HostLinks({ calls: deps.peerCalls, offer: CROSS_HOST_OFFER, link: linkTo, linkIds: () => deps.peers?.all().map((l) => l.id) ?? [], features: (id) => deps.peers?.get(id)?.features ?? null }) : null
  const callerOf = (session: Pick<SessionMeta, 'id' | 'title' | 'permission'>): CrossHostCaller => ({ environmentId: deps.environmentId, sessionId: session.id, title: (session.title ?? '').slice(0, 300), permission: session.permission })
  const ask = async <T>(host: string, caller: CrossHostCaller, work: Extract<ThreadWork, { kind: 'probe' | 'call' | 'link' }>): Promise<T> => {
    if (!links) throw new Error('this host has no links to other hosts')
    const refusal = links.refusal(host)
    if (refusal) throw new Error(refusal)
    return links.call<T>(host, 'thread.start', { caller, args: workAskArgs(work, workRoot(deps.store).root) }, CROSS_HOST_CALL_MS)
  }

  // A host's own read of another host's module, for the frame's parts (the digest's count across hosts): no thread
  // and no workspace is behind it, so it never passes for a thread's use of a desktop. The far host answers it under
  // its bridge policy for this one, as any call, and only a method a read key may call.
  hostReads.set(ctx, {
    hosts: () => (links?.reachable() ?? []).map((r) => r.id).filter((id) => id !== deps.environmentId),
    // A host this one dialed, by the name he saved it under; else one that dialed this one (a PC), by the name it registered with.
    name: (host) => deps.peers?.get(host)?.env.name ?? deps.peerCalls?.info(host)?.name ?? null,
    onReach: (listener) => {
      // A host that dials this one registers or goes; a host this one dialed (his Mac dials the box) comes up: both are heard.
      const offs = [
        ...(deps.peerCalls ? [deps.peerCalls.onRegister((host) => listener(host)), deps.peerCalls.onDrop((host) => listener(host))] : []),
        ...(deps.peers?.onLinkUp ? [deps.peers.onLinkUp((host) => listener(host))] : [])
      ]
      return () => offs.forEach((off) => off())
    },
    async link<T>(host: string, op: Omit<Extract<ThreadWork, { kind: 'link' }>, 'kind'>): Promise<T> {
      const answer = await ask<WorkCallResult>(host, { environmentId: deps.environmentId, sessionId: 'work', title: 'Work', permission: 'safe' }, { kind: 'link', ...op })
      if (!answer || typeof answer !== 'object' || !('work' in answer)) throw new Error('that host runs a build from before workspace links')
      return answer.work.result as T
    },
    async read<T>(host: string, module: PillarId, verb: string, args: unknown): Promise<T> {
      const answer = await ask<WorkCallResult>(host, { environmentId: deps.environmentId, sessionId: 'work', title: 'Work', permission: 'safe' }, { kind: 'call', module, verb, args, takesLost: true })
      if (!answer || typeof answer !== 'object' || !('work' in answer)) throw new Error('that host runs a build from before Work')
      if (answer.work.lost !== undefined) throw new OpLost(answer.work.lost)
      return answer.work.result as T
    }
  })

  // The far side: a Work call another host sends is answered here.
  const folders = jobFileLink(ctx, deps, async (host, verb, ticket) => {
    const caller: CrossHostCaller = { environmentId: ctx.host, sessionId: 'work', title: 'Files', permission: 'safe' }
    const answer = await ask<WorkCallResult>(host, caller, { kind: 'call', module: verb === JOB_DOCS ? 'docs' : verb === JOB_LIFEOS ? 'lifeos' : 'files', verb, args: ticket })
    if (!answer?.work) throw new Error('This computer needs an update to reach the job.')
    return answer.work.result
  })
  deps.crossHostThreads?.serveWork((from, call) => {
    if ((call.module === 'files' && (call.verb === JOB_FILES || call.verb === TAKE_JOB_FILES)) || (call.module === 'docs' && call.verb === JOB_DOCS) ||
      (call.module === 'lifeos' && call.verb === JOB_LIFEOS))
      return folders.receive(from, call.verb, call.args)
    return servePeerWork({ ctx, modules: WORK_MODULES, policyOf: (id) => deps.macBridge?.policyOf(id) ?? 'off' }, from, call)
  })

  // A move: the destination says it keeps Work threads, or the thread stays (sessions.ts freezeForMove).
  deps.registry.workMove = {
    refusal: async (to, root) => {
      const job = root.linkFrom?.projectSector ? await deps.registry.projectSites?.confirm(root) : undefined
      const home = job ?? workHomeOfSession(facts, root)
      if (home === 'orphan') return 'it has no workspace for its job on this host to match on the other'
      return moveRefusal((work) => ask<WorkProbeResult>(to, callerOf(root), work), workHomeOf(home === 'chat' ? null : home),
        deps.registry.projectMovePeer?.(to)?.name ?? deps.peers?.get(to)?.env.name ?? to, projectPressRequired(root) || root.farStarter === 'project')
    },
    codeOnly: (to) => ask<WorkProbeResult>(to, { environmentId: deps.environmentId, sessionId: 'work', title: 'Work', permission: 'safe' }, { kind: 'probe', ...workHomeOf(null) })
      // A build from before Work, or one out of reach, is no worker by its own word.
      .then((answer) => answer?.work?.codeOnly === 1, () => false),
    thaw: (ids) => setMovingTo(deps.db, ids, null, null)
  }

  return {
    peer(this: unknown, host: HostId) {
      // Called as `ctx.peer(host)` on a tool's ctx, `this` is that ctx, with the calling thread's scope and the call's signal.
      const scope = (this as { scope?: WorkScope } | undefined)?.scope
      const signal = (this as { signal?: AbortSignal } | undefined)?.signal
      return {
        async call(module: PillarId, verb: string, args: unknown): Promise<unknown> {
          if (!ctx.enabled()) throw new Error(WORK_OFF)
          if (!scope) throw new Error("ctx.peer is called on a tool's own ctx (ctx.peer(host)), which names the thread and its workspace")
          if (host === deps.environmentId) throw new Error('ctx.peer names another host; call the module here directly')
          // A workspace's Files pane is no thread: his own window's press there calls for it (a file copied for a tab), under the same two gates.
          const pane = filesPaneWorkspace(scope.sessionId)
          const paneOk = pane !== null && pane === scope.workspaceId && facts.workspaces().some((w) => w.id === pane && workspaceKindOf(w) === 'work')
          const session = paneOk ? null : deps.registry.get(scope.sessionId)
          if (module === 'files' && verb === JOB_FILES && session) return folders.start(scope, host, args, signal)
          if (module === 'docs' && verb === JOB_DOCS && session) return folders.docs(scope, host, args, signal)
          const job = session ? jobOf(facts, session, { workspaceId: scope.workspaceId }) : null
          if (!paneOk && (!job || job === 'orphan' || (job === 'chat' ? null : job.id) !== scope.workspaceId)) throw new Error(`thread ${scope.sessionId} carries no job`)
          // The workspace's own say: "May use this Mac".
          const allowed = scope.workspaceId ? ctx.settings.workspace(scope.workspaceId).mayUseDesktop : []
          if (!allowed.includes(host))
            throw new Error(
              scope.workspaceId
                ? `this workspace may not use that host's desktop (its Work settings name ${allowed.length ? allowed.join(', ') : 'no host'})`
                : 'this chat is in no job, so it may use no other computer\'s desktop: only a job can be given one'
            )
          // The harness cancelled the tool, or Work was turned off: the call stops waiting (the far host's own deadline ends its side).
          if (signal?.aborted) throw new Error('cancelled')
          const cancelled = new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }))
          const caller: CrossHostCaller = session ? callerOf(session) : { environmentId: deps.environmentId, sessionId: scope.sessionId, title: 'Files', permission: 'safe' }
          const answer = await Promise.race([ask<WorkCallResult>(host, caller, { kind: 'call', module, verb, args, takesLost: true }), cancelled])
          if (!answer || typeof answer !== 'object' || !('work' in answer)) throw new Error('that host runs a build from before Work')
          // The far writer's unknown outcome arrives as its own kind (Sol R14-S1): the caller's catch keeps the record.
          if (answer.work.lost !== undefined) throw new OpLost(answer.work.lost)
          return answer.work.result
        }
      }
    }
  }
}
