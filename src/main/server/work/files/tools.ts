import { foldedHere } from '../../jobAuthority'
import { jobHome, jobPlace, jobTool, pressJobChange } from './jobTools'
import { guardJobRefs, homePlace, inheritFolder, jobBound, JobAct } from './jobFolder'
import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, readdirSync, statSync, type Stats } from 'node:fs'
import { readFile as readWhole } from 'node:fs/promises'
import { heldChange } from '../outbox/words'
import { BATCH_MOST } from '../outbox/results'
import { basename, dirname, join } from 'node:path'
import { z } from 'zod'
import type { ClientRequest } from '@shared/contract'
import { FILE_MAKE_KINDS, type FileAct, type FileActVerb, type FileDone, type FileOrigin, type FileRef, type FileMakeKind, type FilesListing, type FilesPlaces, wireOrigin } from '@shared/contract-work-files'
import { canvasSourcePath, filesPaneOf, workText, type CanvasSource, type WorkScope, type WorkToolResult } from '@shared/work'
import { fileActStays } from '@shared/work/leaves'
import type { UndoSpec } from '@shared/work'
import { audienceOf, copiesOut, PLACE, COPY_OUT_OFF, driveLabel, seatOf, sizeWords, MAKE_WORDS, OWN_WORDS, noBinDrive, openingTag, treeRefusal, treeWords, type CarryTree, noBinWords, refKey, refusal, threadCanvasOf, type FileEntry, type FilePlace, type FileVerb, type FolderRef } from '@shared/work/files'
import type { WorkingEffect } from '@shared/work/working'
import { errorText } from '@shared/work/ids'
import { whenIn } from '@shared/work/clock'
import { hisZone } from '../clock'
import type { ActCtx, ActKindDef, Caller, ToolCtx, WorkCtx, WorkTool } from '../modules'
import { ActNotSent, ActStale, PRESS_AFTER_ALL } from '../outbox/kinds'
import { admitChange, filesHandle, filesState, openAs, placeRoot, restoresShared } from './handle'
import { formAsked, formIn } from './make'
import { OWN_FORMS, type FileForm } from '@shared/work/fileForms'
import { admitWrite, ASK_FIRST, changeDigest, locate, NEEDS_PRESS, pressesFor, workspaceHere } from './policy'
import { guestIdOf, vmReadVersioned, writerOutcome, type WriterOutcome } from './vmVerbs'
import { VmUnreachable } from '../office/vm/link'
import { answerLost } from '../../remote/peerCalls'
import { IN_PLACE_ONLY, OpLost, UNCHECKABLE } from './write'
import { BYTES_MAX } from '../office/files/library'
import { bytesSink, copyIn, farBytes, type FarPiece } from '../office/files/handle'
import { teamsCanvasOf, teamsKindOf } from '@shared/contract-work-office'
import { goneWords, restoreRows, trashFiles } from './trash'
import { carriedOf, carryAcross, carryDirs, carryDrop, carryFolder, carryPrune, carryPut, carryRead, carryTake, CARRY_MS, markCarried, type Carried, type CarryCall, type CarryDone } from './carry'
import { hostReadOf } from '../peer'
import { withRequestMemo } from '../../requestMemo'
import { copyVerb, isHeldMoved, isNameTaken, makeFolderRef, makeVerb, moveVerb, renameVerb, replayed, type MoveDone } from './verbs'
import { copyFromFar } from './farCopy'
import { admitDrive, driveMake, driveMove, driveRename, driveTrash, type DriveDone } from './driveVerbs'
import { DRIVE_ROOT, googleSeated, googleSeatOf } from '../google/drive'
import { driveFacts } from './places/drive'
import { wakeVmFor } from './search'

/**
 * The agents' side of the Files place (docs/agents/work-files.md "Agents"): the `files_*` tools a Work thread
 * calls, and the held act `file.act`. A file is named by its place (an id `files_places` answers) and its path
 * inside that place in words (`Events/Poster.png`), never by a host path. Every change asks the one door
 * (`admitChange`, handle.ts, over `admitWrite`): in his own place it runs at once, with a Result whose Undo is
 * `files_undo`; in a place others can open it is held as a `file.act` for his press, whatever the thread says
 * he asked. The ordinary peer bridge serves libraries. A fenced stand-in can also reach the same job's
 * folder through `ctx.peer`. The job's home checks each path and decides which changes need a press.
 */

const fail = (text: string): WorkToolResult => ({ ...workText(text), isError: true })
const threadOf = (sessionId: string): Caller => ({ kind: 'model', caps: [], sessionId })
/** His own window: the press on a held act runs as the window's change, after the thread's fence is checked again. */
const WINDOW: Caller = { kind: 'local', caps: ['read', 'operate', 'approve', 'admin'] }

export const NO_PLACE_IN_CHAT = 'This chat is in no job, so it has no files place. Files belong to a job; ask the owner which one.'
const NO_SUCH_PLACE = (place: string): string => `No place "${place}" here: list them with files_places.`
const TWO_PLACES = (place: string): string => `Two computers have a place "${place}": name the host as files_places shows it.`
const NOT_A_PATH = 'Name a file by its path inside the place, with forward slashes (Events/Poster.png): no "." or "..".'
/**
 * What a thread may do in a place, as plain facts (docs/agents/work-files.md "What a thread may do in a place"): list
 * it, read its files, copy one out into the workspace's folder. "yes", or why not in the words a refusal would use.
 */
export function mayIn(place: FilePlace, far: boolean): { list: string; read: string; copyOut?: string } {
  const list = place.state.state === 'unreachable' ? `no: ${place.host || place.name} is out of reach now` : 'yes'
  const read = list !== 'yes' ? list : far ? `yes: a copy of a file of ${sizeWords(FAR_READ_MOST)} at most opens beside the thread (files_open)` : 'yes'
  if (!place.shared || place.kind === 'drive') return { list, read }
  if (place.vm) return { list, read, copyOut: 'no: files in the Windows VM stay there' }
  return { list, read, copyOut: place.copyOut ? "yes: files_copy into the workspace's folder runs at once, a copy only, never a move" : `no: ${COPY_OUT_OFF(place)}` }
}

/** The most a thread reads of a file on another computer: the far host's own cap on the bytes it sends (`BYTES_MAX`). */
const FAR_READ_MOST = BYTES_MAX
const FAR_TOO_BIG = (name: string, size: number, host: string): string =>
  `${name} is ${sizeWords(size)}; a thread reads a file of ${sizeWords(FAR_READ_MOST)} at most from another computer, so nothing was opened. Ask the owner to open it on ${host}.`

/**
 * A file on another computer of his, opened beside the thread (docs/agents/work-files.md "Reading a file on another
 * computer"): reading is not copying, so no switch of his decides it. A working copy comes into the thread's own item
 * folder through that computer's own read at Read (`copyIn`, `work.office.filesRead`), a snapshot that never saves
 * back and goes with its item, and opens in the kind its file reads as, for the thread's read tools.
 */
async function openFar(ctx: ToolCtx, workspaceId: string, named: Named, path: string): Promise<WorkToolResult> {
  const ref = await refOf(ctx, workspaceId, named, path)
  if (ref.at !== 'file') return fail('A place is listed, not opened.')
  const [entry] = (await statEach(ctx, named.host, workspaceId, [ref])).entries
  if (!entry) return fail(`${wordsOf(path)} is not there, or this thread may not reach it.`)
  if (entry.kind === 'folder') return fail('That is a folder: list it with files_list.')
  const from = hostReadOf(ctx)?.name?.(named.host) || named.place.host || named.host
  if ((entry.size ?? 0) > FAR_READ_MOST) return fail(FAR_TOO_BIG(entry.name, entry.size!, from))
  const got = await copyIn(ctx, ctx.sessionId, { at: 'file', host: named.host, path: ref.path }, ctx.signal, undefined, undefined, true)
  const name = entry.name
  const seat = teamsCanvasOf({ name, path: got.entry.path, kind: teamsKindOf(name) }, ctx.host, true) ?? { kind: seatOf(name), source: got.source }
  const item = ctx.canvas.open(ctx.canvas.paneOf(ctx.sessionId), seat.kind, seat.source, name)
  report(ctx, [entry], 'read')
  return {
    ...workText(`Opened ${item.title} (${item.id}) beside this thread, from a copy of the file on ${from}: read it with the tools for its kind. The copy does not save back.`),
    structuredContent: { item: { id: item.id, kind: item.kind, title: item.title }, copyOf: { host: named.host, place: named.place.id } }
  }
}

// ── where a thread's words point ──────────────────────────────────────

/** A place as a thread may name it: the place and the host that answers for it. */
export interface Named {
  host: string
  place: FilePlace
}

/** The hosts a thread may reach files on: its own, then the desktops its workspace may use. */
const hostsOf = (ctx: ToolCtx): string[] => [...new Set([ctx.host, ...(ctx.scope.workspaceId ? ctx.settings.workspace(ctx.scope.workspaceId).mayUseDesktop : [])])]

/**
 * Asks one `work.files.*` verb of a host as this thread: here through the one handler, else over the host link. Each
 * ask here is a request of its own, as one over the link is: a press that looked for a name before it made the file
 * must not read that look's "not there" from the press's own request memo after (requestMemo.ts).
 */
async function ask<T>(ctx: ToolCtx, host: string, verb: string, params: Record<string, unknown>): Promise<T> {
  if (jobBound(ctx)) {
    if (host !== ctx.host) throw new Error(NOT_A_PATH)
    guardJobRefs(ctx, [params.at, ...(params.refs as unknown[] ?? [])], verb === 'stat')
  }
  if (host !== ctx.host) return (await ctx.peer(host).call('files', verb, params)) as T
  // His window's own press (`carryFromWindow`) looks as his window; a thread as itself.
  const by = (ctx as { caller?: Caller }).caller ?? threadOf(ctx.sessionId)
  const answer = await withRequestMemo(() => filesHandle({ id: 'tool', method: `work.files.${verb}`, params } as unknown as ClientRequest, ctx, by, ctx.signal))
  if (!answer.handled) throw new Error(`work.files.${verb} is not answered on this host`)
  return answer.result as T
}

/** Every place the thread may name, each host answering in turn; a host that does not answer is named in `failed`. */
export async function allPlaces(ctx: ToolCtx, workspaceId: string, only?: string): Promise<{ named: Named[]; failed: { host: string; error: string }[] }> {
  if (jobBound(ctx)) return { named: [{ host: ctx.host, place: homePlace(ctx) }], failed: [] }
  const named: Named[] = []
  const failed: { host: string; error: string }[] = []
  await Promise.all(
    hostsOf(ctx)
      .filter((host) => !only || host === only)
      .map(async (host) => {
        try {
          const got = await ask<FilesPlaces>(ctx, host, 'places', { workspaceId })
          for (const place of got.places) named.push({ host, place })
        } catch (err) {
          failed.push({ host, error: errorText(err) })
        }
      })
  )
  // This host's places first, in the order its host lists them.
  named.sort((a, b) => Number(a.host !== ctx.host) - Number(b.host !== ctx.host))
  return { named, failed }
}

/** The place a thread named, by its id or its name (case-blind), on `host` when it gave one. */
async function placeNamed(ctx: ToolCtx, workspaceId: string, place: string, host?: string): Promise<Named> {
  const { named } = await allPlaces(ctx, workspaceId, host)
  const byId = named.filter((n) => n.place.id === place)
  const found = byId.length ? byId : named.filter((n) => n.place.name.toLowerCase() === place.trim().toLowerCase())
  if (!found.length) throw new Error(NO_SUCH_PLACE(place))
  if (found.length > 1 && new Set(found.map((n) => n.host)).size > 1) throw new Error(TWO_PLACES(place))
  return found[0]!
}

/** A Google Drive place: its things have ids, not paths, so a thread's words are found by name (`driveRefIn`). */
const isDrive = (place: FilePlace): boolean => place.root.at === 'drive'
const sameName = (a: string, b: string): boolean => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase()

/** A path in a Drive place's words as the Drive ref it names: each step found by its name among what TempCode may see there. */
async function driveRefIn(ctx: ToolCtx, workspaceId: string, named: Named, words: string): Promise<FileRef> {
  const parts = words.split(/[\\/]+/).filter(Boolean)
  if (parts.some((p) => p === '.' || p === '..')) throw new Error(NOT_A_PATH)
  let folder: FolderRef = named.place.root
  let ref: FileRef = folder
  for (const [i, part] of parts.entries()) {
    if (ref !== folder) throw new Error(`${parts.slice(0, i).join('/')} is a file, not a folder.`)
    const found: FileEntry[] = []
    let cursor: string | undefined
    do {
      const page = await ask<FilesListing>(ctx, named.host, 'list', { workspaceId, at: folder, ...(cursor ? { cursor } : {}) })
      found.push(...page.entries.filter((e) => sameName(e.name, part)))
      cursor = page.next
    } while (cursor)
    const exact = found.filter((e) => e.name === part)
    const pick = exact.length ? exact : found
    if (!pick.length) throw new Error(`${parts.slice(0, i + 1).join('/')} is not there, or this thread may not reach it.`)
    if (pick.length > 1) throw new Error(`Two things are named ${part} there: Google Drive lets names repeat. Ask the owner which one.`)
    if (pick[0]!.folder) ref = folder = pick[0]!.folder
    else ref = pick[0]!.ref as FileRef
  }
  return ref
}

/** A path in a place's words as the ref its host takes: a disk's path, or a Drive's id. */
const refOf = (ctx: ToolCtx, workspaceId: string, named: Named, words: string): Promise<FileRef> => (isDrive(named.place) ? driveRefIn(ctx, workspaceId, named, words) : Promise.resolve(refIn(named.place, words)))

/** The root folder of a place, on a disk: the only kind of place a thread names files in by a path. */
function rootOf(place: FilePlace): { host: string; path: string } {
  const root = place.root
  if (root.at !== 'file') throw new Error('That place is not read by this build yet.')
  return { host: root.host, path: root.path }
}
const sepOf = (place: FilePlace, root: string): string => (place.vm || (/^[A-Za-z]:\\/.test(root) && !root.includes('/')) ? '\\' : '/')

/** A path in a place's words as a ref of its host. */
export function refIn(place: FilePlace, words = ''): { at: 'file'; host: string; path: string } {
  const parts = words.split(/[\\/]+/).filter(Boolean)
  if (parts.some((p) => p === '.' || p === '..')) throw new Error(NOT_A_PATH)
  const root = rootOf(place)
  const sep = sepOf(place, root.path)
  return { at: 'file', host: root.host, path: parts.length ? `${root.path.replace(/[\\/]+$/, '')}${sep}${parts.join(sep)}` : root.path }
}

/** A host's path as words inside its place: '' for the place's top. */
export function wordsIn(place: FilePlace, path: string): string {
  const root = rootOf(place).path.replace(/[\\/]+$/, '')
  const rest = path.startsWith(root) ? path.slice(root.length) : path
  return rest.split(/[\\/]+/).filter(Boolean).join('/')
}

/** Where a thing lies, as a held act's sentence says it: the team, the place, then the folders. */
function whereOf(place: FilePlace, words: string): FileAct['from'] {
  return { place: place.id, name: place.name, trail: words.split('/').filter(Boolean) }
}
const whereWords = (where: FileAct['from'], group?: string): string => {
  const parts = [group, where.name, ...where.trail].filter((p): p is string => !!p)
  return parts.filter((p, i) => i === 0 || p.toLowerCase() !== parts[i - 1]!.toLowerCase()).join(', ')
}

const pathOf = (e: Pick<FileEntry, 'ref' | 'folder'>): string | null => (e.ref ? canvasSourcePath(e.ref) : e.folder?.at === 'file' ? e.folder.path : null)
const refOfEntry = (e: FileEntry): FileRef => (e.ref ?? e.folder!) as FileRef
/** A file's version as a held act binds it: its size and when it last changed, read from its place's listing. No byte of a shared file is read for it. */
export const versionOfEntry = (e: Pick<FileEntry, 'size' | 'changed' | 'revision'>): string => `${e.size ?? 0}:${e.changed ?? 0}:${e.revision ?? ''}`

/** One row as a thread reads it: its path in the place, never the host's; its time in his zone, said (a host's UTC read as his wall clock was hours off). */
function line(place: FilePlace, e: FileEntry, zone: string, dir = ''): Record<string, unknown> {
  const path = pathOf(e)
  return {
    file: path !== null ? wordsIn(place, path) : [dir, e.name].filter(Boolean).join('/'),
    kind: e.kind,
    ...(e.size !== undefined && e.kind !== 'folder' ? { size: e.size } : {}),
    ...(e.changed ? { changed: whenIn(zone, e.changed) } : {}),
    ...(e.local === false ? { downloaded: false } : {}),
    ...(e.madeBy ? { madeBy: e.madeBy } : {})
  }
}

/** The thread's name as the rail says it, for the row of a file it made. */
function threadName(ctx: WorkCtx, sessionId: string): string {
  try {
    const row = ctx.db.prepare('SELECT title FROM sessions WHERE id = ?').get(sessionId) as { title?: string | null } | undefined
    if (row?.title?.trim()) return row.title.trim().slice(0, 200)
  } catch {
    // a host with no sessions table (a test): the plain word
  }
  return 'A thread'
}

/** A file made through `files_make`, or by a press on a thread's held make: its row leads with the thread's name until he opens it. */
function markMade(ctx: WorkCtx, workspaceId: string, sessionId: string, entries: readonly FileEntry[]): void {
  if (!workspaceHere(ctx.db, workspaceId)) return
  const marks = filesState(ctx).marks
  const who = threadName(ctx, sessionId)
  for (const e of entries) marks.madeBy(workspaceId, e.key, e.ref ? { file: e.ref } : { folder: e.folder! }, e.name, who)
}

const names = (list: readonly string[]): string => (list.length === 1 ? list[0]! : list.length === 2 ? `${list[0]} and ${list[1]}` : `${list[0]}, ${list[1]} and ${list.length - 2} more`)

// ── the held act ──────────────────────────────────────────────────────

/** The one sentence a held file act shows everywhere, a phone or an older window included: every fact before a press. */
export function fileActWords(p: Pick<FileAct, 'verb' | 'request' | 'things' | 'from' | 'into' | 'audience' | 'fromAudience' | 'noBin'>): { summary: string; verb: string } {
  // A folder going between two computers says what it holds: "Rosters (212 files, 1.4 GB in all; the largest, …)".
  const what = names(p.things.map((t) => (t.tree ? `${t.name} (${treeWords(t.tree)})` : t.name)))
  const from = whereWords(p.from)
  const head =
    p.verb === 'make'
      ? `Make ${p.request.name ?? `a new ${(p.request.form ? OWN_WORDS[p.request.form] : (MAKE_WORDS[p.request.kind ?? 'text'] ?? 'file')).toLowerCase()}`} in ${from}.`
      : p.verb === 'rename'
        ? `Rename ${what} to ${p.request.name} in ${from}.`
        : p.verb === 'trash'
          ? `Delete ${what} from ${from}.`
          : `${p.verb === 'move' ? 'Move' : 'Copy'} ${what}${p.fromAudience ? ` from ${whereWords(p.from)}` : ''} to ${whereWords(p.into!)}.`
  // From one shared place into another: who can open it at each end, then what a drive with no bin loses for good.
  const was = p.fromAudience ? ` ${p.fromAudience.replace(/ can open it\.$/, ' can open it where it is now.')}` : ''
  const lost = p.verb === 'move' && p.noBin ? noBinWords({ bin: false, name: p.noBin }, p.things.map((t) => t.name)) : ''
  return { summary: `${head} ${p.audience}${was}${lost}`, verb: { make: 'Make', rename: 'Rename', move: 'Move', copy: 'Copy', trash: 'Delete' }[p.verb] }
}

const STALE = {
  moved: 'The thread that asked for this is no longer in that workspace, so nothing was done.',
  changed: (name: string) => `${name} changed since this was held, so nothing was done. Ask the thread again if it is still wanted.`,
  gone: (name: string) => `${name} is no longer where it was, so nothing was done.`,
  folder: (name: string) => `The folder ${name} is gone or moved, so nothing was done.`,
  digest: 'This act no longer matches the change it describes, so nothing was done.',
  audience: (name: string) => `Who can open ${name} changed since this was held, so nothing was done. Ask the thread again if it is still wanted.`,
  taken: (folder: string, name: string) => `${folder} already holds something named ${name}, so nothing was done: the copy would take another name than the one shown.`,
  renamed: (name: string) => `The folder ${name} was renamed since this was held, so nothing was done.`
}

