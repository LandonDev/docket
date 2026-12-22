import type { DatabaseSync } from 'node:sqlite'
import type { MailSeen, MailSendAnswer } from '@shared/contract-work-mail'
import type { OutboxItem } from '@shared/contract-work-outbox'
import { errorText, handled } from '@shared/work'
import { WORK_MODULES, type Caller, type WorkCtx, type WorkModule } from '../modules'
import { registerCanvasFetcher } from '../canvas/fetch'
import { chatCallRefusal, chatHarnessDenied, chatPreambleOf, dropChats, ensureChatTables, handleChat, offerTool } from './chat'
import { mailAttachmentFetcher } from './attachment'
import { outgoingHtml } from './outgoing'
import { outgoingMessage } from '../guests/fill'
import { withWaited } from './waited'
import { isRefusal } from '../messages/lifeos'
import { OUTCOME_UNKNOWN } from '../outcome'
import { mustBePerson } from '../outbox/person'
import { outboxHostOf } from '../outbox/ctx'
import { attachTool, detachTool } from './attach'
import { MAIL_CONVERTERS, mailAttachmentTool } from './read'
import { ensureWaitingTables, reportDrops, setWaiting, startNudge, waitingOf, waitingTool, type DropRow } from './waiting'
import { asJob } from '../scope'

/**
 * The mail pillar's server module (docs/agents/work-mail.md): the press
 * behind TempCode's composer (`work.mail.send`), and a draft a thread made
 * opened beside that thread as a mail item. The Mail view and the composer
 * read LifeOS themselves, on a session narrowed to the workspace's sector;
 * the host only sends.
 */

/** LifeOS's `outbox` row, as much of it as the press reads. */
export interface MailRow {
  _id: string
  _creationTime: number
  status: string
  editedAt?: number
  message: { kind: string; html?: string; subject?: string; attachments?: { storageId?: unknown; name?: unknown }[]; forwardParts?: { partId?: unknown; name?: unknown }[] } & Record<string, unknown>
  origin?: { app?: string; threadId?: string; host?: string }
  sector?: string
}

export const ELSEWHERE = 'A thread on another host made this draft. Send it from that host.'
/** A Send LifeOS may have taken with the host unable to say (`../outcome`): its reply lost, or the read after it failed. */
export { OUTCOME_UNKNOWN }
const unknownSend = (err: unknown): Error => new Error(`${OUTCOME_UNKNOWN}: LifeOS did not say whether it took this mail (${errorText(err)}). Look in Sent before sending it again.`)

export const NOT_QUEUED = 'This mail did not go: the Outbox had already recorded an earlier send of it. Open the Outbox and send it from there.'
export const CHANGED = 'The draft changed after you pressed Send. Look at it again, then send.'

type Address = { address?: unknown }
const addresses = (list: unknown): string[] => (Array.isArray(list) ? (list as Address[]).map((a) => String(a?.address ?? '').trim().toLowerCase()) : [])
const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i])

/** The files a row carries, as the composer names them: its attachments by storage id, a forward's parts as `part:<id>`. */
export const rowFiles = (message: MailRow['message']): string[] =>
  [
    ...(Array.isArray(message.attachments) ? message.attachments : []).map((f) => `${String(f?.storageId ?? '')}|${String(f?.name ?? '')}`),
    ...(Array.isArray(message.forwardParts) ? message.forwardParts : []).map((f) => `part:${String(f?.partId ?? '')}|${String(f?.name ?? '')}`)
  ].sort()

/**
 * Whether the row still says what he pressed Send on: the same people, subject, words, HTML, files, account and
 * From. A client that sent no HTML, files or sender (an older one) saw none: a row that has some is refused, never sent unseen.
 */
export function stillSeen(message: MailRow['message'], seen: MailSeen): boolean {
  const norm = (list: readonly string[]) => list.map((x) => x.trim().toLowerCase())
  const files = (seen.attachments ?? []).map((f) => `${f.id}|${f.name}`).sort()
  return (
    same(addresses(message.to), norm(seen.to)) &&
    same(addresses(message.cc), norm(seen.cc)) &&
    same(addresses(message.bcc), norm(seen.bcc)) &&
    String(message.subject ?? '') === seen.subject &&
    String(message.text ?? '').trim() === seen.text.trim() &&
    String(message.html ?? '') === (seen.html ?? '') &&
    same(rowFiles(message), files) &&
    String(message.accountId ?? '') === (seen.accountId ?? '') &&
    sender(message.from) === sender(seen.from)
  )
}

