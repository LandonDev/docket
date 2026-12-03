import { z } from 'zod'
import type { HeldRef } from './work/acts'
import type { Principal } from './work/ids'
import { MSFORM_CHECKS, MS_QUESTION_TYPES, type MsAnyQuestion, type MsChange, type MsFormCheck, type MsFormSettings } from './work/msforms'
import { request, type CapsOf, type RelayOf } from './work/wire'

/**
 * The Microsoft Forms pillar's wire (docs/agents/work-msforms.md): a real
 * Microsoft form made, opened, collected and read from Work. Its methods are
 * `work.msforms.<verb>` and its push `work.msforms`. The form, its sign-in
 * and its answers workbook stay Microsoft's; the host keeps one row a form
 * (no answer, name or address in it) and drives the page only through its
 * carrier on the box browser.
 */

// ── a form ───────────────────────────────────────────────────────────

const formId = z.string().regex(/^[A-Za-z0-9_.-]{20,200}$/)
const workspaceId = z.string().min(1).max(100)

export const MsQuestionSchema = z.object({
  ref: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/).optional(),
  title: z.string().trim().min(1).max(500),
  type: z.enum(MS_QUESTION_TYPES),
  long: z.boolean().optional(),
  multiple: z.boolean().optional(),
  dropdown: z.boolean().optional(),
  options: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
  required: z.boolean().default(false),
  scale: z.union([z.literal(5), z.literal(10)]).optional()
})

export const MsChangeSchema: z.ZodType<MsChange> = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add'), question: MsQuestionSchema, after: z.number().int().min(-1).max(200).nullable().optional() }),
  z.object({ op: z.literal('change'), at: z.number().int().min(0).max(200), question: MsQuestionSchema }),
  z.object({ op: z.literal('remove'), at: z.number().int().min(0).max(200), withQuestions: z.boolean().optional() }),
  z.object({ op: z.literal('move'), at: z.number().int().min(0).max(200), to: z.number().int().min(0).max(200) }),
  z.object({ op: z.literal('branch'), at: z.number().int().min(0).max(200), option: z.string().max(200).optional(), to: z.union([z.number().int().min(0).max(200), z.literal('next'), z.literal('end')]) })
]) as z.ZodType<MsChange>

/** The Teams or OneDrive library folder a form was made in, as Files names it. */
export interface MsFormFolder {
  libraryId: string
  /** the folder's path inside the library, `/`-joined, '' for its top */
  path: string
  /** the SharePoint site the library is in: `https://<tenant>.sharepoint.com/sites/<site>` or a personal site */
  siteUrl: string
  /** the folder's name for his eyes: the library then the folder */
  label?: string
}
export const MsFormFolderSchema = z.object({ libraryId: z.string().min(1).max(200), path: z.string().max(1000) })

/** The workbook Forms keeps the answers in, once "Open results in Excel" made it. */
export interface MsFormWorkbook {
  libraryId: string
  path: string
  siteUrl: string
  uniqueId: string
  parentId: string
  name: string
}

export type MsFormState = 'draft' | 'collecting' | 'closed'
export type MsFormMode = 'suggests' | 'writes'

/** An agent's change waiting for his Accept, in words. */
export interface MsSuggestion {
  id: string
  change: MsChange
  words: string
  reason?: string
  /** Agent writes was on and held it anyway: why, in his words */
  held?: string
  by: Principal
  at: number
}

/** A form as the canvas, the Forms view and the tools see it. */
export interface MsFormView {
  workspaceId: string
  formId: string
  tenant: string
  title: string
  folder: MsFormFolder
  workbook: MsFormWorkbook | null
  state: MsFormState
  mode: MsFormMode
  settings: MsFormSettings
  questions: MsAnyQuestion[]
  rev: number
  /** the last page read */
  readAt: number | null
  /** the last full read of the workbook */
  answersReadAt: number | null
  count: number
  lastAnswerAt: number | null
  check: MsFormCheck
  suggestions: MsSuggestion[]
  /** a held collect, audience or reopen and the rev it was held at */
  held: { ref: HeldRef; rev: number } | null
  /** the link people answer at, once collecting */
  link: string | null
  madeBy: Principal
  signedInAs: string | null
  updatedAt: number
  /** answers came in he has not looked at since */
  unseen: number
  /** what the carrier last could not finish, in words, until the next pass that did */
  stopped: string | null
  /** when it last stopped taking answers */
  closedAt: number | null
}

/** One row of the Forms view: ours and Microsoft's alike. */
export interface FormListRow {
  kind: 'ms' | 'ours'
  /** `ms`: the form id; `ours`: the canvas item id */
  id: string
  title: string
  state: string
  /** answers read so far; null where the host keeps no count (our forms' answers live in their sheet) */
  count: number | null
  lastAnswerAt: number | null
  updatedAt: number
  /** ours: the pane the form lives in (a thread's, or the Files place's) */
  sessionId?: string
  /** ms: an agent's changes waiting for his Accept */
  waiting?: number
}

