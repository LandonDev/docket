import type { ClientRequest } from './contract'
import { actingKind, columnOf, mayAct, type Caller, type HostKind, type Target, type Verb } from './computerKind'

/**
 * Plan one's manage table (lane D1b, docs/agents/settings.md "Another computer's settings"): the setters a window may
 * send to another of his computers through the box. Each is a row of `mayAct` (computerKind.ts): the giver's window
 * and his phone set `own` computers' rows and a managed computer's name; an `own` computer sets other `own` computers'
 * rows and the giver's once he turned it on there. The box asks it of a relayed lane (remote/relay.ts) and the
 * computer asks it again (devices/hostRules.ts `manageRule`), and nothing else lets these rows cross: each is admin,
 * or `local`, for any other caller, as before.
 */
export const MANAGE_METHODS = {
  'host.name.set': 'name',
  // threads at once
  'admission.set': 'manage',
  // stuck-after, resume after a limit, the model fallbacks
  'limits.settings.set': 'manage',
  'attachment.settings.set': 'manage',
  // keep awake
  'power.settings.set': 'manage',
  // keep running
  'keeper.set': 'manage',
  // update without a click (D2): the switch, and Update… and Restart (their own rows, which a managed computer takes)
  'updates.idle.set': 'manage',
  'host.update': 'update',
  'host.restart': 'restart',
  // his MCP servers
  'userServers.set': 'manage',
  'antigravity.path.set': 'manage',
  // its agent apps (K2): an update, or the vendor's installer for one it lacks
  'providers.update': 'manage',
  'providers.install': 'manage',
  // Open on… and Copy to… (lane N6, shared/copyThere.ts)
  'ui.open': 'manage',
  'copy.piece': 'manage',
  // the Mac bridge's policy and caps for each caller (BRIDGE_ROWS)
  'macBridge.policy.set': 'manage',
  'macBridge.shared.set': 'manage',
  'macBridge.showRunning.set': 'manage',
  'macBridge.limits.set': 'manage',
  'macBridge.computer.set': 'manage',
  'macBridge.loadLimit.set': 'manage',
  // tools and the GitHub sign-in (M3)
  'host.tools.install': 'manage',
  'host.gh.login': 'manage'
} as const satisfies Partial<Record<ClientRequest['method'], Verb>>

export type ManageMethod = keyof typeof MANAGE_METHODS
export const isManageMethod = (method: string): method is ManageMethod => Object.hasOwn(MANAGE_METHODS, method)

/**
 * The Mac bridge's rows: what the box's threads may do on that computer. Set from afar only on an `own` computer; the
 * giver's are set at the giver, and the box takes none (it is no bridge's target). An `own` computer never sets the
 * policy another computer gives it.
 */
export const BRIDGE_ROWS: ReadonlySet<ManageMethod> = new Set([
  'macBridge.policy.set',
  'macBridge.shared.set',
  'macBridge.showRunning.set',
  'macBridge.limits.set',
  'macBridge.computer.set',
  'macBridge.loadLimit.set'
])

/**
 * Rows that name a program the computer then runs (the host tries agy at the path as it is set, with no ask, and
 * every Antigravity thread runs it after). The path fence is no measure of one: agy lives outside the roots, and the
 * roots are where a remote key may write. So such a row is set only by a caller who may also answer an ask on that
 * computer (`mayAct` `answer`): the giver's window, his phone, and an `own` computer on another `own` one. An `own`
 * computer never names one on the giver, turned on there or not: it may start threads there and never answers what
 * they ask to run, and this row would run a program with no ask at all (as harness config from his own computers
 * waits for his press at the giver, `harness.take`).
 */
export const PROGRAM_ROWS: ReadonlySet<ManageMethod> = new Set(['antigravity.path.set'])

/** Tools and the GitHub sign-in: the giver's and his own computers', never the box's, which keeps its own. */
export const TOOL_ROWS: ReadonlySet<ManageMethod> = new Set(['host.tools.install', 'host.gh.login'])

/**
 * The refusal of a manage row from `caller` on `target`, or null when it may run. `self`: the asking computer's env id
 * (an `own` caller's), so it never sets the bridge policy given to itself. `turnedOn`: he turned that caller on at the
 * target (the giver's switch; the box leaves it to the giver).
 */
export function manageRefusal(
  caller: Caller | null,
  target: Target | null,
  method: ManageMethod,
  opts: { turnedOn?: boolean; self?: string | null; params?: unknown } = {}
): string | null {
  if (!caller || !columnOf(caller)) return `forbidden: ${method} is set there from his own computers and his phone alone`
  if (!target) return `forbidden: ${method} reaches only a computer the box knows`
  // A copy is a file of the sender's own computer: his phone holds none.
  if (method === 'copy.piece' && caller === 'phone') return `forbidden: ${method} comes from one of his computers`
  if (BRIDGE_ROWS.has(method)) {
    if (target === 'giver' || target === 'box') return `forbidden: ${method} is set at that computer's own screen`
    const named = (opts.params as { environmentId?: unknown } | undefined)?.environmentId
    if (caller === 'own' && opts.self && named === opts.self) return `forbidden: ${method} cannot widen what that computer lets this one do`
  }
  if (TOOL_ROWS.has(method) && target === 'box') return `forbidden: ${method} is not for the box: it keeps its own tools`
  // A program's row where the caller could manage (turned on or not) and never answers: no press there opens it, so it says so before the switch is read.
  if (PROGRAM_ROWS.has(method) && mayAct(caller, target, MANAGE_METHODS[method], { turnedOn: true }) && !mayAct(caller, target, 'answer', { turnedOn: true }))
    return `forbidden: ${method} names a program that computer runs: it is set there, or from the giver or his phone`
  if (mayAct(caller, target, MANAGE_METHODS[method], { turnedOn: opts.turnedOn })) return null
  if (caller === 'own' && target === 'giver' && !opts.turnedOn) return `forbidden: ${method} from one of his own computers waits for his press on the giver`
  return `forbidden: ${method} is not for one of his own computers there`
}

/**
 * The window's guess before it offers a control on a computer it reaches through the box: its key's column (`own`, or
 * a full key that is no computer's, the giver's window) against that computer's kind. The giver's switch is the
 * giver's to judge, so a control there is offered and the giver's refusal says why. The box and the computer judge.
 */
export function manageMay(caps: readonly string[], target: HostKind | undefined, method: ManageMethod): boolean {
  const caller: Caller | null = caps.includes('own') ? 'own' : caps.includes('admin') && !caps.includes('device') ? 'giver' : null
  return !!target && manageRefusal(caller, actingKind(target), method, { turnedOn: true }) === null
}