/** The keys of the folders above a Drive folder, top first, as its listing's trail gives them; null for any other folder. */
async function parentsOf(ctx: ToolCtx, host: string, workspaceId: string, to: FolderRef | undefined): Promise<string[] | null> {
  if (!to || to.at !== 'drive') return null
  const listed = await ask<FilesListing>(ctx, host, 'list', { workspaceId, at: to, foldersOnly: true })
  return (listed.trail ?? []).slice(0, -1).map((c) => refKey(c.at))
}

/** A thing's ref inside a folder on a disk, by its name; null for a place with no path (a Drive). */
function childRef(folder: FileRef | undefined, name: string): FileRef | null {
  if (!folder || folder.at !== 'file') return null
  const slash = /^[A-Za-z]:\\/.test(folder.path) ? '\\' : '/'
  return { ...folder, path: `${folder.path.replace(/[\\/]+$/, '')}${slash}${name}` }
}

/**
 * A move or copy whose name is taken in the folder it goes to: a copy (and a move across places, which is a copy)
 * takes the next free name there, which is not the change the card shows. Answers the first name taken.
 */
async function takenIn(ctx: ToolCtx, host: string, workspaceId: string, to: FileRef | undefined, names: readonly string[]): Promise<string | null> {
  const refs = names.map((n) => childRef(to, n))
  if (refs.some((r) => r === null) || !refs.length) return null
  const got = await statEach(ctx, host, workspaceId, refs as FileRef[])
  const i = got.entries.findIndex((e) => e !== null)
  return i < 0 ? null : names[i]!
}

/**
 * A held delete that ran here and whose answer was lost: its journal row says what it did (the things are in Trash,
 * not where they were), and the same verb under the same operation id answers it from there, deleting nothing again.
 */
function trashReceipt(act: WorkCtx, p: FileAct, params: Record<string, unknown>, signal: AbortSignal): Promise<FileDone> | null {
  const done = act.db.prepare(`SELECT 1 FROM work_files_ops WHERE id = ? AND workspace_id = ? AND verb = 'trash' AND state = 'done'`).get(p.op, p.workspaceId)
  if (!done) return null
  return filesHandle({ id: 'act', method: 'work.files.trash', params } as unknown as ClientRequest, act, WINDOW, signal).then((a) => (a as { result: FileDone }).result)
}

/**
 * `file.act`: a thread's change in a place others can open, carried out only by his press. No matcher (no grant
 * fits it, and none is offered), no edit (the Outbox's `EDITABLE_KINDS` leaves it out), and Away presses nothing.
 * The press checks the thread's fence and every bound fact again on the file's own host, then runs the same verb
 * his window does there, under the act's operation id, with the act's id and digest as where it began.
 */
export const fileActKind: ActKindDef<z.infer<typeof JobAct>, never> = {
  kind: 'file.act',
  store: 'host',
  payload: JobAct,
  words: p => p.jobFolder === 'edit'
    ? { summary: `Save changes to ${p.things[0]!.key} in the job folder. ${p.audience}`, verb: 'Save' }
    : fileActWords(p),
  // A rename, a move or a copy among his places and a new folder stay with him: in a thread he asked they raise no card.
  stays: (p) => !p.jobFolder && fileActStays(p),
  together: (acts) => batchOf(acts),
  async execute(p, act) {
    if (p.jobFolder) return pressJobChange(act, p.op, p.host)
    const item = act.item
    if (!item.sessionId || item.workspaceId !== p.workspaceId) throw new ActStale(STALE.moved)
    // A history import or a thread moved to another workspace leaves this act behind: it is stale, not carried.
    const scope = act.scopeOf(item.sessionId, { workspaceId: item.workspaceId })
    if (!scope || scope.workspaceId !== p.workspaceId) throw new ActStale(STALE.moved)
    if (changeDigest({ workspaceId: p.workspaceId, verb: p.verb, refs: p.request.refs, to: p.request.to, name: p.request.name, kind: p.request.kind, form: p.request.form }) !== p.digest) throw new ActStale(STALE.digest)
    // The folder's own computer, where a copy between two computers lands (files/carry.ts).
    const there = intoHostOf(p)
    const carried = there !== p.host
    const signal = AbortSignal.timeout(carried ? CARRY_MS : 5 * 60_000)
    const toolCtx = { ...act, scope, sessionId: item.sessionId, signal } as ToolCtx
    inheritFolder(act, toolCtx)
    // Each press runs under its own operation id (`pressOp`): a later press of a row whose earlier one failed runs again,
    // where the act's one id would have the journals answer the old failure.
    const attempt = act.attempt ?? 1
    // It went with no card, or is his Undo of such a change: the host that writes may only keep the thing itself (one
    // rename inside one place). His own press on the item carries no such bound.
    const via = (item as { via?: string }).via
    const inPlace = via === 'asked' || via === 'undo'
    const paramsOf = (op: string, things?: FileOrigin['things']) => {
      // The things the card named, as held, go with the press: the host that writes checks them as it acts (verbs.ts `boundThing`).
      // His Undo's way back also names each thing, and the folder, by identity on the disk (`id`, `intoId`).
      const origin = { from: 'act' as const, id: item.ref.id, digest: p.digest, things: things ?? p.things.map((t) => ({ key: t.key, version: t.version, ...(t.shared !== undefined ? { shared: t.shared } : {}), ...(t.id ? { id: t.id } : {}) })), ...(p.into ? { into: p.into.key, ...(p.into.shared !== undefined ? { intoShared: p.into.shared } : {}), ...(p.into.id ? { intoId: p.into.id } : {}) } : {}), ...(inPlace ? { inPlace: true } : {}) }
      return { workspaceId: p.workspaceId, ...(p.verb === 'rename' ? { ref: p.request.refs[0], name: p.request.name } : p.verb === 'make' ? { at: p.request.refs[0], kind: p.request.kind, ...(p.request.form ? { form: p.request.form } : {}), ...(p.request.name ? { name: p.request.name } : {}) } : { refs: p.request.refs, to: p.request.to }), op, origin, asked: true }
    }
    // A press whose answer was lost, pressed again: the change ran under its own operation id, and its receipt here
    // answers what it did, before the facts it moved (an old path gone) can call it stale. (Another host's receipt is
    // that host's to answer: see docs/agents/work-files.md "The held act".)
    if (p.host === act.host) {
      for (let n = attempt; n >= 1; n--) {
        const params = paramsOf(pressOp(p.op, n))
        const asked = p.verb === 'make' ? { ...params, at: makeFolderRef(act, WINDOW, p.request.refs[0] as FolderRef) } : params
        // An earlier press's journal answers only what it did; one that failed is pressed again under this press's id.
        const receipt = p.verb === 'trash' ? trashReceipt(act, p, params, signal) : n === attempt || opDone(act, params.op) ? replayed(act, WINDOW, p.verb, asked as never) : null
        if (!receipt) continue
        const did = await receipt
        // A run with no card that moved nothing and that its disk refused (the row then waited for his press, `needsPress`):
        // his press runs it afresh, without that bound.
        if (n < attempt && !did.entries.length && !(did as MoveDone).moved?.length && did.refused.some((r) => r.text.includes(IN_PLACE_ONLY))) continue
        return pressed(act, p, item.sessionId, did, via)
      }
    }
    // The fence and the facts, again, on the file's own host: the thread must still reach each thing as it was.
    const now = await statEach(toolCtx, p.host, p.workspaceId, p.request.refs)
    const bound: NonNullable<FileOrigin['things']> = []
    p.things.forEach((thing, i) => {
      const e = now.entries[i]
      if (!e || e.key !== thing.key) throw new ActStale(p.verb === 'make' ? STALE.folder(thing.name) : STALE.gone(thing.name))
      if (thing.folder !== undefined && p.verb !== 'make' && (e.kind === 'folder') !== thing.folder) throw new ActStale(STALE.changed(thing.name))
      // A folder's rename holds its key, name, kind and who can open it, not its size or time: they move with what is
      // inside it (a delete in it a moment before), which the rename does not touch. A folder's move or delete, and
      // every file, stay bound to their version.
      // A folder going between two computers is held by its tree (checked below), not its own size or time.
      const loose = renamesFolder(p, thing, e) || (carried && !!thing.tree && e.kind === 'folder')
      if (loose && e.name !== thing.name) throw new ActStale(STALE.renamed(thing.name))
      if (p.verb !== 'make' && !loose && versionOfEntry(e) !== thing.version) throw new ActStale(STALE.changed(thing.name))
      // The sentence he read said who can open it: a thing whose sharing changed under the same key is not that act.
      if (thing.shared !== undefined && !!e.shared !== thing.shared) throw new ActStale(STALE.audience(thing.name))
      // A host before `unversioned` checks the version: the folder's as it is now.
      bound.push({ key: thing.key, version: loose ? versionOfEntry(e) : thing.version, ...(thing.shared !== undefined ? { shared: thing.shared } : {}), ...(loose ? { unversioned: true } : {}), ...(thing.id ? { id: thing.id } : {}) })
    })
    const params = paramsOf(pressOp(p.op, attempt), bound)
    if (p.request.to) {
      const into = (await statEach(toolCtx, there, p.workspaceId, [p.request.to])).entries[0]
      const name = p.into?.trail.at(-1) ?? p.into?.name ?? 'it was to go in'
      if (!into || into.key !== p.into?.key || into.kind !== 'folder') throw new ActStale(STALE.folder(name))
      if (p.into.shared !== undefined && !!into.shared !== p.into.shared) throw new ActStale(STALE.audience(name))
      // A Drive's folder keeps its id when renamed: the card named it by the name it had.
      const last = p.into.trail.at(-1)
      if (p.request.to?.at === 'drive' && last !== undefined && into.name !== last) throw new ActStale(STALE.renamed(last))
      // A folder a press before this one began to carry stands there already: it is this act's, not a name taken.
      const resumed = carried && !!p.things[0]?.tree && carriedOf(act.db, `${item.ref.id}:${p.digest}`).has('')
      if ((p.verb === 'copy' || p.verb === 'move') && !resumed) {
        const taken = await takenIn(toolCtx, there, p.workspaceId, p.request.to, p.things.map((t) => t.name))
        if (taken) throw new ActStale(STALE.taken(name, taken))
      }
      // A Drive folder moved under other folders keeps its id, its name and its sharing: the folders above it say so.
      if (p.into.parents && JSON.stringify(await parentsOf(toolCtx, there, p.workspaceId, p.request.to)) !== JSON.stringify(p.into.parents)) throw new ActStale(STALE.folder(name))
    }
    // A named New lands under that name or not at all (the verb holds it to it at the write, `exactIn`).
    if (p.verb === 'make' && p.request.name) {
      const taken = await takenIn(toolCtx, p.host, p.workspaceId, p.request.refs[0] as FileRef, [p.request.name])
      if (taken) throw new ActStale(STALE.taken(p.from.trail.at(-1) ?? p.from.name, taken))
    }
    let done: FileDone
    // A copy between two computers that stopped: who was away, in words, for the row (`away` below).
    let carryAway: ((err: unknown) => string | null) | null = null
    try {
      if (carried) {
        // Between two computers: through this host a piece at a time, checked where it lands.
        // Each failure carries the computer it came from, so an away one is said by its name.
        const call: CarryCall = async (host, verb, args) => {
          try {
            return await (host === act.host ? carryHere(act, verb, args, signal) : (await act.peer.call(toolCtx, host)).call('files', verb, args))
          } catch (err) {
            throw Object.assign(err instanceof Error ? err : new Error(String(err)), { carryHost: host })
          }
        }
        const away = (err: unknown): string | null => {
          if (!AWAY_WORDS.test(errorText(err))) return null
          const host = (err as { carryHost?: string }).carryHost ?? there
          return `${hostReadOf(act)?.name?.(host) ?? 'That computer'} is not reachable now. Nothing changed; press again.`
        }
        carryAway = away
        // How far it has got, for its row: bytes over all its files, the sizes the card bound them at.
        const sizes = p.things.map((t) => Number(t.version.split(':')[0]) || 0)
        const total = sizes.reduce((a, b) => a + b, 0)
        const progress = (index: number, done: number): void => act.progress?.({ done: sizes.slice(0, index).reduce((a, b) => a + b, 0) + done, total, unit: 'bytes' })
        const tree = p.things[0]?.tree
        if (tree) return await carryFolderPressed(act, toolCtx, p, tree, call, away, signal, params.origin)
        const carriedDone = await carryAcross(call, { workspaceId: p.workspaceId, verb: p.verb as 'copy' | 'move', refs: [...p.request.refs], to: p.request.to as FolderRef & { host: string }, origin: params.origin, op: params.op, from: p.host }, away, signal, progress)
        if (p.verb === 'move' && carriedDone.entries.length) return movedAcross(p, carriedDone, hostReadOf(act)?.name?.(p.host) ?? 'its computer')
        done = carriedDone
      } else if (p.host === act.host) {
        const answer = await filesHandle({ id: 'act', method: `work.files.${p.verb}`, params } as unknown as ClientRequest, act, WINDOW, signal)
        if (!answer.handled) throw new ActNotSent(`work.files.${p.verb} is not answered on this host`)
        done = answer.result as FileDone
      } else {
        // Bound to one rename, it goes in a shape only a host that knows the bound takes (`wireOrigin`): one from before
        // it refuses and changes nothing, and the act then waits for his press (`OLDER_WRITER`, below).
        const bounded = inPlace && (p.verb === 'rename' || p.verb === 'move')
        done = (await act.peer.call(toolCtx, p.host).call('files', p.verb, bounded ? { ...params, origin: wireOrigin(params.origin) } : params)) as FileDone
      }
    } catch (err) {
      // A computer of his on a build from before the bound refused its shape: nothing ran there, and it needs his press.
      // His Undo's way back to a writer from before the per-file checks (it refuses `proven`): nothing ran, the thing
      // stays where it is, and his Undo keeps it, never a card for a writer that cannot prove it (Sol R5-S1).
      if (via === 'undo' && p.host !== act.host && OLDER_WRITER.test(errorText(err))) throw new ActNotSent(`${UNCHECKABLE(names(p.things.map((t) => t.name)))} ${OLDER_PROOF}`)
      if (inPlace && p.host !== act.host && OLDER_WRITER.test(errorText(err))) throw new ActNotSent(`${PRESS_AFTER_ALL}${OLDER_IN_PLACE}`)
      // The name it showed was taken, or a thing it names changed, between the check and the write: nothing was done.
      if (err instanceof Error && (isNameTaken(err.message) || isHeldMoved(err.message))) throw new ActStale(err.message)
      if (err instanceof ActNotSent || err instanceof ActStale) throw err
      // His Undo's way back the writer could not prove (it landed in another folder, or moved another thing, or an
      // identity could not be read): refused as such, never read as done from what lies at the paths now.
      if (err instanceof Error && UNPROVED.test(err.message)) throw new ActNotSent(err.message)
      // An Undo's way back counts as done only on the writer's own answer: one whose answer was lost may have gone.
      if (via === 'undo') throw err
      // The writer refused before writing (`IN_PLACE_ONLY`: this disk cannot make the one rename — a change of
      // capitals it cannot make safely included): nothing changed on the writer's own word, and no look after may
      // read it as may-have-gone (a case-only rename leaves both names one file, which a look cannot tell apart).
      // It waits for his press (Sol R9-S6).
      const pressOnly = needsPress(errorText(err))
      if (pressOnly) throw new ActNotSent(pressOnly)
      // THE RECORD EXISTS FROM THE WRITE'S OP ID (Sol R12-S1), and A WRITER'S REFUSAL IS AN ANSWER, NOT A LOSS (Opus
      // R13-S1): a card-less move or rename is never judged from what lies at the paths. An answer is LOST only after
      // the change was sent (Sol R16-O5): `OpLost` (the write and its same-id retry), or a peer that took the call
      // and never answered — its deadline (`PeerAnswerLost`, Sol R16-S1) or its socket closing with the call out on
      // either route (`PeerCallDropped`, Sol R17-S1; `answerLost`) — every thing then keeps an unresolved
      // forward record under the op id the writer was sent, the act reaches Results saying it may or may not have
      // gone, and the receipt comes from that writer's journal at his Undo (a journal that holds no row for a thing,
      // while rows are kept, says it never began). A pre-write unreachable — the VM class, a mapped share's away
      // words, a peer with no link — sent nothing, so it is the act's refusal, as is any error the writer ANSWERED
      // with (a sharing violation, EPERM, a Drive refusal, "a thread is writing"): said with its reason, no row. The
      // carrier's fixed sentences stand in for a peer from before the typed reply (`LOST_WORDS`), never for the
      // local class.
      if ((p.verb === 'move' || p.verb === 'rename') && via === 'asked') {
        const text = carryAway?.(err) ?? errorText(err)
        if (err instanceof OpLost || answerLost(err) || (!(err instanceof VmUnreachable) && LOST_WORDS.test(text))) return pressed(act, p, item.sessionId, { entries: [], refused: p.things.map((t, i) => ({ name: t.name, text, unknown: true, i })), op: pressOp(p.op, attempt) }, via)
        throw new ActNotSent(notSent(text))
      }
      // Before the row is marked, the things are looked at: all as they were is not sent, the change there to see is
      // done, and only what cannot be told may have gone.
      const seen = await seenAfter(toolCtx, p).catch(() => null)
      if (seen?.as === 'was') throw new ActNotSent(needsPress(errorText(err)) ?? notSent(carryAway?.(err) ?? errorText(err)))
      if (seen?.as === 'done') return { summary: `${PAST_ACT[p.verb]}: ${seen.names.join(', ')}.`, ref: { keys: seen.keys, asked: fileActWords(p).summary } }
      throw err
    }
    return pressed(act, p, item.sessionId, done, via)
  }
}

/**
 * A held move between two computers, pressed, as the Outbox records it: what moved, what was copied but whose original
 * stayed on its computer (its delete refused or its computer gone after the copy: said, never as nothing changed), and
 * what did not go.
 */
function movedAcross(p: FileAct, done: CarryDone, from: string): { summary: string; ref: unknown } {
  return { summary: movedWords(done, from), ref: { keys: done.entries.map((e) => e.key), asked: fileActWords(p).summary } }
}

/** `movedAcross`'s words, for a thread's held act and his window's press alike. */
function movedWords(done: CarryDone, from: string): string {
  const stayed = new Set(done.kept.map((k) => k.name))
  const moved = done.entries.filter((e) => !stayed.has(e.name))
  const reason = (text: string): string => text.replace(/\s*Nothing changed; press again\.$/, '').replace(/\.$/, '')
  const parts = [
    moved.length ? `Moved: ${moved.map((e) => e.name).join(', ')}.` : '',
    done.kept.length ? `Copied, but the original stayed on ${from}: ${done.kept.map((k) => `${k.name} (${reason(k.text)})`).join('; ')}. Delete it there, or ask the thread again.` : '',
    done.refused.length ? `Not done: ${done.refused.map((r) => `${r.name} (${reason(r.text)})`).join('; ')}.` : ''
  ]
  return parts.filter(Boolean).join(' ')
}

/**
 * `work.files.carry`: his own window's move or copy between two computers (docs/agents/work-files.md "Between two
 * computers"), sent to the workspace's host, which carries it as it carries a thread's held act once he presses: the
 * same checks (each end on its computer, the grammar between their places, the name free in the folder), bound to the
 * same digest, the same pieces through this host. His press alone (`pressesFor`), and only once his window asked its
 * question (`asked`).
 */
