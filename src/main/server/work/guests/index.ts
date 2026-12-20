import { z } from 'zod'
import { basename } from 'node:path'
import { GUEST_DEFAULT_DAYS, GUEST_ROLES, GuestLinkActSchema, guestRefusal, GuestsRequestSchemas, type GuestLinkAct, type GuestLinkRow, type GuestLinkSource, type GuestSource, type LifeosGuestSource } from '@shared/contract-work-guests'
import { chipOf } from '@shared/work/guestChip'
import { defaultDownloads, downloadKindOf, downloadsRefusal, GUEST_DOWNLOADS, type GuestDownload } from '@shared/work/guestDownloads'
import { guestTableOf, isResourceTable, SHARE_REFUSALS } from '@shared/work/guestRoles'
import { provingWords, type GuestWay } from '@shared/work/guestProof'
import { accessWords, gated, PURDUE_SECTOR, purdueLine, THREAD_EMAILS_MAX, type GuestAccess } from '@shared/work/guestAccess'
import { handled, NOT_HANDLED, workText, type WorkToolResult } from '@shared/work'
import { errorText } from '@shared/work/ids'
import type { ActKindDef, Caller, ToolCtx, WorkCtx, WorkModule, WorkTool } from '../modules'
import { ActStale } from '../outbox/kinds'
import { serviceOf } from '../service/ctx'
import { GuestRuntime, TICK_MS } from './links'
import { ensureGuestTables, fileLinkId } from './store'
import { requestsOf } from '../outbox/requests'
import { canonicalPath } from '../service/ctx'
import { CODES_TELL, EDITED_TELL, OPENED_TELL } from './tells'
import { ensureGuestCodeTables } from './codes'
import { askOf, ensureGuestAttemptsTable, guestAttemptOf, makeOnce, rekeyOnce } from './attempts'
import { guestsHealth } from './health'
import { hisZone } from '../clock'
import { heldReceipt } from '../outbox/words'
import { sharedResource } from '../resources/share'

/**
 * The guests pillar's server module (docs/agents/work-guests.md): one named
 * guest on one LifeOS document or sheet, to view, comment or edit, or on one
 * LifeOS project, to view, until the link ends or is revoked. The owner makes one from Share; a thread makes one
 * with `guest_link` and gets its chip (`[[guest:<id>]]`), never its address, which reaches a person only in
 * something he sends. A request held as `share.guestLink` from before is still made by his press. The Work service serves the guest's page and checks every connect
 * and write against what this module tells it (service/routes/guests.ts).
 */

/** One runtime per host, by its database: a tool's and an act's context are copies of the host's. */
const runtimes = new WeakMap<object, GuestRuntime>()
/** A test's or a proof's own runtime for a host database, in place of the one `guestRuntime` would make. */
export const bindGuestRuntime = (db: WorkCtx['db'], rt: GuestRuntime): void => void runtimes.set(db, rt)
export const guestRuntime = (ctx: WorkCtx): GuestRuntime => {
  let rt = runtimes.get(ctx.db)
  if (!rt) runtimes.set(ctx.db, (rt = new GuestRuntime(ctx)))
  return rt
}

const roleWords = (role: string): string => (role === 'view' ? 'view' : role === 'comment' ? 'comment' : 'edit')
const day = (zone: string, at: number): string => new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric' }).format(at)

export const guestLinkKind: ActKindDef<GuestLinkAct, never> = {
  kind: 'share.guestLink',
  store: 'host',
  payload: GuestLinkActSchema,
  // No matcher: letting someone in takes no grant; every request waits for his press.
  // A rule is named on the card: his press lets in the people the thread named, and he reads who they are first.
  words: (p) => ({ summary: `Make a guest link for ${p.name}: ${p.title}${gated(p.access) ? `, opens for ${accessWords(p.access)}` : ''}`, verb: 'Create link' }),
  async execute(p, act) {
    const refused = guestRefusal({ ...p, thread: !!act.item.sessionId })
    if (refused) throw new ActStale(`${refused} Nothing was made.`)
    const made = await guestRuntime(act).create({ ...p, bySession: act.item.sessionId })
    if (act.item.sessionId) {
      await act.threads
        .resume(
          act.item.sessionId,
          `The owner made the guest link you asked for: ${p.name} can ${roleWords(p.role)} ${p.title} until ${day(hisZone(act), p.expiresAt)}. Its chip is ${chipOf(made.link.id)}. ${CHIP_USE}`
        )
        .catch((err: Error) => act.log(`guests: the thread was not told: ${err.message}`))
    }
    return { summary: `Made a guest link for ${p.name}: ${p.title}`, ref: { linkId: made.link.id } }
  },
  wayBack: (r) => {
    const linkId = (r.ref as { linkId?: unknown } | undefined)?.linkId
    return typeof linkId === 'string' ? { pillar: 'guests', verb: 'guest_link_revoke', args: { linkId }, label: 'Revoke link' } : null
  }
}

