import type { MethodCapability, Principal } from '@shared/capabilities'
import { mayAct, type Caller, type HostKind, type Target } from '@shared/computerKind'
import { ownComputer } from '@shared/hostOrderRules'
import { RELAY_METHODS } from '@shared/contract-relay'
import { isManageMethod, manageRefusal } from '@shared/manage'

/**
 * Two rules every host applies itself, whatever a carrier says
 * (docs/agents/pc-setup.md):
 * - A relayed lane's request runs only when its method is in RELAY_METHODS
 *   here: the box forwards only those, and this host does not take the
 *   box's word for it (nor for the caps it names).
 * - On a given computer (a PC or a second Mac set up from the giver), no
 *   remote principal reads an owner's LifeOS session or calls a method that
 *   carries a credential; the local window still does.
 */

export function relayedRefusal(principal: Principal, method: string): string | null {
  if (principal.kind !== 'remote' || !principal.via) return null
  return method in RELAY_METHODS ? null : `forbidden: ${method} is not carried by a relayed lane`
}

/** Never for a remote principal on a given computer. */
export const GIVEN_HOST_LOCAL: ReadonlySet<string> = new Set([
  'work.lifeos.jwt',
  'work.lifeos.sectors',
  'work.lifeos.sectors.apply',
  'work.lifeos.pairStart',
  'work.lifeos.pairCancel',
  'work.lifeos.signOut',
  'work.lifeos.link',
  'accounts.push',
  'accounts.pull',
  'accounts.confirm',
  'accounts.released',
  'accounts.removed',
  'accounts.refreshLocal',
  'addons.grant.setFields',
  'addons.grant.clear',
  'addons.grant.refresh',
  'linear.setToken'
])

/** Whether this host is a given computer, set once its pinned giver is on file, and one of his own, once the giver's manifest says so (devices/given.ts);
 *  whether the box marks it managed (devices/managedFence.ts ManagedHere). */
export const givenHost: { current: () => boolean; own: () => boolean; managed: () => boolean } = { current: () => false, own: () => false, managed: () => false }

/** This host as the target of a relayed request: the giver, one of his own, a given or a managed computer. The box serves no relayed lane. */
export const hereTarget = (): Target => (givenHost.managed() ? 'managed' : givenHost.current() ? (givenHost.own() ? 'own' : 'given') : 'giver')
/**
 * Whether this computer and one that starts threads here are both his own, so neither caps the other. A caller with a
 * kind is judged by it. One with none is his box as this computer links to it, or a computer of his that is away; a key
 * registered now with no kind is neither.
 */
export const ownCaller = (p: { here: Target; kind: HostKind | null; registered: boolean }): boolean =>
  p.here !== 'given' && p.here !== 'managed' && (p.kind ? ownComputer(p.kind) : !p.registered)

/**
 * Plan one's manage table on this host (D1b, shared/manage.ts), asked again here whatever the box let through: a
 * relayed manage row runs for the caller `mayAct` pairs with this computer, in place of the key's own row (which keeps
 * these setters on the box itself for `own`, and at the screen for the Mac bridge's). Null for every other request,
 * which the usual rules judge; `ok` when it may run.
 */
export function manageRule(principal: Principal, method: string, params: unknown): { ok: true } | { refused: string } | null {
  if (principal.kind !== 'remote' || !principal.via || !isManageMethod(method)) return null
  const caller: Caller | null = principal.ownLane ? 'own' : (principal.farCaller ?? null)
  const env = principal.provedEnv ?? null
  const refused = manageRefusal(caller, hereTarget(), method, { turnedOn: !!env && fenceOpen.of(env), self: env, params })
  return refused ? { refused } : { ok: true }
}

export function givenHostRefusal(principal: Principal, method: string): string | null {
  if (principal.kind !== 'remote' || !givenHost.current()) return null
  return GIVEN_HOST_LOCAL.has(method) ? `forbidden: ${method} is this computer's own` : null
}

/** Whether he turned one of his own computers on at this Mac (devices/giverDevices.ts `opened`); set at boot on the giver. */
export const fenceOpen: { of: (envId: string) => boolean } = { of: () => false }

/**
 * The giver's fence (docs/agents/pc-setup.md "One of his own computers"), asked of every relayed request from one
 * of his own computers: what it may do here is `mayAct`'s row for its kind and this host's. On another `own`
 * computer it reads, starts or steers threads (`command`), changes settings (`manage`) and answers (`answer`, every
 * approve row); on the giver it reads, and commands and manages only once he turned it on here, and never answers;
 * on a given or managed computer it does nothing. Plan one's manage table (`manageRule`) judges its far setters in its
 * place.
 */
export function ownFenceRefusal(principal: Principal, method: string, need: MethodCapability): string | null {
  if (principal.kind !== 'remote' || !principal.via || !principal.ownLane) return null
  const target: Target = givenHost.current() ? (givenHost.own() ? 'own' : 'given') : 'giver'
  // A given or managed computer takes nothing from his own computers, reads included.
  if (target === 'given') return `forbidden: ${method} is not for one of his own computers here`
  if (need === 'read') return null
  // An approve row answers an ask or acts in his name (a send, a decision): `answer`, never the giver's.
  const verb = need === 'admin' ? 'manage' : need === 'approve' ? 'answer' : 'command'
  const env = principal.provedEnv
  if (mayAct('own', target, verb, { turnedOn: !!env && fenceOpen.of(env) })) return null
  if (target === 'giver' && verb !== 'answer') return `forbidden: ${method} from one of his own computers waits for his press on this Mac`
  return target === 'giver' ? `forbidden: ${method} is answered on this Mac or his phone` : `forbidden: ${method} is not for one of his own computers here`
}

/**
 * Whether this host acts as a given (or managed) computer: set up from a giver and not one of his own. Its screen keeps
 * the given watch default (off until turned on there; one of his own is watched from his other computers as his
 * desktop is, until its switch is off: shared/video/settings.ts `videoRemoteOn`, the switch lane S1's rule reads), and
 * it clones a checkout only when asked on it (projectLinks.ts `givenCloneRefusal`).
 */
export const actsAsGiven = (): boolean => givenHost.current() && !givenHost.own()
