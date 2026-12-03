import { randomBytes } from 'node:crypto'
import type { FormListRow, MsFormHistoryRow, MsFormMake, MsFormMove, MsFormPublish, MsApplyStage, MsFormView, MsMakeStage, MsMoveStage, MsSuggestion } from '@shared/contract-work-msforms'
import type { HeldItem } from '@shared/work/acts'
import { errorText, type Principal } from '@shared/work/ids'
import { applyChange, changeWords, diffQuestions, isOther, questionWords, respondOf, settingsWords, type MsAnyQuestion, type MsChange, type MsFormCheck, type MsFormSettings } from '@shared/work/msforms'
import type { TeamsLibrary } from '@shared/contract-work-office'
import type { Caller, WorkCtx } from '../modules'
import { sharedOf } from '../files/policy'
import { authorize, CarrierGone, CarrierRefused, digestOf, CarrierStop, makePayload, movePayload, msCarrier, NO_CARRIER, scopePayload, type CarrierBy, type CarrierOp, type FormRead, type MsCarrier } from './carrier/types'
import { AUDIENCE_CHANGED, audienceDiffers, OTHER_LIBRARY, type MoveAudience } from './carrier/move'
import { folderOf, folderPageOf, folderServerPath, libraryAt, siteOf } from './place'
import { formReach, formsReached, jobOf, librariesFor, MsformsError, type Reached } from './reach'
import { MsformsStore, type MsFormRow } from './store'
import { tellKey } from './tell'

/**
 * The Microsoft Forms pillar's logic (docs/agents/work-msforms.md): a form's
 * row and view, his own presses (make, close, reopen, the mode, the check
 * schedule, accepting a change), the hold of Collect responses, and every
 * carrier run, each under an authorization bound to exactly what it does.
 */

export type MsCtx = Pick<WorkCtx, 'db' | 'host' | 'scopeOf' | 'settings' | 'reaches' | 'push' | 'log' | 'held'>

export function carrierOrRefuse(): MsCarrier {
  const c = msCarrier()
  if (!c) throw new MsformsError(NO_CARRIER)
  return c
}

/** Whether this host makes Microsoft forms: it has the box browser's carrier and a SharePoint library. */
export function offeredHere(ctx: Pick<WorkCtx, 'db' | 'host' | 'scopeOf' | 'settings'>, by: Caller): boolean {
  return msCarrier() !== null && librariesFor(ctx as MsCtx, by).some((l) => folderOf(l, '') !== null)
}

export function viewOf(row: MsFormRow): MsFormView {
  return {
    workspaceId: row.workspaceId,
    formId: row.formId,
    tenant: row.tenant,
    title: row.title,
    folder: row.folder,
    workbook: row.workbook,
    state: row.state,
    mode: row.mode,
    settings: row.settings,
    questions: row.questions,
    rev: row.rev,
    readAt: row.readAt,
    answersReadAt: row.answersReadAt,
    count: row.count,
    lastAnswerAt: row.lastAnswerAt,
    check: row.check,
    // Why each waits, true as it is drawn, never the words stored when it was held: under Agent writes nothing new
    // waits, so a change that does was held before the form took changes at once; it waits for his Accept all.
    suggestions: row.suggestions.map(({ held: _was, ...s }) => (row.mode === 'writes' ? { ...s, held: HELD_BEFORE_WRITES } : s)),
    held: row.held,
    link: row.state === 'draft' ? null : respondOf(row.formId),
    madeBy: row.madeBy,
    signedInAs: row.signedInAs,
    updatedAt: row.updatedAt,
    unseen: Math.max(0, row.count - row.seenCount),
    // A draft whose last read says it takes answers says so whatever stopped last: an answers read clears its own stops, never this.
    stopped: row.stopped ?? (row.state === 'draft' && row.settings.accepting ? MAY_TAKE_ANSWERS : null),
    closedAt: row.closedAt
  }
}

/** Says the form to his windows. A push carries no answer: the view holds counts alone. */
export function announce(ctx: Pick<WorkCtx, 'push'>, row: MsFormRow): MsFormView {
  const view = viewOf(row)
  ctx.push({ push: 'work.msforms', workspaceId: row.workspaceId, formId: row.formId, view })
  return view
}

export function listRows(rows: readonly MsFormRow[]): FormListRow[] {
  return rows.map((r) => ({ kind: 'ms', id: r.formId, title: r.title, state: r.state, count: r.count, lastAnswerAt: r.lastAnswerAt, updatedAt: r.updatedAt }))
}

