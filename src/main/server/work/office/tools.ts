import { randomUUID } from 'node:crypto'
import { heldChange, heldReceipt, suggestedIn } from '../outbox/words'
import { inputProblemWords } from '../inputWords'
import { z, type ZodType } from 'zod'
import { OfficeCellSchema, type OfficeCell } from '@shared/contract-work-office'
import { HIS_ZONE, workText, type Principal, type WorkToolResult } from '@shared/work'
import { judgeWrite, WriteReasonSchema, type WriteReason } from '@shared/work/because'
import { errorText } from '@shared/work/ids'
import type { ToolCtx, WorkCtx, WorkTool } from '../modules'
import type { TouchReport } from '../working'
import { parseA1, rangeCells } from '../sheets/a1'
import type { SuggestionStore } from '../sheets/suggestions'
import { eventById, type OfficeCarrier } from './carrier'
import { cleanMailHtml, fileRead, placedOf, placesOf, spotsOf, textHash, type OfficeEdit } from './held'
import { cellOf, EXCEL_MAX_CELLS, excelStore, type ExcelHelper } from './excel'
import { fileKey, fileShared, sharedKey } from './shared'
import { readOnlyOf } from '../files/readOnly'
import { dateIn, hisZone, timeIn } from '../clock'

export { fileKey, sharedKey }

/**
 * The one Office tool set (architecture §10; docs/agents/work-office.md "The
 * tools"). Each tool runs on the host that has the app: here when this host
 * has a carrier, else on the first host the thread's workspace may use
 * ("May use this Mac"), through `ctx.peer`, which runs the same tool there.
 *
 * The rule for a file others can open (`fileShared`: a workbook, document or
 * deck in OneDrive, SharePoint or Teams): a change he asked for in so many
 * words is written; the agent's own idea waits on his host, unseen by anyone
 * else, until he approves it (cells as suggestions in the grid, a document's
 * or a deck's words as a held `office.edit`). Sends, replies, forwards, invitations and
 * answers to invitations are held acts: the tool answers what waits for his
 * press, and nothing goes before it.
 */

/** What a tool's `run` gets wherever it runs. */
export interface Env {
  ctx: WorkCtx
  carrier: OfficeCarrier
  excel: ExcelHelper
  suggestions: SuggestionStore
  /** who writes: the calling thread */
  by: Principal
  /** the calling thread, when it is on this host (a held act names it) */
  sessionId: string | null
  /** the calling host found the owner's own words for this change (`ctx.threads.ownerSaid`) */
  asked: boolean
  /** the carrier is Office in this host's Windows VM */
  vm?: true
  /** how this host judges whether others can open a file; `fileShared` unless the tools are given another (tools' deps) */
  judgeShared?: (key: string | null, app: 'excel' | 'word' | 'powerpoint') => boolean
}

export interface OfficeTool {
  name: string
  description: string
  input: z.ZodObject<z.ZodRawShape>
  readOnly: boolean
  run(args: never, env: Env): Promise<WorkToolResult>
}

const fail = (text: string): WorkToolResult => ({ ...workText(text), isError: true })
const json = (v: unknown): WorkToolResult => workText(JSON.stringify(v, null, 1))

/** What a call did to an Office file, carried on its answer to the calling host, which reports it (`workTools`, work/working.ts). */
interface OfficeTouched {
  app: 'excel' | 'word' | 'powerpoint'
  key: string
  effect: 'read' | 'write' | 'suggest' | 'held'
}
const TOUCHED = 'officeTouched'
const said = (r: WorkToolResult, touched: OfficeTouched): WorkToolResult => ({ ...r, structuredContent: { ...(r.structuredContent ?? {}), [TOUCHED]: touched } })
const KIND_OF_APP = { excel: 'sheet', word: 'document', powerpoint: 'slides' } as const