/** A From as the press compares it: its name as written and its address in any case; none is the empty word. */
const sender = (from: unknown): string => {
  const f = from as { name?: unknown; address?: unknown } | null | undefined
  return f?.address ? `${String(f.name ?? '').trim()}|${String(f.address).trim().toLowerCase()}` : ''
}

/** The Outbox's own gate: a held draft's send, schedule, cancel and send-now are his press, as the Outbox's are. */
const mustApprove = (by: Caller): void => mustBePerson(by, 'approve')

/**
 * Sends a draft as LifeOS holds it now. A draft one of this host's threads
 * made goes through the hold, with the edit time it has now as its `rev`
 * (the composer saved what he saw a moment before), so the run-once claim,
 * the linked task and the Sent record are the hold's. Any other draft is
 * his own mail and goes as his `compose.send`. The HTML is cleaned by the
 * outgoing rules on both roads (the hold's `mail.send` cleans its own).
 */
/** A time he picked: when, the zone he picked it in, and on a reply whether to hold it if they write first. */
export interface MailTime {
  sendAt: number
  sendZone?: string | undefined
  cancelIfReply?: boolean | undefined
}

const timeArgs = (time: MailTime | undefined) =>
  time
    ? {
        sendAt: time.sendAt,
        ...(time.sendZone !== undefined ? { sendZone: time.sendZone } : {}),
        ...(time.cancelIfReply !== undefined ? { cancelIfReply: time.cancelIfReply } : {})
      }
    : {}