/** The answers as the Responses half draws them (our forms' `FormResponses` shape), newest first. */
export interface MsFormResponses {
  rev: number
  columns: { id: string; label: string }[]
  rows: string[][]
  count: number
  cut: boolean
  /** when the rows were read from the workbook; null: never */
  at: number | null
  /** the last read could not finish: these are older rows */
  stale: boolean
  /** no workbook yet: answers have not reached one */
  none: boolean
}

// ── methods ──────────────────────────────────────────────────────────

const both = { workspaceId, formId }

const MoveFolder = z.union([MsFormFolderSchema, z.object({ at: z.literal('file'), host: z.string().max(200), path: z.string().min(1).max(2000) })])
/** What his confirm says before a move (`work.msforms.movePlan`). */
export interface MsMovePlan {
  from: string
  to: string
  audience: 'same' | 'differs'
  /** the line his confirm adds when other people open the new folder; null when the same people do */
  words: string | null
}

export const MsformsRequestSchemas = [
  /** The job's Microsoft forms, newest first. */
  request('work.msforms.list', z.object({ workspaceId })),
  request('work.msforms.get', z.object(both)),
  /** What the window asks a Forms ticket with: the tenant and id, never an address. */
  request('work.msforms.page', z.object(both)),
  /** His New → Microsoft form in a Teams folder, or his Make this a Microsoft form with its questions: the carrier makes it at once. */
  request(
    'work.msforms.make',
    z.object({
      workspaceId,
      folder: z.union([MsFormFolderSchema, z.object({ at: z.literal('file'), host: z.string().max(200), path: z.string().min(1).max(2000) })]),
      title: z.string().trim().min(1).max(90),
      description: z.string().max(1000).optional(),
      questions: z.array(MsQuestionSchema).max(100).optional(),
      /** his press: the same key asked again answers the make it started, never a second form */
      op: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional()
    })
  ),
  /** Holds Collect responses (`msform.publish`); the press is `work.outbox.send` on the answer's `ref`. */
  request('work.msforms.publish', z.object(both)),
  /** His close (open: false) or reopen. Not held: his own form. */
  request('work.msforms.close', z.object({ ...both, open: z.boolean() })),
  /** His Remove from List: the row and its history go from Work; nothing changes in Forms. */
  request('work.msforms.forget', z.object(both)),
  request('work.msforms.mode', z.object({ ...both, mode: z.enum(['suggests', 'writes']) })),
  request('work.msforms.check', z.object({ ...both, every: z.enum(MSFORM_CHECKS) })),
  /** Accept or reject waiting changes by id. */
  request('work.msforms.review', z.object({ ...both, accept: z.array(z.string().max(100)).max(200), reject: z.array(z.string().max(100)).max(200) })),
  /** The answers as last read, read again first when older than two minutes. */
  request('work.msforms.responses', z.object(both)),
  /** Read the form and its answers now (Refresh); presses Open results in Excel the first time. */
  request('work.msforms.refresh', z.object(both)),
  /** His Responses half was shown: what was new is seen. */
  request('work.msforms.seen', z.object(both)),
  /** → `{ref, name}`: the answers workbook as Files names it, its mode remembered as Live; his press, to open it Live in Excel. */
  request('work.msforms.workbook', z.object(both)),
  /** The changes of the question list kept per rev. */
  request('work.msforms.history', z.object(both)),
  /** The forms each address answered, from what was read (People's Answered). */
  request('work.msforms.byPerson', z.object({ workspaceId, emails: z.array(z.string().max(320)).min(1).max(50) })),
  /** → `MsMovePlan`: what his confirm says before a move, both folders and whether the same people open them; nothing moves. */
  request('work.msforms.movePlan', z.object({ ...both, folder: MoveFolder })),
  /**
   * His Move to…: the form, by its results workbook, to another folder of its own library (forms.ts `moveForm`).
   * `audience` is what his confirm said (`movePlan`); absent, a move to a folder other people open is refused.
   */
  request('work.msforms.move', z.object({ ...both, folder: MoveFolder, audience: z.enum(['same', 'differs']).optional() })),
  /** A meeting's follow-up survey: starts a Work thread about the event. */
  request('work.msforms.survey', z.object({ workspaceId, event: z.string().min(1).max(200) }))
] as const

