import { PRESS_AFTER_ALL } from './kinds'
import type { HeldRow } from './store'

/**
 * What a Work thread is told about a held act (docs/agents/work-outbox.md).
 * Each line is the app's own note to the thread, never the owner's message
 * and never a failure: a held act is a finished step.
 */

/**
 * The one tail of every held answer, whichever pillar held it: a finished step, no second way round, and one
 * `outbox_request` for all of the step's held items, so he approves them in the thread. The head ("Held as item N: … It waits for the owner's press.") is read by the desktop's
 * ApprovalCard and the phone's `OutboxModel.heldOf`: keep it as it is.
 */
const CARRY_ON =
  "This is a finished step, not a failure: do not look for another way to do it. When you have held everything this step needs, call outbox_request with all of it, in the order it must run: the owner approves it on a card in this thread. Never ask him to phrase a command or go to the Outbox. Then carry on."
/** What has not happened yet, said right after the head: an act that sends, posts, shares or books, and a change to a file others can open. */
export const NOT_SENT = 'Nothing was sent.'
export const NOT_CHANGED = 'The file has not changed.'

/**
 * What a held computer act adds: the like acts the job still has are held now, not one per press (his Dec 3 "Why
 * can't you just queue all the removals together?"), and a confirm the step opens goes with it on his press.
 */
export const LIKE_ACTS =
  "If the job has more acts like this one (more removals, more invites), make each now the same way, without waiting for this one to run: each is held as its own item and runs against the window as it is when he presses. Ask for all of them together. A confirm dialog this step opens is answered as part of it; do not hold the confirm as a step of its own."

/** The answer to the tool call that was held. `job`: the job it waits under, where the thread's repo has several: `outbox_request` takes it. */
export function heldLine(row: Pick<HeldRow, 'n' | 'summary' | 'why'> & { decidedBy?: string | null; kind?: string }, job?: string): string {
  if (row.decidedBy === 'auto') return `Approved automatically by the owner's setting: item ${row.n} (${row.summary}) is being carried out now. You will hear how it ended; report that, and do not call outbox_request for it.`
  if (row.decidedBy?.startsWith('grant:')) return `A standing grant of the owner's covers it: item ${row.n} (${row.summary}) is being carried out now. You will hear how it ended; report that, and do not call outbox_request for it.`
  const why =
    row.why === 'unreviewed'
      ? " The owner has not said this tool may run by itself, so each call to it waits for him."
      : row.why === 'screen'
        ? ' The app read this step on the screen as one that sends, posts, pays, deletes or the like.'
        : ''
  return `Held as item ${row.n}: ${row.summary}. It waits for the owner's press.${why}${job ? ` It is held under ${job}: pass job as "${job}" to outbox_request.` : ''}${row.kind === 'computer.act' ? ` ${LIKE_ACTS}` : ''} ${CARRY_ON}`
}

/**
 * What a pillar's tool answers for an act it held with `ctx.held.create`: the same head and tail as `heldLine`, with
 * what has not happened (`NOT_SENT` unless the pillar names more, "Nothing was shared."). A grant he made may have
 * let it go at once: then it says so.
 */
export function heldReceipt(item: { n?: number | null; summary: string; state: string; decidedBy?: string | null }, notYet: string = NOT_SENT): string {
  const numbered = item.n != null
  // His "Approve everything automatically" for the job let it go as it was held: the thread reports, and raises no card.
  if (item.decidedBy === 'auto')
    return `Approved automatically by the owner's setting: ${numbered ? `item ${item.n}` : 'this'} (${item.summary}) is being carried out now. You will hear how it ended; report that, and do not call outbox_request for it.`
  if (item.state !== 'held') return `${numbered ? `Item ${item.n}` : 'This'} (${item.summary}) went at once under a standing grant of the owner's (${item.state}).`
  return `Held${numbered ? ` as item ${item.n}` : ''}: ${item.summary}. It waits for the owner's press. ${notYet} ${CARRY_ON}`
}

/** The answer when his "Approve everything automatically" for the job let the act go as it was held. */
export const autoLine = (row: Pick<HeldRow, 'n' | 'summary'>): string => `Approved automatically by the owner's setting: item ${row.n} (${row.summary}) went at once.`

/** The answer when a standing grant let the act go at once. */
export const grantedLine = (row: Pick<HeldRow, 'n' | 'summary'>, label: string): string =>
  `Item ${row.n} (${row.summary}) went at once under the owner's standing grant "${label}".`

/** Why a held call is put away once its thread made the same call and it ran (ctx.ts): his Outbox shows it, and the thread is told. */
export const RAN_SINCE = 'This tool no longer waits for a press, and the thread has made the call since.'
export const ranSinceNote = (row: Pick<HeldRow, 'n' | 'summary'>): string => `Held item ${row.n} (${row.summary}) is closed: the same call ran without the owner's press. Nothing waits on him for it.`

