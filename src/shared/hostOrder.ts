import { z } from 'zod'

/**
 * Which Mac `mac` names (docs/agents/several-computers.md): the thread's own
 * Mac when it has one, else the default Mac, never a PC. Pure; the callers
 * read which hosts are Macs (the `build` each registered with), which are
 * online and which is the giver's.
 */

/**
 * Whether a host that registered here is a Mac, by its build's platform. One
 * that never said is taken for a Mac: only Macs registered before builds were
 * sent, and a PC's build always says win32.
 */
export function registeredAsMac(platform: string | null | undefined): boolean {
  return !platform || platform === 'darwin'
}

/**
 * The default Mac among the Macs online: the first of his order that is
 * online (the order is empty until he sets one), else the giver's Mac, else
 * the Mac whose id sorts first. Null when no Mac is online.
 */
export function defaultMac(order: readonly string[], macsOnline: readonly string[], giverMac: string | null): string | null {
  const online = new Set(macsOnline)
  const ordered = order.find((id) => online.has(id))
  if (ordered) return ordered
  if (giverMac && online.has(giverMac)) return giverMac
  return [...online].sort()[0] ?? null
}

/**
 * His order of computers and the Mac releases run on (lane A4b): one set,
 * homed on the box and followed by every computer (remote/rulesSync.ts, the
 * `hosts` kind). The order holds the giver, the box and each computer of his
 * own, PCs too; `defaultMac` reads the Macs in it. A given or a managed
 * computer is never in it.
 */
export const HostSettingsSchema = z.object({
  order: z.array(z.string()).default([]),
  releaseMac: z.string().nullable().default(null)
})
export type HostSettings = z.infer<typeof HostSettingsSchema>
export const NO_HOST_SETTINGS: HostSettings = { order: [], releaseMac: null }

/** A computer he may put in the order, as the box knows it. */
export const OrderComputerSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  platform: z.string().nullable(),
  online: z.boolean()
})
export type OrderComputer = z.infer<typeof OrderComputerSchema>

/** `hosts.get`'s answer: the set (`overridden` once he has saved one), the computers he may order, and where the set lives when another host keeps it. */
export type HostsState = {
  settings: HostSettings
  overridden: boolean
  computers: OrderComputer[]
  home?: { name: string; online: boolean }
}

/**
 * Whether a computer is his own, so it stands in the order: the box, the
 * giver, or one registered with an admin key. The one seam lane G1 replaces
 * with the kinds of computer (giver, own, given, managed).
 */
export function ownComputer(c: { self: boolean; giver: boolean; admin: boolean }): boolean {
  return c.self || c.giver || c.admin
}

/** The computers in his order: those he placed first, as placed, then the rest by name. */
export function inOrder<T extends { id: string; name: string | null }>(order: readonly string[], computers: readonly T[]): T[] {
  const place = new Map(order.map((id, i) => [id, i]))
  return [...computers].sort((a, b) => {
    const pa = place.get(a.id) ?? Infinity
    const pb = place.get(b.id) ?? Infinity
    if (pa !== pb) return pa - pb
    return (a.name ?? a.id).localeCompare(b.name ?? b.id)
  })
}