const fail = (text: string): WorkToolResult => ({ ...workText(text), isError: true })

type Ask = { source: GuestSource; title: string; name: string; role: GuestLinkAct['role']; expiresAt: number; access?: GuestAccess }

/**
 * A thread's share of a page or picture set: checked as his press will check it, then held for that press alone
 * (`waits`: no grant, no asked thread, no automatic approval). It names the file and the resource it is now, so
 * another one put at the same path later is not what he approves. The thread never completes it.
 */
async function proposeResource(ctx: ToolCtx, rt: GuestRuntime, by: Caller, ask: Ask): Promise<WorkToolResult> {
  const source = rt.resolve(ask.source, by, 'guest_link', ask.role)
  if (source.at !== 'file') return fail(SHARE_REFUSALS.other)
  const fileUid = await rt.identOf(source)
  const title = (sharedResource(ctx, source.path)?.row.title ?? ask.title).slice(0, 200) || ask.title
  const payload: GuestLinkAct = { ...ask, title, fileId: source.id, fileUid, downloads: [] }
  const held = ctx.held.create({ kind: 'share.guestLink', sessionId: ctx.sessionId, payload, waits: true })
  return { ...workText(heldReceipt({ ...held, summary: `a guest link for ${payload.name} to view ${title}` }, 'No link exists yet.')), structuredContent: { held: held.ref.id } }
}

/** A LifeOS id this job cannot share: said with what to give instead (a canvas item's id is not a LifeOS id). */
const NO_SUCH = "LifeOS has no document, sheet or project of this job with that id. Give the item's id as `item` (from sheet_create, doc_create or canvas_open), or the LifeOS id from its source."

/** What a thread is told to do with a chip: the one way a link it made reaches anyone. */
export const CHIP_USE =
  'Put the chip, exactly as written, wherever the link should go: your reply to him, a mail draft, a chat reply draft or a document. He sees it as the link, and its address goes in only when he sends. You never see the address: never ask him for it, and never say there is no link.'


const FORMAT_WORDS: Record<GuestDownload, string> = { docx: 'Word', pdf: 'PDF', md: 'Markdown', xlsx: 'Excel', csv: 'CSV' }

const FILE_THING = { docs: 'document', sheets: 'sheet', pages: 'page', pictures: 'picture set' } as const
const thing = (source: GuestLinkSource): string => (source.at === 'file' ? FILE_THING[source.table] : source.table === 'sheets' ? 'sheet' : source.table === 'projects' ? 'project' : 'document')

/** One link as a thread may read it: who, what, what they can do, until when, whether opened. Never its address. */
function linkLine(l: GuestLinkRow, zone: string, now = Date.now()): string {
  const state = l.revokedAt !== null ? `revoked ${day(zone, l.revokedAt)}` : now >= l.expiresAt ? `ended ${day(zone, l.expiresAt)}` : `ends ${day(zone, l.expiresAt)}`
  const opened = l.lastOpenedAt ? `opened ${day(zone, l.lastOpenedAt)}` : 'not opened yet'
  // A link that asks who its guest is says its rule and how many proved an email; never whose.
  const who = l.access ? `, opens for ${accessWords(l.access)} (${l.peopleCount ?? 0} proved)` : ''
  return `${chipOf(l.id)}: ${l.name}, ${thing(l.source)} ${l.title}, can ${roleWords(l.role)}${who}, ${state}, ${opened}, made by ${l.by === 'owner' ? 'him' : 'a thread'}`
}

/** A link as a thread reads it: its rule and a count, never the people who proved an email under it, nor its item's job. */
const forThread = ({ people: _people, sector: _sector, ...row }: GuestLinkRow): GuestLinkRow => row

