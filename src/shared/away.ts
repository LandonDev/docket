import { z } from 'zod'
import { type AwayKind } from './awayKinds'
import { kindAsks } from './computer/policy'
import { MAX_AWAY_SPACES, anySpaceAway, awayRecordsOf, awayStateFrom, mergeAwayRecords } from './awaySpaces'
import { isWindowKey } from './workspaceLayoutMerge'

export {
  AWAY_KINDS,
  AWAY_OFF_STATE,
  AWAY_SPACE_HELD,
  awayKindsOf,
  awayStampsOf,
  awayStateOf,
  awayWritersOf,
  type AwayKind,
  type AwayKinds
} from './awayKinds'
export {
  AWAY_DERIVED_WRITER,
  MAX_AWAY_SPACES,
  anyKindAway,
  anySpaceAway,
  awayKindSeen,
  awayOnFor,
  awayRecordFor,
  awayRecordsOf,
  awayStateFrom,
  mergeAwayRecords,
  sameAwayRecords,
  setAwayKinds,
  setAwaySpace,
  type AwayMark,
  type AwayRecords
} from './awaySpaces'

// Away from computer (src/main/server/away.ts): the person's own state, one
// copy per host, mirrored both ways over the peer links (remote/awaySync.ts),
// newest wins. One switch per workspace: while a workspace's is on, its
// threads decide without asking. A thread's workspace is named by its key
// (src/shared/workspaceKey.ts), asked at the moment of the question, since
// links change. The records and their rules: src/shared/awaySpaces.ts.

/** A workspace's key on the wire: never a window's own name for this computer (`code:local:…`). */
export const AwayKeySchema = z
  .string()
  .max(512)
  .regex(/^(?:(?:code|job):.+|chats|workChats)$/)
  .refine((key) => !isWindowKey(key))

const AwayMarkSchema = z.object({ on: z.boolean(), at: z.number(), by: z.string().max(256) })

export const AwayStateSchema = z.object({
  /**
   * Every workspace is away. Kept for a window, a phone or a peer one release
   * behind, which reads only this: an old reader believes he is away only
   * when no thread still asks him.
   */
  enabled: z.boolean(),
  /** Every repo's workspace and Chats are away: what a reader one release behind shows as Code. Absent from a far older host, which means `enabled`. */
  code: z.boolean().optional(),
  /** Every job's workspace and Work's chats are away: what a reader one release behind shows as Work. */
  work: z.boolean().optional(),
  /** When Code's switch last flipped; absent from an older host, which means `at`. */
  codeAt: z.number().optional(),
  /** When Work's switch last flipped; absent from an older host, which means `at`. */
  workAt: z.number().optional(),
  /** When it last flipped (epoch ms); 0 for a host that never flipped. */
  at: z.number(),
  /** The environment id of the host where it flipped. */
  by: z.string(),
  /** The host where Code's switch last flipped; absent from an older host, which means `by`. */
  codeBy: z.string().optional(),
  /** The host where Work's switch last flipped; absent from an older host, which means `by`. */
  workBy: z.string().optional(),
  /**
   * The switch of every workspace of a kind at once. Present from a host that keeps a switch per workspace: such
   * a state is read from `all` and `spaces` alone, and the fields above are worked out from them for older readers.
   */
  all: z.object({ code: AwayMarkSchema, work: AwayMarkSchema }).optional(),
  /** Each workspace's own switch, by its key, where it is newer than its kind's. */
  spaces: z
    .record(AwayKeySchema, AwayMarkSchema)
    .refine((rows) => Object.keys(rows).length <= MAX_AWAY_SPACES)
    .optional()
})
export type AwayState = z.infer<typeof AwayStateSchema>

/**
 * Two hosts' states as one, each kind's record and each workspace's by its own stamp, newest wins and off at a
 * tie: a flip of one workspace never carries a stale value of another. A state from a host one release behind
 * (`code` and `work` alone) is its two kind records.
 */
export const mergeAway = (current: AwayState, incoming: AwayState): AwayState =>
  awayStateFrom(mergeAwayRecords(awayRecordsOf(current), awayRecordsOf(incoming)))

/**
 * The kind of Away switch a row's scope names: a Work thread is stamped `scope: 'work'`; every other
 * thread is Code. What a thread's cards are judged by is `awayVerdict`'s, never this. Which switch a thread follows is its workspace's
 * (src/shared/workspaceKey.ts), never this.
 */
export const awayKindOf = (scope: string | null | undefined): AwayKind => (scope === 'work' ? 'work' : 'code')

/** Whether any workspace is away. */
export const anyAway = (state: AwayState): boolean => anySpaceAway(awayRecordsOf(state))

/** This host's tally of the stretch: how many decisions each thread made while away. */
export const AwayDecidedSchema = z.object({
  since: z.number(),
  threads: z.array(z.object({ sessionId: z.string(), count: z.number().int().min(0) }))
})
export type AwayDecided = z.infer<typeof AwayDecidedSchema>




