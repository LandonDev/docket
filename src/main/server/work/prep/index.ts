import { existsSync } from 'node:fs'
import { PREP_UPCOMING_MAX_MS, PREP_WORKING_MS, type PrepAddedPerson, type PrepDoc, type PrepPage } from '@shared/contract-work-prep'
import { errorText, handled, NOT_HANDLED, type CanvasSource } from '@shared/work'
import { WORK_MODULES, type Caller, type WorkCtx, type WorkModule } from '../modules'
import { aheadOf, setAhead } from './ahead'
import { decideTasks } from './after'
import { docTitle, eventOf, gather, meetingOf, notesFileOf, ownAdditions, standing, startDoc, upcoming } from './gather'
import { editableNotes, notesDocAt, notesDocWords } from './docWords'
import { pagePushed, writePage } from './page'
import { briefMessage, briefTitle, followAgainMessage, followMessage, followNotesMessage, followTitle } from './prompts'
import { changeInOrder } from './serial'
import { ensurePrepTables, PrepStore } from './store'
import { notesDocMoved } from './moved'
import { registerFileMoved } from '../files/hooks'
import { prepPreamble, prepTools } from './tools'
import { workspaceSector } from './workspace'
import { hisZone } from '../clock'

/**
 * The prep pillar’s server module. A page stays with its event on the
 * workspace’s host. A Work thread writes the brief or outcome with tools.
 * The pillar declares no act kind.
 */

/**
 * The template the notes document is made from, asked by its name: his own saved as "Meeting notes" (the job's,
 * then all jobs') wins, and our starter `any/meeting-notes` is found by the same name when he has none
 * (templates/shelf.ts `resolveTemplate`). Asked by the starter's key, ours would win over his.
 */
export const NOTES_TEMPLATE = 'Meeting notes'

/** Refuse a thread’s own call to a person’s method, and a local socket that has not proved it is his window (`Caller.bare`). */
export function mustBePerson(by: Caller): void {
  if (by.kind === 'model' || by.bare) throw new Error('only the owner changes a meeting’s page; a thread writes its brief with prep_write')
}

/** His change to the people added to a page: each once, kept for the series. */
async function setPeople(ctx: WorkCtx, workspaceId: string, eventId: string, people: PrepAddedPerson[]): Promise<PrepPage> {
  const event = await eventOf(ctx, workspaceSector(ctx, workspaceId), eventId)
  const { row, last } = standing(new PrepStore(ctx.db), workspaceId, event)
  const added = ownAdditions(event, people)
  const now = Date.now()
  writePage(ctx, workspaceId, event, last, { ...(row?.doc ?? startDoc(last)), people: added }, now)
  return (await gather(ctx, workspaceId, eventId, now)).page
}

async function setNotes(ctx: WorkCtx, workspaceId: string, eventId: string, text: string, dropFile = false, itemId?: string, base?: string): Promise<{ page: PrepPage; conflict?: true }> {
  const event = await eventOf(ctx, workspaceSector(ctx, workspaceId), eventId)
  // An upload's cleanup after a reply it never got: the meetings pillar may have the file after all (it is being
  // transcribed, or is read). Then it is the notes, and nothing is let go.
  const arrived = dropFile && itemId ? await heldMeeting(ctx, itemId, false) === 'reads' : false
  const { row, last } = standing(new PrepStore(ctx.db), workspaceId, event)
  const at = Date.now()
  const doc = row?.doc ?? startDoc(last)
  // A file that holds the notes stays when the words beside it change or go. A recording the window says never arrived
  // (or could not be read) goes; a document it was to take the place of stays.
  const { file, meetingItemId: held } = doc.notes ?? {}
  if (dropFile && itemId) {
    // One upload's own cleanup: it lets go of its meeting alone, and only while the page still names it. The words
    // are the host's: another window may have kept newer ones than this dialog had.
    if (held !== itemId || arrived) {
      if (arrived) uploading.delete(itemId)
      return { page: (await gather(ctx, workspaceId, eventId, at)).page }
    }
    text = doc.notes?.text ?? ''
  } else if (base !== undefined && !dropFile) {
    // A save from a dialog that opened on other words than the host holds now: another window kept these since. His
    // words are not put over theirs unasked; the dialog keeps them and says so, and a second save is his choice.
    const now = doc.notes?.text ?? ''
    if (now.trim() !== base.trim() && now.trim() !== text.trim()) return { page: (await gather(ctx, workspaceId, eventId, at)).page, conflict: true }
  }
  if (dropFile && held) uploading.delete(held)
  const words = text.trim()
  const meetingItemId = dropFile ? undefined : held
  const notes = words || file || meetingItemId ? { text: words, at, ...(file ? { file } : {}), ...(meetingItemId ? { meetingItemId } : {}) } : null
  // The thread started for that recording waits on a file that will never come: the page lets go of it, so the next
  // Follow up starts a fresh one and the header stops saying Following up. The thread itself stays in the rail, and an
  // outcome an earlier thread wrote stays on the page.
  writePage(ctx, workspaceId, event, last, { ...doc, notes }, at, dropFile && held ? { follow: null } : undefined)
  return { page: (await gather(ctx, workspaceId, eventId, at)).page }
}