/** The mark taken off an answer, for the model, and the report it makes: the file in its app on the host that ran it. */
export function officeReport(result: WorkToolResult, host: string): { result: WorkToolResult; report: TouchReport | null } {
  const touched = (result.structuredContent as Record<string, unknown> | undefined)?.[TOUCHED] as OfficeTouched | undefined
  if (!touched) return { result, report: null }
  const { [TOUCHED]: _gone, ...rest } = result.structuredContent as Record<string, unknown>
  const { structuredContent: _was, ...plain } = result
  const clean: WorkToolResult = Object.keys(rest).length ? { ...plain, structuredContent: rest } : plain
  if (result.isError) return { result: clean, report: null }
  const name = fileName(touched.key) || touched.key
  const ref = /^https?:\/\//i.test(touched.key) ? { kind: 'url' as const, url: touched.key } : { kind: 'path' as const, path: touched.key }
  return { result: clean, report: { kind: KIND_OF_APP[touched.app], source: { at: 'microsoft', host, app: touched.app, name, ref }, effect: touched.effect, title: name } }
}
/** A write judged on the file it lands in: found by its key first, and one that cannot be found counts as one others can open (`fileShared`). */
async function judged(reason: WriteReason, kind: 'workbook' | 'document' | 'deck', name: string, env: Env): Promise<{ verdict: ReturnType<typeof judgeWrite>; key: string }> {
  const key = await fileKey(env, kind, name)
  const app = kind === 'workbook' ? 'excel' : kind === 'document' ? 'word' : 'powerpoint'
  const shared = env.judgeShared ? env.judgeShared(key, app) : fileShared(env.ctx, key, app)
  return { verdict: judgeWrite(reason, { shared, ownerSaid: () => env.asked }), key: key ?? name }
}

const Reason = WriteReasonSchema.shape
const AT_OFFSET = `ISO 8601 with an offset or Z: 2026-11-24T15:00:00Z. His zone: ${HIS_ZONE}.`
const Addresses = z.array(z.string().max(320)).max(100)
const MailFields = {
  to: Addresses.describe('Recipients, by address.'),
  cc: Addresses.optional(),
  bcc: Addresses.optional(),
  subject: z.string().max(998),
  html: z.string().max(2_000_000).describe('The body as HTML (bold, links, lists and tables keep their look in Outlook).'),
  account: z.string().max(320).optional().describe('The Outlook account it goes from, by address; may be left out only when Outlook has one account.')
}

/**
 * The account a held mail or invitation goes from, bound when it is held (milestone 50's hold review, 16.8): the one
 * asked for when Outlook has it, else Outlook's only account. With several and none named it is refused: the press
 * would take Outlook's default at that moment, which may not be the one the Outbox showed.
 */
export async function senderAccount(carrier: Pick<OfficeCarrier, 'accounts'>, asked: string | undefined): Promise<{ account: string } | { refused: string }> {
  let all: string[]
  try {
    all = await carrier.accounts()
  } catch (err) {
    return { refused: `Outlook's accounts could not be read, so the account it goes from cannot be bound: ${err instanceof Error ? err.message : String(err)}` }
  }
  if (asked) {
    const hit = all.find((x) => x.toLowerCase() === asked.toLowerCase())
    return hit ? { account: hit } : { refused: `Outlook has no account ${asked}. Name one of ${all.join(', ') || 'its accounts'} in \`account\`.` }
  }
  if (all.length === 1) return { account: all[0]! }
  if (!all.length) return { refused: 'Outlook has no mail account on this host to send from.' }
  return { refused: `Outlook has ${all.length} accounts (${all.join(', ')}): name the one it goes from in \`account\`.` }
}

const tool = <S extends z.ZodRawShape>(t: { name: string; description: string; input: S; readOnly: boolean; run(a: z.infer<z.ZodObject<S>>, env: Env): Promise<WorkToolResult> }): OfficeTool =>
  ({ ...t, input: z.object(t.input) }) as unknown as OfficeTool

/** `'Q1 Budget'!B2:D9` as its sheet and its address. The sheet is required: Excel has no "first sheet" by id. */
function rangeOf(text: string): { sheet: string; range: NonNullable<ReturnType<typeof parseA1>> } {
  const r = parseA1(text)
  if (!r) throw new Error(`${text} is not a range: write 'Sheet name'!B2:D9.`)
  if (r.sheet === undefined) throw new Error(`Name the sheet: 'Sheet1'!${text}.`)
  return { sheet: r.sheet, range: r }
}

