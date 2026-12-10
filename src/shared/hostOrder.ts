import { z } from 'zod'

// The rules over the order live in hostOrderRules.ts, with no zod, so the window's first paint reads them.
export { defaultMac, inOrder, ownComputer, registeredAsMac } from './hostOrderRules'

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