/** note_decision (apptools.ts, the codex bridge's copy in scripts/app-mcp-bridge.mjs): one decision the thread made without the person. */
export const NOTE_DECISION_TOOL_NAME = 'note_decision'
export const NOTE_DECISION_DESCRIPTION =
  "Record one decision you made without asking the person, while they are away from the computer: what you chose and why, in one line. It shows as a quiet row in the thread and counts toward what the person reviews when they come back. One call per decision, once."
export const NOTE_DECISION_PARAMS = {
  decision: 'One line: what you chose and why.'
} as const
export const NOTE_DECISION_MAX_CHARS = 500

/** How many decisions a tally holds. */
export const decidedTotal = (decided: AwayDecided): number =>
  decided.threads.reduce((sum, t) => sum + t.count, 0)

/** Flagged computer acts Away still denies: they spend money. Everything else that would ask the person is allowed while away, in a code thread. */
export const AWAY_DENIED_KINDS = ['pay', 'subscribe'] as const

/** Tool cards Away refuses in every thread: each changes which servers a thread can reach, or what they may do, which only the owner decides. */
export const AWAY_WORK_DENIED_TOOLS = ['addon_add', 'addon_remove', 'addon_edit', 'addon_sign_in', 'addon_key'] as const

/** What Away does with something that would ask the person: allow it, deny it, or hold it for the owner's press. */
export type AwayVerdict = 'allow' | 'deny' | 'hold'

/**
 * What is being asked while the person is away.
 *  - `computer`: a computer call's card. `kind` is the model's own flag
 *    (`args.confirm?.kind`), never a card's input. `outward`: the host's own
 *    reading of the screen says the act sends, posts, pays or the like
 *    (src/shared/computer/outward.ts). `password`: the host's own rule, text
 *    going into a password field.
 *  - `tool`: any other card, by the tool that raised it (`addon_add`, bare
 *    or as `mcp__app__addon_add`; `Bash`; an add-on's tool).
 */
export type AwayAsk =
  | { what: 'computer'; kind?: string | null; outward?: boolean; password?: boolean }
  | { what: 'tool'; tool: string }

const bare = (tool: string): string => tool.replace(/^mcp__app__/, '')

/**
 * Away's answer, by whether the thread that asks carries a job: `work` for a
 * Work thread and for a job's thread in a repo (`fencedSession`, never the
 * row's scope alone), `code` for one with no job.
 *
 * Every thread needs a person to manage servers. Code also refuses
 * computer acts the model flagged `pay` or `subscribe`.
 *
 * A thread that carries a job decides and carries on, and nothing it does leaves: a
 * computer act the host reads as outward, or the model flagged (an upload
 * aside, which sends nothing as him), is held for the owner's press; text into a password field is denied; adding
 * or removing an add-on is denied; every other card (a file edit, a shell
 * command, an add-on's tool, which the hold's catch judges for itself) is
 * allowed. Away never releases a held act and never makes a grant: neither
 * is a card, so neither is asked here.
 */
export function awayVerdict(ask: AwayAsk, scope: 'code' | 'work' | null | undefined): AwayVerdict {
  if (ask.what === 'tool') return (AWAY_WORK_DENIED_TOOLS as readonly string[]).includes(bare(ask.tool)) ? 'deny' : 'allow'
  if (scope !== 'work') return (AWAY_DENIED_KINDS as readonly string[]).includes(ask.kind ?? '') ? 'deny' : 'allow'
  if (ask.outward || kindAsks(ask.kind)) return 'hold'
  if (ask.password) return 'deny'
  return 'allow'
}

/**
 * Who answers an approval in his place: Full access (`auto`) for what Away
 * would allow (`verdict`), away or not, with no row, since that thread's
 * tools run unasked anyway; else Away, while the thread's kind is away, and
 * its row says what it decided; else Full access, which leaves the rest to
 * him; else nobody, and the card asks him. Questions are not approvals: they
 * pass no verdict, and only Away answers those.
 */
export type AskDecider = 'away' | 'full' | null

export const askDeciderOf = (away: boolean, permission: string | null | undefined, verdict?: AwayVerdict): AskDecider => {
  const full = permission === 'auto'
  if (full && verdict === 'allow') return 'full'
  return away ? 'away' : full ? 'full' : null
}

/**
 * What becomes of an approval, from Away's verdict (`awayVerdict`) and who
 * decides. Full access allows exactly what Away allows; what Away denies
 * or holds still asks him under Full access, since he is there to answer.
 */
export function decideAsk(decider: AskDecider, verdict: AwayVerdict): 'allow' | 'deny' | 'ask' {
  if (decider === null) return 'ask'
  if (verdict === 'allow') return 'allow'
  return decider === 'away' ? 'deny' : 'ask'
}