export async function carryFromWindow(ctx: WorkCtx, by: Caller, p: { workspaceId: string; verb: 'copy' | 'move'; refs: FileRef[]; to: FolderRef; op: string; asked?: boolean }, signal?: AbortSignal): Promise<CarryDone & { summary: string }> {
  if (by.kind === 'model' || !pressesFor(by)) throw new Error(NEEDS_PRESS)
  if (!p.asked) throw new Error(ASK_FIRST)
  if (!workspaceHere(ctx.db, p.workspaceId)) throw new Error('No such job on this computer.')
  // The workspace's own folder named as a place (its row in the sidebar): its top folder, here.
  if (p.to.at === 'place' && p.to.id === PLACE.folder) p = { ...p, to: placeRoot(ctx, by, p.workspaceId, p.to.id) }
  const from = (p.refs[0] as { host?: string }).host
  const there = (p.to as { host?: string }).host
  if (p.to.at !== 'file' || !from || !there || p.refs.some((r) => (r as { host?: string }).host !== from)) throw new Error('Name files of one computer, and a folder of another.')
  const sessionId = filesPaneOf(p.workspaceId)
  const scope = { sessionId, workspaceId: p.workspaceId, sector: null, host: ctx.host, away: false, routineRunId: null, shared: () => false } as unknown as ToolCtx['scope']
  const s = signal ?? AbortSignal.timeout(CARRY_MS)
  const toolCtx = Object.assign(Object.create(null), ctx, { scope, sessionId, signal: s, caller: by, peer: (host: string) => ctx.peer.call({ scope, signal: s } as never, host) }) as ToolCtx
  // Each end's place, as its computer lists it: the grammar says what may go between them.
  const placeAt = async (host: string, path: string): Promise<Named> => {
    const { named } = await allPlaces(toolCtx, p.workspaceId, host)
    const low = (x: string): string => x.replace(/[\\/]+$/, '').toLowerCase()
    const inside = (top: string): boolean => low(path) === low(top) || low(path).startsWith(`${low(top)}/`) || low(path).startsWith(`${low(top)}\\`)
    const tops = named.filter((n) => n.place.root.at === 'file' && inside((n.place.root as { path: string }).path))
    tops.sort((a, b) => (b.place.root as { path: string }).path.length - (a.place.root as { path: string }).path.length)
    if (!tops[0]) throw new Error("That is not in a place this workspace may reach.")
    return tops[0]
  }
  const things = await statAll(toolCtx, from, p.workspaceId, p.refs, p.refs.map((r) => basename((r as { path: string }).path)))
  const source = await placeAt(from, (p.refs[0] as { path: string }).path)
  const into = (await statEach(toolCtx, there, p.workspaceId, [p.to])).entries[0]
  if (!into || into.kind !== 'folder') throw new Error('The folder it was to go in is gone or moved.')
  const target = await placeAt(there, p.to.path)
  for (const e of things) {
    const no = refusal(source.place, p.verb, { name: e.name, kind: e.kind, shared: !!e.shared, ...(e.size !== undefined ? { size: e.size } : {}) }, target.place)
    if (no) throw new Error(no.text)
  }
  // A copy out of a place on another computer into the workspace's folder here (his switch on that place on, or the
  // grammar refused above): made here under free names, as a thread's is (`copyFromFar`).
  if (there === ctx.host && copiesOut(source.place, p.verb, target.place)) {
    if (things.some((e) => e.kind === 'folder')) throw new Error(`From another computer a copy out takes files, not a folder: copy the files of ${things.find((e) => e.kind === 'folder')!.name}.`)
    const done = await copyFromFar(toolCtx, by, { workspaceId: p.workspaceId, op: p.op, host: from, refs: [...p.refs], to: p.to }, 'work.files.carry')
    if (!done.entries.length) throw new Error(done.refused.map((r) => `${r.name}: ${r.text}`).join(' ') || 'Nothing was copied.')
    return { ...done, kept: [], summary: `Copied: ${done.entries.map((e) => e.name).join(', ')}.` }
  }
  const taken = await takenIn(toolCtx, there, p.workspaceId, p.to, things.map((t) => t.name))
  if (taken) throw new Error(`${into.name} already holds something named ${taken}: rename one first.`)
  const origin = { from: 'act' as const, id: `window:${p.op}`, digest: changeDigest({ workspaceId: p.workspaceId, verb: p.verb, refs: p.refs, to: p.to }), things: things.map((e) => ({ key: e.key, version: versionOfEntry(e), shared: !!e.shared })), into: into.key }
  const call: CarryCall = async (host, verb, args) => {
    try {
      return await (host === ctx.host ? carryHere(ctx, verb, args, s) : toolCtx.peer(host).call('files', verb, args))
    } catch (err) {
      throw Object.assign(err instanceof Error ? err : new Error(String(err)), { carryHost: host })
    }
  }
  const name = (host: string): string => hostReadOf(ctx)?.name?.(host) ?? 'That computer'
  const away = (err: unknown): string | null => (AWAY_WORDS.test(errorText(err)) ? `${name((err as { carryHost?: string }).carryHost ?? there)} is not reachable now. Nothing changed.` : null)
  // How far each file has got, said to the windows that list it ("Copying… 3.0 of 20 MB" on its row).
  const progress = (index: number, done: number, total: number): void => {
    const key = things[index]?.key
    if (key) ctx.push({ push: 'work.files', workspaceId: p.workspaceId, opening: { of: openingTag(key), done, total } }, { need: 'read' })
  }
  // A folder: walked on its computer, its bounds said first, then carried file by file as a held act's is; its row
  // says how far in bytes as its files land.
  if (things.some((e) => e.kind === 'folder')) {
    if (things.length > 1) throw new Error(`Between two computers a folder goes by itself: ${p.verb} ${things.find((e) => e.kind === 'folder')!.name} alone.`)
    const folder = things[0]!
    const tree = await ask<CarryTree>(toolCtx, from, 'carryTree', { workspaceId: p.workspaceId, ref: p.refs[0] })
    const no = treeRefusal(folder.name, tree, p.verb)
    if (no) throw new Error(no)
    const sizes = new Map(tree.files.map((f) => [f.rel, f.size]))
    const total = tree.files.reduce((a, f) => a + f.size, 0)
    let bytes = 0
    const mark = (rel: string, state: Carried): void => {
      if (state === 'landed') bytes += sizes.get(rel) ?? 0
      ctx.push({ push: 'work.files', workspaceId: p.workspaceId, opening: { of: openingTag(folder.key), done: bytes, total } }, { need: 'read' })
    }
    const out = await carryFolder(call, { workspaceId: p.workspaceId, verb: p.verb, refs: p.refs, to: p.to as FolderRef & { host: string }, origin: { ...origin, things: [{ key: folder.key, version: versionOfEntry(folder), unversioned: true }] }, op: p.op, from, index: 0, folder: folder.name, tree, done: new Map(), mark }, away, s)
    const n = `${tree.files.length} file${tree.files.length === 1 ? '' : 's'}`
    const entry = { ...folder, key: `${into.key}/${folder.name}` }
    if (out.missing.length) throw new Error(`${out.landed} of ${tree.files.length} files of ${folder.name} went, each checked there; ${out.missing.length === 1 ? out.missing[0]!.rel : `${out.missing.length} files`} did not: ${out.missing[0]!.text.replace(/\s*Nothing changed\.?$/, '')}. What went stays.`)
    const kept = out.kept.length ? ` The original stayed on ${name(from)}: ${out.kept.map((k) => k.name).join(', ')}.` : ''
    return { entries: [entry], refused: [], op: p.op, kept: out.kept, summary: `${p.verb === 'move' ? 'Moved' : 'Copied'} ${folder.name}: ${n}.${kept}` }
  }
  const done = await carryAcross(call, { workspaceId: p.workspaceId, verb: p.verb, refs: p.refs, to: p.to as FolderRef & { host: string }, origin, op: p.op, from }, away, s, progress)
  const words = p.verb === 'move' ? movedWords(done, name(from)) : done.entries.length ? `Copied: ${done.entries.map((e) => e.name).join(', ')}.` : ''
  return { ...done, summary: words }
}

/**
 * A held folder between two computers, pressed (docs/agents/work-files.md "A folder between two computers"). The folder is
 * walked again on its computer and must be as the card showed it: a file added, gone or changed since is stale, whole,
 * and nothing goes; what a press before this one carried (the journal, `carriedOf`) is that press's and not a change.
 * Then `carryFolder` carries the rest, the row counting files as they land. Every file landed (and for a move every
 * original gone): Sent. A computer that stopped part-way: not sent, the words saying what landed and what did not, and
 * the next press carries only what is missing.
 */
async function carryFolderPressed(act: ActCtx, toolCtx: ToolCtx, p: FileAct, tree: CarryTree, call: CarryCall, away: (err: unknown) => string | null, signal: AbortSignal, origin: FileOrigin): Promise<{ summary: string; ref: unknown }> {
  const name = p.things[0]!.name
  const journal = `${act.item.ref.id}:${p.digest}`
  const done = carriedOf(act.db, journal)
  const now = await ask<CarryTree>(toolCtx, p.host, 'carryTree', { workspaceId: p.workspaceId, ref: p.request.refs[0] })
  const held = new Map(tree.files.map((f) => [f.rel, f.version]))
  const there = new Map(now.files.map((f) => [f.rel, f.version]))
  const added = now.files.filter((f) => !held.has(f.rel)).map((f) => f.rel)
  // A file this act carried already is its own; one whose landing went unanswered must still be as held.
  const changed = tree.files.filter((f) => done.get(f.rel) !== 'landed' && done.get(f.rel) !== 'taken' && there.get(f.rel) !== undefined && there.get(f.rel) !== f.version).map((f) => f.rel)
  const gone = tree.files.filter((f) => done.get(f.rel) !== 'taken' && !there.has(f.rel)).map((f) => f.rel)
  if (now.more || added.length || changed.length || gone.length) {
    const some = (list: string[]): string => `${list.slice(0, 3).join(', ')}${list.length > 3 ? ` and ${list.length - 3} more` : ''}`
    const said = [added.length ? `added since: ${some(added)}` : '', changed.length ? `changed since: ${some(changed)}` : '', gone.length ? `gone since: ${some(gone)}` : ''].filter(Boolean).join('; ')
    throw new ActStale(`${name} is not as it was when this was held (${now.more ? 'it holds more than it did' : said}), so nothing was done. Ask the thread again if it is still wanted.`)
  }
  const out = await carryFolder(
    call,
    { workspaceId: p.workspaceId, verb: p.verb as 'copy' | 'move', refs: [...p.request.refs], to: p.request.to as FolderRef & { host: string }, origin, op: pressOp(p.op, act.attempt ?? 1), from: p.host, index: 0, folder: name, tree, done, mark: (rel, state) => markCarried(act.db, journal, rel, state) },
    away,
    signal,
    (count, total) => act.progress?.({ done: count, total, unit: 'files' })
  )
  const from = hostReadOf(act)?.name?.(p.host) ?? 'its computer'
  const into = whereWords(p.into!)
  const all = carriedOf(act.db, journal)
  const landed = tree.files.filter((f) => all.get(f.rel) === 'landed' || all.get(f.rel) === 'taken').length
  const reason = (text: string): string => text.replace(/\s*Nothing changed; press again\.$/, '').replace(/\.$/, '')
  if (out.missing.length) {
    const first = out.missing[0]!
    const many = out.missing.length
    const why = out.missing.every((m) => m.text === first.text) ? reason(first.text) : `${first.rel}: ${reason(first.text)}`
    const was = p.verb === 'move' ? 'moved' : 'copied'
    throw new ActNotSent(`${landed} of ${tree.files.length} files of ${name} ${landed === 1 ? 'was' : 'were'} ${was} into ${into}, each checked there; ${many === 1 ? first.rel : `${many} files`} did not go: ${why}. Press again to carry the rest; what went stays.${out.missing.some((m) => m.maybe) ? ` ${out.missing.find((m) => m.maybe)!.rel} may have landed as it stopped; the next press looks.` : ''}`)
  }
  const n = `${tree.files.length} file${tree.files.length === 1 ? '' : 's'}`
  const kept = out.kept.length ? ` Copied, but the original stayed on ${from}: ${out.kept.map((k) => `${k.name} (${reason(k.text)})`).join('; ')}. Delete it there, or ask the thread again.` : ''
  const summary = p.verb === 'move' && !out.kept.length ? `Moved ${name}: ${n} into ${into}.` : p.verb === 'move' ? `Moved ${name}: ${n} into ${into}.${kept}` : `Copied ${name}: ${n} into ${into}.`
  return { summary, ref: { keys: [p.things[0]!.key], asked: fileActWords(p).summary } }
}

/** The computer a held move or copy lands on: its folder's host, else the files' own. */
const intoHostOf = (p: Pick<FileAct, 'host' | 'request'>): string => {
  const to = p.request.to as { at?: string; host?: unknown } | undefined
  return to && to.at === 'file' && typeof to.host === 'string' ? to.host : p.host
}
/** What the host link says of a computer it cannot reach now (files/across.ts says the same). */
const AWAY_WORDS = /offline|no live link|not connected|connection closed|timed out|not reachable/i
/** The VM carrier's fixed sentences, as a peer from before the reply's own `lost` member sends them with no kind (Sol R14-S1): each means no writer answered, so the record is kept. */
const LOST_WORDS = /The Windows VM is unreachable|tc-office stopped before this change was known to be done|The record of that operation id cannot be read/

/** Each ref looked at alone: a stat of several on a network drive answers none of them without looking (handle.ts). */
async function statEach(ctx: ToolCtx, host: string, workspaceId: string, refs: readonly FileRef[]): Promise<{ entries: (FileEntry | null)[] }> {
  const entries: (FileEntry | null)[] = []
  for (const ref of refs) entries.push((await ask<{ entries: (FileEntry | null)[] }>(ctx, host, 'stat', { workspaceId, refs: [ref] })).entries[0] ?? null)
  return { entries }
}

/** A copy's call to one of its ends that is this host: its own verbs, as his window's press. */
function carryHere(act: WorkCtx, verb: 'carryRead' | 'carryPut' | 'carryDrop' | 'carryTake' | 'carryDirs' | 'carryPrune', args: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  // A request of its own, as the same call from another host is (`ask`).
  const run = { carryRead, carryPut, carryDrop, carryTake, carryDirs, carryPrune }[verb] as (ctx: WorkCtx, by: Caller, p: never, s: AbortSignal) => Promise<unknown>
  return withRequestMemo(() => run(act, WINDOW, args as never, signal))
}

/** A press's operation id: the act's own for the first press, `#2`, `#3`… for each later one (the Outbox's attempt). */
export const pressOp = (op: string, attempt = 1): string => (attempt > 1 ? `${op}#${attempt}` : op)
const opDone = (act: WorkCtx, op: string): boolean => !!act.db.prepare(`SELECT 1 FROM work_files_ops WHERE id = ? AND state = 'done'`).get(op)

/** A rename of a thing held as a folder and a folder now: its version is not held (rule 3, docs/agents/work-files.md "The held act"). An act held before `folder` was kept reads a folder from a version of size 0. */
const renamesFolder = (p: Pick<FileAct, 'verb'>, thing: FileAct['things'][number], e: Pick<FileEntry, 'kind'>): boolean =>
  p.verb === 'rename' && e.kind === 'folder' && (thing.folder ?? thing.version.startsWith('0:'))

const PAST_ACT: Record<FileActVerb, string> = { make: 'Made', rename: 'Renamed', move: 'Moved', copy: 'Copied', trash: 'Deleted' }

/** A refusal's words for a press where nothing changed: they say so, and that a press sends it again. */
export const notSent = (text: string): string => (/Nothing changed| so it was not undone\./.test(text) ? text : `${text.trim().replace(/\.?$/, '.')} Nothing changed; press again.`)

/** The folder a disk ref lies in. */
function parentRef(ref: FileRef): FileRef | null {
  if (ref.at !== 'file') return null
  const cut = Math.max(ref.path.lastIndexOf('/'), ref.path.lastIndexOf('\\'))
  return cut > 0 ? { ...ref, path: ref.path.slice(0, cut) } : null
}

/**
 * A press whose call threw, looked at on the file's own host: `was` when every thing is where it was and nothing is at
 * the name or folder it was to take, `done` when the change is there to see (each thing at its new place, none at its
 * old), null when it cannot be told (a Drive's things have no path to look for, or the look is mixed).
 */
export async function seenAfter(ctx: ToolCtx, p: FileAct): Promise<{ as: 'was' } | { as: 'done'; names: string[]; keys: string[] } | null> {
  const olds = p.verb === 'make' || p.verb === 'copy' ? [] : p.request.refs
  const newName = (i: number): string | undefined => (p.verb === 'rename' ? p.request.name : p.verb === 'make' ? p.request.name : p.things[i]?.name)
  const into = (i: number): FileRef | null => (p.verb === 'rename' ? parentRef(p.request.refs[i]!) : p.verb === 'make' ? (p.request.refs[0] as FileRef) : p.request.to ? (p.request.to as FileRef) : null)
  const count = p.verb === 'trash' ? 0 : p.verb === 'make' ? (p.request.name ? 1 : 0) : p.verb === 'rename' ? 1 : p.things.length
  const news: FileRef[] = []
  for (let i = 0; i < count; i++) {
    const folder = into(i)
    const ref = folder && newName(i) ? childRef(folder, newName(i)!) : null
    if (!ref) return null
    news.push(ref)
  }
  if (!olds.length && !news.length) return null
  const old = (await statEach(ctx, p.host, p.workspaceId, olds)).entries
  const now = (await statEach(ctx, intoHostOf(p), p.workspaceId, news)).entries
  const stands = old.every((e, i) => !!e && e.key === p.things[i]?.key)
  if (stands && now.every((e) => !e)) return { as: 'was' }
  if (old.every((e) => !e) && now.every((e) => !!e)) {
    const shown = now.length ? (now as FileEntry[]) : p.things.map((t) => ({ key: t.key, name: t.name }))
    return { as: 'done', names: shown.map((e) => e.name), keys: shown.map((e) => e.key) }
  }
  return null
}

/** A change that went with no card and that its disk could do only as a copy and a removal: it waits for his press (`PRESS_AFTER_ALL`), nothing changed. */
/** A host from before `inPlace` origins refuses one's shape, in these words (work/peer.ts `contractRequest`). */
const OLDER_WRITER = /the arguments do not fit work\.files\.(rename|move)\b/
export const OLDER_PROOF = 'That computer runs an older build.'
export const OLDER_IN_PLACE = "That computer runs an older build that cannot hold this to one rename, so it needs the owner's press. Nothing changed."
const needsPress = (text: string): string | null => (text.includes(IN_PLACE_ONLY) ? `${PRESS_AFTER_ALL}${IN_PLACE_ONLY} Nothing changed.` : null)