/**
 * The meetings handed to a window for its upload, and when: a second press (another window) while that upload runs
 * gets none, so two files never go to one meeting. Let go when the window says the file never arrived; past the
 * working bound a press starts a fresh thread anyway.
 */
const uploading = new Map<string, number>()
function reserveUpload(itemId: string, now: number): void {
  for (const [id, at] of uploading) if (now - at >= PREP_WORKING_MS) uploading.delete(id)
  uploading.set(itemId, now)
}
const uploadRuns = (itemId: string, now: number): boolean => now - (uploading.get(itemId) ?? -Infinity) < PREP_WORKING_MS

/**
 * Write in a document: the meeting's notes file, made from the job's Meeting
 * notes template in the workspace's own folder and kept as the page's notes.
 * Made once: a second ask answers the same file. His press, so Files' door
 * judges it as his.
 */
async function makeNotesDoc(ctx: WorkCtx, by: Caller, workspaceId: string, eventId: string, today?: string): Promise<{ page: PrepPage; source: CanvasSource; title: string }> {
  const event = await eventOf(ctx, workspaceSector(ctx, workspaceId), eventId)
  const { row, last } = standing(new PrepStore(ctx.db), workspaceId, event)
  // The document he edits (`editableNotes`): a Word file the editor already made a document of answers that document.
  const kept = editableNotes(ctx, row?.doc.notes?.file)
  // A document he deleted is no file to answer: a new one is made in its place. (A rename is followed, `notesDocMoved`.)
  if (kept?.at === 'file' && (kept.host !== ctx.host || existsSync(kept.path))) return { page: (await gather(ctx, workspaceId, eventId)).page, source: kept, title: docTitle(kept.path) }
  // The templates pillar's own door for other pillars; loaded on the press, so prep loads without it.
  const { makeFromTemplate } = await import('../templates/api')
  const made = await makeFromTemplate(ctx, { workspaceId, template: NOTES_TEMPLATE, fields: { Meeting: event.title }, title: `${event.title} notes`, ...(today ? { today } : {}) }, by)
  // The document the editor works on, made now through the formats pillar's own import: his edits are saved there,
  // so the page keeps that one, and opens, reads and dates the notes by it. A host that cannot import keeps the file.
  const source = await editableOf(ctx, by, made.source)
  const now = Date.now()
  // Beside what the notes already hold, as they stand after the make: a recording kept with them stays.
  writePage(ctx, workspaceId, event, last, (current) => ({ ...current, notes: { ...current.notes, text: current.notes?.text ?? '', at: now, file: source } }), now)
  return { page: (await gather(ctx, workspaceId, eventId, now)).page, source, title: source.at === 'file' ? docTitle(source.path) : made.title }
}

/** A made Word file as the document the editor works on (`work.formats.import`, his press's caller); the file itself when that cannot be. */
async function editableOf(ctx: WorkCtx, by: Caller, source: CanvasSource): Promise<CanvasSource> {
  if (source.at !== 'file' || !/\.(docx|odt|rtf|doc)$/i.test(source.path)) return source
  try {
    const formats = WORK_MODULES.find((m) => m.id === 'formats')
    const answer = await formats?.handle?.({ id: 'prep', method: 'work.formats.import', params: { from: { at: 'source', source } } }, ctx, by)
    const made = answer?.handled ? (answer.result as { source?: CanvasSource }).source : undefined
    return made?.at === 'file' ? made : source
  } catch (err) {
    ctx.log(`prep: the notes document was not made a document of: ${errorText(err)}`)
    return source
  }
}