export const guestsTools: WorkTool[] = [
  {
    name: 'guest_link',
    description:
      "Creates the link now. No Outbox item, no Create press. One named person outside may open one LifeOS document or sheet, or one Docket document or sheet kept as a file (.tcdoc, .tcsheet), on a web page, to view, comment or edit, or one LifeOS project to view (its tasks, and its documents and sheets read-only), until the day it ends. Left as it is, the link opens for whoever holds its address, with no account. Give `emails` or `domain` when he says who may open it: the page then asks each visitor to prove their address (by a mailed code, or by a sign-in where he has turned one on), and only those people get in, each under their own name. You get the link's chip, `[[guest:<id>]]`, never its address: put the chip wherever the link should go (your reply, a mail draft, a chat reply draft); he sees the link and its address goes in when he sends. Use it whenever he asks to share or send one of his documents or sheets, or to show someone a project. Widening what a link can do, or a later end, is a new link.",
    input: z.object({
      item: z.string().optional().describe("A document's or sheet's item id in this thread's canvas (from sheet_create, doc_create or canvas_open). Give one of item, docId, sheetId, projectId and path."),
      docId: z.string().optional().describe('A LifeOS document id (a canvas source\'s id, or from the doc tools).'),
      sheetId: z.string().optional().describe('A LifeOS sheet id.'),
      projectId: z.string().optional().describe('A LifeOS project id (from list_projects or get_project).'),
      path: z.string().optional().describe("The absolute path of a .tcdoc or .tcsheet in your workspace (a file's link can view or edit)."),
      name: z.string().min(1).max(80).describe('The one person the link is for, as he would name them.'),
      role: z.enum(GUEST_ROLES).default('view').describe('view, comment or edit (a sheet: view or edit; a project: view).'),
      days: z.number().int().min(1).max(365).default(GUEST_DEFAULT_DAYS).describe('How many days until it ends.'),
      downloads: z
        .array(z.enum(GUEST_DOWNLOADS))
        .max(5)
        .optional()
        .describe('What the guest may download from the page: a document docx, pdf, md; a sheet xlsx, csv, pdf; [] for none. Leave it out for the default: every format, none in a Purdue job.'),
      emails: z.array(z.string().max(254)).max(THREAD_EMAILS_MAX).optional().describe(`Only these addresses may open it (${THREAD_EMAILS_MAX} at most), each after proving their address. Give emails or domain, not both; neither means anyone with the address.`),
      domain: z.string().max(253).optional().describe("Anyone with a mailbox at this domain may open it (an organisation's own, like purdue.edu), each after proving their address. In a Purdue job, use purdue.edu unless he gives an address outside it.")
    }),
    readOnly: false,
    run: async (args, ctx) => {
      const a = args as { item?: string; docId?: string; sheetId?: string; projectId?: string; path?: string; name: string; role: GuestLinkAct['role']; days: number; downloads?: GuestDownload[]; emails?: string[]; domain?: string }
      if (a.emails?.length && a.domain) return fail('Give emails or domain, not both.')
      const access: GuestAccess | null = a.emails?.length ? { kind: 'emails', emails: a.emails } : a.domain ? { kind: 'domain', domains: [a.domain] } : null
      if (a.item) {
        // A canvas item of this thread's own pane, taken as the source it shows.
        const it = ctx.canvas.get(a.item)
        if (!it || it.sessionId !== ctx.canvas.paneOf(ctx.sessionId)) return fail("This thread's canvas has no such item.")
        const src = it.source
        if (src.at === 'lifeos' && src.table === 'docs') a.docId = src.id
        else if (src.at === 'lifeos' && src.table === 'sheets') a.sheetId = src.id
        else if (src.at === 'file' && /\.tc(doc|sheet|page|pics)$/i.test(src.path)) a.path = src.path
        else return fail('A guest link takes a LifeOS document or sheet, a .tcdoc or .tcsheet, or a page or picture set: that item is none of these.')
      }
      const named = ([['docs', a.docId], ['sheets', a.sheetId], ['projects', a.projectId], ['file', a.path]] as const).filter(([, id]) => !!id)
      if (named.length !== 1) return fail('Give one of item, docId, sheetId, projectId and path.')
      try {
        const rt = guestRuntime(ctx)
        const by = { kind: 'model', caps: [], sessionId: ctx.sessionId } as Caller
        let source: GuestSource
        let title: string
        if (a.path) {
          source = { at: 'file', host: ctx.host, path: a.path }
          // A file outside this thread's own workspace is not its to share; the rest is checked as for the owner's own.
          rt.threadFile(a.path, ctx.scope.workspaceId)
          title = basename(a.path).replace(/\.tc(doc|sheet|page|pics)$/i, '') || 'Untitled'
        } else {
          const [table, id] = named[0] as [LifeosGuestSource['table'], string]
          if (!/^[A-Za-z0-9]{1,64}$/.test(id)) return fail(NO_SUCH)
          source = { at: 'lifeos', table, id }
          const row = await rt.itemRow(source)
          // An item of another sector is not this thread's to share, whatever id it was handed.
          if (ctx.scope.sector && row.sector !== ctx.scope.sector) return fail(NO_SUCH)
          title = row.title
        }
        const table = guestTableOf(source) ?? ''
        const kind = downloadKindOf(table)
        const downloads = a.downloads ?? (kind ? defaultDownloads(kind, ctx.scope.sector) : [])
        const ask = { source, title: title.slice(0, 200), name: a.name.trim(), role: a.role, expiresAt: Date.now() + a.days * 24 * 60 * 60_000, ...(access ? { access } : {}) }
        const refused = guestRefusal({ ...ask, thread: true }) ?? downloadsRefusal(table, downloads)
        if (refused) return fail(refused)
        // A page or picture set is only ever proposed: his press makes the link (resources.md "Share").
        if (isResourceTable(table)) return await proposeResource(ctx, rt, by, ask)
        // Made at once: a link lets nobody in until its address reaches them, and only his Send carries it (the hold).
        const { link } = await rt.create({ ...ask, bySession: ctx.sessionId, by, downloads })
        // Its own tree's old request for this same link, still held from before threads made links, is withdrawn.
        const withdrawn = requestsOf(ctx)?.supersede(ctx.sessionId, 'share.guestLink', (p) => sameAsk(p, link)) ?? 0
        const gone = withdrawn ? ` ${withdrawn === 1 ? 'Its earlier request in his Outbox is' : `Its ${withdrawn} earlier requests in his Outbox are`} withdrawn.` : ''
        // Said with a Purdue job's link, as the Share sheet says it beside Create link: what the rule lets out.
        const purdue = ctx.scope.sector === PURDUE_SECTOR ? ` ${purdueLine(link.access)} Say so to him.` : ''
        const takes = kind ? (downloads.length ? ` ${link.name} can download it as ${downloads.map((f) => FORMAT_WORDS[f]).join(', ')}.` : ' It allows no download.') : ''
        // A rule's codes are mailed only once his Send carries the address (fill.ts): said, so the thread does not promise a code sooner.
        // How its guests prove an address is said as this computer reports it for the link: a mailed code is named,
        // and its wait on his Send, only where the link can mail one.
        const proving = gated(link.access) ? await rt.ways(link.source).catch((): GuestWay[] => []) : []
        const opens = gated(link.access) ? ` It opens for ${accessWords(link.access)}, each after ${provingWords(proving)}${proving.includes('code') ? '; no code is mailed until he sends the link' : ''}.` : ''
        return workText(`Made a guest link for ${link.name}: ${link.title}, can ${roleWords(link.role)}, ends ${day(hisZone(ctx), link.expiresAt)}.${opens}${takes}${gone} Its chip is ${chipOf(link.id)}. ${CHIP_USE}${purdue}`)
      } catch (err) {
        return fail(errorText(err))
      }
    }
  },
  {
    name: 'guest_link_list',
    description: "Lists this job's guest links: each one's chip, who it is for, the document, sheet or project, what they can do, when it ends, and whether it was opened. Never an address. Reuse a live link's chip rather than making a second link for the same person and thing.",
    input: z.object({}),
    readOnly: true,
    run: async (_args, ctx) => {
      try {
        const rt = guestRuntime(ctx)
        const mine = await jobLinks(ctx, rt)
        if (!mine.length) return workText('This job has no guest links.')
        return workText(mine.map((l) => linkLine(l, hisZone(ctx))).join('\n'))
      } catch (err) {
        return fail(errorText(err))
      }
    }
  },
  {
    name: 'guest_link_revoke',
    description: 'Revokes a guest link this thread made or asked for: the guest is shut out at once, and its chip opens nothing.',
    input: z.object({ linkId: z.string().min(1).max(40).describe("The link's id, the part of its chip after guest:.") }),
    readOnly: false,
    run: async (args, ctx) => {
      const { linkId } = args as { linkId: string }
      const rt = guestRuntime(ctx)
      const link = rt.store.get(linkId)
      // Revoking only narrows, but a thread revokes only what its own tree made or asked for.
      if (!link || !link.bySession || ctx.canvas.paneOf(link.bySession) !== ctx.canvas.paneOf(ctx.sessionId)) return fail('This thread made no such guest link.')
      try {
        await rt.revoke(linkId)
        return workText(`Revoked the guest link for ${link.name}.`)
      } catch (err) {
        return fail(errorText(err))
      }
    }
  }
]

