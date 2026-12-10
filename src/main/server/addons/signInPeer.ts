import type { ServerPush } from '@shared/contract'
import {
  ADDON_SIGN_IN_OFFER,
  AddonSignInCancelParamsSchema,
  AddonSignInParamsSchema,
  isAddonSignInPeerMethod,
  type AddonSignInArgs,
  type AddonSignInCallParams,
  type AddonSignInCancel,
  type AddonSignInWait
} from '@shared/contract-addonSignIn'
import { SIGNIN_NO_MAC, SIGNIN_NOT_SYNCED } from '@shared/addonGrantWords'
import { PeerOfflineError, servePeerCall, type LinkRequest, type PeerCalls } from '../remote/peerCalls'
import { ANY_MAC, type MacChoice } from '../remote/macChoice'
import type { AddonGrants } from './addonGrants'

/**
 * Where a thread's add-on sign-in runs (the addon_sign_in tool): on this
 * host when it opens a browser (a Mac, or the follow seam), else on a linked
 * Mac over `peer.call` (contract-addonSignIn.ts). The grant the Mac mints
 * reaches the box as any Mac sign-in does: accountSync hands it over.
 */

/** The box waits this much past the Mac's own wait for the reply to come back. */
export const ADDON_SIGN_IN_REPLY_SLACK_MS = 30_000

type Grants = Pick<AddonGrants, 'canSignIn' | 'signInAndWait' | 'cancelOwnSignIn'>

export interface AddonSignInRoute {
  signIn(caller: { id: string }, args: Omit<AddonSignInArgs, 'joinOnly'> & { joinOnly: boolean }): Promise<AddonSignInWait>
  cancel(caller: { id: string }, addonId: string): Promise<AddonSignInCancel>
}

export interface AddonSignInRouteDeps {
  environmentId: string
  grants: Grants
  calls: Pick<PeerCalls, 'call' | 'online' | 'registeredIds'>
  /** The Mac a thread's bridge names (macTools.macPeerOf), if any. */
  macPeerOf: (sessionId: string) => string | null
  /** What `mac` means here (remote/macChoice.ts); unset, every registered host is a Mac. */
  macs?: MacChoice
}

/** The Mac for a thread's sign-in: its own Mac if that one offers, else the default Mac that does (remote/macChoice.ts). */
function macFor(deps: AddonSignInRouteDeps, sessionId: string): string {
  const macs = deps.macs ?? ANY_MAC
  const bridged = deps.macPeerOf(sessionId)
  if (bridged && macs.isMac(bridged) && deps.calls.online(bridged, ADDON_SIGN_IN_OFFER)) return bridged
  const mac = macs.pick(deps.calls.registeredIds(ADDON_SIGN_IN_OFFER))
  if (!mac) throw new Error(SIGNIN_NO_MAC)
  return mac
}

export function addonSignInRoute(deps: AddonSignInRouteDeps): AddonSignInRoute {
  const by = (sessionId: string): string => `${deps.environmentId}:${sessionId}`
  const caller = (sessionId: string) => ({ environmentId: deps.environmentId, sessionId })
  const offline = (err: unknown): Error => (err instanceof PeerOfflineError ? new Error('refused: the Mac went offline; call addon_sign_in again once it is back') : (err as Error))
  return {
    async signIn(thread, args) {
      if (deps.grants.canSignIn) return deps.grants.signInAndWait(args.id, { waitMs: args.waitMs, joinOnly: args.joinOnly, by: by(thread.id) })
      try {
        const mac = macFor(deps, thread.id)
        return await deps.calls.call<AddonSignInWait>(mac, 'addons.signIn', { caller: caller(thread.id), args }, args.waitMs + ADDON_SIGN_IN_REPLY_SLACK_MS)
      } catch (err) {
        return { outcome: 'failed', error: offline(err).message }
      }
    },
    async cancel(thread, addonId) {
      if (deps.grants.canSignIn) return deps.grants.cancelOwnSignIn(addonId, by(thread.id))
      return deps.calls.call<AddonSignInCancel>(macFor(deps, thread.id), 'addons.signInCancel', { caller: caller(thread.id), args: { id: addonId } }, 30_000).catch((err) => {
        throw offline(err)
      })
    }
  }
}

export interface AddonSignInMacDeps {
  environments: () => { id: string }[]
  link: (id: string) => LinkRequest | null
  grants: Grants
  addons: { get(id: string): { id: string } | null }
  log?: (line: string) => void
}

/** The Mac half: a linked host's thread signs in here, in this Mac's browser. */
export class AddonSignInMac {
  constructor(private readonly deps: AddonSignInMacDeps) {}

  onPeerPush(envId: string, push: ServerPush): boolean {
    if (push.push !== 'peer.call' || !isAddonSignInPeerMethod(push.method)) return false
    const request = this.deps.link(envId)
    if (!request) return true
    void servePeerCall(push, envId, (method, params, ctx) => this.handle(method, params as AddonSignInCallParams, ctx), request, this.deps.log)
    return true
  }

  async handle(method: string, params: AddonSignInCallParams, ctx: { from: string }): Promise<AddonSignInWait | AddonSignInCancel> {
    if (!this.deps.environments().some((env) => env.id === ctx.from)) throw new Error('refused: this Mac does not know that host')
    if (!this.deps.grants.canSignIn) throw new Error(SIGNIN_NO_MAC)
    if (method === 'addons.signInCancel') {
      const { caller, args } = AddonSignInCancelParamsSchema.parse(params)
      if (caller.environmentId !== ctx.from) throw new Error('refused: the call names another host as its caller')
      return this.deps.grants.cancelOwnSignIn(args.id, `${ctx.from}:${caller.sessionId}`)
    }
    const { caller, args } = AddonSignInParamsSchema.parse(params)
    if (caller.environmentId !== ctx.from) throw new Error('refused: the call names another host as its caller')
    // The box wrote the row a moment ago; the Mac follows it at the next push.
    if (!this.deps.addons.get(args.id)) return { outcome: 'failed', error: SIGNIN_NOT_SYNCED(args.name) }
    return this.deps.grants.signInAndWait(args.id, { waitMs: args.waitMs, joinOnly: args.joinOnly, by: `${ctx.from}:${caller.sessionId}` })
  }
}

/** The offer, from a host that opens a browser to sign in. */
export const addonSignInOffers = (canSignIn: boolean): string[] => (canSignIn ? [ADDON_SIGN_IN_OFFER] : [])