export type MsformsPush = { push: 'work.msforms'; workspaceId: string; formId: string; view: MsFormView | null }
/** Where a make stands in Forms, for the window that pressed it: the folder's page opening, the form made, Settings, the title, the questions. */
export const MS_MAKE_STAGES = ['opening', 'making', 'setting', 'naming', 'asking'] as const
export type MsMakeStage = (typeof MS_MAKE_STAGES)[number]
export type MsformsMakingPush = { push: 'work.msforms.making'; workspaceId: string; op: string; stage: MsMakeStage }
/** Where a write of changes stands in Forms, for every window showing the form: the page, Accept responses read (an agent's write), change `at` of `of`, the read back; null once it ended. */
export type MsApplyStage = { stage: 'opening' } | { stage: 'checking' } | { stage: 'changing'; at: number; of: number } | { stage: 'reading' }
export type MsformsApplyingPush = { push: 'work.msforms.applying'; workspaceId: string; formId: string; stage: MsApplyStage | null }
/** Where a move stands, for every window showing the form: the site page opening, SharePoint's move, the read back; null once it ended. */
export const MS_MOVE_STAGES = ['opening', 'moving', 'checking'] as const
export type MsMoveStage = (typeof MS_MOVE_STAGES)[number]
export type MsformsMovingPush = { push: 'work.msforms.moving'; workspaceId: string; formId: string; stage: MsMoveStage | null }

/** The owner's methods: a thread's own call is refused, it goes through the tools where the hold applies. */
export const MSFORMS_OWNER_ONLY: ReadonlySet<string> = new Set([
  'work.msforms.make',
  'work.msforms.publish',
  'work.msforms.close',
  'work.msforms.forget',
  'work.msforms.mode',
  'work.msforms.check',
  'work.msforms.review',
  'work.msforms.refresh',
  'work.msforms.seen',
  'work.msforms.survey',
  'work.msforms.workbook',
  'work.msforms.move',
  'work.msforms.movePlan'
])

export const MSFORMS_CAPS = {
  'work.msforms.list': 'read',
  'work.msforms.get': 'read',
  'work.msforms.page': 'read',
  'work.msforms.make': 'operate',
  'work.msforms.publish': 'approve',
  'work.msforms.close': 'operate',
  'work.msforms.forget': 'operate',
  'work.msforms.mode': 'operate',
  'work.msforms.check': 'operate',
  'work.msforms.review': 'approve',
  'work.msforms.responses': 'read',
  'work.msforms.refresh': 'operate',
  'work.msforms.seen': 'operate',
  'work.msforms.history': 'read',
  'work.msforms.workbook': 'operate',
  'work.msforms.byPerson': 'read',
  'work.msforms.survey': 'operate',
  'work.msforms.move': 'operate',
  'work.msforms.movePlan': 'operate'
} satisfies CapsOf<typeof MsformsRequestSchemas>
export const MSFORMS_RELAY = {} satisfies RelayOf<typeof MsformsRequestSchemas>

export interface MsFormHistoryRow {
  rev: number
  at: number
  by: Principal | 'page'
  words: string[]
}

// ── the two held kinds ───────────────────────────────────────────────

const SettingsSchema = z.object({
  accepting: z.boolean(),
  orgOnly: z.boolean(),
  recordName: z.boolean(),
  onePerPerson: z.boolean(),
  startDate: z.string().max(40).optional(),
  endDate: z.string().max(40).optional()
})

/** `msform.publish`: collect responses, change who can answer, or reopen, exactly as held. */
export const MsFormPublishSchema = z.object({
  workspaceId,
  formId,
  rev: z.number().int().min(0),
  title: z.string().max(200),
  act: z.enum(['collect', 'audience', 'reopen']),
  settings: SettingsSchema,
  /** the form in words as people will see it */
  content: z.string().max(60_000),
  /** a digest of the form as it stood when held (title, description, questions, its settings then): the press reads the page again and is stale on any difference */
  basis: z.string().regex(/^[0-9a-f]{64}$/)
})
export type MsFormPublish = z.infer<typeof MsFormPublishSchema>

/** `msform.make`: an agent's new form, in a Team or his OneDrive; `collect` also collects at the same press. */
export const MsFormMakeSchema = z.object({
  workspaceId,
  /** the asking thread, for the results row */
  sessionId: z.string().max(100).nullable(),
  folder: MsFormFolderSchema.extend({ siteUrl: z.string().max(1000), label: z.string().max(500).optional() }),
  title: z.string().trim().min(1).max(90),
  description: z.string().max(1000).default(''),
  questions: z.array(MsQuestionSchema).max(100),
  settings: SettingsSchema,
  collect: z.boolean().default(false),
  content: z.string().max(60_000)
})
export type MsFormMake = z.infer<typeof MsFormMakeSchema>

const MovedFolderSchema = MsFormFolderSchema.extend({ siteUrl: z.string().max(1000), label: z.string().max(500).optional() })

/** `msform.move`: a thread's move of a form to another folder of its own library; his press runs it. */
export const MsFormMoveSchema = z.object({
  workspaceId,
  formId,
  title: z.string().max(200),
  /** the folder the form was in when held: the press is stale once it moved since */
  from: MovedFolderSchema,
  to: MovedFolderSchema,
  /** whether the same people open both folders, as the card said: his press runs only while that holds */
  audience: z.enum(['same', 'differs']).default('same'),
  /** the card: the form, both folders and who can open each */
  content: z.string().max(4000)
})
export type MsFormMove = z.infer<typeof MsFormMoveSchema>