/** What a press did, as the Outbox records it: what went, and what was refused. */
function pressed(act: WorkCtx, p: FileAct, sessionId: string, done: FileDone, via?: string): { summary: string; ref: unknown } {
  checkJobResult(act, p.request, done)
  // A delete answers what it sent to the bin, not entries: what was not refused went.
  const went = p.verb === 'trash' ? p.things.filter((t) => !done.refused.some((r) => r.name === t.name)).map((t) => ({ key: t.key, name: t.name })) : done.entries
  const why = done.refused.map((r) => `${r.name}: ${r.text}`).join(' ')
  // THE RECORD EXISTS FROM THE WRITE'S OP ID (Sol R12-S1): a card-less move or rename with an answer lost keeps its
  // row and its per-file records even when nothing else went — never an error that leaves the act outside Results.
  const records = (p.verb === 'move' || p.verb === 'rename') && via === 'asked' && done.refused.some((r) => r.unknown)
  // Nothing done because what it names is not as shown (a taken name, a changed file): stale, as a New's is. A disk
  // that did not say whether its delete went: may have gone. Else not sent.
  if (!went.length && done.refused.length && !records) {
    if (done.refused.every((r) => isNameTaken(r.text) || isHeldMoved(r.text))) throw new ActStale(why)
    if (done.refused.some((r) => r.unknown)) throw new Error(why)
    throw new ActNotSent(needsPress(why) ?? notSent(why))
  }
  if (p.verb === 'make') markMade(act, p.workspaceId, sessionId, done.entries)
  const words = fileActWords(p)
  // A delete Windows made with no bin entry here says where it went: no Undo or Put back can bring it from this computer.
  const where = p.verb === 'trash' && done.gone?.length ? ` ${goneWords(done.gone, went.length)}` : ''
  // A file whose answer was lost may or may not have moved: never "not done", which is a claim (Sol R10-S1).
  const lostOnes = done.refused.filter((r) => r.unknown)
  const maybe = lostOnes.length ? ` May or may not have been ${BATCH_VERB[p.verb][1]}: ${lostOnes.map((r) => r.name).join(', ')}.` : ''
  const left = done.refused.some((r) => !r.unknown) ? ` Not done: ${done.refused.filter((r) => !r.unknown).map((r) => `${r.name} (${r.text})`).join('; ')}` : ''
  // What moved and was taken elsewhere since, before it could be listed: it went, and its receipt is the write's.
  const lost = done.unlisted?.length ? ` ${done.unlisted.join(', ')} could not be found where ${done.unlisted.length === 1 ? 'it' : 'they'} went.` : ''
  // Some went and some this disk could move only as a copy and a removal: those are named, and wait as an item of their own (`hold`).
  const press = done.refused.filter((r) => r.text.includes(IN_PLACE_ONLY)).map((r) => r.name)
  // The rest it refused, each as data: an Undo reads them to say what it did not put back (`undoActs`).
  const refused = done.refused.filter((r) => !r.text.includes(IN_PLACE_ONLY)).map((r) => ({ name: r.name, text: r.text, ...(r.unknown ? { unknown: true } : {}), ...(r.i !== undefined ? { i: r.i } : {}) }))
  // The per-file record covers the forward act too (Sol R10-S1), keyed by the file's index in the writer's ordered
  // call — THE INDEX COMES FROM THE WRITER'S ORDERED CALL, NEVER FROM A NAME (Sol R12-S2; the name is display alone):
  // a moved or renamed file whose answer was lost keeps its operation id, place and writer on the row (`open`), so
  // his Undo asks that writer's journal for it, holds the Undo open while it cannot answer, and takes the receipt
  // from the journal once it can. A rename is one thing; a writer from before carries no index and keeps no record.
  const open =
    (p.verb === 'move' || p.verb === 'rename') && lostOnes.length
      ? Object.fromEntries(lostOnes.flatMap((r) => ((i) => (i === undefined ? [] : [[i, { op: done.op, i, n: p.things.length, host: p.host, at: Date.now(), name: r.name }]]))(p.verb === 'rename' ? 0 : r.i)))
      : null
  // Each thing the change left, by its index in the writer's ordered call (`done.order`, Sol R12-S2).
  const indexAt = (idx: number): number | undefined => (p.verb === 'rename' ? 0 : done.order?.[idx])
  const lead = went.length ? `${PAST_ACT[p.verb]}: ${went.map((e) => e.name).join(', ')}.` : ''
  return { summary: `${lead}${where}${lost}${maybe}${left}`.trim(), ref: { keys: went.map((e) => e.key), asked: words.summary, ...(p.verb === 'trash' ? {} : { left: done.entries.map((e, idx) => ({ ...leftOf(e, done.ids), ...(indexAt(idx) !== undefined ? { i: indexAt(idx) } : {}) })) }), ...(press.length ? { needPress: press } : {}), ...(refused.length ? { refused } : {}), ...(done.unlisted?.length ? { unlisted: done.unlisted } : {}), ...(open && Object.keys(open).length ? { open } : {}) } }
}

/** One thing a change left, as its Undo must find it again: its key, its name, and a file's version. */
interface Left {
  /** ONE NAME PER FILE (Opus R11-S1): the file's index in `p.things`, the one name that holds from the hold to the last press; a row an older build left derives it from the file's name */
  i?: number
  /** its listed key; a file recovered from its writer's journal has none, and the press's own look stands in at the write */
  key?: string
  name: string
  version: string
  folder: boolean
  /** its identity on its disk, and the folder it left's (`FileDone.ids`): absent where the writer could not read them */
  id?: string
  from?: string
}
// The version, as the identity and the folder it left, is the write's own (`FileDone.ids`): a listing read after it may
// already show a co-worker's save, which is no part of this change (Sol R7-S4). A writer from before says none.
const leftOf = (e: FileEntry, ids?: FileDone['ids']): Omit<Left, 'i'> => ({ key: e.key, name: e.name, version: ids?.[e.key]?.version ?? versionOfEntry(e), folder: e.kind === 'folder', ...(ids?.[e.key] ? { id: ids[e.key]!.id, ...(ids[e.key]!.from ? { from: ids[e.key]!.from } : {}) } : {}) })

// ── a change, run or held ─────────────────────────────────────────────

interface Asked {
  verb: FileActVerb
  named: Named
  /** what the verb is sent */
  request: FileAct['request']
  /** each ref in the thread's own words (for make, the folder's): a Drive's things have no path to say them by */
  paths: string[]
  /** the place a move or copy lands in, its folder, and the folder in the thread's words */
  into?: { named: Named; entry: FileEntry; words: string }
  /** a folder going between two computers: its tree as walked on its computer at the hold, by the folder's key */
  trees?: Record<string, CarryTree>
  /** his Undo's way back: each thing's identity on its disk (by the order of the refs) and the folder it goes into's; the write finds them so or leaves them */
  ids?: (string | undefined)[]
  intoId?: string
  /** his Undo's way back: its one operation id, kept on the Result's row before the writer is called (`undoActs`) */
  op?: string
  /** his Undo's way back: each thing's version as its receipt kept it at the change (by the order of the refs); the writer holds it to that, never to a read since */
  versions?: (string | undefined)[]
}

const PAST: Record<Asked['verb'], string> = { make: 'Made', rename: 'Renamed', move: 'Moved', copy: 'Copied', trash: 'Put in Trash' }
const UNDO_LABEL: Record<Asked['verb'], string> = { make: 'Delete it', rename: 'Rename it back', move: 'Move it back', copy: 'Delete the copy', trash: 'Put it back' }

/** The thing each ref names now, as its place lists it; a name that finds nothing is refused in words. */
async function statAll(ctx: ToolCtx, host: string, workspaceId: string, refs: readonly FileRef[], words: readonly string[]): Promise<FileEntry[]> {
  const got = await statEach(ctx, host, workspaceId, refs)
  return got.entries.map((e, i) => {
    if (!e) throw new Error(`${words[i] || 'That'} is not there, or this thread may not reach it.`)
    return e
  })
}

/** Says what the call did to each file a thread's pane can show, once true (work/working.ts): a made, copied, moved or renamed one, or one a held act waits on. */
function report(ctx: ToolCtx, entries: readonly Pick<FileEntry, 'ref' | 'name'>[], effect: WorkingEffect): void {
  for (const e of entries) {
    const kind = e.ref ? threadCanvasOf(e.name) : null
    if (e.ref && kind) ctx.touch?.({ kind, source: e.ref, effect, title: e.name })
  }
}

// Moved or trashed sources can be gone. Their parents, the destination
// and every file returned by the writer must still be inside this job.
function checkJobResult(ctx: WorkCtx, request: FileAct['request'], done: FileDone) {
  if (!jobBound(ctx)) return
  guardJobRefs(ctx, request.refs, true)
  guardJobRefs(ctx, [request.to, ...done.entries.map(refOfEntry)])
}

/** A change through the door: run now in his own place with its Undo, or held as a `file.act` where others can open it. */
async function change(ctx: ToolCtx, workspaceId: string, a: Asked): Promise<WorkToolResult> {
  const { host, place } = a.named
  const me = threadOf(ctx.sessionId)
  const things = await statAll(ctx, host, workspaceId, a.request.refs, a.paths)
  const method = `work.files.${a.verb}`
  let verdict: 'run' | 'hold'
  let far = false
  if (host === ctx.host && isDrive(place)) {
    // Drive says now whether others can open each thing, and the folder it would land in.
    verdict = (await admitDrive(ctx, me, a.verb as FileVerb, { workspaceId, refs: [...a.request.refs], to: a.request.to, name: a.request.name }, method)).verdict
  } else if (host === ctx.host && (!a.into || a.into.named.host === host)) {
    verdict = admitChange(ctx, me, a.verb as FileVerb, { workspaceId, refs: [...a.request.refs], to: a.request.to, name: a.request.name }, method)
  } else {
    // Everything a peer reaches is a library others can open, and a folder on another computer than the files' is
    // one too: the grammar decides what may be asked (a size between computers among it), the rest waits for his press.
    for (const e of things) {
      const no = refusal(place, a.verb as FileVerb, { name: e.name, kind: e.kind, shared: true, ...(e.size !== undefined ? { size: e.size } : {}) }, a.into?.named.place ?? null)
      if (no) throw new Error(no.text)
    }
    // A folder between two computers: walked on its own computer now, its bounds said before anything is held, its tree
    // bound to the card, which says what it holds.
    if (a.into && a.into.named.host !== host && (a.verb === 'copy' || a.verb === 'move') && things.some((e) => e.kind === 'folder')) {
      if (things.length > 1) throw new Error(`Between two computers a folder goes by itself: ${a.verb} ${things.find((e) => e.kind === 'folder')!.name} alone.`)
      const tree = await ask<CarryTree>(ctx, host, 'carryTree', { workspaceId, ref: a.request.refs[0] })
      const no = treeRefusal(things[0]!.name, tree, a.verb)
      if (no) throw new Error(no)
      a = { ...a, trees: { [things[0]!.key]: tree } }
    }
    // A copy out of a place on another computer into the workspace's own folder, his switch on that place on: it changes
    // nothing anyone else sees, so it runs now, as a change in his own place does (`copyFromFar`).
    if (a.verb === 'copy' && a.into && a.into.named.host === ctx.host && copiesOut(place, 'copy', a.into.named.place)) {
      if (things.some((e) => e.kind === 'folder')) throw new Error(`From another computer a copy out takes files, not a folder: copy the files of ${things.find((e) => e.kind === 'folder')!.name}.`)
      verdict = admitWrite(me, { verb: 'copy', from: place, to: a.into.named.place, entry: { name: things[0]!.name, kind: things[0]!.kind } })
      far = verdict === 'run'
    } else verdict = 'hold'
  }
  if (verdict === 'hold') {
    return await hold(ctx, workspaceId, a, things)
  }
  const op = `tool:${randomUUID()}`
  const done = far ? await copyFromFar(ctx, me, { workspaceId, op, host, refs: [...a.request.refs], to: a.request.to! }, method) : await runHere(ctx, me, workspaceId, a, op, method)
  checkJobResult(ctx, a.request, done)
  ctx.db.prepare(`UPDATE work_files_ops SET session_id = ?, seal = ? WHERE id = ?`).run(ctx.sessionId, JSON.stringify(sealsOf(ctx.host, done.entries)), op)
  if (a.verb === 'make') markMade(ctx, workspaceId, ctx.sessionId, done.entries)
  if (a.verb !== 'trash') report(ctx, done.entries, 'write')
  const what = done.entries.map((e) => (pathOf(e) !== null ? wordsIn(place.id === a.into?.named.place.id || !a.into ? place : a.into.named.place, pathOf(e)!) : [a.into ? a.into.words : a.verb === 'make' ? a.paths[0] : dirOfWords(a.paths[0] ?? ''), e.name].filter(Boolean).join('/')))
  const left = done.refused.map((r) => `${r.name}: ${r.text}`)
  if (!done.entries.length && !done.trashed?.length && !done.gone?.length) return fail(left.join('\n') || 'Nothing was done.')
  const shown = a.verb === 'trash' ? things.map((t) => t.name) : what
  const summary = `${PAST[a.verb]} ${names(shown)}${a.into ? ` in ${whereWords(whereOf(a.into.named.place, a.into.words), a.into.named.place.group)}` : ` in ${place.name}`}`
  // What it left, for the thread's head to open in Files (work/threads/record.ts `openOf`).
  const opens = done.entries.flatMap((e) => (e.ref ? [{ ref: e.ref, name: e.name }] : [])).slice(0, 8)
  if (!jobBound(ctx)) ctx.results.add({ sessionId: ctx.sessionId, kind: `file.${a.verb}`, summary, ...(opens.length ? { ref: { at: 'files', workspaceId, files: opens } } : {}), undo: { pillar: 'files', verb: 'files_undo', args: { op }, label: UNDO_LABEL[a.verb] } })
  return {
    ...workText([`${summary}.`, ...(left.length ? [`Not done: ${left.join('; ')}`] : []), `Undo: files_undo with {"op": "${op}"}. The owner can undo it from Results too.`].join('\n')),
    structuredContent: { done: what, refused: done.refused, undo: { op } }
  }
}

/** The verb itself, as this thread, in his own place on this host. */
async function runHere(ctx: ToolCtx, me: Caller, workspaceId: string, a: Asked, op: string, method: string): Promise<FileDone> {
  const r = a.request
  guardJobRefs(ctx, [...r.refs, r.to])
  if (isDrive(a.named.place)) {
    if (a.verb === 'make') return driveMake(ctx, me, { workspaceId, op, at: r.refs[0] as FolderRef, kind: r.kind!, ...(r.name ? { name: r.name } : {}) }, method)
    if (a.verb === 'rename') return driveRename(ctx, me, { workspaceId, op, ref: r.refs[0]!, name: r.name! }, method)
    if (a.verb === 'move') return driveMove(ctx, me, { workspaceId, op, refs: [...r.refs], to: r.to! }, method)
    if (a.verb === 'trash') {
      const workspace = workspaceHere(ctx.db, workspaceId)
      if (!workspace) throw new Error('No such job on this computer.')
      return driveTrash(ctx, me, workspace, [...r.refs], op)
    }
    throw new Error('Nothing can be copied in a Google Drive from here.')
  }
  if (a.verb === 'make') return makeVerb(ctx, me, { workspaceId, op, at: r.refs[0] as FolderRef, kind: r.kind!, ...(r.name ? { name: r.name } : {}) }, method)
  // His Undo's way back, here where only he opens the place now, keeps its bound: each thing and the folder by identity.
  const bound = a.ids || a.intoId ? { origin: { from: 'window' as const, ...(a.ids ? { things: (await statAll(ctx, a.named.host, workspaceId, r.refs, a.paths)).map((e, i) => ({ key: e.key, version: versionOfEntry(e), ...(a.ids![i] ? { id: a.ids![i] } : {}) })) } : {}), ...(a.intoId ? { intoId: a.intoId } : {}) } } : {}
  if (a.verb === 'rename') return renameVerb(ctx, me, { workspaceId, op, ref: r.refs[0]!, name: r.name!, ...bound }, method)
  if (a.verb === 'move') return moveVerb(ctx, me, { workspaceId, op, refs: [...r.refs], to: r.to!, ...bound }, method)
  if (a.verb === 'copy') return copyVerb(ctx, me, { workspaceId, op, refs: [...r.refs], to: r.to! }, method)
  return trashFiles(ctx, me, workspaceId, [...r.refs], op)
}

/** A change others will see: held for his press, bound to each thing as it is now. */
async function hold(ctx: ToolCtx, workspaceId: string, a: Asked, things: FileEntry[], opts: { /** it waits for his press whatever the rule says: what a run with no card could not do in place */ mustPress?: boolean } = {}): Promise<WorkToolResult> {
  const { host, place } = a.named
  const verb = a.verb
  // The card says where the things are now as one folder: things from several folders are held one folder at a time.
  if (new Set(a.paths.map(dirOfWords)).size > 1) return fail('Those are in different folders: move or copy the files of one folder at a time.')
  if (verb === 'copy' || verb === 'move') {
    const taken = await takenIn(ctx, a.into?.named.host ?? host, workspaceId, a.request.to, things.map((t) => t.name))
    if (taken) return fail(`${a.into?.words || 'That folder'} already holds something named ${taken}: rename one first.`)
  }
  if (verb === 'make' && a.request.name) {
    const taken = await takenIn(ctx, host, workspaceId, a.request.refs[0] as FileRef, [a.request.name])
    if (taken) return fail(`${a.paths[0] || place.name} already holds something named ${taken}: give it another name.`)
  }
  const parents = await parentsOf(ctx, a.into?.named.host ?? host, workspaceId, a.request.to)
  const at = a.into?.named.place ?? place
  const payload: FileAct = {
    workspaceId,
    host,
    verb,
    op: a.op ?? `act:${randomUUID()}`,
    request: { ...a.request, refs: [...a.request.refs] },
    digest: changeDigest({ workspaceId, verb, refs: a.request.refs, to: a.request.to, name: a.request.name, kind: a.request.kind, form: a.request.form }),
    things: things.map((e, i) => ({ key: e.key, name: e.name, version: a.versions?.[i] ?? versionOfEntry(e), shared: !!e.shared, folder: e.kind === 'folder', ...(a.trees?.[e.key] ? { tree: a.trees[e.key] } : {}), ...(a.ids?.[i] ? { id: a.ids[i] } : {}) })),
    from: whereOf(place, verb === 'make' ? (a.paths[0] ?? '') : dirOfWords(a.paths[0] ?? '')),
    ...(a.into ? { into: { ...whereOf(a.into.named.place, a.into.words), key: a.into.entry.key, shared: !!a.into.entry.shared, ...(parents ? { parents } : {}), ...(a.intoId ? { id: a.intoId } : {}) } } : {}),
    audience: audienceOf(at, true),
    // From one shared place into another: both ends' audiences; out of a drive with no bin, that its delete is for good.
    ...(a.into && place.shared && at.shared && at.id !== place.id ? { fromAudience: audienceOf(place, true) } : {}),
    ...(verb === 'move' && a.into && at.id !== place.id && place.bin === false ? { noBin: (place.root.at === 'file' ? noBinDrive(place.root.path) : null) ?? place.name } : {}),
    // A team's channel and a network drive open to one set of people as a whole; a OneDrive and a Drive do not.
    // …and only inside one place: there a move is one rename of the thing itself. Into another place, a channel of
    // the same team included, it is a copy and a delete of the original (verbs.ts `moveAcross`). The place is the
    // one each thing truly lies in, as the writer resolves it, not the one it was named through.
    oneAudience: !opts.mustPress && oneAudience(at) && (await liesIn(ctx, workspaceId, a.named, a.request.refs, at))
  }
  // A channel is said with its team: "Esports Staff, Events"; a mapped drive by its letter: "R: Esports".
  if (place.group && place.group !== place.name) payload.from = { ...payload.from, name: `${place.group}, ${place.name}` }
  if (payload.into && at.group && at.group !== at.name) payload.into = { ...payload.into, name: `${at.group}, ${at.name}` }
  if (driveLabel(place)) payload.from = { ...payload.from, name: driveLabel(place)! }
  if (payload.into && driveLabel(at)) payload.into = { ...payload.into, name: driveLabel(at)! }
  // Between two computers each end says its computer: "R: Esports on Purdue PC".
  if (payload.into && a.into && a.into.named.host !== host) {
    const on = (named: Named): string => (named.place.host ? ` on ${named.place.host}` : '')
    payload.from = { ...payload.from, name: `${payload.from.name}${on(a.named)}` }
    payload.into = { ...payload.into, name: `${payload.into.name}${on(a.into.named)}` }
  }
  // His Undo's mark rides only a change that stays with him (a move or a rename back); the hold checks it again.
  if (jobBound(ctx)) return { ...workText(''), structuredContent: { jobHold: payload } }
  const held = ctx.held.create({ kind: 'file.act', sessionId: ctx.sessionId, payload, inline: true, ...(ctx.pressed && fileActStays(payload) ? { pressed: true } : {}), ...(opts.mustPress ? { waits: true } : {}) }) as Ran
  // It stays with him and he asked this thread for the job (or this is his own Undo): it went as it was held, with no card.
  if (held.via === 'asked' || held.via === 'undo') {
    const ran = await ranWithNoCard(ctx, held)
    const names = (ran.structuredContent as { needPress?: string[] } | undefined)?.needPress ?? []
    const keep = things.flatMap((t, i) => (names.includes(t.name) ? [i] : []))
    if (!keep.length) return ran
    // Some went; the rest this disk could move only as a copy and a removal. Those wait for his own press as an item
    // of their own: nothing lets it go but that press, the job's automatic approval included (`waits`).
    // Each kept thing keeps its own identity (`ids` go by the order of the refs): his press moves that very thing.
    const rest = await hold(ctx, workspaceId, { ...a, op: undefined, paths: keep.map((i) => a.paths[i]!), request: { ...a.request, refs: keep.map((i) => a.request.refs[i]!) }, ...(a.ids ? { ids: keep.map((i) => a.ids![i]) } : {}), ...(a.versions ? { versions: keep.map((i) => a.versions![i]) } : {}) }, keep.map((i) => things[i]!), { mustPress: true })
    const waits = (rest.structuredContent as { held?: unknown } | undefined)?.held
    const rested = keep.map((i) => things[i]!.name)
    // The rest could not be held either (a name taken since): said, never dropped.
    return { ...workText([textOf(ran), textOf(rest)].join('\n')), structuredContent: { ...ran.structuredContent, ...(waits !== undefined ? { held: waits, heldNames: rested } : { notHeld: { names: rested, why: textOf(rest) } }) } }
  }
  report(ctx, things, 'held')
  return {
    ...workText(heldChange(held, 'Nothing in the place changed.')),
    structuredContent: { held: held.n ?? held.ref.id }
  }
}

