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
/**
 * A computer's mark where a thread shows the computer it runs on (docs/agents/several-computers.md "Marks"): a
 * colour of the group palette by index (one past the palette, from a newer Docket, reads as the default) or a custom hex, and a symbol, a mascot's name. Absent parts take the
 * default (the renderer's lib/hostMarks.ts): a colour by the computer's id, the icon of its platform.
 */
export const HostMarkSchema = z.object({
  color: z.union([z.number().int().min(0), z.string().regex(/^#[a-fA-F0-9]{6}$/)]).nullable().optional(),
  symbol: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/).nullable().optional()
})
export type HostMark = z.infer<typeof HostMarkSchema>

/** Each well-formed mark of a record read from a store or a wire; one a newer Docket wrote in another shape is left out. */
export function readMarks(raw: unknown): Record<string, HostMark> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, HostMark> = {}
  for (const [id, mark] of Object.entries(raw)) {
    const read = HostMarkSchema.safeParse(mark)
    if (read.success) out[id] = read.data
  }
  return out
}

/** The setting that keeps the marks on each computer, a JSON record by environment id (the home's copy taken). */
export const HOSTS_MARKS_KEY = 'hosts.marks'
/** The setting that keeps "Balance across my computers": absent is on, `off` is off. */
export const HOSTS_BALANCE_KEY = 'hosts.balance'
/** The setting that keeps the computers that take no new starts, a JSON list of environment ids; absent is none. */
export const HOSTS_HELD_KEY = 'hosts.held'
/** A stored list of environment ids; anything else reads as none. */
export function parseIds(raw: string | null): string[] {
  try {
    const list: unknown = JSON.parse(raw ?? '[]')
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}
/** Whether a batch's starts are placed by load: on unless he turned it off. */
export const balanceOn = (settings: Pick<HostSettings, 'balance'> | null | undefined): boolean => settings?.balance !== false

export const HostSettingsSchema = z.object({
  order: z.array(z.string()).default([]),
  releaseMac: z.string().nullable().default(null),
  /** His mark for each computer, by environment id; a computer with none takes the default. Absent from a set an
   *  older Docket or the order's own editor sends: the marks kept stay (`setHostSettings`); `{}` clears them. */
  marks: z.record(z.string(), HostMarkSchema).optional(),
  /** "Balance across my computers": a thread nobody sent to a computer starts on the one with the most free room, his order between equals
   *  (docs/agents/several-computers.md "Placement by load"). On unless he turned it off; absent from a set an
   *  older Docket or the order's own editor sends, which keeps what is stored. */
  balance: z.boolean().optional(),
  /** Computers he holds back from new starts (docs/agents/linux-workers.md "Taking one out"): the app places nothing
   *  there, a thread may not start one there by name, and its threads at rest are moved off for load. What runs there
   *  goes on, and his own window still starts what he picks it for. Absent keeps what is stored; `[]` clears it. */
  held: z.array(z.string()).optional()
})
export type HostSettings = z.infer<typeof HostSettingsSchema>
export const NO_HOST_SETTINGS: HostSettings = { order: [], releaseMac: null, marks: {} }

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
  /** The order placement by load uses while he has set none (placement.ts `defaultOrder`): environment ids, first is
   *  first. Absent from an older Docket. */
  defaultOrder?: string[]
}

