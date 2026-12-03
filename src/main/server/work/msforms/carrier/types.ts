import { createHash } from 'node:crypto'
import type { MsApplyStage, MsMakeStage } from '@shared/contract-work-msforms'
import type { MsAnyQuestion, MsChange, MsFormSettings, MsQuestion } from '@shared/work/msforms'

/**
 * The carrier's terms (docs/agents/work-msforms.md "The carrier"): the only
 * hands on Microsoft Forms. Each operation is a fixed program on the box
 * browser, and each runs only with an authorization bound to the host, the
 * workspace, the form (or the folder for `make`), the operation, its payload
 * and the form's `rev`. Nothing a model writes reaches a click.
 */

export const CARRIER_OPS = ['make', 'read', 'write', 'settings', 'collect', 'audience', 'close', 'count', 'pull', 'move', 'scope'] as const
export type CarrierOp = (typeof CARRIER_OPS)[number]

/** Who granted the run: his press through the owner RPC, a claimed held act's execute, the pillar under "Agent writes" on a draft, or the poller. */
export type CarrierBy = 'owner' | 'act' | 'pillar' | 'poller'

/**
 * Which operations each grantor may authorize. The pillar writes only a draft's questions and settings, sets a closing
 * end date, and closes (never reopens); the poller only reads. `read` changes nothing: a read-only grant of its own.
 * A move of the form's workbook is his press or a claimed `msform.move` alone, never the pillar's or the poller's.
 * `scope` reads who opens two folders and changes nothing: a thread's hold of a move asks it too.
 */
export const OPS_BY: Record<CarrierBy, readonly CarrierOp[]> = {
  owner: ['make', 'read', 'write', 'settings', 'collect', 'audience', 'close', 'count', 'pull', 'move', 'scope'],
  act: ['make', 'read', 'write', 'settings', 'collect', 'audience', 'close', 'move', 'scope'],
  pillar: ['read', 'write', 'settings', 'close', 'scope'],
  poller: ['read', 'count', 'pull']
}

export type CarrierTarget = { formId: string } | { folder: { libraryId: string; path: string } }

export interface CarrierAuth {
  host: string
  workspaceId: string
  target: CarrierTarget
  op: CarrierOp
  /** sha256 of the payload as the grantor saw it */
  digest: string
  rev: number
  by: CarrierBy
}