/** One carrier authorization for a reached form, from its grantor. */
export function authFor(ctx: Pick<WorkCtx, 'host'>, at: { workspaceId: string; formId: string; rev: number }, op: CarrierOp, by: CarrierBy, payload: unknown) {
  return authorize({ host: ctx.host, workspaceId: at.workspaceId, target: { formId: at.formId }, op, rev: at.rev, by, payload })
}

/** What a fresh read changes on the row: the page is the truth for title, questions and settings. */
export function readPatch(read: FormRead): Partial<MsFormRow> {
  return {
    title: read.title || 'Untitled form',
    description: read.description,
    questions: read.questions,
    settings: read.settings,
    readAt: Date.now(),
    ...(read.signedInAs ? { signedInAs: read.signedInAs } : {}),
    ...(read.count !== null ? { count: read.count } : {})
  }
}

/** Writes a read to the row; a change made in the page (not ours) is kept as a version by the page. */
export function storeRead(ctx: MsCtx, row: MsFormRow, read: FormRead, o: { by?: Principal | 'page'; bump?: boolean; state?: MsFormRow['state']; stopped?: string | null } = {}): MsFormRow {
  const state = o.state ?? (row.state === 'draft' ? 'draft' : read.settings.accepting ? 'collecting' : 'closed')
  const closedAt = state === 'closed' ? (row.state === 'closed' ? row.closedAt : Date.now()) : null
  return new MsformsStore(ctx.db).update(row.workspaceId, row.formId, { ...readPatch(read), state, closedAt, stopped: o.stopped ?? null }, { by: o.by ?? 'page', bump: o.bump })
}

/** What he reads when a carrier read met a form deleted in Forms: its row has left the list. */
export const GONE_FROM_FORMS = 'That form is gone from Forms, so it left the list.'

/** The row and its history go, its tell is done and every window drops it: his Remove from List, and a form gone from Forms. */
export function dropRow(ctx: MsCtx & { tell?: Pick<WorkCtx['tell'], 'done'> }, row: Pick<MsFormRow, 'workspaceId' | 'formId'>): void {
  new MsformsStore(ctx.db).remove(row.workspaceId, row.formId)
  ctx.tell?.done(tellKey(row.formId))
  ctx.push({ push: 'work.msforms', workspaceId: row.workspaceId, formId: row.formId, view: null })
}

/**
 * A carrier error that says the form was deleted in Forms drops its row and is said in one plain line; any other error
 * (a sign-in, a timeout, a page that did not load) is answered as it was, and the row stays.
 */
export function goneOrThrow(ctx: MsCtx & { tell?: Pick<WorkCtx['tell'], 'done'> }, row: Pick<MsFormRow, 'workspaceId' | 'formId'>, err: unknown): void {
  if (!(err instanceof CarrierGone) || err.formId !== row.formId) return
  dropRow(ctx, row)
  ctx.log('msforms: a form was gone from Forms; its row left the list')
  throw new MsformsError(GONE_FROM_FORMS)
}

/** A carrier stop said on the row, with the page as it then stood when the stop read it. */
function stopped(ctx: MsCtx, row: MsFormRow, err: CarrierStop, by: Principal): MsFormRow {
  return err.read ? storeRead(ctx, row, err.read, { by, bump: true, stopped: err.message }) : new MsformsStore(ctx.db).update(row.workspaceId, row.formId, { stopped: err.message })
}

// ── reading ──────────────────────────────────────────────────────────

export function list(ctx: MsCtx, by: Caller, workspaceId: string): { forms: MsFormView[]; offered: boolean } {
  const { rows } = formsReached(ctx, by, workspaceId)
  return { forms: rows.map(viewOf), offered: offeredHere(ctx, by) }
}

export function get(ctx: MsCtx, by: Caller, ask: { workspaceId: string; formId: string }): MsFormView {
  return viewOf(formReach(ctx, by, ask).row)
}

/** What a Forms ticket is asked with: the tenant and the id; main builds the address. */
export function page(ctx: MsCtx, by: Caller, ask: { workspaceId: string; formId: string }): { tenant: string; formId: string } {
  const { row } = formReach(ctx, by, ask)
  return { tenant: row.tenant, formId: row.formId }
}

