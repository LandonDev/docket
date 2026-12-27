import type { StartOn } from './defaults'
import { defaultMac } from './hostOrderRules'

// Which copy of a linked project is home, and which a new thread starts on: the window reads these at first paint,
// so they sit here with no zod (projectLinks.ts re-exports them).

/** What a host's hello says of it that the settings home reads (deployDrift.ts BuildFacts). */
export interface HostBuild {
  platform?: string | null
  headless?: boolean | null
}

/**
 * Whether a host is the home box, as its hello's build says: the `headless`
 * field (a worker says false there: src/main/worker.ts), else, from a build older than the field, a linux host
 * (only the box ran linux then). Undefined until the host is heard from.
 */
export function headlessOf(build: HostBuild | null | undefined): boolean | undefined {
  if (typeof build?.headless === 'boolean') return build.headless
  return build?.platform ? build.platform === 'linux' : undefined
}

/**
 * The settings home of a link: the copy on a headless host (the box). A
 * desktop of any platform (a Mac, a PC, a Linux desktop) is home only when
 * no copy sits on a headless host or on one not heard from yet, which
 * counts as a box. Among several of one kind, the id that sorts first.
 * `buildOf` answers a host's hello `build`.
 */
export function settingsHomeOf(
  copies: readonly { environmentId: string }[],
  buildOf: (environmentId: string) => HostBuild | null | undefined
): string | null {
  if (copies.length === 0) return null
  const ids = [...new Set(copies.map((c) => c.environmentId))].sort()
  const kind = (id: string): boolean | undefined => headlessOf(buildOf(id))
  return ids.find((id) => kind(id) === true) ?? ids.find((id) => kind(id) === undefined) ?? ids[0]
}

/**
 * The host among `copies` that a "New threads start on" value names: for
 * `box` the home box as `homeOf` tells it (a worker is not it), else a host
 * that is not a Mac, the environment id sorting first among several; for `mac` a Mac (a platform not heard yet counts as not darwin, as
 * above): `own`, the asker's own Mac, when it holds a copy, else the default
 * Mac among them (hostOrder.ts `defaultMac`), never a PC. Null when no copy
 * sits on such a host.
 */
export function startOnHostOf(
  copies: readonly { environmentId: string }[],
  platformOf: (environmentId: string) => string | undefined,
  startOn: StartOn,
  mac: { own?: string | null; order?: readonly string[]; giver?: string | null; homeOf?: (environmentId: string) => boolean | undefined } = {}
): string | null {
  const ids = [...new Set(copies.map((c) => c.environmentId))].sort()
  if (startOn === 'box') return ids.find((id) => mac.homeOf?.(id) === true) ?? ids.find((id) => platformOf(id) !== 'darwin') ?? null
  const macs = ids.filter((id) => platformOf(id) === 'darwin')
  if (mac.own && macs.includes(mac.own)) return mac.own
  return defaultMac(mac.order ?? [], macs, mac.giver ?? null)
}