export const OFFICE_TOOLS: OfficeTool[] = [
  tool({
    name: 'office_files',
    description: 'Lists the Office files open on the Office host (a Mac, a PC or the Windows VM): workbooks with their sheets and used sizes, Word documents and PowerPoint decks, each with the `key` the other office tools take (a path, or a URL for a file in OneDrive, SharePoint or Teams). A file in the Windows VM\'s libraries need not be open: name it by its `C:\\…` path and its app opens it there.',
    input: {},
    readOnly: true,
    async run(_a, env) {
      const apps = await env.carrier.apps()
      const on = (app: string) => apps.some((s) => s.app === app && s.running)
      const outlook = (await env.carrier.outlookProblem?.()) ?? null
      // A workbook another pillar alone reads to threads (a Microsoft form's answers) is listed by its key alone, with what to use instead.
      const books = on('excel') ? (await env.carrier.workbooks()).map((b) => {
        const shut = readOnlyOf(env.ctx, { host: env.ctx.host, path: b.key })?.readRefused
        return shut ? { ...b, sheets: [], readRefused: shut } : b
      }) : []
      return json({
        apps,
        ...(outlook ? { outlook } : {}),
        workbooks: books,
        documents: on('word') ? await env.carrier.documents() : [],
        decks: on('powerpoint') ? await env.carrier.presentations() : []
      })
    }
  }),
  tool({
    name: 'office_range_read',
    description: `Reads a range of an open Excel workbook: each cell's value and formula, and the range's \`hash\`, which \`office_range_write\` takes as \`base\` so it never writes over a change made since. At most ${EXCEL_MAX_CELLS.toLocaleString('en-US')} cells a call.`,
    input: { workbook: z.string().describe('The workbook\'s key from `office_files`.'), range: z.string().describe("'Sheet1'!A1:F40") },
    readOnly: true,
    async run(a, env) {
      const { sheet, range } = rangeOf(a.range)
      const shut = readOnlyOf(env.ctx, { host: env.ctx.host, path: a.workbook })?.readRefused
      if (shut) return fail(shut)
      const b = await env.excel.read(a.workbook, sheet, range)
      return said(json({ range: a.range, hash: b.hash, values: b.values, formulas: b.formulas }), { app: 'excel', key: a.workbook, effect: 'read' })
    }
  }),
  tool({
    name: 'office_range_write',
    description:
      "Writes a block of cells in an open Excel workbook, through Excel. `values` is rows of cells, the block's size; a string starting with = is a formula, null empties a cell. Pass the `hash` you read as `base`: if the cells changed since, nothing is written and the answer is `conflict` with what they hold now. " +
      'On a workbook others can open (a URL), say why: `because: "asked"` with his words as `quote` writes it; your own idea waits as suggestions he steps through. Answers a `writeId` for `office_range_undo`.',
    input: {
      workbook: z.string().describe('The workbook\'s key from `office_files`.'),
      range: z.string().describe("One A1 range with its tab, such as 'Sheet1'!B2:D9."),
      values: z.array(z.array(OfficeCellSchema)).min(1),
      base: z.string().optional().describe('The `hash` from `office_range_read` of this same range.'),
      ...Reason
    },
    readOnly: false,
    async run(a, env) {
      const { sheet, range } = rangeOf(a.range)
      const rows = range.endRow - range.startRow + 1
      const cols = range.endColumn - range.startColumn + 1
      if (a.values.length !== rows || a.values.some((r) => r.length !== cols)) return fail(`${a.range} is ${rows} by ${cols}: pass that many rows of that many cells.`)
      if (rangeCells(range) > EXCEL_MAX_CELLS) return fail(`Write at most ${EXCEL_MAX_CELLS.toLocaleString('en-US')} cells a call.`)
      const { verdict, key: workbook } = await judged(a, 'workbook', a.workbook, env)
      // A workbook another pillar alone writes (a Microsoft form's answers): no write and no suggestion.
      const locked = readOnlyOf(env.ctx, { host: env.ctx.host, path: workbook })
      if (locked) return fail(locked.refused)
      if (verdict === 'suggest') {
        const now = await env.excel.read(workbook, sheet, range)
        if (a.base !== undefined && a.base !== now.hash) return json({ conflict: true, now: now.values })
        const n = env.suggestions.add(
          excelStore(workbook),
          randomUUID(),
          env.by,
          a.because === 'own' ? undefined : 'his words were not found in this thread',
          a.values.flatMap((row, i) =>
            row.map((v, j) => ({
              sheet,
              row: range.startRow + i,
              col: range.startColumn + j,
              base: cellOf(now.values[i][j], now.formulas[i][j]),
              proposed: cellOf(v, typeof v === 'string' && v.startsWith('=') ? v : '')
            }))
          )
        )
        return said(workText(suggestedIn('workbook', `${n} cell${n === 1 ? '' : 's'}, because others can open it`)), { app: 'excel', key: workbook, effect: 'suggest' })
      }
      const res = await env.excel.write(workbook, sheet, range, a.values as OfficeCell[][], { base: a.base, by: env.by })
      return 'conflict' in res ? json({ conflict: true, now: res.now.values }) : said(json({ written: a.range, writeId: res.writeId, hash: res.hash }), { app: 'excel', key: workbook, effect: 'write' })
    }
  }),
  tool({
    name: 'office_range_undo',
    description:
      'Takes back one of your writes to a workbook (its `writeId`), while its cells still hold what you wrote. Excel\'s own Undo does not cover scripted writes. On a workbook others can open, taking a write back is a new change they see: only with `because: "asked"` and his words as `quote`.',
    input: { workbook: z.string().describe('The workbook\'s key from `office_files`.'), writeId: z.string().describe('The `writeId` from that `office_range_write`.'), because: Reason.because.optional(), quote: Reason.quote },
    readOnly: false,
    async run(a, env) {
      const { verdict, key } = await judged({ because: a.because ?? 'own', quote: a.quote }, 'workbook', a.workbook, env)
      const locked = readOnlyOf(env.ctx, { host: env.ctx.host, path: key })
      if (locked) return fail(locked.refused)
      if (verdict === 'suggest') return fail('Others can open this workbook, so taking the write back would show them a change he has not asked for: nothing was taken back. Say it in your reply; he can ask for it in so many words.')
      const res = await env.excel.undo(a.workbook, a.writeId)
      return 'conflict' in res ? fail('Those cells changed since your write, so nothing was taken back. Read the range again to see what they hold.') : workText('Taken back.')
    }
  }),
  tool({
    name: 'office_doc_read',
    description: 'Reads an open Word document as paragraphs.',
    input: { document: z.string().describe('The key from `office_files`.') },
    readOnly: true,
    run: async (a, env) => said(json(await env.carrier.readDocument(a.document)), { app: 'word', key: a.document, effect: 'read' })
  }),
  tool({
    name: 'office_doc_edit',
    description:
      'Changes a document open in Word (for a Docket document use `doc_*`): `insert` text at its `start` or `end`, or `find` and `replace` every match (an empty `replace` removes them). On a document others can open, your own idea is held in the Outbox, unseen by anyone else, and is written only when he approves it; `because: "asked"` with his words as `quote` writes it at once.',
    input: {
      document: z.string().describe('The document\'s key from `office_files`.'),
      insert: z.string().max(100_000).optional(),
      at: z.enum(['start', 'end']).optional().describe('Where `insert` goes; default end.'),
      find: z.string().min(1).max(255).optional(),
      replace: z.string().max(255).optional(),
      ...Reason
    },
    readOnly: false,
    async run(a, env) {
      const edit = a.insert !== undefined ? { insert: a.insert, at: a.at ?? 'end' } : a.find !== undefined && a.replace !== undefined ? { find: a.find, replace: a.replace } : null
      if (!edit) return fail('Pass `insert` (with `at`), or `find` and `replace`.')
      const { verdict, key } = await judged(a, 'document', a.document, env)
      if (verdict === 'suggest') return held(env, 'word', key, a.document, edit)
      const n = await env.carrier.editDocument(key, edit, false)
      return n === 0 ? workText('Nothing matched.') : said(workText(`Changed ${n} place${n === 1 ? '' : 's'}.`), { app: 'word', key, effect: 'write' })
    }
  }),
  tool({
    name: 'office_slides_read',
    description: "Reads an open PowerPoint deck: each slide's text.",
    input: { deck: z.string().describe('The key from `office_files`.') },
    readOnly: true,
    run: async (a, env) => said(json(await env.carrier.readSlides(a.deck)), { app: 'powerpoint', key: a.deck, effect: 'read' })
  }),
  tool({
    name: 'office_slides_replace',
    description: 'Replaces text on every slide of a deck open in PowerPoint (for a Docket deck use `slides_*`). On a deck others can open, your own idea is held in the Outbox, unseen by anyone else, and is written only when he approves it; `because: "asked"` with his words as `quote` writes it at once.',
    input: { deck: z.string().describe('The deck\'s key from `office_files`.'), find: z.string().min(1).max(1_000), replace: z.string().max(1_000), ...Reason },
    readOnly: false,
    async run(a, env) {
      const { verdict, key } = await judged(a, 'deck', a.deck, env)
      if (verdict === 'suggest') return held(env, 'powerpoint', key, a.deck, { find: a.find, replace: a.replace })
      const n = await env.carrier.replaceSlideText(key, a.find, a.replace)
      return n ? said(workText(`Changed ${n} text box${n === 1 ? '' : 'es'}.`), { app: 'powerpoint', key, effect: 'write' }) : workText('Nothing matched.')
    }
  }),
  tool({
    name: 'office_mail_list',
    description: 'Lists mail in Outlook: the inbox, sent or drafts, newest first, optionally only subjects containing `query`.',
    input: { folder: z.enum(['inbox', 'sent', 'drafts']).default('inbox'), query: z.string().max(200).optional(), limit: z.number().int().min(1).max(100).default(25) },
    readOnly: true,
    run: async (a, env) => json(await env.carrier.listMail(a))
  }),
  tool({
    name: 'office_mail_read',
    description: 'Reads one mail in Outlook by the id `office_mail_list` gave.',
    input: { id: z.string().max(200).describe('The mail\'s id from `office_mail_list`.') },
    readOnly: true,
    run: async (a, env) => json(await env.carrier.readMail(a.id))
  }),
  tool({
    name: 'office_mail_draft',
    description: "Leaves a draft in Outlook's Drafts for the owner to finish and send himself: nothing is sent, and nothing waits in the Outbox. For a mail that waits for his press in the Outbox, use `office_mail_send`.",
    input: { ...MailFields, replyTo: z.string().max(200).optional().describe('The id of the mail it answers, from `office_mail_list`.') },
    readOnly: false,
    async run(a, env) {
      const id = await env.carrier.draftMail({ ...a, cc: a.cc ?? [], bcc: a.bcc ?? [] })
      return workText(`Left in Outlook's Drafts (${id}). Nothing was sent. Tell the owner it waits there for him to finish and send.`)
    }
  }),
  tool({
    name: 'office_mail_send',
    description:
      "Puts a mail in the owner's Outbox to go through Outlook with its formatting: a new mail, a reply (`replyTo`) or a forward (`forward`). Nothing is sent until he presses Send there, and he can change it first. To leave a draft he finishes in Outlook instead, use `office_mail_draft`.",
    input: {
      ...MailFields,
      replyTo: z.string().max(200).optional().describe('The id of the mail it answers, from `office_mail_list`: it goes to that mail\'s sender from its account, and `to` is not used.'),
      forward: z.string().max(200).optional().describe('The id of the mail to pass on, from `office_mail_list`; name who gets it in `to`.')
    },
    readOnly: false,
    async run(a, env) {
      if (a.replyTo && a.forward) return fail('A mail answers one mail or passes one on, not both.')
      // A reply goes where Outlook sends it, to the sender of the mail it answers: the card and a grant judge that address.
      const was = a.replyTo || a.forward ? await env.carrier.readMail((a.replyTo ?? a.forward)!) : null
      // And from the account the mail it answers or passes on sits in, whatever `account` says (Outlook's replyTo and
      // forward take no other): the card and a grant judge that account, and another one asked for is refused.
      if (was && a.account && a.account.toLowerCase() !== was.account.toLowerCase())
        return fail(`That mail is in ${was.account}: a ${a.replyTo ? 'reply' : 'forward'} goes from there, not from ${a.account}. Leave \`account\` out, or name ${was.account}.`)
      // A new mail's sender is bound now, never left to Outlook's default at the press; a reply or forward keeps its mail's.
      let account = was?.account
      if (!was) {
        const bound = await senderAccount(env.carrier, a.account)
        if ('refused' in bound) return fail(bound.refused)
        account = bound.account
      }
      const to = a.replyTo && was ? [was.from] : a.to
      const subject = was ? `${a.replyTo ? 'Re' : 'Fw'}: ${was.subject.replace(/^(re|fw|fwd):\s*/i, '')}` : a.subject
      if (!to.length) return fail('Name at least one recipient in `to`.')
      // Outlook puts the mail it answers or passes on under the body: the Outbox says so (milestone 50's hold review).
      const outlookAdds = was ? `The mail from ${was.from}, "${was.subject}" (${dateIn(hisZone(env.ctx), Date.parse(was.at))}), ${a.forward ? 'with its attachments, ' : ''}under this one` : undefined
      // Held as it goes: the html cleaned now, so the Outbox shows the body Outlook will get.
      const item = env.ctx.held.create({
        kind: 'office.mail.send',
        sessionId: env.sessionId,
        account,
        payload: { host: env.ctx.host, ...a, ...(account ? { account } : {}), html: cleanMailHtml(a.html), to, subject, cc: a.cc ?? [], bcc: a.bcc ?? [], ...(outlookAdds ? { outlookAdds } : {}) }
      })
      return workText(heldReceipt(item))
    }
  }),
  tool({
    name: 'office_calendar_list',
    description: "Lists events in Outlook's calendar that start between `from` and `to`.",
    input: { from: z.string().datetime({ offset: true }).describe(AT_OFFSET), to: z.string().datetime({ offset: true }).describe(AT_OFFSET) },
    readOnly: true,
    run: async (a, env) => json(await env.carrier.events(a.from, a.to))
  }),
  tool({
    name: 'office_calendar_create',
    description:
      "Puts an event in the owner's Outlook calendar. With no `attendees` it is a private event on his calendar, made at once. With `attendees` it is an invitation that waits in his Outbox; nobody is invited until he presses it.",
    input: {
      subject: z.string().min(1).max(255),
      start: z.string().datetime({ offset: true }).describe(`${AT_OFFSET} Use end's offset: they are compared as written.`),
      end: z.string().datetime({ offset: true }).describe(AT_OFFSET),
      location: z.string().max(255).optional(),
      body: z.string().max(100_000).optional(),
      attendees: Addresses.default([]).describe('Who to invite, by address; none makes a private event.'),
      account: MailFields.account
    },
    readOnly: false,
    async run(a, env) {
      if (a.end <= a.start) return fail('The end comes after the start.')
      if (!a.attendees.length) {
        const id = await env.carrier.createEvent(a)
        const zone = hisZone(env.ctx)
        return workText(`On his calendar now (${id}): ${a.subject}, ${dateIn(zone, Date.parse(a.start))} at ${timeIn(zone, Date.parse(a.start), 'named')}. Nobody was invited.`)
      }
      // An invitation goes from a bound account too: the press never takes Outlook's default of that moment.
      const bound = await senderAccount(env.carrier, a.account)
      if ('refused' in bound) return fail(bound.refused)
      const item = env.ctx.held.create({ kind: 'office.calendar.op', sessionId: env.sessionId, account: bound.account, payload: { host: env.ctx.host, op: 'create', event: { ...a, account: bound.account } } })
      return workText(heldReceipt(item, 'Nothing was sent, and nobody has been invited.'))
    }
  }),
  tool({
    name: 'office_calendar_answer',
    description: "Answers an invitation in Outlook (accept, decline or tentative). The answer waits in the owner's Outbox and goes only when he presses it.",
    input: { id: z.string().max(200).describe('The event id, from office_calendar_list.'), answer: z.enum(['accept', 'decline', 'tentative']), comment: z.string().max(10_000).optional() },
    readOnly: false,
    async run(a, env) {
      // What the card names is read from the event itself, never taken from the model (milestone 50's hold review, 22).
      const event = await eventById(env.carrier, a.id)
      if (!event) return fail('His calendar has no event with that id: take it from office_calendar_list.')
      const item = env.ctx.held.create({
        kind: 'office.calendar.op',
        sessionId: env.sessionId,
        payload: { host: env.ctx.host, op: 'answer', id: a.id, subject: event.subject, start: event.start, end: event.end, location: event.location, organizer: event.organizer, answer: a.answer, ...(a.comment ? { comment: a.comment } : {}) }
      })
      return workText(heldReceipt(item))
    }
  })
]