export async function sendMail(ctx: WorkCtx, by: Caller, id: string, seen: MailSeen, time?: MailTime, waited = false): Promise<MailSendAnswer> {
  mustApprove(by)
  const owner = ctx.lifeos.owner()
  const got = await owner.query<{ row: MailRow } | null>('compose:get', { id })
  const row = got?.row
  if (!row || row.message?.kind !== 'mail') throw new Error('LifeOS has no such mail')
  // Anyone may have written between the composer's save and this read (the thread's agent, another app): what goes is what he saw.
  if (!stillSeen(row.message, seen)) throw new Error(CHANGED)
  // His press with a time on a thread's draft is his own send for that instant: it goes as his mail, scheduled,
  // and LifeOS takes the draft as his. A grant never names a time, and LifeOS refuses one from it besides.
  if (row.origin?.app === 'tempcode' && row.origin.host !== ctx.host) throw new Error(ELSEWHERE)
  // A thread's draft sent later goes through the hold too (docs/agents/work-outbox.md "Send later"): the host keeps the
  // time, LifeOS is its only timer, and the thread hears and the linked task completes once it went.
  if (row.origin?.app === 'tempcode' && time) {
    const outbox = WORK_MODULES.find((m) => m.id === 'outbox')
    if (!outbox?.handle) throw new Error('the Outbox is not running on this host')
    const rev = Math.round(row.editedAt ?? row._creationTime)
    const item = { ref: { at: 'lifeos', table: 'outbox', id }, do: 'later', at: time.sendAt, rev, ...(time.sendZone !== undefined ? { zone: time.sendZone } : {}), ...(time.cancelIfReply !== undefined ? { cancelIfReply: time.cancelIfReply } : {}) }
    const answer = await outbox.handle({ id: 'mail', method: 'work.outbox.decide', params: { items: [item], via: 'mail' } } as never, ctx, by)
    const result = answer.handled ? (answer.result as { results: { ok: boolean; error?: string; item?: OutboxItem }[] }).results[0] : undefined
    const why = result?.error ?? result?.item?.error
    if (!result?.ok) throw new Error(why && /changed since (it was shown|you opened it)/.test(why) ? CHANGED : (why ?? 'This mail was not scheduled.'))
    return { id, via: 'hold' }
  }
  if (row.origin?.app === 'tempcode' && !time) {
    const outbox = WORK_MODULES.find((m) => m.id === 'outbox')
    if (!outbox?.handle) throw new Error('the Outbox is not running on this host')
    const rev = Math.round(row.editedAt ?? row._creationTime)
    // His press already waited out the undo time in the window: this one send may skip LifeOS's
    // own queue. The mark is this module's alone to set, and it lives in this call (waited.ts):
    // the Outbox page, a grant and the phone send through the same hold in calls of their own.
    const press = () => outbox.handle!({ id: 'mail', method: 'work.outbox.send', params: { ref: { at: 'lifeos', table: 'outbox', id }, rev } } as never, ctx, by)
    const answer = await (waited ? withWaited(id, press) : press())
    if (!answer.handled) throw new Error('the Outbox did not take the send')
    // The hold settles a failed send, or a press another press beat, as a row and not a throw: say what became of it.
    const item = answer.result as OutboxItem
    if (item.state !== 'sent' && item.state !== 'sending') {
      // A failed send may have reached LifeOS before its answer was lost: LifeOS's own row says. On its way is sent; a
      // row it cannot read now, or a send the hold could not confirm, is unknown; still a draft is the hold's no.
      if (item.state === 'failed') {
        let now: { row: MailRow } | null
        try {
          now = await owner.query<{ row: MailRow } | null>('compose:get', { id })
        } catch (err) {
          throw unknownSend(err)
        }
        if (now?.row && ['queued', 'sending', 'sent'].includes(String(now.row.status))) return { id, via: 'hold' }
        if (item.outcomeUnknown) throw unknownSend(new Error(item.error ?? 'the send did not say how it ended'))
      }
      throw new Error(item.error ?? `This mail was not sent: the Outbox holds it as ${item.state}.`)
    }
    // The hold answers an item it had already settled as it stands, and runs nothing. So "sent" is believed only when
    // LifeOS has the mail on its way: a draft that an earlier send of the hold's left behind (it failed in LifeOS's own
    // lane, and was opened and saved again) is never called sent while it sits there unsent.
    let after: { row: MailRow } | null
    try {
      after = await owner.query<{ row: MailRow } | null>('compose:get', { id })
    } catch (err) {
      // The hold sent it and the read after failed: whether LifeOS holds it on its way is not known.
      throw unknownSend(err)
    }
    if (!after?.row || !['queued', 'sending', 'sent'].includes(String(after.row.status))) throw new Error(NOT_QUEUED)
    return { id, via: 'hold' }
  }
  if (row.status !== 'draft') throw new Error(`LifeOS holds this mail as ${row.status}`)
  // A guest link's chip becomes its address here, at his press, or the send stops in words (guests/fill.ts).
  const message = outgoingMessage(ctx, row.message as { subject?: string; text?: string; html?: unknown }, outgoingHtml)
  // The row as it was read and compared a moment ago: LifeOS refuses the send if it was edited since. That refusal is
  // said in the host's own words, as the compare above says it, never as LifeOS's stack; nothing is asked again.
  try {
    await owner.mutation('compose:send', { id, message, cause: 'press', ...timeArgs(time), ...(typeof row.editedAt === 'number' ? { editedAt: row.editedAt } : {}) })
  } catch (err) {
    if (/changed since it was shown/.test(err instanceof Error ? err.message : String(err))) throw new Error(CHANGED)
    // LifeOS's own no queued nothing; any other fault (its answer lost on the way back) may have.
    if (isRefusal(err)) throw err
    throw unknownSend(err)
  }
  return { id, via: 'owner' }
}

/** His press moves a scheduled mail: another time or zone, still scheduled. */
export async function rescheduleMail(ctx: WorkCtx, by: Caller, id: string, time: MailTime): Promise<null> {
  mustApprove(by)
  // A thread's draft the hold keeps a time for moves under the item's own lock, LifeOS first, then the row.
  const host = outboxHostOf(ctx)
  if (host && heldRowOf(ctx, id)?.state === 'scheduled') {
    await host.outbox.rescheduleLifeos({ at: 'lifeos', table: 'outbox', id }, { at: time.sendAt, ...(time.sendZone ? { zone: time.sendZone } : {}), ...(time.cancelIfReply !== undefined ? { cancelIfReply: time.cancelIfReply } : {}) })
    return null
  }
  await ctx.lifeos.owner().mutation('compose:reschedule', { id, ...timeArgs(time) })
  return null
}