/** A stable JSON of a value: keys in order, so the same payload always digests the same. */
export function stable(value: unknown): string {
  if (value === undefined) return 'null'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`
}

export const digestOf = (payload: unknown): string => createHash('sha256').update(stable(payload)).digest('hex')

export class CarrierRefused extends Error {}

/**
 * The payload each operation's grant binds, made by the grantor and again by the carrier from the call it runs: what
 * runs is what was granted. A read binds its form alone; a pull its form, the folder the workbook must be in and the
 * workbook's own id and name; collect and audience the settings they set.
 */
export const readPayload = (formId: string): { formId: string } => ({ formId })
export const pullPayload = (formId: string, ask: Pick<PullAsk, 'siteUrl' | 'folderServerPath' | 'uniqueId' | 'name' | 'movingFrom'>) => ({ formId, siteUrl: ask.siteUrl, folder: ask.folderServerPath, uniqueId: ask.uniqueId, name: ask.name, movingFrom: ask.movingFrom ?? null })
/** A move binds the form, the folder the workbook is in, the folder it goes to and the workbook's own id. */
export const movePayload = (formId: string, ask: Pick<MoveAsk, 'from' | 'to' | 'uniqueId' | 'audience'>) => ({ formId, from: ask.from, to: ask.to, uniqueId: ask.uniqueId, audience: ask.audience ?? null })
export const scopePayload = (formId: string, ask: Pick<ScopeAsk, 'from' | 'to'>) => ({ formId, from: ask.from, to: ask.to })
export const settingsPayload = (settings: MsFormSettings): { settings: MsFormSettings } => ({ settings })
export const makePayload = (ask: Pick<MakeAsk, 'title' | 'description' | 'questions' | 'settings' | 'folder' | 'folderUrl'>) => ({
  title: ask.title,
  description: ask.description,
  questions: ask.questions,
  settings: ask.settings,
  folder: { libraryId: ask.folder.libraryId, path: ask.folder.path },
  folderUrl: ask.folderUrl
})

/** Makes an authorization; refuses an operation its grantor may not grant. */
export function authorize(o: Omit<CarrierAuth, 'digest'> & { payload: unknown }): CarrierAuth {
  if (!OPS_BY[o.by].includes(o.op)) throw new CarrierRefused(`The carrier does not run ${o.op} for ${o.by}.`)
  const { payload, ...rest } = o
  return { ...rest, digest: digestOf(payload) }
}

const sameTarget = (a: CarrierTarget, b: CarrierTarget): boolean =>
  'formId' in a ? 'formId' in b && a.formId === b.formId : 'folder' in b && a.folder.libraryId === b.folder.libraryId && a.folder.path === b.folder.path

/**
 * The check every operation makes before its first step: the authorization
 * names this host, this workspace, this form or folder, this operation, this
 * exact payload and this rev, from a grantor allowed it.
 */
export function checkAuth(auth: CarrierAuth | null | undefined, want: { host: string; workspaceId: string; target: CarrierTarget; op: CarrierOp; payload: unknown; rev: number }): void {
  const no = (why: string): never => {
    throw new CarrierRefused(`The carrier refused: ${why}. Nothing was done in Forms.`)
  }
  if (!auth) return no('no one authorized this')
  if (!OPS_BY[auth.by]?.includes(auth.op)) no(`${auth.by} may not authorize ${auth.op}`)
  if (auth.op !== want.op) no(`it was authorized to ${auth.op}, not ${want.op}`)
  if (auth.host !== want.host) no('it was authorized on another computer')
  if (auth.workspaceId !== want.workspaceId) no('it was authorized for another job')
  if (!sameTarget(auth.target, want.target)) no('it was authorized for another form')
  if (auth.rev !== want.rev) no('the form changed since it was authorized')
  if (auth.digest !== digestOf(want.payload)) no('what it was asked to do is not what was authorized')
}

/** A fresh read of a form's page, from its accessibility tree (read.ts `formOf`). */
export interface FormRead {
  formId: string
  title: string
  description: string
  questions: MsAnyQuestion[]
  settings: MsFormSettings
  /** the Responses view's count, when that view was read */
  count: number | null
  /** the account the page says is signed in */
  signedInAs: string | null
  /** the response link, when the Collect responses dialog was read */
  link: string | null
}

/** An operation that stopped part way: what it had done, in a sentence, and the page as it stood. */
export class CarrierStop extends Error {
  /** how many of a write's changes were made before it stopped; null where the operation is no write */
  done: number | null = null
  /** the page step that did not take, for the host's log alone: never his words */
  detail: string | null = null
  /** the page had no control the step needed (no such button, or one Forms shows disabled): trying again cannot help */
  missing = false
  constructor(
    message: string,
    readonly read: FormRead | null,
    readonly formId: string | null = read?.formId ?? null
  ) {
    super(message)
  }
}


/** Where a write stands (contract-work-msforms.ts `MsApplyStage`): what his window's state line says while it runs. */
export type ApplyStage = MsApplyStage

/**
 * Forms said the form no longer exists ("This form doesn't exist"): it was deleted in Forms. Only this page is gone;
 * a sign-in, a timeout or a page that did not load is never taken for it (P5).
 */
export class CarrierGone extends Error {
  constructor(readonly formId: string) {
    super('That form is gone from Forms.')
  }
}

/** The page asked for Microsoft's sign-in: Connections reads "Needs you" until a pass gets through. */
export class CarrierSignIn extends Error {
  constructor() {
    super('Microsoft asked for a sign-in in the box browser. Sign in there, then try again.')
  }
}

/** The box browser is his for now, or another carrier run holds it. */
export class CarrierBusy extends Error {}

export interface MakeAsk {
  /** the job the form is made for: the authorization must name it */
  workspaceId: string
  /** the folder, by its library and its path there: the authorization's target */
  folder: { libraryId: string; path: string }
  /** the folder's SharePoint page (the library's web address and the folder); the carrier makes its own and opens only that */
  folderUrl: string
  title: string
  description: string
  questions: MsQuestion[]
  settings: MsFormSettings
  /** told as each stage starts, for the window that pressed it */
  stage?(stage: MsMakeStage): void
}

/** Where the workbook is, as the place check passes it. */
export interface PulledWorkbook {
  uniqueId: string
  parentId: string
  /** the server-relative path SharePoint answers for the file */
  serverPath: string
  name: string
}

export interface PullAsk {
  siteUrl: string
  /** the folder's server-relative path, which the workbook's parent must be */
  folderServerPath: string
  /** known once the first pull stored it */
  uniqueId: string | null
  /** the workbook's name in the folder, for the first pull: the form's title then */
  name: string
  /** what the last read saw, so a count unchanged with rows cached stops early */
  lastModified: string | null
  /**
   * A move he (or a claimed `msform.move`) made before the workbook existed: the folder the form was in, server-relative.
   * Forms makes the first workbook there, where the form was made; the pull takes it there and moves it to
   * `folderServerPath` in the same visit (move.ts).
   */
  movingFrom?: string | null
}

/** A move of the workbook: the form's site, the workbook's id, and both folders, server-relative, in one library. */
export interface MoveAsk {
  siteUrl: string
  uniqueId: string
  from: string
  to: string
  /**
   * Whether the same people open both folders, as he (or the held card) was told: checked again in the move's own
   * visit, and a move whose folders now say otherwise, or cannot be told apart, does not run. Absent only on the
   * pull's move of a first workbook, whose audience his earlier move was checked on.
   */
  audience?: 'same' | 'differs'
}

/** Who opens the folder a form is in and the one it would go to, read from the site page: nothing moves. */
export interface ScopeAsk {
  siteUrl: string
  from: string
  to: string
}

/** Where a move stands, for his window's line (`work.msforms.moving`): the site page opening, the move, the read back. */
export type MoveStage = 'opening' | 'moving' | 'checking'

/** The operations, each with its authorization. A carrier for a test fakes these; carrier/ops.ts runs them on the box browser. */
export interface MsCarrier {
  make(auth: CarrierAuth, ask: MakeAsk): Promise<{ read: FormRead }>
  read(auth: CarrierAuth, formId: string): Promise<FormRead>
  /** `stage` hears where the write stands, for his window's state line (`work.msforms.applying`) */
  write(auth: CarrierAuth, formId: string, changes: readonly MsChange[], before: readonly MsAnyQuestion[], stage?: (s: ApplyStage) => void): Promise<{ read: FormRead }>
  /** Opens the form's builder and keeps it for the next operation on it, under a read grant: nothing is pressed. */
  warm(auth: CarrierAuth, formId: string): Promise<void>
  settings(auth: CarrierAuth, formId: string, patch: Partial<MsFormSettings>): Promise<{ read: FormRead }>
  collect(auth: CarrierAuth, formId: string, settings: MsFormSettings): Promise<{ read: FormRead; link: string }>
  audience(auth: CarrierAuth, formId: string, settings: MsFormSettings): Promise<{ read: FormRead }>
  close(auth: CarrierAuth, formId: string, open: boolean): Promise<{ read: FormRead }>
  count(auth: CarrierAuth, formId: string): Promise<{ count: number; read: FormRead }>
  /** presses Open results in Excel (and its first-use Continue), then reads the workbook's bytes from the site page */
  pull(auth: CarrierAuth, formId: string, ask: PullAsk): Promise<{ workbook: PulledWorkbook; bytes: Uint8Array; modified: string } | { unchanged: true }>
  /** moves the results workbook to another folder of the same library, by SharePoint's own move from the site page */
  move(auth: CarrierAuth, formId: string, ask: MoveAsk, stage?: (s: MoveStage) => void): Promise<{ workbook: PulledWorkbook }>
  /** whether the same people open both folders, from the site page; a stop when it cannot be told */
  scope(auth: CarrierAuth, formId: string, ask: ScopeAsk): Promise<{ audience: 'same' | 'differs' }>
}

let carrier: MsCarrier | null = null
/** Set once at boot on a host with the box browser (carrier/wire.ts); null takes it back. */
export function configureMsCarrier(next: MsCarrier | null): void {
  carrier = next
}
export const msCarrier = (): MsCarrier | null => carrier

export const NO_CARRIER = 'Microsoft forms are made and read from the box browser, and this computer has none.'