/**
 * An agent's own change to a file others can open, kept on this host as a held `office.edit` (the owner's ruling
 * of 2026-11-23): Word and PowerPoint are not touched, so no tracked change, comment or saved edit reaches the
 * file's co-authors or its sync folder. His press makes it as a plain edit. With the file's text as it reads now,
 * so the press can tell whether it moved.
 */
async function held(env: Env, app: OfficeEdit['app'], key: string, asked: string, edit: OfficeEdit['edit']): Promise<WorkToolResult> {
  const { texts, on: slidesOf } = await fileRead(env.carrier, app, key)
  const places = 'find' in edit ? placesOf(texts, edit.find) : 0
  // a deck's slides that hold the words, so the card can name them
  const on = app === 'powerpoint' && 'find' in edit ? slidesOf(edit.find) : undefined
  if ('find' in edit && places === 0) return workText('Nothing matched.')
  const name = fileName(key) || asked
  const spots = 'find' in edit ? spotsOf(texts, edit.find) : undefined
  const placed = 'find' in edit ? placedOf(texts, edit.find) : undefined
  const item = env.ctx.held.create({ kind: 'office.edit', sessionId: env.sessionId, payload: { host: env.ctx.host, app, key, name, edit, places, base: textHash(texts), ...(on ? { on } : {}), ...(spots ? { spots, placed } : {}), ...(env.vm ? { vm: true as const } : {}) } satisfies OfficeEdit })
  return said(workText(heldChange(item as { n?: number | null; ref?: { id: string } })), { app, key, effect: 'held' })
}