export function history(ctx: MsCtx, by: Caller, ask: { workspaceId: string; formId: string }): MsFormHistoryRow[] {
  const { row } = formReach(ctx, by, ask)
  const versions = new MsformsStore(ctx.db).versions(row.workspaceId, row.formId)
  const out: MsFormHistoryRow[] = []
  versions.forEach((v, i) => {
    const words = i === 0 ? (v.questions.length ? v.questions.map((q) => `Made with a ${questionWords(q)}`) : ['Made']) : diffQuestions(versions[i - 1].questions, v.questions)
    if (words.length) out.push({ rev: v.rev, at: v.at, by: v.by, words })
  })
  return out.reverse()
}

// ── making ───────────────────────────────────────────────────────────

/** The settings a form is made with, his tenant's rule kept unless he chose otherwise. */
const makeSettings = (s?: Partial<MsFormSettings>): MsFormSettings => ({ accepting: false, orgOnly: s?.orgOnly ?? true, recordName: s?.recordName ?? true, onePerPerson: s?.onePerPerson ?? true, ...(s?.startDate ? { startDate: s.startDate } : {}), ...(s?.endDate ? { endDate: s.endDate } : {}) })

/** The sentence when a made form may still take answers. */
/** A change waiting on a form now in Agent writes: held under the mode or rule before; nothing is written without his press. */
export const HELD_BEFORE_WRITES = 'Held before Agent writes was on. Accept all writes them.'

export const MAY_TAKE_ANSWERS = 'The form was made but may take answers until Accept responses is off. Open it and turn that off, or delete it.'

/**
 * His New → Microsoft form, or the execute of a claimed `msform.make`: the
 * carrier makes the form in the folder, turns Accept responses off first, then
 * names it and adds what was asked. The row is stored as soon as the id is
 * known, so a stop part way still leaves the form findable.
 */
type MakeAsked = { workspaceId: string; folder: { libraryId: string; path: string } | { at: 'file'; host: string; path: string }; title: string; description?: string; questions?: MsFormMake['questions']; settings?: Partial<MsFormSettings>; op?: string }

/** Makes under way or just done, by his press's key: the same press asked again (a window that gave up waiting) answers this make. */
const pressed = new Map<string, Promise<MsFormView>>()
export const PRESS_KEPT_MS = 10 * 60_000

export function make(ctx: MsCtx, by: Caller, ask: MakeAsked, grant: { by: 'owner' | 'act'; madeBy: Principal }): Promise<MsFormView> {
  if (!ask.op) return makeOnce(ctx, by, ask, grant)
  const key = `${ask.workspaceId}\n${ask.op}`
  const was = pressed.get(key)
  if (was) return was
  const op = ask.op
  const got = makeOnce(ctx, by, ask, grant, (stage) => ctx.push({ push: 'work.msforms.making', workspaceId: ask.workspaceId, op, stage }))
  pressed.set(key, got)
  setTimeout(() => pressed.delete(key), PRESS_KEPT_MS).unref?.()
  return got
}

async function makeOnce(ctx: MsCtx, by: Caller, ask: MakeAsked, grant: { by: 'owner' | 'act'; madeBy: Principal }, stage?: (s: MsMakeStage) => void): Promise<MsFormView> {
  const carrier = carrierOrRefuse()
  const workspace = jobOf(ctx, by, ask.workspaceId)
  const libraries = librariesFor(ctx, by)
  const asked = ask.folder
  const found = 'at' in asked ? (asked.host === ctx.host ? libraryAt(libraries, asked.path) : null) : ((l) => (l ? { library: l, inside: asked.path } : null))(libraries.find((l) => l.id === asked.libraryId))
  const library = found?.library
  const folder = found ? folderOf(found.library, found.inside) : null
  if (!library || !folder) throw new MsformsError('Microsoft forms are made in a Teams or OneDrive folder this computer reaches.')
  const folderUrl = folderPageOf(folder, library.web)
  if (!folderUrl) throw new MsformsError('Microsoft forms are made in a Teams or OneDrive folder this computer reaches.')
  const settings = makeSettings(ask.settings)
  const made = { workspaceId: workspace.id, folder: { libraryId: folder.libraryId, path: folder.path }, folderUrl, title: ask.title, description: ask.description ?? '', questions: ask.questions ?? [], settings }
  // the grant names the folder and the page that is opened for it: the carrier makes that page again and opens only it
  const auth = authorize({ host: ctx.host, workspaceId: workspace.id, target: { folder: made.folder }, op: 'make', rev: 0, by: grant.by, payload: makePayload(made) })
  const store = new MsformsStore(ctx.db)
  const keep = (formId: string): MsFormRow =>
    store.get(workspace.id, formId) ??
    store.create({ workspaceId: workspace.id, formId, tenant: folder.tenant, sector: workspace.sector, title: ask.title, folder: { libraryId: folder.libraryId, path: folder.path, siteUrl: folder.siteUrl, label: folder.label }, madeBy: grant.madeBy })
  try {
    const { read } = await carrier.make(auth, { ...made, ...(stage ? { stage } : {}) })
    const row = keep(read.formId)
    // A draft only once a fresh read shows Accept responses off.
    return announce(ctx, storeRead(ctx, row, read, { by: grant.madeBy, state: 'draft', stopped: read.settings.accepting ? MAY_TAKE_ANSWERS : null }))
  } catch (err) {
    if (err instanceof CarrierStop && err.formId) {
      const row = keep(err.formId)
      const after = err.read ? storeRead(ctx, row, err.read, { by: grant.madeBy, state: 'draft', stopped: err.message }) : store.update(workspace.id, err.formId, { stopped: err.message, settings: { ...row.settings, accepting: true } })
      announce(ctx, after)
      throw Object.assign(new MsformsError(err.message), { formId: err.formId })
    }
    throw err
  }
}

