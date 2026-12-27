import { z } from 'zod'
import { NO_INPUT_ACTIONS, type ComputerActionName } from '@shared/computer/protocol'
import { AWAY_DENIED_KINDS } from '@shared/away'
import { CONFIRM_KIND_INFO } from '@shared/computer/policy'
import { HeldNearSchema } from '@shared/contract-maccomputer'

/** A held computer call, as the row keeps it (outbox/ctx.ts registers its kind). */
export const ComputerActPayloadSchema = z.object({
  tool: z.string(),
  /** the call as the model made it; carried out exactly */
  args: z.record(z.string(), z.unknown()),
  app: z.object({ name: z.string(), bundleId: z.string().nullable() }),
  window: z.string().nullable(),
  /** `screen`: the host read the act as outward; `flag`: the model flagged it */
  why: z.enum(['screen', 'flag']),
  /** the act's own word, as the control says it */
  label: z.string(),
  /** the whole call in his words */
  title: z.string(),
  /** what the host read: which step, and what it lands on */
  read: z.object({ step: z.number(), why: z.string(), label: z.string(), on: z.string(), grantable: z.literal(false).optional(), kind: z.enum(['send', 'access']).optional() }).nullable(),
  /** the window as it was read; the file stays on this host and a screen gets its bytes from `work.outbox.get` */
  picture: z.object({ path: z.string().optional(), mimeType: z.string(), width: z.number(), height: z.number(), data: z.string().optional() }).nullable(),
  mark: z.string(),
  /** what the read left out of what the step acts on, in words his item shows after `read.on` (outward.ts `rowsUnread`) */
  unread: z.string().optional(),
  targets: z.array(z.object({ step: z.number(), param: z.enum(['element', 'start_element', 'focus', 'point']), sig: z.string(), ordinal: z.number(), count: z.number(), near: HeldNearSchema.optional() })),
  /** the computer that held it (run.ts `HeldVia`): the Windows VM, or the box browser; absent, this host's own screen */
  via: z.enum(['vm', 'box', 'mac', 'page']).optional(),
  /** `via: 'mac'`: the linked computer whose screen it is, the run of its app that read the window, and the window's id there (run.ts `HeldMac`) */
  mac: z.object({ id: z.string(), name: z.string(), boot: z.string(), windowId: z.number().optional() }).optional(),
  /** the thread that held it, which a grant on it names (computerGrant.ts); absent on a row held before grants fit computer acts */
  thread: z.string().optional()
})
export type ComputerActPayload = z.infer<typeof ComputerActPayloadSchema>

/**
 * A grant on a computer act (docs/agents/work-outbox.md "Offered grants"): the same act again, in the same thread, on
 * the same computer, app and window, on a control of the same name. "Remove a member in this Discord server, in this
 * thread" is the case it was made for: each Remove in the server's Roles window is one act the host reads the same.
 * Never for money (a Pay, a Buy, a Subscribe, the model's `pay` or `subscribe`), never for a step past the one the host
 * read, and never for what the host read as no grant's (`grantable: false`).
 */
export const ComputerActMatcherSchema = z.object({
  thread: z.string(),
  via: z.enum(['vm', 'box', 'mac', 'page']).nullable(),
  /** the linked computer by its id, for `via: 'mac'` */
  mac: z.string().optional(),
  app: z.string(),
  window: z.string(),
  why: z.enum(['screen', 'flag']),
  label: z.string(),
  /** the control the host read (`button "Remove"`), or the model's flag (`flag:delete`) */
  on: z.string()
})
export type ComputerActMatcher = z.infer<typeof ComputerActMatcherSchema>

/** Control names that spend money or sign him up: never offered, never granted. Lower case, as `OUTWARD_VERBS` has them. */
const MONEY_VERBS: readonly string[] = ['pay', 'buy', 'purchase', 'order', 'checkout', 'check out', 'subscribe', 'unsubscribe', 'transfer', 'donate', 'book']
const moneyWord = (label: string): boolean => {
  const l = label.trim().toLowerCase()
  return MONEY_VERBS.some((v) => l === v || l.startsWith(`${v} `) || l.endsWith(` ${v}`))
}

/** The model's flags a grant may cover: a removal and a post. The rest (an account, an install, a security prompt, money) wait every time. */
const GRANTABLE_FLAGS: readonly string[] = ['delete', 'send']

/** Whether a held act waited only because it uploads (shared/computer/policy.ts `askedFlag`): an upload runs now, so such a row waits for nothing. One the screen read as a send stays. */
export const waitsAsUpload = (p: ComputerActPayload): boolean => p.label === CONFIRM_KIND_INFO.upload.label

type Step = { action?: unknown; confirm?: { kind?: unknown } }

const stepsOf = (p: ComputerActPayload): Step[] | null => {
  if (p.tool === 'computer_act') return [p.args as Step]
  if (p.tool === 'computer_batch' && Array.isArray(p.args.actions)) return p.args.actions as Step[]
  return null
}

/**
 * What a held computer act would be granted by, or null when no grant may cover it. The host's read names the control
 * (`read.on`); a call held only on the model's flag names the flag. A step after the one the host read was never
 * judged, so an act with anything but a wait or a look after it takes no grant.
 */
export function computerMatcherOf(p: ComputerActPayload): ComputerActMatcher | null {
  if (!p.thread || !p.window) return null
  const steps = stepsOf(p)
  if (!steps?.length) return null
  const flag = (p.args.confirm as { kind?: unknown } | undefined)?.kind
  if (typeof flag === 'string' && (AWAY_DENIED_KINDS as readonly string[]).includes(flag)) return null
  if (moneyWord(p.label)) return null
  let on: string
  if (p.why === 'screen') {
    const read = p.read
    if (!read || read.grantable === false || read.kind || moneyWord(read.label)) return null
    if (steps.slice(read.step + 1).some((s) => !NO_INPUT_ACTIONS.includes(s.action as ComputerActionName))) return null
    on = read.on
  } else {
    if (typeof flag !== 'string' || !GRANTABLE_FLAGS.includes(flag)) return null
    on = `flag:${flag}`
  }
  return { thread: p.thread, via: p.via ?? null, ...(p.mac ? { mac: p.mac.id } : {}), app: p.app.bundleId ?? p.app.name, window: p.window, why: p.why, label: p.label, on }
}

/** Whether a grant fits a held computer act: the act would be granted by exactly this matcher. */
export function computerGrantFits(m: ComputerActMatcher, p: ComputerActPayload): boolean {
  const mine = computerMatcherOf(p)
  return !!mine && (Object.keys(m) as (keyof ComputerActMatcher)[]).every((k) => m[k] === mine[k]) && Object.keys(mine).length === Object.keys(m).length
}

/** An offer's and a grant's name: "Remove in Discord, window "Roles | Purdue Esports - Discord", in this thread". */
export const computerGrantLabel = (p: ComputerActPayload): string => `${p.label} in ${p.app.name}, window "${p.window ?? ''}", in this thread`.slice(0, 200)