/** Whether an old held request (`share.guestLink`) asked for this link: the same item and the same guest. */
function sameAsk(payload: unknown, link: GuestLinkRow): boolean {
  const p = GuestLinkActSchema.safeParse(payload)
  if (!p.success || p.data.name.trim().toLowerCase() !== link.name.trim().toLowerCase()) return false
  const s = p.data.source
  if (s.at === 'lifeos') return link.source.at === 'lifeos' && link.source.table === s.table && link.source.id === s.id
  if (link.source.at !== 'file') return false
  if (p.data.fileId === link.source.id) return true
  try {
    return fileLinkId(canonicalPath(s.path)) === link.source.id
  } catch {
    return false
  }
}

/** The links of the calling thread's job: a LifeOS item's of its sector, a file's in its workspace's folder, and any its own tree made. */
async function jobLinks(ctx: Parameters<WorkTool['run']>[1], rt: GuestRuntime): Promise<GuestLinkRow[]> {
  const out: GuestLinkRow[] = []
  for (const row of await rt.list()) {
    const stored = rt.store.get(row.id)
    if (!stored) continue
    if (stored.bySession && ctx.canvas.paneOf(stored.bySession) === ctx.canvas.paneOf(ctx.sessionId)) out.push(forThread(row))
    else if (stored.source.at === 'lifeos' ? !!ctx.scope.sector && (await rt.itemRow(stored.source).catch(() => null))?.sector === ctx.scope.sector : inFolder(rt, stored.source.path, ctx.scope.workspaceId)) out.push(forThread(row))
  }
  return out
}