// ── collecting ───────────────────────────────────────────────────────

/** The form in words as people will see it: the held card's body. */
export function formWords(title: string, questions: readonly MsAnyQuestion[], settings: MsFormSettings, description = ''): string {
  const lines = [title]
  if (description.trim()) lines.push(description.trim())
  lines.push('')
  let n = 0
  for (const q of questions) lines.push(q.type === 'section' ? `— ${q.title}` : `${++n}. ${questionWords(q)}`)
  lines.push('', settingsWords(settings))
  return lines.join('\n').trim()
}

/**
 * A digest of the form as it stands: title, description, the questions (Forms' refs aside) and its settings. A held
 * publish carries the basis it was held on; the press reads the page again and is stale on any difference.
 */
export function basisOf(f: { title: string; description: string; questions: readonly MsAnyQuestion[]; settings: MsFormSettings }): string {
  const questions = f.questions.map((q) => {
    const { ref: _ref, ...rest } = q as MsAnyQuestion & { ref?: string }
    return rest
  })
  return digestOf({ title: f.title, description: f.description.trim(), questions, settings: f.settings })
}

/** Holds Collect responses (or a change of who can answer, or a reopen) for his press. Only a held item of this very act and settings, at this rev, is reused. */
export function holdPublish(ctx: MsCtx, at: Reached, act: MsFormPublish['act'], settings: MsFormSettings, sessionId: string | null): { view: MsFormView; held: HeldItem | null } {
  const { row } = at
  if (act === 'collect' && row.state === 'collecting') throw new MsformsError(`${row.title} is collecting responses already.`)
  if (act === 'reopen' && row.state !== 'closed') throw new MsformsError(`${row.title} is not closed.`)
  if (!row.questions.some((q) => q.type !== 'section')) throw new MsformsError('A form needs a question before it collects responses.')
  const intent = digestOf({ act, settings })
  if (row.held && row.held.rev === row.rev && row.held.intent === intent) return { view: viewOf(row), held: null }
  const payload: MsFormPublish = { workspaceId: row.workspaceId, formId: row.formId, rev: row.rev, title: row.title, act, settings, content: formWords(row.title, row.questions, settings, row.description), basis: basisOf(row) }
  const held = ctx.held.create({ kind: 'msform.publish', sessionId, payload })
  const store = new MsformsStore(ctx.db)
  const next = held.state === 'held' ? store.update(row.workspaceId, row.formId, { held: { ref: held.ref, rev: row.rev, intent } }) : (store.get(row.workspaceId, row.formId) ?? row)
  return { view: announce(ctx, next), held }
}