/** A held act as the Outbox hands it back: its number, how it was let go, and how it ended. */
type Ran = { n?: number | null; summary: string; ref: { id: string }; via?: string; state: string; result?: { summary: string; ref?: unknown } | null; error?: string | null; outcomeUnknown?: boolean }

export const NO_CARD = 'It ran with no card: it deletes nothing and the owner asked this thread for the job. Only he undoes it, from Results.'
/** What a thread reads of a change that went with no card: what it did; or why it did not, and whether anything waits. */
async function ranWithNoCard(ctx: ToolCtx, held: Ran): Promise<WorkToolResult> {
  const done = ((await ctx.held.ended(held.ref.id)) ?? ctx.held.get(held.ref.id) ?? held) as Ran
  // Nobody knows whether it went: that one waits in his Outbox, and is not tried again.
  if (done.state === 'failed' && done.outcomeUnknown) return { ...fail(`${done.error ?? 'It did not say how it ended.'} It may or may not have gone: item ${held.n ?? held.ref.id} waits in the owner's Outbox for him to check. Do not try it again.`), structuredContent: { unknown: true } }
  // It could not go without his press after all (this disk would copy and remove): held, as any change that waits.
  if (done.state === 'failed' && done.error?.startsWith(PRESS_AFTER_ALL)) return { ...workText(heldChange(held, 'Nothing in the place changed.')), structuredContent: { held: held.n ?? held.ref.id } }
  if (done.state !== 'sent') return fail(`${done.error ?? 'It did not go.'} Nothing waits on the owner for it.`)
  const item = held.n ?? held.ref.id
  // The first line is what it did; an Undo of many reads that line alone.
  const { needPress, refused, unlisted } = (done.result?.ref as { needPress?: string[]; refused?: { name: string; text: string }[]; unlisted?: string[] } | undefined) ?? {}
  return { ...workText([done.result?.summary ?? held.summary, ...(held.via === 'undo' ? [] : [NO_CARD])].join('\n')), structuredContent: { ran: item, ...(needPress?.length ? { needPress } : {}), ...(refused?.length ? { refused } : {}), ...(unlisted?.length ? { unlisted } : {}) } }
}
const dirOfWords = (words: string): string => words.split('/').slice(0, -1).join('/')
const textOf = (r: WorkToolResult): string => r.content.map((c) => ('text' in c ? c.text : '')).join('\n')
/**
 * Whether every thing a change names truly lies in `place`: by the innermost place that holds its path, as the
 * writer finds it (a place inside another's folder wins), whatever place the thread named it through. A Drive's
 * things lie in the place they were named in.
 */
async function liesIn(ctx: ToolCtx, workspaceId: string, named: Named, refs: readonly FileRef[], place: FilePlace): Promise<boolean> {
  for (const ref of refs) {
    const disk = ref.at === 'file' ? ref.path : null
    const inner = disk !== null ? await innermostOf(ctx, workspaceId, named, disk) : named
    if (inner.place.id !== place.id || inner.host !== named.host) return false
  }
  return true
}

/** Whether everything in a place opens to the same people: a team's channel, a mapped or network drive (`audienceOf`'s "Everyone …"). */
const oneAudience = (place: FilePlace): boolean => place.shared && (place.kind === 'teams' || !!driveLabel(place))

// ── undo ──────────────────────────────────────────────────────────────

/** The most things under a folder its seal names one by one: a bigger one is not sealed, and the owner undoes it. */
const SEAL_MOST = 10_000

/**
 * What a change left at `path` on this disk, as its Undo must find it: a file's inode, size and change time; a
 * folder's inode and the same of everything in it, by its place under the folder. A file put at the name since, a
 * folder of the same name made in its place, or one a file was added to or changed in, seals otherwise. Null when it
 * cannot be read whole (gone, too big).
 */
export function sealOf(path: string): string | null {
  try {
    const top = lstatSync(path)
    const one = (rel: string, st: Stats): string => `${rel}\0${st.ino}:${st.isDirectory() ? 'dir' : `${st.size}:${Math.round(st.mtimeMs)}`}`
    if (!top.isDirectory()) return one('', top)
    const parts = [one('', top)]
    const queue = ['']
    for (let i = 0; i < queue.length; i++) {
      for (const name of readdirSync(join(path, queue[i]!))) {
        const rel = queue[i] ? `${queue[i]}/${name}` : name
        const st = lstatSync(join(path, rel))
        parts.push(one(rel, st))
        if (parts.length > SEAL_MOST) return null
        if (st.isDirectory()) queue.push(rel)
      }
    }
    return createHash('sha256').update(parts.sort().join('\n')).digest('hex')
  } catch {
    return null
  }
}

/** Each thing a change left on this host's own disk, sealed by its key (`sealOf`); a Drive's are checked by Drive itself. */
function sealsOf(host: string, entries: readonly FileEntry[]): Record<string, string | null> {
  const out: Record<string, string | null> = {}
  for (const e of entries) {
    const ref = e.ref ?? e.folder
    if (ref?.at === 'file' && ref.host === host) out[e.key] = sealOf(ref.path)
  }
  return out
}

const UNDO_GONE = 'That change is not one this thread can undo: it is unknown here, or older than a week.'
const UNDO_STALE = (name: string): string => `${name} changed since, so it was left as it is.`
/** His Undo's thing a read did not find where the change left it: not proven changed, so his Undo stays. */
/** His Undo's way back whose writer could not say whether it went: left alone, said, and his Undo stays to ask again. */
/** His Undo's way back whose writer is still at it (a peer or the guest has not finished): left alone this press, and his Undo stays to ask again. */
const UNDO_RUNNING = (list: string): string => `${list} ${list.includes(' and ') ? 'are' : 'is'} still going back, so nothing more was done to ${list.includes(' and ') ? 'them' : 'it'} for now.`
const UNDO_UNKNOWN = (list: string): string => `It is not known whether ${list} went back, so nothing more was done to ${list.includes(' and ') ? 'them' : 'it'}.`
const UNDO_UNFOUND = (name: string): string => `${name} could not be found where the change left it, so it was left as it is.`
/** The writer put it back; the look after could not place it (Sol R9-S1): a note on the success, never a refusal. */
const UNDO_UNREAD = (name: string): string => `${name} went back, but where it lies now could not be read.`
/** A forward file whose answer was lost and whose writer cannot answer yet (Sol R10-S1): its record and the Undo stay. */
const FORWARD_UNKNOWN = (name: string): string => `It is not known whether ${name} moved, so nothing more was done to it.`
/** Test seam: `afterLook` runs once his Undo has looked at what an act left, before it asks the writer (a save by another there). */
export const undoSeams: { afterLook?: () => Promise<void> | void } = {}
/** His Undo's thing whose receipt holds no identity to prove it by: never moved by name in its place. */
const UNDO_UNPROVED = (name: string): string => `${name} could not be checked as the one the change moved, so it was left as it is.`
/** The door answered `hold`: the place became one others can open since the change, so an Undo would change it for them. */
const UNDO_SHARED = 'Others can open it now, so the owner changes it back himself.'
/** A change made before its things were sealed, or one too big to seal: what it left cannot be proved the same. */
const UNDO_UNSEALED = (name: string): string => `What this change left in ${name} cannot be checked, so the owner changes it back himself.`

/** The inverse of a change a `files_*` tool ran in his own place, refused for any file that is no longer the one the change left. */
async function undo(ctx: ToolCtx, workspaceId: string, op: string): Promise<WorkToolResult> {
  if (!op.startsWith('tool:')) return fail(UNDO_GONE)
  // A thread undoes its own change alone: another thread's op is as unknown to it as one never made.
  const row = ctx.db.prepare(`SELECT verb, refs, state, result, seal FROM work_files_ops WHERE id = ? AND workspace_id = ? AND session_id = ?`).get(op, workspaceId, ctx.sessionId) as { verb: string; refs: string; state: string; result: string | null; seal: string | null } | undefined
  if (!row || row.state !== 'done' || !row.result) return fail(UNDO_GONE)
  const done = JSON.parse(row.result) as FileDone
  const asked = JSON.parse(row.refs) as { ref?: FileRef; refs?: FileRef[] }
  const me = threadOf(ctx.sessionId)
  const back = `tool:${randomUUID()}`
  if (row.verb === 'trash') {
    const workspace = workspaceHere(ctx.db, workspaceId)
    if (!workspace || !done.trashed?.length) return fail(UNDO_GONE)
    // Put back changes the place it goes back to as a delete there does: where others can open it now, the owner does it.
    if (await restoresShared(ctx, workspaceId, done.trashed)) return fail(UNDO_SHARED)
    const put = await restoreRows(ctx, me, workspace, done.trashed, back)
    checkJobResult(ctx, { refs: [] }, put)
    return answerOf('Put back', put)
  }
  if (done.entries.some(inDrive)) return undoDrive(ctx, workspaceId, row.verb, done, back, (asked as { to?: FolderRef }).to)
  // Each thing the change left must still be as it left it: by its listing, and by its seal (its inode, and a folder's
  // every member), so a file or folder put at its name since, or a file added to a folder it made, is never taken.
  const left = done.entries.filter((e) => pathOf(e) !== null)
  const seals = row.seal ? (JSON.parse(row.seal) as Record<string, string | null>) : null
  const unsealed = left.find((e) => !seals?.[e.key])
  if (unsealed) return fail(UNDO_UNSEALED(unsealed.name))
  const now = await ask<{ entries: (FileEntry | null)[] }>(ctx, ctx.host, 'stat', { workspaceId, refs: left.map(refOfEntry) })
  const stale = left.filter((e, i) => !now.entries[i] || now.entries[i]!.key !== e.key || (e.kind !== 'folder' && versionOfEntry(now.entries[i]!) !== versionOfEntry(e)) || sealOf(pathOf(e)!) !== seals![e.key])
  if (stale.length) return fail(stale.map((e) => UNDO_STALE(e.name)).join(' '))
  const method = 'work.files.undo'
  if (row.verb === 'make' || row.verb === 'copy') {
    const refs = left.map(refOfEntry)
    if (admitChange(ctx, me, 'trash', { workspaceId, refs }, method) === 'hold') return fail(UNDO_SHARED)
    const trashed = await trashFiles(ctx, me, workspaceId, refs, back)
    checkJobResult(ctx, { refs }, trashed)
    return answerOf('Put in Trash', trashed, left.map((e) => e.name))
  }
  if (row.verb === 'rename') {
    const was = asked.ref ? canvasSourcePath(asked.ref as CanvasSource) ?? (asked.ref as { path?: string }).path : null
    if (!was || !left[0]) return fail(UNDO_GONE)
    if (admitChange(ctx, me, 'rename', { workspaceId, refs: [refOfEntry(left[0])], name: basename(was) }, method) === 'hold') return fail(UNDO_SHARED)
    const renamed = await renameVerb(ctx, me, { workspaceId, op: back, ref: refOfEntry(left[0]), name: basename(was) }, method)
    checkJobResult(ctx, { refs: [refOfEntry(left[0])] }, renamed)
    return answerOf('Renamed back', renamed)
  }
  if (row.verb === 'move') {
    // Each thing back to the folder it came from: by the move's own record of where each came from, or, for a move
    // recorded before it kept one, by its name where no other thing of that name was asked to move.
    const moved = (done as MoveDone).moved
    const named = (asked.refs ?? []).map((r) => (r as { path: string }).path)
    const once = (name: string): string | null => {
      const from = named.filter((path) => basename(path) === name)
      return from.length === 1 ? dirname(from[0]!) : null
    }
    const out: FileDone = { entries: [], refused: [], op: back }
    for (const e of left) {
      const was = moved ? moved.find((m) => m.to === pathOf(e))?.from : undefined
      const dir = moved ? (was === undefined ? null : dirname(was)) : once(e.name)
      if (!dir) {
        out.refused.push({ name: e.name, text: UNDO_GONE })
        continue
      }
      const to: FolderRef = { at: 'file', host: ctx.host, path: dir }
      // Others can open it, or the folder it went back to, now: the owner changes it back himself.
      if (admitChange(ctx, me, 'move', { workspaceId, refs: [refOfEntry(e)], to }, method) === 'hold') {
        out.refused.push({ name: e.name, text: UNDO_SHARED })
        continue
      }
      const got = await moveVerb(ctx, me, { workspaceId, op: `${back}:${out.entries.length + out.refused.length}`, refs: [refOfEntry(e)], to }, method)
      checkJobResult(ctx, { refs: [refOfEntry(e)], to }, got)
      out.entries.push(...got.entries)
      out.refused.push(...got.refused)
    }
    return answerOf('Moved back', out)
  }
  return fail(UNDO_GONE)
}

/** What an undo did. A delete answers Trash rows, not entries: `trashed` names what it put there. */
function answerOf(past: string, done: FileDone, trashed: readonly string[] = []): WorkToolResult {
  const left = done.refused.map((r) => `${r.name}: ${r.text}`)
  const gone = new Set(left.map((l) => l.slice(0, l.indexOf(':'))))
  const shown = done.entries.length ? done.entries.map((e) => e.name) : done.trashed?.length ? trashed.filter((n) => !gone.has(n)) : []
  if (!shown.length) return fail(left.join(' ') || 'Nothing was undone.')
  return workText(`${past}: ${shown.join(', ')}.${left.length ? ` Not done: ${left.join('; ')}` : ''}`)
}

const inDrive = (e: Pick<FileEntry, 'ref' | 'folder'>): boolean => e.ref?.at === 'google' || e.folder?.at === 'drive'

/**
 * The inverse of a change a tool ran in a Google Drive of his: a made thing to Drive's bin through Trash, a rename
 * back to the name it had, a move back to the folder it came from (`before`, which Drive's ids need in place of a
 * path). Each thing must still be as the change left it, and the way back passes the door again: one others can open
 * by now is refused, not held.
 */
async function undoDrive(ctx: ToolCtx, workspaceId: string, verb: string, done: DriveDone, back: string, movedTo?: FolderRef): Promise<WorkToolResult> {
  const me = threadOf(ctx.sessionId)
  const method = 'work.files.undo'
  const left = done.entries.filter(inDrive)
  const refs = left.map(refOfEntry)
  const now = await ask<{ entries: (FileEntry | null)[] }>(ctx, ctx.host, 'stat', { workspaceId, refs })
  const stale = left.filter((e, i) => !now.entries[i] || now.entries[i]!.key !== e.key || now.entries[i]!.name !== e.name || (e.kind !== 'folder' && versionOfEntry(now.entries[i]!) !== versionOfEntry(e)))
  // A thing a move took must still lie in the folder it went to, and there alone: one a coauthor moved again since
  // (a folder above all, whose version says nothing of where it is) is left where he put it.
  if (verb === 'move' && movedTo?.at === 'drive') {
    for (const e of left) {
      if (stale.includes(e)) continue
      const account = (e.ref?.at === 'google' ? e.ref.account : (e.folder as { account: string }).account)!
      const id = e.ref?.at === 'google' ? e.ref.fileId : (e.folder as { folderId: string }).folderId
      const target = movedTo.folderId === DRIVE_ROOT ? 'root' : movedTo.folderId
      const item = await driveFacts(ctx, account, id).catch(() => null)
      const parent = item?.parents.length === 1 ? item.parents[0]! : null
      // My Drive's own top is no folder TempCode can see: there, a parent it cannot see is that top.
      const there = parent !== null && (parent === target || (target === 'root' && !(await driveFacts(ctx, account, parent).catch(() => null))))
      if (!there) stale.push(e)
    }
  }
  if (stale.length) return fail(stale.map((e) => UNDO_STALE(e.name)).join(' '))
  const ownOnly = async (v: FileVerb, p: { refs: FileRef[]; to?: FolderRef; name?: string }): Promise<void> => {
    if ((await admitDrive(ctx, me, v, { workspaceId, ...p }, method)).verdict === 'hold') throw new Error(UNDO_SHARED)
  }
  if (verb === 'make' || verb === 'copy') {
    const workspace = workspaceHere(ctx.db, workspaceId)
    if (!workspace) return fail(UNDO_GONE)
    await ownOnly('trash', { refs })
    return answerOf('Put in Trash', await driveTrash(ctx, me, workspace, refs, back), left.map((e) => e.name))
  }
  if (verb === 'rename') {
    const was = done.before?.find((b) => b.key === left[0]?.key)
    if (!was) return fail(UNDO_GONE)
    await ownOnly('rename', { refs: [refs[0]!], name: was.name })
    return answerOf('Renamed back', await driveRename(ctx, me, { workspaceId, op: back, ref: refs[0]!, name: was.name }, method))
  }
  if (verb === 'move') {
    const out: FileDone = { entries: [], refused: [], op: back }
    for (const [i, e] of left.entries()) {
      const was = done.before?.find((b) => b.key === e.key)
      // A thing that was in that folder already did not move.
      if (!was) continue
      const account = (e.ref?.at === 'google' ? e.ref.account : (e.folder as { account: string }).account)!
      // Back to the folder it came from; one TempCode cannot see (My Drive's own top among them) is the place's top.
      const parent = was.parents[0] && (await driveFacts(ctx, account, was.parents[0])) ? was.parents[0] : 'root'
      const to: FolderRef = { at: 'drive', account, folderId: parent }
      try {
        await ownOnly('move', { refs: [refs[i]!], to })
        const got = await driveMove(ctx, me, { workspaceId, op: `${back}:${i}`, refs: [refs[i]!], to }, method)
        out.entries.push(...got.entries)
        out.refused.push(...got.refused)
      } catch (err) {
        out.refused.push({ name: e.name, text: errorText(err) })
      }
    }
    return answerOf('Moved back', out)
  }
  return fail(UNDO_GONE)
}

// ── search, until the pillar's own search lands (F4) ──────────────────

const SEARCH_FOLDERS = 300
export const SEARCH_HITS = 50

/**
 * What this host's own search finds for a thread (`work.files.search`, search.ts: the names table, the workspace's
 * folder and the libraries on this disk, each with its deadline; the VM woken first, and named when it stayed
 * asleep), each hit with the place it lives in. `only`: one place of this host. `missed`, when given, takes the
 * places the search could not reach (a VM that did not wake), so the answer never reads as "nothing matched" there.
 */
async function searchHere(ctx: ToolCtx, workspaceId: string, query: string, places: Named[], only?: Named, missed?: string[]): Promise<{ named: Named; entry: FileEntry }[]> {
  const page = await ask<FilesListing>(ctx, ctx.host, 'search', { workspaceId, query, ...(only ? { filter: { places: [only.place.id] } } : {}) })
  if (missed && page.asleep?.length) missed.push(...page.asleep)
  const byId = new Map(places.map((named) => [named.place.id, named]))
  return page.entries.flatMap((entry) => {
    const named = only ?? (entry.where ? byId.get(entry.where.place) : undefined)
    return named ? [{ named, entry }] : []
  }).slice(0, SEARCH_HITS)
}

/** How long a walk by name may take before it answers what it found: a folder on a network drive over a VPN is seconds a look. A test shortens it. */
export const searchWalk = { ms: 20_000 }

/** What a walk by name found, and why it stopped short, if it did: its time, its folders, or a stop asked of it. */
interface Walked {
  hits: { named: Named; entry: FileEntry }[]
  folders: number
  short: 'time' | 'folders' | 'stopped' | null
  ms: number
}

/**
 * Names that hold every word of the query, walked folder by folder from a place's top (or `from`, a folder in it):
 * for a place on another computer or in the Windows VM, which this host's search does not reach. Held to
 * `searchWalk.ms`: each folder's look races what time is left, so one slow look never holds it past the bound, and
 * it answers what it found with how far it got. A stop asked of the call ends it the same way.
 */