const inFolder = (rt: GuestRuntime, path: string, workspaceId: string | null | undefined): boolean => {
  try {
    rt.threadFile(path, workspaceId)
    return true
  } catch {
    return false
  }
}

/** The Work preamble's line for sharing: make the link, put its chip in the draft; he sees the address and sends. */
export const GUESTS_PREAMBLE =
  "To share one of the owner's documents or sheets with someone outside, make a guest link with `guest_link` (one named person; view, comment or edit; days until it ends). It opens for whoever holds its address unless you name who may open it (`emails`, or a `domain`): those people prove their address before it opens (a mailed code, or a sign-in where he has turned one on). It is live at once and you get its chip, `[[guest:<id>]]`, never its address: put the chip in the draft or reply where the link should go, and he sees the address and sends. Sending one of his documents means such a link unless he asks for a file. Docket has guest links: never tell him it has none or that you cannot hand one over. A whole project can be shown the same way (`guest_link` with `projectId`, view only): its tasks as they stand, and its documents and sheets read-only. `guest_link_list` lists this job's links."

/** Said to any caller but his own window that asks for, or sets, the sign-in clients. */
export const SIGNIN_HIS = 'Only the owner sets how guests sign in.'

const METHODS: ReadonlySet<string> = new Set(GuestsRequestSchemas.map((s) => s.shape.method.value))