/** His close or reopen: Accept responses off, or on again. A reopen by an agent is held elsewhere; this is his press. */
export async function setOpen(ctx: MsCtx, at: Reached, open: boolean, by: CarrierBy, madeBy: Principal): Promise<MsFormView> {
  const { row } = at
  if (row.state === 'draft') throw new MsformsError(open ? 'A draft collects responses with Collect responses.' : `${row.title} is not collecting responses.`)
  const carrier = carrierOrRefuse()
  try {
    const { read } = await carrier.close(authFor(ctx, row, 'close', by, { open }), row.formId, open)
    return announce(ctx, storeRead(ctx, row, read, { by: madeBy, state: read.settings.accepting ? 'collecting' : 'closed' }))
  } catch (err) {
    goneOrThrow(ctx, row, err)
    if (err instanceof CarrierStop) {
      announce(ctx, stopped(ctx, row, err, madeBy))
      throw new MsformsError(err.message)
    }
    throw err
  }
}

// ── his other presses ────────────────────────────────────────────────

export function setMode(ctx: MsCtx, at: Reached, mode: MsFormRow['mode']): MsFormView {
  return announce(ctx, new MsformsStore(ctx.db).update(at.row.workspaceId, at.row.formId, { mode }))
}

export function setCheck(ctx: MsCtx, at: Reached, every: MsFormCheck): MsFormView {
  return announce(ctx, new MsformsStore(ctx.db).update(at.row.workspaceId, at.row.formId, { check: every }))
}

export function markSeen(ctx: MsCtx, at: Reached): MsFormView {
  return announce(ctx, new MsformsStore(ctx.db).update(at.row.workspaceId, at.row.formId, { seenCount: at.row.count }))
}

/** An agent's change waiting for his Accept, in words against the form as it stands. */
export function suggestionOf(change: MsChange, list: readonly MsAnyQuestion[], by: Principal, reason?: string): MsSuggestion {
  return { id: randomBytes(6).toString('base64url'), change, words: changeWords(change, list), ...(reason ? { reason } : {}), by, at: Date.now() }
}

/**
 * Runs changes through the carrier's `write`, then stores the page as read.
 * A stop says what was done; the row keeps the page as the stop read it.
 * Each window showing the form hears where the write stands (`work.msforms.applying`), and null once it ended.
 */
export async function writeChanges(ctx: MsCtx, row: MsFormRow, changes: readonly MsChange[], grant: CarrierBy, madeBy: Principal): Promise<MsFormRow> {
  if (!changes.length) return row
  for (const c of changes) if (c.op !== 'add' && row.questions[c.at] && isOther(row.questions[c.at])) throw new MsformsError(`"${row.questions[c.at].title}" is a kind of question only the Forms page changes.`)
  // The list as it will stand, so a change that names no question is refused before the page is touched.
  changes.reduce<MsAnyQuestion[]>((list, c) => applyChange(list, c), [...row.questions])
  const carrier = carrierOrRefuse()
  const applying = (stage: MsApplyStage | null): void => ctx.push({ push: 'work.msforms.applying', workspaceId: row.workspaceId, formId: row.formId, stage })
  try {
    const { read } = await carrier.write(authFor(ctx, row, 'write', grant, { changes, before: row.questions }), row.formId, changes, row.questions, applying)
    return storeRead(ctx, row, read, { by: madeBy, bump: true })
  } catch (err) {
    goneOrThrow(ctx, row, err)
    if (err instanceof CarrierStop) {
      // the page step that did not take, for a fix: never in his words
      if (err.detail) ctx.log(`msforms: a write stopped after ${err.done ?? 0} of ${changes.length}: ${err.detail}`)
      throw Object.assign(new MsformsError(err.message), { row: stopped(ctx, row, err, madeBy), done: err.done, missing: err.missing })
    }
    if (err instanceof CarrierRefused) throw new MsformsError(err.message)
    throw err
  } finally {
    applying(null)
  }
}