/** Why an upload that waited is put away when this app starts (computerGrant.ts `waitsAsUpload`): an upload needs no press now. */
export const UPLOAD_RUNS = 'An upload no longer waits for your press.'
export const uploadRunsNote = (row: Pick<HeldRow, 'n' | 'summary'>): string => `Held item ${row.n} (${row.summary}) is closed and was not carried out: an upload no longer waits for the owner's press. If it is still needed, make the step again.`

export const REFUSED_OFF = 'The owner turned this tool off. It was not called. Carry on without it.'
export const REFUSED_NO_HOLD = 'refused: the Outbox on this host could not hold this act for the owner, so nothing was carried out and nothing waits. Tell the owner the hold failed; do not try another way.'

/** Why a call that would wait is refused in a thread that carries no job itself (ctx.ts `cannotHold`): there is no Outbox to hold it in. */
export const REFUSED_REVIEWER = 'refused: a reviewer only reads. Nothing was sent. Say in your answer what you would have sent; the thread you work for can make this call, and it waits there for the owner.'
export const REFUSED_JOB_UNASKED = "refused: this repo's job is kept on another of the owner's computers, which has not answered here yet, so nothing can hold this call for him. Nothing was sent. Reads run. Carry on, and make the call again later."

const cut = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`)

/**
 * What a thread is told of its held item, as the app's own note in its transcript, which a key that may only read
 * the thread reads too: a change to a file others can open is named by its number and the plain line alone (round 3),
 * never its file, its words or a reason that could quote them. The thread made it, and knows what it proposed.
 */
type Told = Pick<HeldRow, 'n' | 'summary' | 'kind'>
const toldAs = (row: Told): string => (PRIVATE_CHANGE_KINDS.has(row.kind) ? PRIVATE_CHANGE : row.summary)
const whyOf = (row: Told & Pick<HeldRow, 'error'>, otherwise: string): string =>
  PRIVATE_CHANGE_KINDS.has(row.kind) ? 'the file is not as it was when it was held' : (row.error ?? otherwise)

/** What the thread hears when the owner (or a grant) carried a held act out. `detail` is what came back, when the thread needs it to go on. */
export function sentNote(row: Told & Pick<HeldRow, 'decidedBy'>, detail?: string): string {
  const who = row.decidedBy?.startsWith('grant:') ? "A standing grant of the owner's sent" : row.decidedBy === 'auto' ? "The owner's setting to approve this job automatically sent" : 'The owner sent'
  const head = `${who} held item ${row.n} (${toldAs(row)}).`
  return detail?.trim() ? `${head} What came back:\n${cut(detail.trim(), 8_000)}` : head
}

/**
 * What the thread hears when the owner (or a grant) released a mail or calendar act LifeOS holds: LifeOS took it and
 * holds it (a mail for his undo time, a calendar act until the calendar takes it). Only what is known, and no promise:
 * the act is his from here.
 */
export function queuedNote(row: Told & Pick<HeldRow, 'decidedBy'>): string {
  const who = row.decidedBy?.startsWith('grant:') ? "A standing grant of the owner's queued" : 'The owner queued'
  const when = row.kind === 'calendar.op' ? 'it is made once the calendar takes it' : 'it goes after his undo time unless he takes it back'
  return `${who} held item ${row.n} (${toldAs(row)}) in LifeOS: ${when}. It is his now; do not send, draft or schedule it again.`
}

/**
 * What a thread hears of an act that went with no card and whose tool call did not wait for its end (a copy between two
 * computers): done, or why not and that nothing waits on him. Nobody pressed, so it never says the owner sent it.
 */
export const noCardNote = (row: Told & Pick<HeldRow, 'state' | 'error' | 'outcomeUnknown'>): string =>
  row.state === 'sent'
    ? `Item ${row.n} (${toldAs(row)}) is done. It ran with no card; the owner can undo it from Results.`
    : row.state === 'failed' && row.error?.startsWith(PRESS_AFTER_ALL)
      ? `Item ${row.n} (${toldAs(row)}) could not go without the owner's press after all. It waits in his Outbox; bring up the card with outbox_request.`
      : row.outcomeUnknown
      ? `Item ${row.n} (${toldAs(row)}) may or may not have been carried out: ${whyOf(row, 'it did not say how it ended')}. It waits in the owner's Outbox for him to check. Do not try it again.`
      : `Item ${row.n} (${toldAs(row)}) was not carried out: ${whyOf(row, 'it failed')}. Nothing waits on the owner for it; if it is still wanted, do it again from what is true now.`

export const failedNote = (row: Told & Pick<HeldRow, 'error'>): string =>
  `Held item ${row.n} (${toldAs(row)}) could not be carried out: ${whyOf(row, 'it failed')}. It still waits in the owner's Outbox. Do not try another way to do it.`