/**
 * How the meeting the notes name stands for a follow-up: `reads` (it holds a file that is read or being read, or a
 * window's upload to it still runs: `uploads`), `empty` (its file never arrived: the meetings pillar has made
 * nothing of the item, or does not answer), or `unread` (this host could not read the file).
 */
const heldMeeting = async (ctx: WorkCtx, itemId: string, uploads = true): Promise<'reads' | 'empty' | 'unread'> => {
  const status = (await meetingOf(ctx, itemId))?.status
  if (!status || status === 'empty') return uploads && uploadRuns(itemId, Date.now()) ? 'reads' : 'empty'
  return status === 'failed' ? 'unread' : 'reads'
}

/** Notes with that meeting let go of: null when nothing else held them. */
function withoutMeeting(notes: PrepDoc['notes'], itemId: string | undefined): PrepDoc['notes'] {
  if (!notes || !itemId || notes.meetingItemId !== itemId) return notes
  const { meetingItemId: _gone, ...kept } = notes
  return kept.text || kept.file ? kept : null
}

/**
 * The notes as a run read them: when he last kept them, or when his notes document on this host was last saved,
 * whichever is later. A follow-up thread started before this is told of them.
 */
function notesVersion(ctx: WorkCtx, notes: PrepDoc['notes']): number {
  return notes ? Math.max(notes.at, notesDocAt(ctx, notes.file)) : 0
}

/**
 * The page names the document he edits from here on (`editableNotes`): a Word file the editor made a document of is
 * that document, so a rename of the document in Files is followed, and nothing goes back to the Word file.
 */
function keepEditable(ctx: WorkCtx, doc: PrepDoc): PrepDoc {
  const file = doc.notes?.file
  const editable = editableNotes(ctx, file)
  return doc.notes && editable && editable !== file ? { ...doc, notes: { ...doc.notes, file: editable } } : doc
}

/** His notes document beside a follow-up thread that reads it, once; a host whose canvas cannot open it still has the thread. */
function openBeside(ctx: WorkCtx, sessionId: string, notesFile: CanvasSource | undefined): void {
  const file = editableNotes(ctx, notesFile)
  if (file?.at !== 'file') return
  try {
    const pane = ctx.canvas.paneOf(sessionId)
    if (ctx.canvas.forSession(pane).some((i) => i.source.at === 'file' && i.source.path === file.path)) return
    ctx.canvas.open(pane, 'document', file, docTitle(file.path))
  } catch (err) {
    ctx.log(`prep: the notes document did not open beside its thread: ${errorText(err)}`)
  }
}

