import { defaultMac, registeredAsMac } from '@shared/hostOrder'
import type { PeerCalls } from './peerCalls'

/**
 * What `mac` means on this host (shared/hostOrder.ts): which registered hosts
 * are Macs, and the default among those online. One rule for a thread start,
 * a publish and an add-on sign-in.
 */
export interface MacChoice {
  /** Whether a host registered here is a Mac, by the build it registered with. */
  isMac(envId: string): boolean
  /** The default Mac among these online hosts (the PCs left out); null when none is a Mac. */
  pick(online: readonly string[]): string | null
  /**
   * The Mac a release runs on among these online hosts: the one he set ("Releases run on") when online, else
   * among Macs that haven't reported a missing checkout, `own` (the thread's own Mac) when online, else the giver's Mac, else the default Mac.
   */
  release(online: readonly string[], own?: string | null): string | null
}

/** Every host a Mac, no order, no giver: a test's and an older caller's choice. */
export const ANY_MAC: MacChoice = {
  isMac: () => true,
  pick: (online) => defaultMac([], online, null),
  release: (online, own) => (own && online.includes(own) ? own : defaultMac([], online, null))
}

export interface MacChoiceDeps {
  calls: Pick<PeerCalls, 'info' | 'registrantOf' | 'registeredIds'>
  /** The giver's key (devices/giver.ts); null when no computer gives. */
  giverKey: () => string | null
  /** His order of computers (`hosts.order`); the PCs in it are passed over. Empty until he sets one. */
  order?: () => readonly string[]
  /** The Mac releases run on (`hosts.releaseMac`); null until he sets one. */
  releaseMac?: () => string | null
}

export function macChoice(deps: MacChoiceDeps): MacChoice {
  const isMac = (envId: string): boolean => registeredAsMac(deps.calls.info(envId)?.build?.platform)
  /** The Mac registered under the giver's key; with two (a copy), the id that sorts first. */
  const giverMac = (): string | null => {
    const key = deps.giverKey()
    if (!key) return null
    return deps.calls.registeredIds().filter((id) => deps.calls.registrantOf(id) === key && isMac(id)).sort()[0] ?? null
  }
  const pick = (online: readonly string[]): string | null => defaultMac(deps.order?.() ?? [], online.filter(isMac), giverMac())
  return {
    isMac,
    pick,
    release: (online, own) => {
      const linked = online.filter(isMac)
      const pinned = deps.releaseMac?.()
      if (pinned && linked.includes(pinned)) return pinned
      const macs = linked.filter((id) => deps.calls.info(id)?.hasReleaseCheckout !== false)
      const first = [own ?? null, giverMac()].find((id) => id && macs.includes(id))
      return first ?? pick(macs)
    }
  }
}