async function searchByName(ctx: ToolCtx, workspaceId: string, query: string, within: Named[], from?: FolderRef, ms = searchWalk.ms): Promise<Walked> {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  const hits: Walked['hits'] = []
  const began = Date.now()
  const until = began + ms
  let folders = 0
  let short: Walked['short'] = null
  const late = Symbol('late')
  const inTime = <T,>(p: Promise<T>): Promise<T | typeof late> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = new Promise<typeof late>((done) => {
      timer = setTimeout(() => done(late), Math.max(0, until - Date.now()))
      ctx.signal.addEventListener('abort', () => done(late), { once: true })
    })
    return Promise.race([p, stop]).finally(() => clearTimeout(timer))
  }
  walk: for (const named of within) {
    const queue: FolderRef[] = [from ?? named.place.root]
    while (queue.length && hits.length < SEARCH_HITS) {
      if (folders >= SEARCH_FOLDERS) {
        short = 'folders'
        break walk
      }
      const at = queue.shift()!
      folders++
      let cursor: string | undefined
      do {
        const page = ctx.signal.aborted || Date.now() >= until ? late : await inTime(ask<FilesListing>(ctx, named.host, 'list', { workspaceId, at, ...(cursor ? { cursor } : {}) }))
        if (page === late) {
          short = ctx.signal.aborted ? 'stopped' : 'time'
          folders--
          break walk
        }
        for (const e of page.entries) {
          if (e.kind === 'folder' && e.folder) queue.push(e.folder)
          const name = e.name.toLowerCase()
          if (terms.every((t) => name.includes(t)) && hits.length < SEARCH_HITS) hits.push({ named, entry: e })
        }
        cursor = page.next
      } while (cursor && hits.length < SEARCH_HITS)
    }
  }
  return { hits, folders, short, ms: Date.now() - began }
}

/** How far a walk got when it stopped short, in one line a thread acts on. */
export function walkedWords(w: Pick<Walked, 'folders' | 'short' | 'ms'>): string | null {
  if (!w.short) return null
  const n = `${w.folders} folder${w.folders === 1 ? '' : 's'}`
  if (w.short === 'stopped') return `Stopped after ${n}.`
  if (w.short === 'folders') return `Searched ${n}, the most one search looks in. Narrow it to a folder with \`path\`.`
  return `Searched ${n} in ${Math.round(w.ms / 1000)} s and stopped. Narrow it to a folder with \`path\`.`
}

// ── the tools ─────────────────────────────────────────────────────────

const Place = z.string().min(1).max(200).describe('A place, by the id or the name files_places answers.')
const Host = z.string().max(200).optional().describe('The host files_places names, only when two computers have a place of that name.')
const PathIn = z.string().max(4096).describe('A path inside the place, with forward slashes (Events/Poster.png); empty for its top.')

/** The thread's workspace, or the refusal for a Work Chat. */
const workspaceOf = (ctx: ToolCtx): string => {
  if (!ctx.scope.workspaceId) throw new Error(NO_PLACE_IN_CHAT)
  return ctx.scope.workspaceId
}

/**
 * Where a move or copy lands: the place on the host the thread named (`to.host`); else on the files' own host when it
 * has a place of that name, else on whichever of his computers has one (a copy between two computers).
 */
async function intoNamed(ctx: ToolCtx, workspaceId: string, to: { place: string; path: string; host?: string }, from: Named): Promise<Awaited<ReturnType<typeof folderNamed>>> {
  if (to.host) return folderNamed(ctx, workspaceId, to.place, to.path, to.host)
  try {
    return await folderNamed(ctx, workspaceId, to.place, to.path, from.host)
  } catch (err) {
    if (!(err instanceof Error) || err.message !== NO_SUCH_PLACE(to.place)) throw err
    return folderNamed(ctx, workspaceId, to.place, to.path)
  }
}

/** A folder the thread named, located for it: a move, copy or New lands there. */
async function folderNamed(ctx: ToolCtx, workspaceId: string, place: string, path: string, host?: string): Promise<{ named: Named; entry: FileEntry; ref: FolderRef; words: string }> {
  const asked = await placeNamed(ctx, workspaceId, place, host)
  const ref = (await refOf(ctx, workspaceId, asked, path)) as FolderRef
  const [entry] = await statAll(ctx, asked.host, workspaceId, [ref], [path || asked.place.name])
  if (entry!.kind !== 'folder') throw new Error(`${path} is a file, not a folder.`)
  // The place the folder truly lies in: a shortcut in My files, named through My OneDrive, is its team's folder.
  const disk = ref.at === 'file' ? ref.path : null
  const named = disk !== null ? await innermostOf(ctx, workspaceId, asked, disk) : asked
  const words = named === asked || disk === null ? path.split(/[\\/]+/).filter(Boolean).join('/') : wordsIn(named.place, disk)
  return { named, entry: entry!, ref, words }
}

/** Of the places on `named`'s host, the one whose top folder holds `path` most closely (a place inside another's folder wins). */
async function innermostOf(ctx: ToolCtx, workspaceId: string, named: Named, path: string): Promise<Named> {
  const low = (p: string): string => p.replace(/[\\/]+$/, '').toLowerCase()
  const inside = (top: string): boolean => low(path) === low(top) || low(path).startsWith(`${low(top)}${sepOf(named.place, top)}`)
  const { named: all } = await allPlaces(ctx, workspaceId, named.host)
  const tops = all.filter((n) => n.place.root.at === 'file' && inside((n.place.root as { path: string }).path))
  tops.sort((a, b) => (b.place.root as { path: string }).path.length - (a.place.root as { path: string }).path.length)
  return tops[0] ?? named
}
const wordsOf = (path: string): string => path.split(/[\\/]+/).filter(Boolean).join('/')

const tool = <S extends z.ZodRawShape>(t: { name: string; description: string; input: S; readOnly: boolean; run(a: z.infer<z.ZodObject<S>>, ctx: ToolCtx, workspaceId: string): Promise<WorkToolResult> }): WorkTool => ({
  name: t.name,
  description: t.description,
  input: z.object(t.input),
  readOnly: t.readOnly,
  run: async (args, ctx) => {
    try {
      const job = await jobTool(ctx, t.name, args)
      if (job) return job
      return await t.run(args as z.infer<z.ZodObject<S>>, ctx, workspaceOf(ctx))
    } catch (err) {
      return fail(errorText(err))
    }
  }
})

const HELD_RULE = 'In his own places it runs at once and can be undone. In a place others can open, a rename and a new folder run at once, with no card, when the owner asked this thread for the job, and so does a move to another folder of the same place (the same channel, the same network drive); only he undoes them, from Results. A delete, a new file, a copy, a move into another place (another channel too, out of a shared place, between computers) or anywhere in a OneDrive or a shared Google Drive, and any change in a thread he did not ask, is held for his press, bound to the file as it is now.'
/** Who can open what is in a Google Drive, as files_places says it: each thing by its own sharing. */
const DRIVE_WHO = 'Each file by its own sharing in Google Drive: a change to one others can open waits for the owner.'

/** The words a file found by name or by place and path refuses with, as files_open says them. */
async function fileNamed(ctx: ToolCtx, workspaceId: string, a: { place?: string | undefined; path?: string | undefined; name?: string | undefined; host?: string | undefined }): Promise<{ named: Named; path: string }> {
  if (a.place && a.path) return { named: await placeNamed(ctx, workspaceId, a.place, a.host), path: a.path }
  if (!a.name) throw new Error('Name the file by `place` and `path`, or by `name`.')
  const hits = (await searchHere(ctx, workspaceId, a.name, (await allPlaces(ctx, workspaceId, ctx.host)).named)).filter((h) => h.entry.kind !== 'folder')
  const exact = hits.filter((h) => h.entry.name.toLowerCase() === a.name!.trim().toLowerCase())
  const pick = exact.length === 1 ? exact : hits
  if (!pick.length) throw new Error(`No file named like "${a.name}": list a place with files_list.`)
  if (pick.length > 1) throw new Error(`Several files match; name one by place and path:\n${JSON.stringify(pick.slice(0, 20).map((h) => ({ place: h.named.place.id, file: wordsIn(h.named.place, pathOf(h.entry)!) })), null, 1)}`)
  return { named: pick[0]!.named, path: wordsIn(pick[0]!.named.place, pathOf(pick[0]!.entry)!) }
}

/** What a file attached to a mail may weigh: a whole mail takes 25 MB (LifeOS's MAIL_SEND_LIMIT). */
export const ATTACH_MAX = 25 * 1024 * 1024
const TOO_HEAVY = (name: string): string => `${name} is over 25 MB, more than a mail can carry.`

/**
 * A job file's bytes for a held mail draft (mail_attach, docs/agents/work-mail.md "Attachments"): found as files_open
 * finds it and located for the thread first, so it reaches only what its job reaches. The host reads the bytes for
 * the draft and never hands them to the model; a shared library and the VM are read too, since the bytes go only into
 * a draft that waits for his press. A file on another computer is read by that computer, under the thread's fence there.
 */
export async function jobFileBytes(ctx: ToolCtx, workspaceId: string, a: { place?: string | undefined; path?: string | undefined; name?: string | undefined; host?: string | undefined }): Promise<{ name: string; data: Buffer; shared: boolean }> {
  const { named, path } = await fileNamed(ctx, workspaceId, a)
  if (isDrive(named.place)) throw new Error('A Google Drive file is not attached from here: save it to the workspace folder first (files_copy).')
  const ref = refIn(named.place, path)
  const name = path.split('/').filter(Boolean).pop() ?? path
  // Others can open what is in the place (a Teams or OneDrive library, a shared folder): its bytes are theirs too.
  const shared = named.place.shared
  if (named.host !== ctx.host) {
    const sink = bytesSink()
    let total = 0
    await farBytes((params) => ctx.peer(named.host).call('office', 'filesRead', { source: ref, as: 'bytes', ...params }) as Promise<FarPiece>, sink, (_done, size) => {
      total = size
      if (size > ATTACH_MAX) throw new Error(TOO_HEAVY(name))
    })
    const data = sink.bytes()
    if (Math.max(total, data.length) > ATTACH_MAX) throw new Error(TOO_HEAVY(name))
    return { name, data, shared }
  }
  const at = locate(ctx, threadOf(ctx.sessionId), workspaceId, ref, 'work.mail.attach')
  if (at.in === 'place' || at.in === 'drive') throw new Error('That is a place or a folder, not a file.')
  if (at.in === 'library' && at.library.vm) {
    const parts: Buffer[] = []
    let version: string | undefined
    for (let offset = 0; ; ) {
      const got = await vmReadVersioned(at.path, offset, 4 * 1024 * 1024, version, ctx.signal)
      version = got.version
      const buf = Buffer.from(got.data, 'base64')
      parts.push(buf)
      offset += buf.length
      if (offset > ATTACH_MAX) throw new Error(TOO_HEAVY(name))
      if (got.end || !buf.length) break
    }
    return { name, data: Buffer.concat(parts), shared: true }
  }
  const stat = statSync(at.path)
  if (!stat.isFile()) throw new Error('That is a folder, not a file.')
  if (stat.size > ATTACH_MAX) throw new Error(TOO_HEAVY(name))
  return { name, data: await readWhole(at.path), shared: shared || at.in === 'library' }
}

export const filesTools: WorkTool[] = [
  tool({
    name: 'files_places',
    description: "The job place, when listed, is the folder on the home computer. The folder place is local scratch space or the original folder of a folded copy, named for this computer. Lists the places this workspace's files live in, on this computer and on each computer the workspace may use: its own folder, Teams and OneDrive libraries, and a Google Drive per Google account of the workspace (only the files Docket made or the owner picked). Each has an id the other files_* tools take, says who else can open what is in it, and says what this thread may do there (`may`: list, read, copy out), with why not. Only the owner changes those, in Settings; a thread cannot.",
    input: {},
    readOnly: true,
    run: async (_a, ctx, workspaceId) => {
      const { named, failed } = await allPlaces(ctx, workspaceId)
      const home = jobHome(ctx, workspaceId)
      const local = named.map(({ host, place }) => ({
        place: place.id,
        name: home && host === ctx.host && place.id === PLACE.folder && !foldedHere(ctx.db, workspaceId) ? 'Thread scratch folder' : place.group && place.group !== place.name ? `${place.group}, ${place.name}` : place.name,
        ...(host !== ctx.host ? { host } : {}),
        who: place.kind === 'drive' ? DRIVE_WHO : place.shared ? audienceOf(place, true) : 'Only the owner and his threads.',
        ...(place.state.state !== 'ok' ? { state: place.state.state } : {}),
        may: mayIn(place, host !== ctx.host)
      }))
      const rows = home ? [await jobPlace(ctx, home), ...local] : local
      return { ...workText(JSON.stringify({ places: rows, ...(failed.length ? { failed } : {}) }, null, 1)), structuredContent: { places: rows } }
    }
  }),
  tool({
    name: 'files_list',
    description: 'Lists one folder of a place: its folders first, then its files, 500 a page (pass `cursor` for the next). A file is named by its path inside the place.',
    input: { place: Place, path: PathIn.default(''), host: Host, cursor: z.string().max(2000).optional().describe('The `next` token files_list answered for this place and folder.') },
    readOnly: true,
    run: async (a, ctx, workspaceId) => {
      const named = await placeNamed(ctx, workspaceId, a.place, a.host)
      const page = await ask<FilesListing>(ctx, named.host, 'list', { workspaceId, at: a.path ? await refOf(ctx, workspaceId, named, a.path) : named.place.root, ...(a.cursor ? { cursor: a.cursor } : {}) })
      if (page.stale) return fail('The folder changed while it was read: list it again from the start.')
      const entries = page.entries.map((e) => line(named.place, e, hisZone(ctx), wordsOf(a.path)))
      return { ...workText(JSON.stringify({ entries, ...(page.next ? { cursor: page.next } : {}) }, null, 1)), structuredContent: { entries } }
    }
  }),
  tool({
    name: 'files_search',
    description: "Finds files and folders by name (every word of `query` in the name, any case), and by the words in the small text files of the workspace's folder, in this computer's places (without `place`), or in one place, or one folder of it (`path`). 50 at most. A place on another computer is looked through folder by folder for 20 s at most; the answer says how far it got.",
    input: { query: z.string().min(1).max(200), place: Place.optional(), path: PathIn.optional().describe('A folder inside `place` to search under; empty or left out for the whole place.'), host: Host },
    readOnly: true,
    run: async (a, ctx, workspaceId) => {
      // This host's places are searched as his window's search is. A place in the Windows VM or on another computer is
      // walked, and only when named: each folder there is a call that may wake a machine.
      const one = a.place ? await placeNamed(ctx, workspaceId, a.place, a.host) : null
      if (a.path && !one) return fail('A `path` is a folder of a place: name the place too.')
      // A folder of a place, or a place on another computer or in the VM: walked, held to its time.
      // A VM place of this host is woken before the walk's deadline starts (Sol S2).
      if (one?.place.vm && one.host === ctx.host) await wakeVmFor({ ctx })
      const walk = one && (jobBound(ctx) || a.path || one.host !== ctx.host || one.place.vm) ? await searchByName(ctx, workspaceId, a.query, [one], a.path ? ((await refOf(ctx, workspaceId, one, a.path)) as FolderRef) : undefined) : null
      const missed: string[] = []
      const hits = walk ? walk.hits : await searchHere(ctx, workspaceId, a.query, (await allPlaces(ctx, workspaceId, ctx.host)).named, one ?? undefined, missed)
      const found = hits.map((h) => ({ place: h.named.place.id, ...(h.named.host !== ctx.host ? { host: h.named.host } : {}), ...line(h.named.place, h.entry, hisZone(ctx)) }))
      const short = walk ? walkedWords(walk) : null
      // The places the search could not reach are named, found or not: "nothing" there is not known (Sol R1-S17).
      const notSearched = missed.length ? `Not searched: ${[...new Set(missed)].join(', ')} in the Windows VM, which did not wake; search there again later.` : null
      const text = found.length
        ? JSON.stringify({ found, ...(short ? { stopped: short } : {}), ...(notSearched ? { notSearched } : {}) }, null, 1)
        : `Nothing named like "${a.query}"${short || notSearched ? ' so far' : ''}.${short ? ` ${short}` : ''}${notSearched ? ` ${notSearched}` : ''}`
      return { ...workText(text), structuredContent: { found, ...(short ? { stopped: short } : {}), ...(notSearched ? { notSearched } : {}) } }
    }
  }),
  tool({
    name: 'files_open',
    description: "To retry a failed save, use the exact Save again arguments in files_places. Opens a file beside this thread, in its canvas, as canvas_open does: by `place` and `path`, or by `name` alone (it is found by name first; when several match, nothing opens and they are listed: call again with the chosen place and path).",
    input: { place: Place.optional(), saveAgain: z.string().min(1).max(100).optional(), path: PathIn.optional(), name: z.string().min(1).max(500).optional().describe('A file name to find, when place and path are left out.'), host: Host },
    readOnly: false,
    run: async (a, ctx, workspaceId) => {
      let named: Named
      let path: string
      if (a.place && a.path) {
        named = await placeNamed(ctx, workspaceId, a.place, a.host)
        path = a.path
      } else if (a.name) {
        const hits = (await searchHere(ctx, workspaceId, a.name, (await allPlaces(ctx, workspaceId, ctx.host)).named)).filter((h) => h.entry.kind !== 'folder')
        const exact = hits.filter((h) => h.entry.name.toLowerCase() === a.name!.trim().toLowerCase())
        const pick = exact.length === 1 ? exact : hits
        if (!pick.length) return fail(`No file named like "${a.name}": list a place with files_list.`)
        if (pick.length > 1) return fail(`Several files match; open one by place and path:\n${JSON.stringify(pick.slice(0, 20).map((h) => ({ place: h.named.place.id, file: wordsIn(h.named.place, pathOf(h.entry)!) })), null, 1)}`)
        named = pick[0]!.named
        path = wordsIn(named.place, pathOf(pick[0]!.entry)!)
      } else {
        return fail('Name the file by `place` and `path`, or by `name`.')
      }
      if (named.host !== ctx.host) return openFar(ctx, workspaceId, named, path)
      if (isDrive(named.place)) {
        const google = await refOf(ctx, workspaceId, named, path)
        if (google.at !== 'google') return fail('That is a folder: list it with files_list.')
        locate(ctx, threadOf(ctx.sessionId), workspaceId, google, 'work.files.open')
        const seat = await googleSeatOf(ctx, google.account, google.fileId)
        const item = ctx.canvas.open(ctx.canvas.paneOf(ctx.sessionId), seat.kind, seat.source, seat.name)
        googleSeated(ctx, seat, item.id)
        return { ...workText(`Opened ${item.title} (${item.id}) beside this thread. Read and change it with the google_* tools.`), structuredContent: { item: { id: item.id, kind: item.kind, title: item.title } } }
      }
      const ref = refIn(named.place, path)
      const at = locate(ctx, threadOf(ctx.sessionId), workspaceId, ref, 'work.files.open')
      if (at.in === 'place' || at.in === 'drive') return fail('A place is listed, not opened.')
      const name = at.path.slice(Math.max(at.path.lastIndexOf('/'), at.path.lastIndexOf('\\')) + 1)
      const made = openAs(ctx, at, name)
      const item = ctx.canvas.open(ctx.canvas.paneOf(ctx.sessionId), made.kind, made.source, name)
      return { ...workText(`Opened ${item.title} (${item.id}) beside this thread.`), structuredContent: { item: { id: item.id, kind: item.kind, title: item.title } } }
    }
  }),
  tool({
    name: 'files_make',
    description: `Makes a new ${FILE_MAKE_KINDS.join(', ')} in a folder of a place, in the form that place keeps (a .tcdoc in the workspace's folder, a .docx in Teams), named for its kind unless you name it. \`form\` asks for Docket's own document or sheet in a Teams or OneDrive library on a computer's disk, only when the owner asked for one: teammates cannot open it in Teams. ${HELD_RULE} Its row is marked as made by this thread until the owner opens it.`,
    input: { place: Place, path: PathIn.default('').describe('The folder inside the place, with forward slashes; empty for its top.'), kind: z.enum(FILE_MAKE_KINDS), form: z.enum(OWN_FORMS).optional(), name: z.string().min(1).max(200).optional(), host: Host },
    readOnly: false,
    run: async (a, ctx, workspaceId) => {
      const into = await folderNamed(ctx, workspaceId, a.place, a.path, a.host)
      // A held make shows the name it will take; one that runs now takes the next free name there.
      const name = a.name?.trim() || undefined
      const kind = a.kind as FileMakeKind
      // Our own form where the place does not keep it is refused here, in the door's own sentence, before any card;
      // asked where it is the place's own already (the workspace's folder), it is a plain New.
      if (a.form) formAsked(into.named.place, kind, a.form)
      const form = a.form && a.form !== formIn(into.named.place, kind) ? a.form : undefined
      return change(ctx, workspaceId, { verb: 'make', named: into.named, paths: [into.words], request: { refs: [into.ref], kind, ...(form ? { form } : {}), ...(name ? { name: withForm(into.named.place, kind, name, form) } : {}) } })
    }
  }),
  tool({
    name: 'files_move',
    description: `Moves files or folders into a folder, or renames one (give \`name\` and leave \`to\` out). A move between places is a copy, a check, then the source to Trash. Into a folder on another of his computers (\`to.host\`), files of 1 GB at most go one by one, each original deleted on its own computer only once its copy there is checked. ${HELD_RULE}`,
    input: {
      place: Place,
      paths: z.array(PathIn.min(1)).min(1).max(100).describe('What to move, each a path inside `place`.'),
      to: z.object({ place: Place, path: PathIn.default(''), host: Host }).optional().describe('The folder to move them into: its place and its path there, empty for the top. Leave it out for a rename.'),
      name: z.string().min(1).max(500).optional().describe('A new name, for a rename of one thing in its own folder.'),
      host: Host
    },
    readOnly: false,
    run: (a, ctx, workspaceId) => moveAsked(ctx, workspaceId, a)
  }),
  tool({
    name: 'files_copy',
    description: `Copies files or folders into a folder; a name already there gets the next free one ("notes 2.txt"). Out of a place others can open into the workspace's own folder only where files_places says copyOut is "yes" (the owner's switch on that place); there it runs at once. ${HELD_RULE}`,
    input: { place: Place, paths: z.array(PathIn.min(1)).min(1).max(100).describe('What to copy, each a path inside `place`.'), to: z.object({ place: Place, path: PathIn.default(''), host: Host }).describe('The folder to copy into: its place and its path there, empty for the top; its `host` when it is on another computer than the files and two computers have a place of that name.'), host: Host },
    readOnly: false,
    run: async (a, ctx, workspaceId) => {
      const named = await placeNamed(ctx, workspaceId, a.place, a.host)
      const into = await intoNamed(ctx, workspaceId, a.to, named)
      return change(ctx, workspaceId, { verb: 'copy', named, paths: a.paths.map(wordsOf), request: { refs: await Promise.all(a.paths.map((p) => refOf(ctx, workspaceId, named, p))), to: into.ref }, into })
    }
  }),
  tool({
    name: 'files_trash',
    description: "Deletes files or folders. In the workspace's own folder they go to Trash at once, where the owner can put them back for 30 days. In a place others can open (Teams, OneDrive) nothing is deleted: the delete is held for the owner's press, which sends them to that computer's own bin. Delete everything of one folder in one call: his card then names each file once, and one press takes them all.",
    input: { place: Place, paths: z.array(PathIn.min(1)).min(1).max(100).describe('What to delete, each a path inside `place`.'), host: Host },
    readOnly: false,
    run: (a, ctx, workspaceId) => trashAsked(ctx, workspaceId, a)
  }),
  tool({
    name: 'files_undo',
    description: "Undoes a change a files_* tool made in the owner's own place, by the `op` its answer named: a move goes back, a rename back, a made file or copy to Trash, a file put in Trash back. A file that changed since is left as it is. A change that ran with no card in a place others can open is undone by the owner alone, from Results (`acts` is his Undo's own word: a thread's call with it is refused).",
    input: {
      op: z.string().min(8).max(100).optional().describe('The `op` a completed change in his own place answered.'),
      acts: z.array(z.string().min(1).max(100)).min(1).max(BATCH_MOST).optional().describe("The owner's Undo only."),
      // A file in `back` or `ops` is named by its index in the act's `things` (ONE NAME PER FILE, Opus R11-S1); a row
      // an older build stored named it by key, still read.
      back: z.record(z.string().max(100), z.array(z.union([z.string().max(5000), z.number().int().min(0).max(999)])).max(100)).optional().describe("The owner's Undo only."),
      // Both shapes of a saved way back are read (Sol R8-S3): by act and file, and the one an older build stored, one
      // slot per act (`{ op, keys, host?, open? }`), expanded per file on the press (`perFile`).
      ops: z
        .record(
          z.string().max(100),
          z.union([
            z.record(z.string().max(5000), z.object({ op: z.string().max(200), i: z.number().int().min(0).max(99), n: z.number().int().min(1).max(100), host: z.string().max(200), at: z.number() })),
            z.object({ op: z.string().max(200), keys: z.array(z.string().max(5000)).max(100), host: z.string().max(200).optional(), open: z.array(z.string().max(5000)).max(100).optional() })
          ])
        )
        .optional()
        .describe("The owner's Undo only.")
    },
    readOnly: false,
    // `acts` is the way back of a batch Result, run on his press alone (outbox/results.ts `runBack` marks it).
    run: (a, ctx, workspaceId) => (a.acts ? (ctx.pressed ? undoActs(ctx, workspaceId, a.acts, a.back, a.ops) : Promise.resolve(fail(UNDO_HIS))) : a.op ? undo(ctx, workspaceId, a.op) : Promise.resolve(fail('Name the change by its `op`.')))
  })
]