async function startThread(ctx: WorkCtx, workspaceId: string, eventId: string, kind: 'brief' | 'follow', opts: { recording?: { name: string }; restart?: boolean; by?: Caller } = {}): Promise<{ sessionId: string; itemId?: string }> {
  const gathered = await gather(ctx, workspaceId, eventId)
  const { event, row, last } = gathered
  let { page } = gathered
  const { recording } = opts
  const follow = kind === 'follow'
  // The meeting the notes name, and how it stands.
  const held = follow ? page.doc.notes?.meetingItemId : undefined
  const heldIs = held ? await heldMeeting(ctx, held) : null
  // A recording that never arrived, or that this host could not read, is no notes: a follow-up from typed words (or
  // from his notes document) leaves that meeting behind and is not sent to read it again.
  const stale = held && !recording && heldIs !== 'reads' ? page.doc.notes : null
  if (stale) {
    const { meetingItemId: _gone, ...kept } = stale
    const notes = kept.text || kept.file ? kept : null
    page = { ...page, notesFile: await notesFileOf(ctx, notes, row?.followSessionId), doc: { ...page.doc, notes } }
  }
  const existing = follow ? row?.followSessionId : row?.briefSessionId
  const startedAt = follow ? row?.followAt : row?.briefAt
  const writtenAt = follow ? page.doc.after?.at : page.doc.brief?.at
  const now = Date.now()
  if (follow && !page.doc.notes && !recording) {
    // An empty meeting was all the notes there were (the window's word that the file never came did not reach this
    // host): the page stops calling it notes, and lets go of the thread that waits on it, so its header asks for notes.
    if (stale && heldIs === 'empty') writePage(ctx, workspaceId, event, last, (current) => ({ ...current, notes: withoutMeeting(current.notes, held) }), now, existing && (writtenAt === undefined || (startedAt != null && writtenAt < startedAt)) ? { follow: null } : undefined)
    throw new Error('Add notes first.')
  }
  // A thread the window knows has stopped, one whose recording never arrived, and one whose recording could not be
  // read (it has read that failure, and a new file is on its way) are not waited on.
  const replaced = !!recording && heldIs === 'unread'
  if (!opts.restart && !stale && !replaced && existing && startedAt != null && now - startedAt < PREP_WORKING_MS && (writtenAt === undefined || writtenAt < startedAt)) {
    // The thread still at work keeps its own meeting. A second file goes there only while that meeting is still empty
    // (the first never arrived) and no window's upload to it still runs: one that holds a file is being read, and
    // nothing is put in its place.
    const give = !!held && (!recording || (heldIs === 'empty' && !uploadRuns(held, now)))
    if (recording && give) reserveUpload(held, now)
    const version = notesVersion(ctx, page.doc.notes)
    if (follow && !recording && page.doc.notes && version > startedAt) {
      // He changed his notes (his words, or his notes document saved) after this thread started from the old ones:
      // it is told, with the version it must write from, and an outcome its older turn writes meanwhile is refused
      // (`notesOwed`, tools.ts). `rewriteTasks` keeps what he ticked or dismissed. Its start time moves to now, so
      // the same notes pressed again tell it nothing more.
      try {
        await ctx.threads.resume(existing, followNotesMessage(page, version, hisZone(ctx), await notesDocWords(ctx, page)))
      } catch (err) {
        throw new Error(`The follow-up thread could not be told of the new notes (${errorText(err)}). Open it from More.`)
      }
      openBeside(ctx, existing, page.doc.notes.file)
      writePage(ctx, workspaceId, event, last, (current) => keepEditable(ctx, current), now, { follow: existing, notesOwed: version })
    }
    return { sessionId: existing, ...(give ? { itemId: held } : {}) }
  }
  if (follow && !recording && existing && held && heldIs === 'reads' && ctx.canvas.get(held)?.sessionId === ctx.canvas.paneOf(existing)) {
    // The notes are a recording beside the thread that stopped. A meeting is read only from its own pane, so the same
    // thread is asked again. A new one could not read it, so a thread that cannot be woken is said, and nothing changes.
    // Every message into a running follow-up names the notes version it must write from, and that version is owed
    // until it does: a turn of its own from before, which may still write, read older notes.
    const version = notesVersion(ctx, page.doc.notes)
    try {
      await ctx.threads.resume(existing, followAgainMessage(page, version, hisZone(ctx), await notesDocWords(ctx, page)))
    } catch (err) {
      throw new Error(`The follow-up thread could not be started again (${errorText(err)}). Open it from More.`)
    }
    writePage(ctx, workspaceId, event, last, (current) => keepEditable(ctx, current), now, { follow: existing, notesOwed: version })
    return { sessionId: existing, itemId: held }
  }
  const title = page.event.title
  const notesDoc = page.doc.notes?.file
  // His Word notes document is read here and given in the message: doc_read takes a .tcdoc alone. A follow-up with
  // nothing else to go on is not started over a document that is gone or cannot be read.
  const docWords = follow && !recording ? await notesDocWords(ctx, page) : null
  if (docWords && 'error' in docWords && !page.doc.notes?.text.trim() && !(held && heldIs === 'reads')) throw new Error(`The notes document could not be read: ${docWords.error}.`)
  const sessionId = await ctx.threads.start({
    workspaceId,
    ...(opts.by ? { by: opts.by } : {}),
    title: follow ? followTitle(title) : briefTitle(title),
    about: { kind: 'event', label: title, ref: { at: 'lifeos', table: 'events', id: eventId } },
    // A new recording gets a meeting of its own beside the new thread, which `prep_read` names: the one it takes the place of is not said to be there.
    text: follow ? followMessage(recording ? { ...page, notesFile: null } : page, hisZone(ctx), { recording: !!recording, document: !recording && notesDoc?.at === 'file', docWords }) : briefMessage(page, hisZone(ctx))
  })
  if (!recording) {
    // On the row as it stands after the awaits above (a rename in Files meanwhile is kept), less the stale meeting.
    writePage(ctx, workspaceId, event, last, (current) => keepEditable(ctx, stale ? { ...current, notes: withoutMeeting(current.notes, held) } : current), now, { [kind]: sessionId })
    if (follow) openBeside(ctx, sessionId, notesDoc)
    return { sessionId }
  }
  // An empty meeting in the new thread's own pane: the window puts his file there through the meetings pillar's start,
  // so the recording lands on this host and nowhere else, and the thread reads it with meeting_read.
  let itemId: string | undefined
  try {
    itemId = ctx.canvas.open(ctx.canvas.paneOf(sessionId), 'meeting', { at: 'thread' }, recording.name).id
    reserveUpload(itemId, now)
  } finally {
    // The thread is his either way: the page names it even when the meeting could not be opened. A notes document
    // stays beside the recording, so a file that never arrives takes nothing with it.
    const meetingItemId = itemId
    writePage(ctx, workspaceId, event, last, (current) => keepEditable(ctx, meetingItemId ? { ...current, notes: { text: current.notes?.text ?? '', at: now, ...(current.notes?.file ? { file: current.notes.file } : {}), meetingItemId } } : current), now, { follow: sessionId })
  }
  return { sessionId, itemId }
}