/** His Accept and Reject of waiting changes: Accept runs the carrier's `write` with exactly those changes. */
export async function review(ctx: MsCtx, at: Reached, accept: readonly string[], reject: readonly string[]): Promise<MsFormView> {
  const store = new MsformsStore(ctx.db)
  const { row } = at
  const ids = new Set([...accept, ...reject])
  const chosen = row.suggestions.filter((s) => accept.includes(s.id))
  const left = row.suggestions.filter((s) => !ids.has(s.id))
  if (!chosen.length) return announce(ctx, store.update(row.workspaceId, row.formId, { suggestions: left }))
  // A change Forms cannot make on the form as it stands (one held before the rules knew it) is dropped, never kept
  // waiting for an Accept that could not run it; nothing is written and the others still wait.
  let list: MsAnyQuestion[] = [...row.questions]
  for (const s of chosen) {
    try {
      list = applyChange(list, s.change)
    } catch (err) {
      announce(ctx, store.update(row.workspaceId, row.formId, { suggestions: row.suggestions.filter((x) => x.id !== s.id) }))
      throw new MsformsError(`Forms cannot take ${s.words}: ${errorText(err)} It no longer waits. Nothing was written${chosen.length > 1 ? '; the others still wait' : ''}.`)
    }
  }
  // Each change was worded against the list as it stood when suggested; they run in order on the page as it stands.
  try {
    await writeChanges(ctx, { ...row, suggestions: left }, chosen.map((s) => s.change), 'owner', 'owner')
    return announce(ctx, store.update(row.workspaceId, row.formId, { suggestions: left }))
  } catch (err) {
    const { row: kept, done, missing } = err as { row?: MsFormRow; done?: number | null; missing?: boolean }
    // the changes a stop did not reach keep waiting, for his next Accept; those it made are done, and one the page has no
    // control for is dropped: an Accept again could never take it (the stop's words say so)
    if (kept) announce(ctx, store.update(row.workspaceId, row.formId, { suggestions: [...left, ...chosen.slice((done ?? chosen.length) + (missing && done !== null && done !== undefined ? 1 : 0))] }))
    throw err
  }
}

// ── moving ───────────────────────────────────────────────────────────

/** Said when the folder asked is in no library the box browser reaches for this job. */
export const MOVE_NOT_REACHED = 'That folder is not one the box browser reaches for this job, so the form cannot move there.'
export const MOVE_SAME = 'The form is in that folder already.'
export { OTHER_LIBRARY }

/** Where a move would take the form: the folder in the form's own library, or a refusal in his words. Nothing runs. */
export type MoveTo = { libraryId: string; path: string } | { at: 'file'; host: string; path: string }
export function moveTarget(ctx: MsCtx, at: Reached, by: Caller, asked: MoveTo): { folder: NonNullable<ReturnType<typeof folderOf>>; from: string; to: string } {
  const { row, library } = at
  const libraries = librariesFor(ctx, by)
  // a folder named as Files names it (a path on this host) or by its library and its path there
  const found = 'at' in asked ? (asked.host === ctx.host ? libraryAt(libraries, asked.path) : null) : ((l) => (l ? { library: l, inside: asked.path } : null))(libraries.find((l) => l.id === asked.libraryId))
  if (!found) throw new MsformsError(MOVE_NOT_REACHED)
  const target = found.library
  const to = { path: found.inside }
  // the same SharePoint library under another of this host's names (the VM's copy and the disk's) is the same library
  const mine = siteOf(library.web)
  const theirs = siteOf(target.web)
  if (!mine || !theirs) throw new MsformsError(MOVE_NOT_REACHED)
  if (mine.siteUrl.toLowerCase() !== theirs.siteUrl.toLowerCase() || mine.libraryPath.toLowerCase() !== theirs.libraryPath.toLowerCase()) throw new MsformsError(OTHER_LIBRARY)
  const folder = folderOf(library, to.path)
  const from = folderServerPath(row.folder, library.web)
  const dest = folder ? folderServerPath(folder, library.web) : null
  if (!folder || !from || !dest) throw new MsformsError(MOVE_NOT_REACHED)
  if (folder.path.toLowerCase() === row.folder.path.toLowerCase()) throw new MsformsError(MOVE_SAME)
  return { folder, from, to: dest }
}

/**
 * His Move to… (or a claimed `msform.move`): the form goes to another folder of its own library. A group form is no
 * file; Forms finds its results workbook by the library's drive and the file's id (the move trial), so moving the form
 * is moving that workbook with SharePoint's own move, which keeps its id, then the row's folder and workbook follow.
 * With no workbook yet the row alone moves, and records where the form was: Forms makes the first workbook there, and
 * the next pull moves it (carrier/pull.ts `movingFrom`), on the strength of this record, made only here, under his
 * press or a claimed act. Each window showing the form hears the stage (`work.msforms.moving`), then null.
 */
/** What his window shows before a move (`work.msforms.movePlan`) and the held card says: both folders, and whether the same people open them. */
export interface MovePlanned {
  from: string
  to: string
  audience: MoveAudience
  /** the sentence his confirm and the card add when the audience differs; null when it does not */
  words: string | null
}

