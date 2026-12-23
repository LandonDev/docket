import { z, type ZodType } from 'zod'
import type { PillarId, SectorKey } from './ids'

/**
 * The hold's wire: the kinds of outward act, a held item as every client
 * lists it, and the definition a pillar registers for a kind it owns. The
 * store (`work_held_acts`), the press and the grants are milestone 10's.
 */

export const ACT_KINDS = [
  'mail.send',
  'calendar.op',
  'teams.post',
  'office.mail.send',
  'office.calendar.op',
  'office.edit',
  'share.guestLink',
  'share.google',
  'google.edit',
  'form.publish',
  'frameio.post',
  'portal.submit',
  'computer.act',
  'addon.call',
  'chat.reply',
  'file.act',
  'msform.make',
  'msform.publish',
  'msform.move',
  'meet.publish'
] as const
export type ActKind = (typeof ACT_KINDS)[number]
export const ActKindSchema = z.enum(ACT_KINDS)

/** The pillar whose folder holds each kind's view (`work/<pillar>/act.ts`, milestone 9). */
export const ACT_PILLAR: Record<ActKind, PillarId> = {
  'mail.send': 'mail',
  'calendar.op': 'agenda',
  'teams.post': 'browser',
  'office.mail.send': 'office',
  'office.calendar.op': 'office',
  'office.edit': 'office',
  'share.guestLink': 'guests',
  'share.google': 'google',
  'google.edit': 'google',
  'form.publish': 'forms',
  'frameio.post': 'frameio',
  'portal.submit': 'browser',
  'computer.act': 'outbox',
  'addon.call': 'outbox',
  'chat.reply': 'messages',
  'file.act': 'files',
  'msform.make': 'msforms',
  'msform.publish': 'msforms',
  'msform.move': 'msforms',
  'meet.publish': 'meet'
}

/** Where a held item's row lives: this host's `work_held_acts`, or LifeOS's own tables. */
export type HeldRef = { at: 'host'; id: string } | { at: 'lifeos'; table: 'outbox' | 'calendarOps'; id: string }
export const HeldRefSchema = z.discriminatedUnion('at', [
  z.object({ at: z.literal('host'), id: z.string() }),
  z.object({ at: z.literal('lifeos'), table: z.enum(['outbox', 'calendarOps']), id: z.string() })
])

/**
 * The kinds only his own press on the item releases (`ActKindDef.neverAuto`), for a screen that counts what a job's
 * "Approve everything automatically" would let go: these stay. Kept in step with the kinds' own word by
 * work/outbox/staysGuard.test.ts.
 */
export const NEVER_AUTO_KINDS: readonly ActKind[] = ['meet.publish']

/** What a Result's words end with after an Undo that left some things as they were ("…. Not undone: B.txt changed since …"): a screen reads it to say "Partly undone". */
export const NOT_UNDONE = '. Not undone: '

/** `scheduled`: he pressed Send later; it goes at its time on its own claim (docs/agents/work-outbox.md "Send later"). */
export const HELD_STATES = ['held', 'live', 'sending', 'sent', 'failed', 'discarded', 'stale', 'scheduled'] as const
export type HeldState = (typeof HELD_STATES)[number]

/** One held act as `work.outbox.list` answers it: host rows and LifeOS-held items alike. */
export interface HeldItem {
  ref: HeldRef
  kind: ActKind
  workspaceId: string | null
  sessionId: string | null
  sector: SectorKey | null
  /** "Send to Dana Lee: Re: budget" */
  summary: string
  /** "Send" */
  verb: string
  account: string | null
  state: HeldState
  /** exactly what will go, in the kind's own schema */
  payload: unknown
  createdAt: number
  decidedBy: string | null
  decidedAt: number | null
}
export const HeldItemSchema = z.object({
  ref: HeldRefSchema,
  kind: ActKindSchema,
  workspaceId: z.string().nullable(),
  sessionId: z.string().nullable(),
  sector: z.string().nullable(),
  summary: z.string(),
  verb: z.string(),
  account: z.string().nullable(),
  state: z.enum(HELD_STATES),
  payload: z.unknown(),
  createdAt: z.number().int(),
  decidedBy: z.string().nullable(),
  decidedAt: z.number().int().nullable()
})