/** His reason goes to the thread as he wrote it, but never for a change to a file others can open, whose thread's transcript a reader may see. */
export const discardedNote = (row: Told & Partial<Pick<HeldRow, 'decidedBy' | 'reason'>>): string => {
  const where = row.decidedBy === 'owner:remote' ? ' from another device' : ''
  const why = row.reason && !PRIVATE_CHANGE_KINDS.has(row.kind) ? `: "${cut(row.reason.replace(/\s+/g, ' ').trim(), 500)}"` : ''
  return `The owner discarded held item ${row.n} (${toldAs(row)})${where}${why}. It will not go. Do not send it another way.`
}

/** A mail he scheduled that LifeOS's timer sent: it went at his time. */
export const wentNote = (row: Told): string => `Held item ${row.n} (${toldAs(row)}) went at the time the owner set. Do not send it another way.`

/** A LifeOS mail he took back in its undo time: the thread heard it was queued, so it hears it waits again. */
export const takenBackNote = (row: Told): string => `The owner took back held item ${row.n} (${toldAs(row)}) before it went. It waits in his Outbox again. Do not send it another way.`

/** The reason an item put away by Ask the thread again carries. */
export const OUT_OF_DATE = 'out of date'

/** What wakes a thread when he asks it to redo an item that went out of date. */
export const askAgainNote = (row: Told & Pick<HeldRow, 'error'>): string =>
  `The owner asks you to redo held item ${row.n} (${toldAs(row)}): it went out of date because ${PRIVATE_CHANGE_KINDS.has(row.kind) ? 'the file is not as it was when it was held' : (row.error ?? 'what it was made from moved on').replace(/\.$/, '')}. Draft it again from what is true now; it will be held again for his press.`

/** A computer act that went stale was put away by the host (store.ts `STALE_PUTS_ITSELF_AWAY`): nothing of it waits on him, and the thread stages it again. */
export const staleNote = (row: Told & Pick<HeldRow, 'error'>): string =>
  row.kind === 'computer.act'
    ? `Held item ${row.n} (${toldAs(row)}) can no longer be carried out as it was shown: ${whyOf(row, 'the screen moved on')}. It was put away; nothing waits on the owner for it. If it is still needed, read the window again and stage the step again; it will be held again.`
    : `Held item ${row.n} (${toldAs(row)}) can no longer be carried out as it was shown: ${whyOf(row, 'the screen moved on')}. If it is still needed, ${PRIVATE_CHANGE_KINDS.has(row.kind) ? 'read the file again and propose it again' : 'do the step again'}; it will be held again.`

/** The notice a phone or a desktop shows for a new held item: "Held", then the act in his words. Never a raw tool name. */
export const heldNotice = (summary: string): string => `Held: ${cut(summary, 140)}`

/**
 * The held kinds whose words are an agent's proposed change to a file others can open (`office.edit`, `google.edit`,
 * and `file.act`, whose summary names the name it would give): what they would write is shown to his press alone
 * (files/policy.ts `pressesFor`). A notice, a digest row, a webhook and a caller that may not approve read this
 * instead, with the item's link: no file name, no old words, no new ones, and no error that could quote them.
 */
export const PRIVATE_CHANGE_KINDS: ReadonlySet<string> = new Set(['office.edit', 'google.edit', 'file.act'])
export const PRIVATE_CHANGE = 'a change to a file others can open'
/** What such an item's error says outside his press: that it was not made, never why in the file's own words. */
export const PRIVATE_ERROR = 'It was not made as it was shown. The reason is in the Outbox on his own screen.'
/** The words a notice or a caller that may not approve gets for an item: its own, or the plain line for a private change. */
export const summaryFor = (item: { kind: string; summary: string }): string => (PRIVATE_CHANGE_KINDS.has(item.kind) ? PRIVATE_CHANGE : item.summary)

/**
 * What a tool answers its thread when it held a change to a file others can open (round 3): the item's number and the
 * plain line, since the thread's transcript is read by whatever may read the thread. The thread knows its own words.
 */
export function heldChange(item: { n?: number | null; ref?: { id: string } }, also = ''): string {
  const id = item.n ?? item.ref?.id
  return `Held${id !== undefined ? ` as item ${id}` : ''}: ${PRIVATE_CHANGE}. It waits for the owner's press. ${NOT_CHANGED}${also ? ` ${also}` : ''} Nobody else sees it before he approves it. ${CARRY_ON}`
}

/** What a tool answers for an edit it left as suggestions in the file's own editor (a document, a sheet, a deck): not in the Outbox, and not in the file. */
export const suggestedIn = (where: 'document' | 'sheet' | 'deck' | 'workbook' | 'PDF', what: string): string =>
  `Suggested in the ${where}: ${what}. ${NOT_CHANGED} Tell the owner it waits there for him to accept or reject.`