/** The folder whose readers read the answers now: the workbook's own, or before there is one the form's. */
function answersFolder(row: MsFormRow, library: TeamsLibrary): string | null {
  if (!row.workbook) return folderServerPath(row.folder, library.web)
  const book = folderServerPath({ ...row.folder, path: row.workbook.path }, library.web)
  return book ? book.replace(/\/[^/]*$/, '') : null
}

/**
 * Who would read the answers after a move: the two folders' permission scopes, read from the site page through the
 * carrier's `scope` (nothing moves). A refusal when the move cannot run, or when who opens them cannot be told.
 */
export async function movePlan(ctx: MsCtx, at: Reached, by: Caller, to: MoveTo, grant: CarrierBy): Promise<MovePlanned> {
  const { row, library } = at
  const target = moveTarget(ctx, at, by, to)
  const from = answersFolder(row, library)
  if (!from) throw new MsformsError(MOVE_NOT_REACHED)
  const carrier = carrierOrRefuse()
  const ask = { siteUrl: row.folder.siteUrl, from, to: target.to }
  let audience: MoveAudience
  try {
    audience = (await carrier.scope(authFor(ctx, row, 'scope', grant, scopePayload(row.formId, ask)), row.formId, ask)).audience
  } catch (err) {
    goneOrThrow(ctx, row, err)
    if (err instanceof CarrierStop || err instanceof CarrierRefused) throw new MsformsError(err.message)
    throw err
  }
  const fromLabel = row.folder.label ?? row.folder.path
  const toLabel = target.folder.label ?? target.folder.path
  return { from: fromLabel, to: toLabel, audience, words: audience === 'differs' ? audienceDiffers(fromLabel, toLabel) : null }
}

/**
 * His Move to… (or a claimed `msform.move`): the form goes to another folder of its own library. A group form is no
 * file; Forms finds its results workbook by the library's drive and the file's id (the move trial), so moving the form
 * is moving that workbook with SharePoint's own move, which keeps its id, then the row's folder and workbook follow.
 * With no workbook yet the row alone moves, and records where the form was: Forms makes the first workbook there, and
 * the next pull moves it (carrier/pull.ts `movingFrom`), on the strength of this record, made only here, under his
 * press or a claimed act. Each window showing the form hears the stage (`work.msforms.moving`), then null.
 *
 * `audience` is what he (or the card) was told of who opens the two folders (`movePlan`). Absent, it is read now, and a
 * move to a folder other people open is refused with the words his confirm shows; given, the folders must still say
 * so, read again in the move's own visit.
 */
export async function moveForm(ctx: MsCtx, at: Reached, by: Caller, to: MoveTo, grant: { by: 'owner' | 'act'; madeBy: Principal }, audience?: MoveAudience): Promise<MsFormView> {
  const { row, library } = at
  const target = moveTarget(ctx, at, by, to)
  const carrier = carrierOrRefuse()
  const store = new MsformsStore(ctx.db)
  const folder = { libraryId: row.folder.libraryId, path: target.folder.path, siteUrl: target.folder.siteUrl, label: target.folder.label }
  const moving = (stage: MsMoveStage | null): void => ctx.push({ push: 'work.msforms.moving', workspaceId: row.workspaceId, formId: row.formId, stage })
  try {
    moving('opening')
    // with no workbook the row alone moves, so who opens the folders is read here; with one, in the move's own visit
    if (!row.workbook || audience === undefined) {
      const plan = await movePlan(ctx, at, by, to, grant.by)
      if (audience === undefined && plan.audience === 'differs') throw new MsformsError(`${plan.words} Confirm the move to go on; nothing moved.`)
      if (audience !== undefined && plan.audience !== audience) throw new MsformsError(AUDIENCE_CHANGED)
      audience = plan.audience
    }
    if (!row.workbook) {
      // the first folder is kept across moves: it is where Forms will make the workbook; back there, nothing is pending
      const first = row.movedFrom ?? { libraryId: row.folder.libraryId, path: row.folder.path, by: grant.by, at: Date.now() }
      const back = first.path.toLowerCase() === folder.path.toLowerCase()
      const view = announce(ctx, store.update(row.workspaceId, row.formId, { folder, movedFrom: back ? null : first }))
      await foldersChanged(ctx, by, row.workspaceId, library, [row.folder.path, folder.path])
      return view
    }
    const lib = siteOf(library.web)!.libraryPath
    const from = answersFolder(row, library)
    if (!from) throw new MsformsError(MOVE_NOT_REACHED)
    const ask = { siteUrl: row.folder.siteUrl, uniqueId: row.workbook.uniqueId, from, to: target.to, audience }
    const { workbook } = await carrier.move(authFor(ctx, row, 'move', grant.by, movePayload(row.formId, ask)), row.formId, ask, moving)
    let server = workbook.serverPath
    try {
      server = decodeURIComponent(server)
    } catch {
      // kept as it came
    }
    const path = server.toLowerCase().startsWith(`${lib.toLowerCase()}/`) ? server.slice(lib.length + 1) : `${folder.path ? `${folder.path}/` : ''}${workbook.name}`
    const next = store.update(row.workspaceId, row.formId, { folder, workbook: { ...row.workbook, path, parentId: workbook.parentId, name: workbook.name }, movedFrom: null })
    ctx.log('msforms: a form moved with its results workbook')
    const view = announce(ctx, next)
    await foldersChanged(ctx, by, row.workspaceId, library, [row.folder.path, folder.path])
    return view
  } catch (err) {
    goneOrThrow(ctx, row, err)
    // a stop once the carrier ran is a failure he sees; a refusal before anything ran is not
    if (err instanceof CarrierStop) throw Object.assign(new MsformsError(err.message), { ran: true })
    if (err instanceof CarrierRefused) throw new MsformsError(err.message)
    throw err
  } finally {
    moving(null)
  }
}