type MoveArgs = { place: string; paths: string[]; to?: { place: string; path: string; host?: string | undefined } | undefined; name?: string | undefined; host?: string | undefined }
/** His Undo's bound on a way back (`Asked.ids`, `intoId`): never a thread's own argument. */
type Bound = Pick<Asked, 'ids' | 'intoId' | 'op' | 'versions'>

/** `files_move`: a move into a folder, or a rename of one thing. */
async function moveAsked(ctx: ToolCtx, workspaceId: string, a: MoveArgs, bound: Bound = {}): Promise<WorkToolResult> {
  const named = await placeNamed(ctx, workspaceId, a.place, a.host)
  const refs = await Promise.all(a.paths.map((p) => refOf(ctx, workspaceId, named, p)))
  const paths = a.paths.map(wordsOf)
  if (a.name && !a.to) {
    if (refs.length !== 1) return fail('A rename names one thing.')
    return change(ctx, workspaceId, { verb: 'rename', named, paths, request: { refs, name: a.name }, ...bound })
  }
  if (!a.to) return fail('Say where they go (`to`), or give a `name` to rename one.')
  if (a.name) return fail('A move keeps each name; rename it before or after.')
  const into = await intoNamed(ctx, workspaceId, { place: a.to.place, path: a.to.path, ...(a.to.host ? { host: a.to.host } : {}) }, named)
  return change(ctx, workspaceId, { verb: 'move', named, paths, request: { refs, to: into.ref }, into, ...bound })
}

/** `files_trash`: a delete, to Trash in his own place, held for his press where others can open it. */
async function trashAsked(ctx: ToolCtx, workspaceId: string, a: { place: string; paths: string[]; host?: string | undefined }): Promise<WorkToolResult> {
  const named = await placeNamed(ctx, workspaceId, a.place, a.host)
  return change(ctx, workspaceId, { verb: 'trash', named, paths: a.paths.map(wordsOf), request: { refs: await Promise.all(a.paths.map((p) => refOf(ctx, workspaceId, named, p))) } })
}

// ── changes that ran with no card, as one Result with one Undo ────────

const BATCH_VERB: Record<FileActVerb, [one: string, many: string]> = { move: ['Moved', 'moved'], copy: ['Copied', 'copied'], rename: ['Renamed', 'renamed'], make: ['Made', 'made'], trash: ['Deleted', 'deleted'] }

/** What a Result says of things a batch moved between folders with no card (his ruling asked for the tidy; the limit is said where it matters). */
export const MOVED_TAKES = "its new folder's permissions"

/**
 * Acts that ran with no card, as one Result (`ActKindDef.together`): "Moved 14 things, renamed 4 and made 2 folders
 * in Esports Staff, General", and one Undo that takes every one back, newest first (`files_undo {acts}`).
 */
export function batchOf(acts: readonly { id: string; payload: FileAct; result: { summary: string; ref?: unknown } | null }[]): { summary: string; undo: UndoSpec | null } {
  // The Undo moves and renames back and deletes nothing: a batch that only made folders has nothing it can take back.
  const backable = acts.filter((a) => a.payload.verb === 'move' || a.payload.verb === 'rename')
  const undo: UndoSpec | null = backable.length ? { pillar: 'files', verb: 'files_undo', args: { acts: acts.map((a) => a.id) }, label: acts.length === 1 && acts[0]!.payload.things.length === 1 ? UNDO_LABEL[acts[0]!.payload.verb] : 'Undo all' } : null
  // A file moved between folders takes its new folder's permissions, which this host cannot read (work-outbox.md
  // "What this cannot catch"): the row says so once, where something did move.
  const landedOf = (a: (typeof acts)[number]): number => (a.result?.ref as { left?: unknown[] } | undefined)?.left?.length ?? a.payload.things.length
  const moved = acts.filter((a) => a.payload.verb === 'move').reduce((n, a) => n + landedOf(a), 0)
  const takes = moved ? `; ${moved === 1 ? 'it takes' : 'each takes'} ${MOVED_TAKES}` : ''
  if (acts.length === 1) return { summary: `${acts[0]!.result?.summary.replace(/\.$/, '') ?? fileActWords(acts[0]!.payload).summary}${takes}`, undo }
  const count = new Map<FileActVerb, number>()
  // What an act was asked and did not do stays said on the row, by name, however many acts join it.
  const missed: string[] = []
  // …and so does what went but could not be found where it went (`FileDone.unlisted`): where to look for it.
  const lost: string[] = []
  // A file whose answer was lost may or may not have moved (`ref.open`, Sol R10-S1): said so, never "not done".
  const maybes: string[] = []
  for (const a of acts) {
    lost.push(...((a.result?.ref as { unlisted?: string[] } | undefined)?.unlisted ?? []))
    // The record is keyed by the file's index, its name inside (Opus R11-S1); a row from before is keyed by name.
    const openRec = (a.result?.ref as { open?: Record<string, { name?: string; i?: number }> } | undefined)?.open ?? {}
    const open = new Set(Object.entries(openRec).map(([k, r]) => r?.name ?? k))
    maybes.push(...open)
    const landed = (a.result?.ref as { left?: { name?: string; i?: number }[] } | undefined)?.left
    count.set(a.payload.verb, (count.get(a.payload.verb) ?? 0) + (landed?.length ?? a.payload.things.length))
    if (landed && a.payload.verb === 'move') {
      // ONE NAME PER FILE in the batch's words too (Sol R14-S3): what landed or stays open is told by the records'
      // indexes, so a receipt under the request's spelling never counts its file "not done" under the listing's. The
      // names stand in only for rows an older build left without indexes.
      const landedIdx = new Set(landed.flatMap((l) => (l.i !== undefined ? [l.i] : [])))
      const landedNames = new Set(landed.flatMap((l) => (l.i === undefined && l.name ? [l.name] : [])))
      const openIdx = new Set(Object.entries(openRec).flatMap(([k, r]) => (/^\d+$/.test(k) ? [Number(k)] : typeof r?.i === 'number' ? [r.i] : [])))
      const openNames = new Set(Object.entries(openRec).flatMap(([k, r]) => (/^\d+$/.test(k) && typeof r?.i === 'number' ? [] : [r?.name ?? k])))
      missed.push(...a.payload.things.flatMap((t, i) => (landedIdx.has(i) || landedNames.has(t.name) || openIdx.has(i) || openNames.has(t.name) ? [] : [t.name])))
    }
  }
  const parts = (['move', 'copy', 'rename', 'make'] as const).flatMap((verb) => {
    const n = count.get(verb)
    return n ? [`${BATCH_VERB[verb][1]} ${n}${verb === 'make' ? (n === 1 ? ' folder' : ' folders') : n === 1 ? ' thing' : ' things'}`] : []
  })
  const said = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? '')
  // Where, when every act lies in one place: the place a move or copy went to, else the one it was in.
  const places = new Set(acts.map((a) => (a.payload.into ?? a.payload.from).name))
  const notDone = missed.length ? `; not done: ${missed.slice(0, 8).join(', ')}${missed.length > 8 ? ` and ${missed.length - 8} more` : ''}` : ''
  const notFound = lost.length ? `; not found where ${lost.length === 1 ? 'it' : 'they'} went: ${lost.slice(0, 8).join(', ')}${lost.length > 8 ? ` and ${lost.length - 8} more` : ''}` : ''
  const unsureList = maybes.length ? `${maybes.slice(0, 8).join(', ')}${maybes.length > 8 ? ` and ${maybes.length - 8} more` : ''}` : ''
  // A batch with nothing confirmed leads with the unknown act and its files, never a bare clause (Sol R16-O7).
  const lead = said ? `${said.charAt(0).toUpperCase()}${said.slice(1)}${places.size === 1 ? ` in ${[...places][0]}` : ''}${moved ? `; each moved thing takes ${MOVED_TAKES}` : ''}` : unsureList ? `May or may not have moved: ${unsureList}` : ''
  const unsure = said && unsureList ? `; may or may not have moved: ${unsureList}` : ''
  return { summary: `${lead}${unsure}${notDone}${notFound}`, undo }
}

/** A writer's refusal of his Undo's way back it could not prove (write.ts `NOT_ITS_FOLDER`, `NOT_ITS_THING`, `UNCHECKABLE`). */
const UNPROVED = / so it was not undone\.| could not be checked as the one that moved, so nothing was done\.| could not be read in the Windows VM just now, so nothing was done\.| cannot have its capitals changed back safely on this computer, so nothing was done\./

/** A held thing found otherwise than held, in a refusal's words (write.ts `HELD_MOVED`): it never comes back. */
const HELD_NOT_AS = (text: string): boolean => / is not as it was when this was held, so nothing was done\./.test(text)

/** A change an Undo of many could not find (another tree's, one that was pressed, one from before): said to him and to a thread alike. */
const UNDO_NOT_FOUND = 'Some of it could not be found, so it stays as it is.'
/** A thread's own call for a batch's way back: that Undo is the owner's press alone. */
export const UNDO_HIS = 'Only the owner undoes a change that ran with no card, from Results. Tell him it is there.'

const pathIn = (where: FileAct['from'], name?: string): string => [...where.trail, ...(name ? [name] : [])].join('/')

/**
 * His Undo of changes that ran with no card, newest first (the way back of a batch Result, run on his press alone):
 * a move goes back to its folder and a rename to its old name. It deletes nothing: a folder the batch made is left
 * and said, since a folder goes with all it holds and nobody named what that is. Each way back is a change like any
 * other, through the same door; one that would no longer stay with him (the place's sharing moved since) is held for
 * his press like any change. A thing that is no longer the one the change left is left as it is.
 */