/** The hold's row for a thread's held draft, when it has one. */
const heldRowOf = (ctx: WorkCtx, id: string) => outboxHostOf(ctx)?.store.byRef({ at: 'lifeos', table: 'outbox', id }) ?? null

/** His press takes a scheduled mail back to a draft, as the Outbox's Cancel send does. */
export async function cancelMail(ctx: WorkCtx, by: Caller, id: string): Promise<{ back: boolean }> {
  mustApprove(by)
  // One state machine with the Outbox's Cancel send: the hold's row goes back to held only once LifeOS took it back.
  const host = outboxHostOf(ctx)
  if (host && heldRowOf(ctx, id)?.state === 'scheduled') {
    try {
      await host.outbox.cancelSend({ at: 'lifeos', table: 'outbox', id })
      return { back: true }
    } catch {
      return { back: false }
    }
  }
  return { back: await ctx.lifeos.owner().mutation<boolean>('compose:cancel', { id }) }
}

/** His press sends a scheduled mail now, after LifeOS's undo time. */
/** Send Now named a time the mail is no longer set for: moved on another device since his screen read it. */
export const TIME_CHANGED = 'This mail’s time changed since you saw it. Look at it again, then send.'

export async function sendMailNow(ctx: WorkCtx, by: Caller, id: string, seen?: number): Promise<{ sendAt: number }> {
  mustApprove(by)
  const host = outboxHostOf(ctx)
  if (host && heldRowOf(ctx, id)?.state === 'scheduled') {
    // Under the item's own lock, against the time he saw.
    const item = await host.outbox.sendScheduledNow({ at: 'lifeos', table: 'outbox', id }, seen !== undefined ? { at: seen } : {})
    return { sendAt: item.scheduledFor ?? Date.now() }
  }
  const owner = ctx.lifeos.owner()
  if (seen !== undefined) {
    // LifeOS's `compose:sendNow` takes no time to check against: the row is read just before and must still say his.
    const now = await owner.query<{ row: MailRow & { sendAt?: number } } | null>('compose:get', { id })
    if (now?.row?.sendAt !== seen) throw new Error(TIME_CHANGED)
  }
  try {
    return { sendAt: await owner.mutation<number>('compose:sendNow', { id }) }
  } catch (err) {
    // LifeOS's own no moved nothing; any other fault may have come after it took the Send Now.
    if (isRefusal(err)) throw err
    throw new Error(`${OUTCOME_UNKNOWN}: LifeOS did not say whether it took Send Now (${errorText(err)}). Look in Sent before pressing it again.`)
  }
}

export function ensureMailTables(db: DatabaseSync): void {
  // The mail chats' table first: a fault in another of the pillar's tables must never leave a mail chat unnarrowed.
  ensureChatTables(db)
  // A draft opened once beside its thread is never opened again: a closed item stays closed.
  db.exec(`CREATE TABLE IF NOT EXISTS work_mail_opened (
    draft_id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    at INTEGER NOT NULL
  )`)
  ensureWaitingTables(db)
}

/** Opens each new draft a thread of this host made as a mail item beside that thread, once. */
export function openDrafts(ctx: WorkCtx, rows: readonly MailRow[]): void {
  const seen = ctx.db.prepare('SELECT 1 FROM work_mail_opened WHERE draft_id = ?')
  const mark = ctx.db.prepare('INSERT OR IGNORE INTO work_mail_opened (draft_id, session_id, at) VALUES (?, ?, ?)')
  for (const row of rows) {
    const threadId = row.origin?.threadId
    if (!threadId || row.origin?.host !== ctx.host || row.message?.kind !== 'mail' || row.status !== 'draft') continue
    if (seen.get(row._id)) continue
    // A thread this host no longer has, or that is not a Work thread, gets nothing.
    const scope = ctx.scopeOf(threadId, { sector: row.sector })
    if (!scope) continue
    try {
      const pane = ctx.canvas.paneOf(threadId)
      const source = { at: 'lifeos', table: 'outbox', id: row._id } as const
      const open = ctx.canvas.forSession(pane).some((i) => i.source.at === 'lifeos' && i.source.table === 'outbox' && i.source.id === row._id)
      if (!open) asJob([threadId, pane], scope.workspaceId, () => ctx.canvas.open(pane, 'mail', source, String(row.message.subject ?? '').trim() || 'Draft'))
      mark.run(row._id, threadId, Date.now())
    } catch (err) {
      ctx.log(`mail: could not open draft ${row._id} beside its thread: ${errorText(err)}`)
    }
  }
}