/**
 * How far a running press has got, said while it runs: bytes of a file ("4.0 of 9.0 MB") or files of a folder ("38 of
 * 212"). Kept by the host in memory alone, never in the store (docs/agents/work-outbox.md "How far a press has got").
 */
export interface ActProgress {
  done: number
  total: number
  unit: 'bytes' | 'files'
}
export const ActProgressSchema = z.object({ done: z.number().nonnegative(), total: z.number().nonnegative(), unit: z.enum(['bytes', 'files']) })

/** What carrying an act out left behind: a line for Sent, and what to open. */
export interface ActResult {
  summary: string
  /** JSON: what to open (a sent mail, a posted message's picture) */
  ref?: unknown
}

/** The inverse call of a write that lasts (`work_results.undo`): a tool of a pillar, with its arguments. */
export interface UndoSpec {
  pillar: PillarId
  verb: string
  args: unknown
  /** "Remove the task" */
  label?: string
}

/**
 * One kind of outward act, over the context its `execute` gets. A pillar
 * registers its kinds through `WorkModule.acts`; the Outbox holds, shows
 * and carries them out. A module writes `ActKindDef<P, M>`
 * (src/main/server/work/modules.ts), which is this with the host's `ActCtx`.
 */
export interface ActKindDefOf<P, M, C> {
  kind: ActKind
  /** where the held row lives */
  store: 'host' | 'lifeos'
  /** exactly what will go */
  payload: ZodType<P>
  /** what a grant may fix: a recipient, a domain, a channel, a tool */
  matcher?: ZodType<M>
  /** "Send to Dana Lee: Re: budget", "Send". `job`: the job it is held under, where the thread's repo has several and nothing in the act says which. */
  words(p: P, job?: string): { summary: string; verb: string }
  matches?(m: M, p: P): boolean
  /** An edit in the Outbox, with what it may not change put back: the fields the act's carrier fixes for itself, so what he edits is what goes. */
  keep?(old: P, next: P): P
  /** What a press does, in one sentence he reads before it (outbox/effects.ts has the words for every kind that says nothing here). */
  effect?(p: P): string
  /** host-side; once per run key */
  execute(p: P, ctx: C): Promise<ActResult>
  /** null: "Sent mail cannot be taken back" */
  wayBack?: (r: ActResult) => UndoSpec | null
  /**
   * The moment after which a press is too late (ms); null: it keeps. A held
   * item whose `by` falls before the next digest interrupts, every other
   * waits for it (docs/agents/work-digest.md). An invite or an answer says
   * its event's start; no other kind has a clock.
   */
  by?(p: P): number | null
  /**
   * Only his own press on this item releases it. No grant fits it (it has no matcher), and a job's "Approve
   * everything automatically" passes it by, on each of the Outbox's three auto paths: a new host row (`hold`), a
   * LifeOS row seen for the first time (`offer`) and the rows already waiting when he turns the switch on
   * (`setAuto`). Away releases none. For an act whose press opens a standing door (a page that books by itself
   * once published), so the press that opens it is never one he did not make.
   */
  neverAuto?: true
  /**
   * The act stays with him: it sends, posts, shares, publishes and deletes nothing (src/shared/work/leaves.ts). In a
   * thread he asked for the job it goes as it is held, with no card, through the same claim and run his press makes,
   * decided by `asked`; anywhere else it waits as every held act does.
   */
  stays?(p: P): boolean
  /**
   * Acts of this kind that ran with no card, told as one Result (outbox/results.ts `batched`): what they did in one
   * line, and the one way back for all of them, oldest first.
   */
  together?(acts: readonly { id: string; payload: P; result: ActResult | null }[]): { summary: string; undo: UndoSpec | null }
}
