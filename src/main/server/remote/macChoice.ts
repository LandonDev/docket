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
   * The Mac a release runs on among these online hosts, of those that can publish (`canPublish`): the one he set
   * ("Releases run on") when it can, else `own` (the thread's own Mac), else the giver's Mac, else the default Mac.
   * Null when no Mac online can publish: the publish waits (peerPublish.ts).
   */
  release(online: readonly string[], own?: string | null): string | null
  /** Whether a registered Mac can publish: it has not said it lacks the release checkout or a signing identity.
   *  A Mac says what its Keychain lists when it registers, and again when that changes (macPublish.ts `canSign`,
   *  `SigningWatch`); one that answered a publish "no signing identity" is held to that (peerCalls.ts `cannotSign`).
   *  An older Mac that says nothing of either is taken at its word as before. */
  canPublish(envId: string): boolean
}

/** Every host a Mac, no order, no giver: a test's and an older caller's choice. */
export const ANY_MAC: MacChoice = {
  isMac: () => true,
  canPublish: () => true,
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
  const canPublish = (id: string): boolean => {
    const info = deps.calls.info(id)
    return info?.hasReleaseCheckout !== false && info?.canSign !== false
  }
  return {
    isMac,
    pick,
    canPublish,
    release: (online, own) => {
      // A Mac with no checkout or no signing identity is never asked, his pick included: it fails in two seconds
      // ("spawn /bin/zsh ENOENT"), and the step would call the release failed.
      const macs = online.filter(isMac).filter(canPublish)
      const pinned = deps.releaseMac?.()
      if (pinned && macs.includes(pinned)) return pinned
      const first = [own ?? null, giverMac()].find((id) => id && macs.includes(id))
      return first ?? pick(macs)
    }
  }
}