const PREAMBLE = [
  'Mail: write a mail or a reply with LifeOS\'s draft_mail. The draft opens beside this thread, where he reads it and presses Send himself; you never send mail.',
  "A mail's files and pictures: the mail reads list each with a ref; open one with mail_attachment before saying you cannot read it, and never go to a screen or another app to read a mail you can read by tool.",
  'To change a draft, edit it with update_mail_draft (find yours with list_mail_drafts mine: true): it changes at once where he sees it, and he sends. Attach a job file or a document with mail_attach; take one off with mail_detach.'
].join(' ')
const WAITING_LINE = 'mail_waiting lists the mail he sent in this sector that no one has answered.'
/** A new mail's account_id: LifeOS's draft_mail needs one and lists every account, so the job's is named here, as his composer starts from it. */
const fromLine = (sector: string): string => `A new mail goes from this job's own account: the one list_mail_accounts gives sector ${sector}, unless he names another.`

export const mail: WorkModule = {
  id: 'mail',
  ensure: ensureMailTables,
  async handle(req, ctx, by) {
    switch (req.method) {
      case 'work.mail.send':
      {
        const { id, seen, sendAt, sendZone, cancelIfReply, waited } = req.params
        const time = sendAt !== undefined ? { sendAt, sendZone, cancelIfReply } : undefined
        return handled(await sendMail(ctx, by, id, seen, time, waited === true))
      }
      case 'work.mail.reschedule': {
        const { id, sendAt, sendZone, cancelIfReply } = req.params
        return handled(await rescheduleMail(ctx, by, id, { sendAt, sendZone, cancelIfReply }))
      }
      case 'work.mail.sendNow':
        return handled(await sendMailNow(ctx, by, req.params.id, req.params.sendAt))
      case 'work.mail.cancel':
        return handled(await cancelMail(ctx, by, req.params.id))
      case 'work.mail.nudge':
        return handled(await startNudge(ctx, by, req.params.workspaceId, req.params.threadId))
      case 'work.mail.waiting':
        return handled(await waitingOf(ctx, by, req.params.workspaceId))
      case 'work.mail.setWaiting': {
        const { workspaceId, days, routine } = req.params
        return handled(await setWaiting(ctx, by, workspaceId, { ...(days !== undefined ? { days } : {}), ...(routine !== undefined ? { routine } : {}) }))
      }
      default:
        return handleChat(req, ctx, by)
    }
  },
  // mail_offer's cards are harmless anywhere: it only shows one, after checking its ids.
  tools: (scope) => (scope.sector ? [waitingTool, offerTool, attachTool, detachTool, mailAttachmentTool] : []),
  // ffmpeg's job for a mail's picture a thread opens (read.ts).
  convert: MAIL_CONVERTERS,
  callRefusal: chatCallRefusal,
  harnessDenied: chatHarnessDenied,
  start(ctx) {
    // A mail's attachment opened in a canvas comes through the host, inside the pane's sector (attachment.ts).
    const offFetch = registerCanvasFetcher(mailAttachmentFetcher)
    const offDrafts = ctx.lifeos.subscribe<MailRow[]>('outboxHeld:held', { host: ctx.host }, (rows) => openDrafts(ctx, rows ?? []))
    // A nudge LifeOS dropped because a reply came is told to the thread that drafted it, once.
    const told = new Set<string>()
    const offDrops = ctx.lifeos.subscribe<DropRow[]>('mailWaits:drops', { host: ctx.host }, (rows) => void reportDrops(ctx, rows ?? [], told))
    return () => {
      offFetch()
      offDrafts()
      offDrops()
    }
  },
  preamble: (scope) => [scope.sector ? `${PREAMBLE} ${fromLine(scope.sector)} ${WAITING_LINE}` : PREAMBLE, chatPreambleOf(scope.sessionId)].filter(Boolean).join('\n\n'),
  sessionsRemoved(sessionIds, ctx) {
    const drop = ctx.db.prepare('DELETE FROM work_mail_opened WHERE session_id = ?')
    for (const id of sessionIds) drop.run(id)
    dropChats(ctx.db, sessionIds)
  }
}