export const prep: WorkModule = {
  id: 'prep',
  ensure: ensurePrepTables,
  // His notes document renamed or moved in Files: the page follows it, and says so once the move has landed (the hook
  // runs inside the move's savepoint), so a page open in a window reads itself again.
  start: (ctx) =>
    registerFileMoved((from, to, at) => {
      const changed = notesDocMoved(from, to, at)
      if (changed.length) {
        queueMicrotask(() => {
          const store = new PrepStore(ctx.db)
          for (const id of changed) {
            const row = store.byId(id)
            if (row) pagePushed(ctx, row)
          }
        })
      }
    }),
  tools: prepTools,
  preamble: prepPreamble,
  async handle(req, ctx, by) {
    switch (req.method) {
      case 'work.prep.page':
        return handled({ page: (await gather(ctx, req.params.workspaceId, req.params.eventId)).page })
      case 'work.prep.upcoming': {
        const { from } = req.params
        return handled({ meetings: await upcoming(ctx, from, Math.min(req.params.to, from + PREP_UPCOMING_MAX_MS)) })
      }
      case 'work.prep.people': {
        mustBePerson(by)
        const { workspaceId, eventId, people } = req.params
        return handled({ page: await changeInOrder(ctx, [workspaceId, eventId], () => setPeople(ctx, workspaceId, eventId, people)) })
      }
      case 'work.prep.brief':
      case 'work.prep.followUp': {
        mustBePerson(by)
        const { workspaceId, eventId } = req.params
        const kind = req.method === 'work.prep.brief' ? 'brief' : 'follow'
        const recording = req.method === 'work.prep.followUp' ? req.params.recording : undefined
        const restart = req.params.restart === true
        return handled(await changeInOrder(ctx, [workspaceId, eventId], () => startThread(ctx, workspaceId, eventId, kind, { ...(recording ? { recording } : {}), restart, by })))
      }
      case 'work.prep.notesDoc': {
        mustBePerson(by)
        const { workspaceId, eventId, today } = req.params
        return handled(await changeInOrder(ctx, [workspaceId, eventId], () => makeNotesDoc(ctx, by, workspaceId, eventId, today)))
      }
      case 'work.prep.notes': {
        mustBePerson(by)
        const { workspaceId, eventId, text, dropFile, itemId, base } = req.params
        return handled(await changeInOrder(ctx, [workspaceId, eventId], () => setNotes(ctx, workspaceId, eventId, text, dropFile === true, itemId, base)))
      }
      case 'work.prep.decide': {
        mustBePerson(by)
        const { workspaceId, eventId, taskIds, decision } = req.params
        return handled(await changeInOrder(ctx, [workspaceId, eventId], () => decideTasks(ctx, workspaceId, eventId, taskIds, decision)))
      }
      case 'work.prep.ahead': {
        const { workspaceId, on, tz } = req.params
        if (on === undefined) return handled(await aheadOf(ctx, workspaceId))
        mustBePerson(by)
        return handled(await setAhead(ctx, by, workspaceId, on, tz))
      }
    }
    return NOT_HANDLED
  },
  sessionsRemoved(ids, ctx) {
    // A page belongs to its event, so it stays when its thread goes.
    for (const row of new PrepStore(ctx.db).clearSessions(ids, Date.now())) pagePushed(ctx, row)
  },
  workspaceRemoved(workspaceId, ctx) {
    new PrepStore(ctx.db).removeWorkspace(workspaceId)
  }
}