/** Every window listing either folder lists it again (Files' own push, files/verbs.ts `said`): the form leaves one and shows in the other. */
async function foldersChanged(ctx: MsCtx, by: Caller, workspaceId: string, library: TeamsLibrary, paths: readonly string[]): Promise<void> {
  try {
    const { said } = await import('../files/verbs')
    const sep = library.path.includes('\\') ? '\\' : '/'
    const dirs = paths.map((p) => [library.path.replace(/[\\/]+$/, ''), ...p.split('/').filter(Boolean)].join(sep))
    said(ctx as unknown as WorkCtx, by, workspaceId, dirs, 'work.msforms.move')
  } catch (err) {
    ctx.log(`msforms: the moved form's folders were not told: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** Who can open a folder of a library, as Files' policy reads the place (`sharedOf`): the library's members, or him alone. */
function whoOpens(ctx: MsCtx & Pick<WorkCtx, 'dataDir'>, library: TeamsLibrary, path: string): string {
  const sep = library.path.includes('\\') ? '\\' : '/'
  const at = [library.path.replace(/[\\/]+$/, ''), ...path.split('/').filter(Boolean)].join(sep)
  if (!sharedOf(ctx, { at: 'file', host: ctx.host, path: at })) return 'only you can open it'
  return library.kind === 'mine' ? 'you and anyone you shared it with can open it' : `the members of ${library.team} can open it`
}

/**
 * A thread's move (`msform_move`): held as `msform.move` for his press, never run here. The card names the form, both
 * folders and who can open each. Refused before it is held for the same reasons his own Move to is.
 */
export async function holdMove(ctx: MsCtx & Pick<WorkCtx, 'dataDir'>, at: Reached, by: Caller, to: MoveTo, sessionId: string | null): Promise<HeldItem> {
  const { row, library } = at
  const target = moveTarget(ctx, at, by, to)
  // who opens each folder is read before anything is held: a move no one can tell about is refused
  const plan = await movePlan(ctx, at, by, to, 'pillar')
  const from = { libraryId: row.folder.libraryId, path: row.folder.path, siteUrl: row.folder.siteUrl, label: row.folder.label ?? row.folder.path }
  const dest = { libraryId: row.folder.libraryId, path: target.folder.path, siteUrl: target.folder.siteUrl, label: target.folder.label }
  const content = [
    `Move ${row.title}`,
    '',
    `From ${from.label}: ${whoOpens(ctx, library, from.path)}.`,
    `To ${dest.label}: ${whoOpens(ctx, library, dest.path)}.`,
    ...(plan.words ? ['', plan.words] : []),
    '',
    row.workbook ? 'Its results workbook moves with it. The link people answer at stays the same.' : 'Its results workbook will follow once Forms makes it. The link people answer at stays the same.'
  ].join('\n')
  const payload: MsFormMove = { workspaceId: row.workspaceId, formId: row.formId, title: row.title, from, to: dest, audience: plan.audience, content }
  return ctx.held.create({ kind: 'msform.move', sessionId, payload })
}