async function undoActs(ctx: ToolCtx, workspaceId: string, ids: readonly string[], back0: Readonly<Record<string, readonly (string | number)[]>> = {}, ops0: Readonly<Record<string, Readonly<Record<string, Pending>> | OldPending>> = {}): Promise<WorkToolResult> {
  const mine = ctx.canvas.paneOf(ctx.sessionId)
  const back: string[] = []
  const left: string[] = []
  /** a note said with the success, on the row: what went back on the writer's word and could not be placed by the look after (Sol R9-S1), and an act whose records all settled `not` (Opus R13-S1) */
  const unchecked: string[] = []
  // A way back the disk refused for now: the Result keeps its Undo for what was not put back (results.ts `undo`).
  let again = false
  // The acts that did not all go back: a press again runs these alone, since one that went back may be what a later
  // one's check would look for (a folder renamed twice is back at its first name, not its second).
  const outstanding = new Set<string>()
  // What an earlier press of this row put back, by act and the file's index in its `things` (ONE NAME PER FILE, Opus
  // R11-S1), as that press recorded it (`rest.back`): skipped and said no more. Nothing is taken as back from what
  // lies at a path. A row an older build left recorded keys; they resolve at the act, where its records are at hand.
  const wentBack = new Map(Object.entries(back0).map(([id, keys]) => [id, new Set<string | number>(keys)]))
  // Whether this press put anything back that its writer confirmed: the Result says "Partly undone" only then, "Not
  // undone" when nothing went (Sol R6-S7).
  let moved = false
  // Each act's way back has one operation id, kept on the row before its writer is called (`rest.ops`): a press after a
  // stop reads that writer's journal for it before anything else, so a way back that went is never asked again, nor
  // reported as not found (Sol R5-S3). A way back whose writer answered clears it.
  // Every per-file record is keyed by the file's index in the act's `things` — ONE NAME PER FILE (Opus R11-S1): the
  // one name that holds from the hold through every press. Rows older builds stored are read into that shape: one
  // keyed by listed key or `open:<name>` (rounds 7–10) resolves at the act, where its records are at hand; one slot
  // per act (`{ op, keys, host?, open? }`) expands per file, its `open` subset kept, the Result's host standing in,
  // and no start time (`at: 0`), so a journal that holds no row for it stays unknown rather than "never began" (Sol
  // R8-S3).
  const perFile = (v: Readonly<Record<string, Pending>> | OldPending): [string | number, Pending][] => {
    const old = v as OldPending
    if (!Array.isArray(old.keys)) return Object.entries(v as Record<string, Pending>).map(([k, rec]) => [/^\d+$/.test(k) ? Number(k) : k, rec])
    return (old.open ?? old.keys).map((key) => [/^\d+$/.test(key) ? Number(key) : key, { op: old.op, i: old.keys.indexOf(key), n: old.keys.length, host: old.host ?? ctx.host, at: 0 }])
  }
  const pending = new Map(Object.entries(ops0).map(([id, files]) => [id, new Map(perFile(files))]))
  const ended = new Set<string>()
  const remaining = (): string[] => ids.filter((x) => !ended.has(x) || outstanding.has(x))
  const one = async (id: string): Promise<void> => {
    const item = ctx.held.get(id) as (Ran & { kind: string; workspaceId: string | null; sessionId: string | null; payload: unknown }) | null
    // Only this tree's own changes that ran with no card: anything else is as unknown as one never made.
    if (!item || item.kind !== 'file.act' || item.via !== 'asked' || item.state !== 'sent' || item.workspaceId !== workspaceId || !item.sessionId || ctx.canvas.paneOf(item.sessionId) !== mine) {
      if (!left.includes(UNDO_NOT_FOUND)) left.push(UNDO_NOT_FOUND)
      return
    }
    const p = item.payload as FileAct
    // ONE NAME PER FILE (Opus R11-S1): each record of the act carries the file's index in the writer's ordered call,
    // the one name that holds from the hold through every press — a new row always stores it (Sol R12-S2). Only a row
    // an older build left derives it from the file's name (the old-row reader: a move keeps names, a rename is one
    // thing); one the name cannot place takes a negative key no record matches, never another file's index.
    const stored = ((item.result?.ref as { left?: Left[] } | undefined)?.left ?? []).filter((t) => !!t?.name)
    const things: Thing[] = stored.map((t, j) => ({ ...t, i: t.i ?? (p.verb === 'rename' ? 0 : ((at) => (at >= 0 ? at : -(j + 1)))(p.things.findIndex((x) => x.name === t.name))) }))
    if (p.verb !== 'move' && p.verb !== 'rename') {
      // A folder it made (or, from before copies waited, a copy): his to delete, by hand, where he sees what it holds.
      for (const t of things) left.push(`${t.name} was left where it is: delete it there if it is not wanted.`)
      return
    }
    // The per-file record covers the forward act too (Sol R10-S1): a file whose forward answer was lost (`ref.open`)
    // is settled by its own writer's journal before the way back is built. Written there: its receipt comes from the
    // journal's kept answer and it joins the way back as any confirmed file. Refused, or never begun while the
    // journal still keeps rows: the file never left, so there is nothing to undo. Unanswerable: the Undo stays open
    // for it, said so, and nothing is read from a path to decide.
    // The record is keyed by the file's index; a row from before is keyed by name, its index on the record itself.
    const forward = new Map<number, Pending & { name: string }>()
    for (const [k, rec] of Object.entries((item.result?.ref as { open?: Record<string, Pending & { name?: string }> } | undefined)?.open ?? {})) forward.set(/^\d+$/.test(k) ? Number(k) : rec.i, { ...rec, name: rec.name ?? k })
    // A record of what an earlier press put back that an older build keyed (`rest.back`): read into the file's index,
    // where the act's own records resolve it. One no record resolves (a key the old mid-press change adopted) stays as
    // it is: `was` still reads it by key.
    const indexOfKey = (k: string): number | undefined => {
      const name = k.startsWith('open:') ? k.slice(5) : undefined
      return name !== undefined ? ([...forward.entries()].find(([, f]) => f.name === name)?.[0] ?? things.find((x) => x.name === name)?.i) : things.find((x) => x.key === k)?.i
    }
    for (const k of [...(wentBack.get(id) ?? [])]) {
      if (typeof k === 'number') continue
      const ti = indexOfKey(k)
      if (ti !== undefined) wentBack.get(id)!.add(ti)
    }
    // Whether any forward record stays unsettled this press: an act whose every record its writer settles as `not`
    // did nothing, and completes in plain words, never an error that keeps the button (Opus R13-S1).
    let unsettled = false
    if (forward.size) {
      const byOpF = new Map<string, number[]>()
      // One an earlier press already put back (`rest.back`) is back, and said no more: its writer is never asked for
      // it again, nor its way back rebuilt, however the look answers now (Opus R11-S1).
      for (const [ti, rec] of forward) if (!wentBack.get(id)?.has(ti)) byOpF.set(rec.op, [...(byOpF.get(rec.op) ?? []), ti])
      for (const [op, tis] of byOpF) {
        const first = forward.get(tis[0]!)!
        const told = first.host === ctx.host ? await writerOutcome(ctx.db, op, first.n).catch(() => null) : await ask<WriterOutcome>(ctx, first.host, 'outcome', { workspaceId, op, count: first.n }).catch(() => null)
        for (const ti of tis) {
          const rec = forward.get(ti)!
          const fate = fateOf(told, rec.name, rec.i, Date.now() - rec.at < JOURNAL_KEPT_MS)
          if (fate === 'back') {
            // The forward write was made: its receipt from the writer's own journal, never from a path. The file joins
            // the way back by its index alone — it has no listed key, and never takes one (Opus R11-S1): its identity
            // and version from the journal's receipt bind the checked writer.
            const v = told?.guestValues?.[rec.i] as { entry?: { path?: string; dir?: boolean; size?: number; modified?: number }; fromId?: string } | undefined
            const e = v?.entry
            const vid = e ? guestIdOf(e as never) : null
            const vFrom = v?.fromId ? guestIdOf({ fileId: v.fromId } as never) : null
            // A host disk's or a paired desktop's journal keeps its answer as the write's own FileDone: the receipt
            // is the entry at the record's index, through the same left shape (Opus R13-O1).
            const at = told?.result?.order?.indexOf(rec.i) ?? -1
            const kept = at >= 0 ? told!.result!.entries[at] : undefined
            // Its name where the change left it comes from the receipt (a rename's new name); the record's own name
            // is display alone (Sol R12-S1, R12-S2).
            if (e && vid) things.push({ i: ti, name: e.path?.split(/[\\/]/).pop() || rec.name, version: `${e.dir ? 0 : (e.size ?? 0)}:${e.modified ?? 0}:`, folder: !!e.dir, id: vid, ...(vFrom ? { from: vFrom } : {}) })
            else if (kept) things.push({ i: ti, ...leftOf(kept, told!.result!.ids) })
            else {
              // The journal does say it moved; only its receipt kept no identity to act on (an older helper): the
              // confirmed path's words, not "not known whether it moved" (Opus R11-O3).
              left.push(UNDO_UNPROVED(rec.name))
              again = true
              unsettled = true
            }
          } else if (fate !== 'not') {
            // Still running, or no writer can answer: the record and the Undo stay for it.
            left.push(FORWARD_UNKNOWN(rec.name))
            again = true
            unsettled = true
          }
        }
      }
    }
    if (!things.length) {
      if (forward.size) {
        // Every record settled `not` (refused by its writer, or never begun while its journal keeps rows): the act
        // did nothing, so the row completes in plain words (Opus R13-S1) — a note on the row, never an error that
        // keeps the button. The note always names the files (Sol R16-O3), so it never reads over this row's other
        // acts or an earlier press's moves.
        const fnames = [...forward].filter(([ti]) => !wentBack.get(id)?.has(ti)).map(([, f]) => f.name)
        if (!unsettled) unchecked.push(fnames.length ? `${names(fnames)} had not moved, so ${fnames.length === 1 ? 'it' : 'they'} needed no undoing.` : 'Nothing had moved, so nothing needed undoing.')
        return
      }
      left.push(`A change in ${p.from.name} could not be checked, so it stays as it is.`)
      return
    }
    // Each file's way back an earlier press started and a stop or a lost answer left open (`rest.ops`, by act and
    // file, Sol R7-S3): its writer's own host says whether it was written, not written, is still running, or cannot
    // tell. Only one its writer says was not written goes again; one still running or unknown is left alone and said,
    // never tried again blind, and his Undo stays for it.
    const open = pending.get(id) ?? new Map<string | number, Pending>()
    // A row an older build stored keyed these by listed key or `open:<name>`: read into the file's index here, where
    // the act's own records resolve them (ONE NAME PER FILE, Opus R11-S1). One no record resolves names nothing and
    // stays unknown below.
    for (const [k, rec] of [...open]) {
      if (typeof k === 'number') continue
      const ti = indexOfKey(k)
      if (ti === undefined || open.has(ti)) continue
      open.delete(k)
      open.set(ti, rec)
    }
    const blocked = new Set<string | number>()
    for (const [op, keys] of byOp(open)) {
      const first = open.get(keys[0]!)!
      const told = first.host === ctx.host ? await writerOutcome(ctx.db, op, first.n).catch(() => null) : await ask<WriterOutcome>(ctx, first.host, 'outcome', { workspaceId, op, count: first.n }).catch(() => null)
      const went: Thing[] = []
      const running: string[] = []
      const unknown: string[] = []
      for (const key of keys) {
        const at = open.get(key)!
        // The record's own name, at its index: the thing's, else the forward record's. A key no record of the act
        // resolves names no file, so its fate is never read off another's refusals: it stays unknown.
        const t = typeof key === 'number' ? things.find((x) => x.i === key) : undefined
        const name = t?.name ?? (typeof key === 'number' ? forward.get(key)?.name : undefined)
        const fate = name === undefined ? 'unknown' : fateOf(told, name, at.i, Date.now() - at.at < JOURNAL_KEPT_MS)
        if (fate === 'back') went.push(t ?? ({ i: key as number, name: name! } as Thing))
        else if (fate === 'running') running.push(name ?? String(key))
        else if (fate === 'unknown') unknown.push(name ?? String(key))
        if (fate === 'back' || fate === 'not') open.delete(key)
        else blocked.add(key)
      }
      if (went.length) {
        wentBack.set(id, new Set([...(wentBack.get(id) ?? []), ...went.map((t) => t.i)]))
        moved = true
        back.push(`${names(went.map((t) => t.name))} went back.`)
      }
      if (running.length) left.push(UNDO_RUNNING(names(running)))
      if (unknown.length) left.push(UNDO_UNKNOWN(names(unknown)))
      if (running.length || unknown.length) again = true
    }
    if (open.size) pending.set(id, open)
    else pending.delete(id)
    try {
      // Where the change left its things: the folder a move went to, else the folder they were in.
      const at = p.verb === 'move' ? p.into! : p.from
      const host = p.verb === 'move' ? intoHostOf(p) : p.host
      const named = await placeNamed(ctx, workspaceId, at.place, host)
      const paths = things.map((t) => pathIn(at, t.name))
      // Each must still be the thing the change left: its key, and a file's size and time.
      const now = await statEach(ctx, named.host, workspaceId, await Promise.all(paths.map((path) => refOf(ctx, workspaceId, named, path))))
      await undoSeams.afterLook?.()
      const same = things.map((t, i) => {
        const e = now.entries[i]
        // A file recovered from its writer's journal (Sol R10-S1) has no listed key of its own, and never takes one
        // (Opus R11-S1): its identity and version, which the writer checks at the write, hold it instead.
        return !!e && (t.key === undefined || e.key === t.key) && (t.folder || versionOfEntry(e) === t.version)
      })
      // A key and a version are a path's word, not proof: the way back names each thing, and for a move the folder it
      // left, by identity (`Bound`). A receipt without one (a VM helper from before it could say, a change from before
      // identities were kept) is never acted on by name: the thing is left as it is, said, and his Undo stays. A
      // Drive's key is its own id.
      // A VM receipt's creation time (`vm:`) is no identity: NTFS can give a thing made in another's place the old one's.
      const ided = (id: string | undefined): boolean => !!id && !id.startsWith('vm:')
      const proved = things.map((t) => !!t.key?.startsWith('google:') || (ided(t.id) && (p.verb !== 'move' || ided(t.from))))
      // One an earlier press of this row put back, as it recorded by the file's index: back, and said no more (a key
      // an older build recorded that no record resolved still counts).
      const was = things.map((t) => !!wentBack.get(id)?.has(t.i) || (t.key !== undefined && !!wentBack.get(id)?.has(t.key)))
      things.forEach((t, i) => {
        if (was[i] || blocked.has(t.i)) return
        if (same[i] && !proved[i]) {
          left.push(UNDO_UNPROVED(t.name))
          again = true
        } else if (!same[i]) {
          // Only a thing read and found otherwise is proven changed. One the read did not find (a VM call dropped, a
          // peer away, or taken elsewhere) is not known either way: left as it is, said, and his Undo stays for it.
          left.push(now.entries[i] ? UNDO_STALE(t.name) : UNDO_UNFOUND(t.name))
          if (!now.entries[i]) again = true
        }
      })
      // What the row recorded as back is never taken again, wherever it lies now (a teammate may have moved it since).
      const goes = things.filter((t, i) => same[i] && proved[i] && !was[i] && !blocked.has(t.i))
      // One way back per folder the things left, each with its own folder's identity and its own operation id: a move
      // whose things left two folders (one put at the other's path between them) never sends one's folder for the
      // other's (Sol R7-S5). A rename is one thing.
      for (const going of byFrom(goes, p.verb)) {
        const still = going.map((t) => pathIn(at, t.name))
        const intoId = going[0]!.from
        // Each file's record, on the row before the writer is called: its operation id and its place in that call.
        const op = `undo:${randomUUID()}`
        const startedAt = Date.now()
        const files = pending.get(id) ?? new Map<string | number, Pending>()
        going.forEach((t, i) => files.set(t.i, { op, i, n: going.length, host: named.host, at: startedAt }))
        pending.set(id, files)
        ctx.undoProgress?.(restOf(remaining(), wentBack, pending), moved)
        // Each thing's version is the receipt's, from the change itself: a save by another between this press's look
        // and the write is not taken for the original (Sol R6-S1). A folder's is not held.
        const bound: Bound = { op, versions: going.map((t) => (t.folder ? undefined : t.version)), ...(going.some((t) => t.id) ? { ids: going.map((t) => t.id) } : {}), ...(p.verb === 'move' && intoId ? { intoId } : {}) }
        const answer =
          p.verb === 'move'
            ? await moveAsked(ctx, workspaceId, { place: at.place, host, paths: still, to: { place: p.from.place, path: pathIn(p.from), host: p.host } }, bound)
            : await moveAsked(ctx, workspaceId, { place: at.place, host, paths: still, name: p.things[0]!.name }, bound)
        const text = answer.content.map((c) => ('text' in c ? c.text : '')).join(' ').trim()
        // The way back no longer stays with him (who can open the place changed since): it waits for his press as any change does.
        const got = answer.structuredContent as { ran?: unknown; held?: unknown; heldNames?: string[]; notHeld?: { names: string[]; why: string }; refused?: { name: string; text: string; unknown?: boolean }[]; unknown?: boolean; unlisted?: string[] } | undefined
        if (got?.notHeld) left.push(`${names(got.notHeld.names)}: ${got.notHeld.why}`)
        // Moved back on the writer's word, and the look after could not place it: said with the success (Sol R9-S1).
        for (const name of got?.unlisted ?? []) unchecked.push(UNDO_UNREAD(name))
        // What the way back refused (a name taken since): not put back, and his Undo stays for it.
        for (const r of got?.refused ?? []) left.push(`${r.name}: ${r.text}`)
        // A name taken since may come free; a thing that is not the one the change moved never comes back.
        if (got?.refused?.some((r) => !isHeldMoved(r.text))) again = true
        if (got?.held !== undefined) {
          // All of it, or the part this disk could not move back as one rename (`heldNames`).
          const waits = got.heldNames ?? still.map((path) => path.split('/').at(-1)!)
          left.push(`${names(waits)} now ${waits.length === 1 ? 'needs' : 'need'} your press to go back: it waits in the Outbox.`)
        }
        if (got?.held === undefined || got.ran !== undefined) (answer.isError ? left : back).push(text.split('\n')[0]!.split(' Not done: ')[0]!)
        // Its writer answered for a file: that file's outcome is known, and a later press takes a new id. One it could
        // not tell (its answer lost, for all of it or a file of it) keeps its own record for the next press (Sol R7-S3).
        const lost = new Set(got?.unknown ? going.map((t) => t.i) : going.filter((t) => got?.refused?.some((r) => r.unknown && r.name === t.name)).map((t) => t.i))
        for (const t of going) if (!lost.has(t.i)) files.delete(t.i)
        if (lost.size) again = true
        if (!files.size) pending.delete(id)
        // What this press put back of the act, for a press again to skip (`rest.back`).
        if (!answer.isError) {
          const refusedNames = new Set((got?.refused ?? []).map((r) => r.name))
          const waiting = got?.held !== undefined ? new Set(got.heldNames ?? going.map((t) => t.name)) : new Set<string>()
          const went = going.filter((t) => !refusedNames.has(t.name) && !waiting.has(t.name)).map((t) => t.i)
          if (went.length) {
            wentBack.set(id, new Set([...(wentBack.get(id) ?? []), ...went]))
            moved = true
          }
        }
        // A way back refused whole keeps his Undo as a refusal of part of it does (a name taken since, an identity the
        // writer cannot read now, one that landed unproved): only a thing that is not the one the change moved never
        // comes back.
        if (answer.isError && got?.held === undefined && !HELD_NOT_AS(text)) again = true
      }
    } catch (err) {
      // A read or a call that failed before the writer proves nothing changed: his Undo stays for all of it.
      left.push(`${names(p.things.map((t) => t.name))}: ${errorText(err)}`)
      again = true
    }
  }
  for (const id of [...ids].reverse()) {
    const mark = left.length
    await one(id)
    if (left.length > mark || pending.has(id)) outstanding.add(id)
    ended.add(id)
    // What is still to go, written to the row as each act ends: a stop before the next keeps what went back. After the
    // last, the row's own completion is the one statement, never a way back with no acts in it.
    const still = remaining()
    if (still.length) ctx.undoProgress?.(restOf(still, wentBack, pending), moved)
  }
  if (!back.length && !unchecked.length && !again) return fail(left.join(' ') || 'Nothing was undone.')
  const structured = left.length || unchecked.length ? { ...(left.length ? { notUndone: left.join(' ') } : {}), went: moved, ...(unchecked.length ? { unchecked: unchecked.join(' ') } : {}), ...(again ? { again: true, rest: restOf(ids.filter((id) => outstanding.has(id)), wentBack, pending) } : {}) } : null
  return { ...workText([...back, ...(unchecked.length ? [unchecked.join(' ')] : []), ...(left.length ? [`Not undone: ${left.join(' ')}`] : [])].join('\n')), ...(structured ? { structuredContent: structured } : {}) }
}

/** His Undo's way back still to go: the acts, what an earlier press put back of each (`undoActs` skips those), and each file's way back still open (`ops`), each file by its index in the act's `things` (ONE NAME PER FILE, Opus R11-S1). */
function restOf(acts: string[], wentBack: ReadonlyMap<string, ReadonlySet<string | number>>, pending: ReadonlyMap<string, ReadonlyMap<string | number, Pending>> = new Map()): { acts: string[]; back?: Record<string, (string | number)[]>; ops?: Record<string, Record<string, Pending>> } {
  const back = Object.fromEntries(acts.flatMap((id) => (wentBack.get(id)?.size ? [[id, [...wentBack.get(id)!]]] : [])))
  const ops = Object.fromEntries(acts.flatMap((id) => (pending.get(id)?.size ? [[id, Object.fromEntries(pending.get(id)!)]] : [])))
  return { acts, ...(Object.keys(back).length ? { back } : {}), ...(Object.keys(ops).length ? { ops } : {}) }
}
/**
 * One file's way back an Undo started (Sol R7-S3): its writer's operation id, its place in that call (`i` of `n`: the
 * guest's journal keeps each by it), the writer's host, and when it began. Kept on the row before the writer is called.
 */
type Pending = { op: string; i: number; n: number; host: string; at: number }
/** A thing of an act's way back, its index in the act's `things` always known (ONE NAME PER FILE, Opus R11-S1). */
type Thing = Left & { i: number }
/** A saved way back as a build before per-file records stored it: one slot per act, its keys in order, the lost subset in `open` (Sol R8-S3). */
type OldPending = { op: string; keys: string[]; host?: string; open?: string[] }
/** The open files of an act by the operation that holds them, in the order they were kept. */
function byOp(open: ReadonlyMap<string | number, Pending>): [string, (string | number)[]][] {
  const ops = new Map<string, (string | number)[]>()
  for (const [key, at] of open) ops.set(at.op, [...(ops.get(at.op) ?? []), key])
  return [...ops]
}
/** The things of a move's way back by the folder each left (its own `from`), in their order; a rename's as one. */
function byFrom(things: readonly Thing[], verb: FileActVerb): Thing[][] {
  if (verb !== 'move') return things.length ? [[...things]] : []
  const groups = new Map<string, Thing[]>()
  for (const t of things) groups.set(t.from ?? '', [...(groups.get(t.from ?? '') ?? []), t])
  return [...groups.values()]
}
/**
 * How long the writers keep what they did under an operation id: a host's journal and the guest's each drop a row after
 * a week (write.ts `pruneOps`, TcOffice.cs `Prune`). Within it, a writer that holds no row for an id never began it
 * (both write their row before they write anything); past it, no row proves nothing.
 */
const JOURNAL_KEPT_MS = 6 * 24 * 60 * 60 * 1000
/**
 * What one file's writer says of its way back (`i` of its call): written (`back`), not written (`not`: refused or
 * failed by its own word, or never begun while its journal still keeps such rows: it may go now), still running, or
 * unknown (no record past the journal's keeping, a stop mid-write no journal settles, a writer that cannot be asked).
 */
function fateOf(told: WriterOutcome | null, name: string, i: number, kept: boolean): 'back' | 'not' | 'running' | 'unknown' {
  if (!told) return 'unknown'
  if (told.journal === 'running') return 'running'
  const guest = told.guest?.[i]
  const byGuest = (): 'back' | 'not' | 'running' | 'unknown' => (guest === 'done' ? 'back' : guest === 'failed' ? 'not' : guest === 'running' ? 'running' : guest === 'none' && kept ? 'not' : 'unknown')
  if (told.journal === 'done' && told.result) {
    const refused = told.result.refused?.find((r) => r.name === name)
    if (!refused) return 'back'
    return refused.unknown ? byGuest() : 'not'
  }
  if (told.guest) return byGuest()
  // A writer's own refusal is known; a row a stop cut off may have run; no row at all, while rows are kept, never began.
  if (told.journal === 'failed') return 'not'
  return told.journal === 'none' && kept ? 'not' : 'unknown'
}

/** A name as New would make it in that place: the form's extension added when it is missing, so a held act names the file it will make. */
function withForm(place: FilePlace, kind: FileMakeKind, name: string, asked?: FileForm): string {
  const form = asked ?? formIn(place, kind)
  return form && !name.toLowerCase().endsWith(`.${form}`) ? `${name}.${form}` : name
}

/** The Work preamble's line on files (`WorkModule.preamble`): only a thread of a workspace has places. */
export function filesPreamble(scope: Pick<WorkScope, 'workspaceId'>): string | null {
  if (!scope.workspaceId) return null
  return "Change the workspace's files with the files_* tools. Where others can open them (a Teams channel, OneDrive, a shared Google Drive file) a rename or a new folder runs at once when the owner asked for the job, and so does a move to another folder of the same channel or network drive; a delete, a new file, a copy and a move into another place are held for his press. Do not reach such a file another way."
}