export const guests: WorkModule = {
  id: 'guests',
  health: guestsHealth,
  ensure(db) {
    ensureGuestTables(db)
    ensureGuestAttemptsTable(db)
    ensureGuestCodeTables(db)
  },
  async handle(req, ctx, by) {
    if (!METHODS.has(req.method)) return NOT_HANDLED
    // His screens' methods: a thread makes its links with `guest_link`, which hands it a chip and never an address.
    if (by.kind === 'model' && req.method !== 'work.guests.list' && req.method !== 'work.guests.forItem') throw new Error('Only the owner changes a guest link or reads its address; a thread makes one with guest_link.')
    const rt = guestRuntime(ctx)
    // The people under a link, their emails with them, are his to read, as `who` is: a thread's answer never
    // carries them, nor a key's that speaks for a model or may not manage his links.
    const his = by.kind === 'local' || (by.kind === 'remote' && by.audience !== 'mcp' && by.caps.includes('admin'))
    const rows = (list: GuestLinkRow[]): GuestLinkRow[] => (his ? list : list.map(forThread))
    switch (req.method) {
      case 'work.guests.list':
        return handled(rows(await rt.list()))
      case 'work.guests.forItem':
        await rt.servedHere(req.params.source)
        // A file is checked as Create would check it: a sheet that cannot make a link says why at once.
        return handled(rows(await rt.list(rt.resolve(req.params.source, by, req.method))))
      case 'work.guests.create': {
        const { attempt, ...ask } = req.params
        if (!attempt) return handled(await rt.create({ ...ask, bySession: null, by }))
        // The phone's press, answered once by its key (attempts.ts): a repeat makes no second link.
        return handled(await makeOnce(ctx.db, { attempt, ask: askOf(ask) }, () => rt.create({ ...ask, bySession: null, by }), async (id) => rows(await rt.list()).find((l) => l.id === id) ?? null))
      }
      case 'work.guests.attempt':
        return handled(guestAttemptOf(ctx.db, req.params.attempt))
      case 'work.guests.setRole':
        if (!(await rt.setRole(req.params.linkId, req.params.role))) throw new Error('That link no longer opens anything.')
        return handled({ ok: true })
      case 'work.guests.setDownloads':
        if (!(await rt.setDownloads(req.params.linkId, req.params.downloads))) throw new Error('That link no longer opens anything.')
        return handled({ ok: true })
      case 'work.guests.setAccess':
        if (!(await rt.setAccess(req.params.linkId, req.params.access))) throw new Error('That link no longer opens anything.')
        return handled({ ok: true })
      case 'work.guests.removePerson':
        if (!(await rt.removePerson(req.params.linkId, req.params.personId))) throw new Error('That link no longer opens anything.')
        return handled({ ok: true })
      case 'work.guests.allowPerson':
        if (!(await rt.allowPerson(req.params.linkId, req.params.personId))) throw new Error('That link no longer opens anything.')
        return handled({ ok: true })
      case 'work.guests.who':
        // His own window's faces and names. A key that speaks for a model (an MCP client) is no window of his.
        if (by.audience === 'mcp') throw new Error('Only the owner reads who is under a guest link.')
        // Answered by the host that serves the item, as `forItem` is: a window on another host is sent there.
        await rt.servedHere(req.params.source)
        return handled(rt.who(rt.resolve(req.params.source, by, req.method)))
      case 'work.guests.rekey': {
        const { linkId, attempt } = req.params
        const linkOf = async (id: string) => (await rt.list()).find((l) => l.id === id) ?? null
        const rekey = async () => {
          const url = await rt.rekey(linkId)
          const link = url ? await linkOf(linkId) : null
          if (!url || !link) throw new Error('That link no longer opens anything.')
          return { url, link }
        }
        if (!attempt) return handled({ url: (await rekey()).url })
        // The phone's press, answered once by its key: a repeat after a lost answer replaces the address no second time.
        return handled(await rekeyOnce(ctx.db, { attempt, linkId }, rekey, linkOf))
      }
      case 'work.guests.address': {
        const url = rt.address(req.params.linkId)
        // Copy address in his own window: from here a gated link's address is out by his press, so its codes may be mailed.
        if (url && his) rt.cover(req.params.linkId)
        return handled({ url })
      }
      case 'work.guests.setOrigin':
        return handled(await rt.setOrigin(req.params.origin))
      case 'work.guests.signin.get':
        // Who vouches for a guest's address is his to read and set, in his own window: never a key that speaks for a model.
        if (!his) throw new Error(SIGNIN_HIS)
        return handled(rt.signinGet())
      case 'work.guests.signin.set':
        if (!his) throw new Error(SIGNIN_HIS)
        return handled(await rt.signinSet(req.params))
      case 'work.guests.revoke':
        await rt.revoke(req.params.linkId)
        return handled({ ok: true })
      case 'work.guests.ticket':
        return handled(await rt.ticket(req.params.source, req.params.title, by, req.method))
    }
    return NOT_HANDLED
  },
  tools: () => guestsTools,
  acts: [guestLinkKind as ActKindDef],
  tells: [OPENED_TELL, EDITED_TELL, CODES_TELL],
  preamble: () => GUESTS_PREAMBLE,
  start(ctx) {
    const rt = guestRuntime(ctx)
    // A file document's comments are rows only main holds: the service asks, and the runtime answers for the link's own file.
    serviceOf(ctx)?.setGuestAsks((ask) => rt.answerAsk(ask))
    const tick = (): void => void rt.tick().catch((err: Error) => ctx.log(`guests: ${err.message}`))
    tick()
    // The signer is made as the service starts: tell it the links as soon as it answers.
    void serviceOf(ctx)?.ready().then((up) => up && tick())
    const timer = setInterval(tick, TICK_MS)
    timer.unref?.()
    return () => {
      clearInterval(timer)
      serviceOf(ctx)?.setGuestAsks(null)
      rt.stop()
    }
  }
}