/** A file's name from its key: the last part of a path or a URL, without a query. */
export function fileName(key: string): string {
  const last = key.replace(/\\/g, '/').replace(/[?#].*$/, '').split('/').pop() ?? ''
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

/** The tool by name, or a refusal: the peer route names tools by string. */
export function officeTool(name: string): OfficeTool {
  const t = OFFICE_TOOLS.find((x) => x.name === name)
  if (!t) throw new Error(`There is no Office tool ${name}.`)
  return t
}

/** Runs a tool here, its arguments checked against its own schema. Never throws: a refusal is an error result. */
export async function runHere(t: OfficeTool, args: unknown, env: Env): Promise<WorkToolResult> {
  const parsed = (t.input as ZodType).safeParse(args ?? {})
  if (!parsed.success) return fail(inputProblemWords(t.name, t.input as ZodType, args ?? {}, parsed.error.issues))
  try {
    return await t.run(parsed.data as never, env)
  } catch (err) {
    return fail(errorText(err))
  }
}

/** Whether the owner's words for this change are in the thread: the one thing `asked` rests on. */
export function askedIn(ctx: ToolCtx, args: unknown): boolean {
  const a = args as { because?: string; quote?: string } | null
  if (a?.because !== 'asked' || !a.quote) return false
  try {
    return ctx.threads.ownerSaid(ctx.sessionId, a.quote)
  } catch {
    return false
  }
}

export interface ToolDeps {
  /** this host's carrier and helper, or null where no Office runs */
  here(ctx: WorkCtx): { carrier: OfficeCarrier; excel: ExcelHelper; suggestions: SuggestionStore } | null
  /** `here` is Office in this host's Windows VM: a held change says so, and its press goes there */
  vm?: true
  /**
   * How the host whose files these are judges sharing, where this process cannot: a test on the box playing a Windows
   * PC's own carrier, whose `C:\` paths Files' `sharedOf` reads here as the VM's and so as shared. Production leaves it
   * out and every write takes `fileShared`.
   */
  judgeShared?: Env['judgeShared']
}

/** The tools as the frame mounts them: here when this host has Office, else on the workspace's desktop host. */
export function workTools(deps: ToolDeps): WorkTool[] {
  return OFFICE_TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    input: t.input,
    readOnly: t.readOnly,
    async run(args, ctx: ToolCtx) {
      const asked = !t.readOnly && askedIn(ctx, args)
      const here = deps.here(ctx)
      // What it did to the file, said on this host once the answer is back from wherever Office ran.
      const told = (r: WorkToolResult, ranOn: string): WorkToolResult => {
        const { result, report } = officeReport(r, ranOn)
        if (report) ctx.touch?.(report)
        return result
      }
      if (here) return told(await runHere(t, args, { ctx, ...here, by: `agent:${ctx.host}:${ctx.sessionId}`, sessionId: ctx.sessionId, asked, ...(deps.vm ? { vm: true as const } : {}), ...(deps.judgeShared ? { judgeShared: deps.judgeShared } : {}) }), ctx.host)
      const host = ctx.scope.workspaceId ? ctx.settings.workspace(ctx.scope.workspaceId).mayUseDesktop[0] : undefined
      if (!host) return fail('No Office on this host, and this workspace may use no desktop that has it (Work settings → May use this Mac).')
      try {
        const verb = t.readOnly ? 'read' : 'write'
        const body = t.readOnly ? { tool: t.name, args } : { tool: t.name, args, asked, by: `agent:${ctx.host}:${ctx.sessionId}` }
        return told((await ctx.peer(host).call('office', verb, body)) as WorkToolResult, host)
      } catch (err) {
        return fail(errorText(err))
      }
    }
  }))
}
