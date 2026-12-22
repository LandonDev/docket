import { AGENT_CHAT_SECTORS } from '@shared/work/messages'
import { z } from 'zod'
import type { DocFormatResult } from 'work-kit/collab-server'
import { docFormatFields } from './formatToolInput'
import { agentPrincipal, canvasSourcePath, HIS_ZONE, workText, type CanvasSource, type WorkToolResult } from '@shared/work'
import { errorText } from '@shared/work/ids'
import type { ToolCtx, WorkTool } from '../modules'
import { itemTouch, type TouchReport } from '../working'
import type { WorkingEffect } from '@shared/work/working'
import type { WorkingWhere } from '@shared/contract-work-working'
import { docsOf, modeOf, wrote } from './state'
import { attachmentDoc, ATTACHMENT_READ_ONLY, lifeosRow, othersOpen, pathOf, privateWrite, serviceTarget, targetOf, titleOf, type DocTarget } from './target'
import { fetchedItemOfPath } from '../canvas/fetch'
import { changeThread } from './threads'
import { askServer } from './far'
import { revisionOf } from './revision'
import { EDITED_WITHIN, FIND_BY, FIND_KINDS, FIND_KIND_WORDS, FIND_SORTS, FIND_WHERE, FIND_WHERE_WORDS, findIn, type FindEntry, type FindFilter } from '@shared/work/docFind'
import { hisZone, instantIn } from '../clock'
import { suggestedIn } from '../outbox/words'
import { isJobCopy } from '../files/farCopy'

/**
 * The tools a Work thread reads and changes a document with
 * (docs/agents/work-docs.md "The tools"). The rule (architecture §6.7, §8.4):
 * a change the owner asked for, or one a routine was granted, is written at
 * once as one version; an agent's own idea on a document others share waits
 * as suggestions he steps through; on his own document it follows its mode
 * (written with Undo, unless he set "Agent suggests"). "Asked" is a verdict
 * this host makes: the quote must be in one of the owner's own messages in
 * the thread, else the write counts as the agent's own idea. The Work service
 * is told the verdict, never the model's word.
 */

const fail = (text: string): WorkToolResult => ({ ...workText(text), isError: true })

/** The one way a thread makes a document it can write. */
export const MAKE_WITH = 'Make a new document with doc_create: it opens in the canvas, ready for doc_write.'
const NOTHING_BEHIND = `That item is an empty tab with no document behind it. ${MAKE_WITH}`

const target = {
  item: z.string().optional().describe("The id of a document item in this thread's canvas (from `canvas_open`)."),
  doc: z.string().optional().describe('A LifeOS document id, when it is not open in the canvas.'),
  file: z.string().optional().describe('A .tcdoc on this computer that is not open in the canvas: its full path, or its name as files_list answers it.')
}

type TargetArgs = { item?: string; doc?: string; file?: string }

/**
 * A Work thread with no Work home (work-scope.md, "A thread with no Work home"): its row names a
 * workspace or project that is not a Work workspace's. Its scope has no workspace, as a Work Chat's
 * has none, but it keeps its fence and reaches no sector.
 */
function orphaned(ctx: ToolCtx): boolean {
  if (ctx.scope.workspaceId) return false
  try {
    const row = ctx.db.prepare('SELECT workspace_id AS w, project_id AS p FROM sessions WHERE id = ?').get(ctx.sessionId) as { w?: string | null; p?: string | null } | undefined
    return !!(row?.w || row?.p)
  } catch {
    return false
  }
}

/** The sectors a thread may reach: its workspace's one; none for a workspace with no sector or a thread with no Work home; every sector for a Work Chat (which reads through its own key). */
const sectorsOf = (ctx: ToolCtx): string[] => (ctx.scope.sector ? [ctx.scope.sector] : ctx.scope.workspaceId || orphaned(ctx) ? [] : [...AGENT_CHAT_SECTORS])

/**
 * `gated`: a write or a format that may land straight in the document. One found private registers in the same turn
 * (`privateWrite`), so a Save As link pressed meanwhile waits for its answer (docs/target.ts, the hold's race); the
 * caller ends it.
 */
async function resolve(ctx: ToolCtx, a: TargetArgs, write = false, gated = false): Promise<{ t: DocTarget; shared: boolean; fence: string[] | 'all'; title: string; asked: CanvasSource; gate?: ReturnType<typeof privateWrite>; where: string; touch: (effect: WorkingEffect, where?: WorkingWhere) => void }> {
  let source: CanvasSource
  let where = ''
  let named: Omit<TouchReport, 'effect'> | null = null
  if (a.item) {
    const item = ctx.canvas.get(a.item)
    if (!item || item.kind !== 'document' || item.sessionId !== ctx.canvas.paneOf(ctx.sessionId)) throw new Error(`This thread has no document ${a.item} in its canvas.`)
    source = item.source
    named = { kind: 'document', source: item.source, item: item.id }
    // A document item with nothing behind it (canvas_open with `{ at: 'thread' }`, before it was refused): no text to read or write.
    if (source.at === 'thread') throw new Error(NOTHING_BEHIND)
    // A mail's document is read from the copy its pane made of it (attachmentDoc), and never written.
    if (source.at === 'mail') {
      if (write) throw new Error(ATTACHMENT_READ_ONLY)
      const path = attachmentDoc(ctx, item)
      if (!path) throw new Error(`${item.title} has not been opened yet: it is read once the person opens it.`)
      source = { at: 'file', host: ctx.host, path }
    }
    // Google is the truth for a Google Doc: an agent's change goes there as a suggestion.
    if (source.at === 'google') throw new Error(`${item.title} lives in Google: read it with google_doc_read and change it with google_doc_suggest.`)
  } else if (a.doc) source = { at: 'lifeos', table: 'docs', id: a.doc }
  else if (a.file) {
    const got = await (await import('../files/named')).namedFile(ctx, a.file)
    where = got.where
    source = { at: 'file', host: ctx.host, path: got.path }
  }
  else throw new Error('Pass `item` (a document open in the canvas), `doc` (a LifeOS document id) or `file` (a .tcdoc path).')
  const t = await targetOf(ctx, { kind: 'model', caps: [], sessionId: ctx.sessionId }, 'doc', source)
  if (write && t.at === 'file' && fetchedItemOfPath(ctx, t.path)) throw new Error(ATTACHMENT_READ_ONLY)
  if (write && t.at === 'file') (await import('../files/named')).refuseOutside(ctx, t.path, !a.item)
  const row = await lifeosRow(ctx, t)
  const fence = sectorsOf(ctx)
  // A document of another sector is not this thread's to see, whatever id it was handed.
  if (row && !fence.includes(row.sector)) throw new Error('LifeOS has no such document')
  // A .tcdoc in a synced library or cloud folder is shared as surely as a guest-linked LifeOS document: an agent's own idea there only suggests.
  const shared = othersOpen(ctx, t, row) || ctx.scope.shared(t.source)
  // What the call did, said once true (work/working.ts): of the item it named, else of the document or file.
  const report = named ?? { kind: 'document' as const, source }
  const touch = (effect: WorkingEffect, where?: WorkingWhere): void => ctx.touch?.({ ...report, effect }, where)
  return { t, shared, fence, title: titleOf(t, row), asked: source, ...(gated && !shared && t.at === 'file' ? { gate: privateWrite(t.path) } : {}), where, touch }
}

function ownerSaid(ctx: ToolCtx, quote: string | undefined, about?: readonly string[]): boolean {
  if (!quote?.trim()) return false
  try {
    return ctx.threads.ownerSaid(ctx.sessionId, quote, about)
  } catch {
    return false
  }
}

/**
 * What a message of his must point at, exactly, for his words to stand for a change to this document
 * (work/threads.ts `ownerSaid`): what identifies it alone, its path (as the host and as the canvas write it) or its
 * LifeOS id, and the canvas item it was named by. A title does not: two documents may share it, and one may stand
 * inside another's.
 */
const namesOf = (t: DocTarget, asked: CanvasSource, item?: string): string[] => {
  const ids = t.at === 'lifeos' ? [t.docId] : [t.path, canvasSourcePath(asked) ?? t.path]
  return [...new Set([...ids, ...(item ? [`item:${item}`] : [])])]
}

/** `undoable`: the after-version is the write's own state alone, so its Undo takes back the write and nothing else (serviceRoutes.ts). */
type ServiceWrite = { mode: 'direct'; versionId?: string; beforeVersionId?: string; undoable?: boolean } | { mode: 'branch'; branchId: string; versionId: string }

/** The sections a rewrite touched, for the "Wrote 2 sections" line: by heading when the text has them, else by paragraph. */
/**
 * A document's words as markdown, read as `doc_read` reads them (the thread's own canvas item, a LifeOS document of
 * its sector, or a .tcdoc path), for another pillar's reader: the Microsoft form makers (msforms/makers/document.ts).
 */
export async function readDocMarkdown(ctx: ToolCtx, a: TargetArgs): Promise<{ title: string; markdown: string }> {
  const { t, shared, fence, title } = await resolve(ctx, a)
  const got = (await ctx.service.internal('/internal/docs/read', serviceTarget(t, shared, fence))) as { markdown: string }
  return { title, markdown: got.markdown }
}

export function changedParts(before: string, after: string): { count: number; unit: 'section' | 'paragraph' } {
  const headed = /^#{1,6}\s/m.test(after)
  const parts = (md: string): string[] =>
    headed
      ? md.split(/\n(?=#{1,6}\s)/).map((s) => s.trim()).filter(Boolean)
      : md.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean)
  const had = new Set(parts(before))
  const now = parts(after)
  const gone = [...had].filter((p) => !now.includes(p)).length
  return { count: Math.max(now.filter((p) => !had.has(p)).length, gone), unit: headed ? 'section' : 'paragraph' }
}

/**
 * The index of the first top-level block that differs between two texts, for where a write landed (a hint: the
 * document's history keeps the true author). A block is a paragraph, a heading, a fenced code block, a quote (its
 * lines together) or one item of a list with the items nested under it, as the editor lays them out; null when the texts have the same blocks.
 */
export function firstChangedBlock(before: string, after: string): number | null {
  const blocks = (md: string): string[] => {
    const out: string[] = []
    let fence: string[] | null = null
    let para: string[] = []
    /** the last block ended was a list item: a nested item after a blank line (a loose list) is still its child */
    let lastList = false
    const isItem = (line: string): boolean => /^\s*([-*+]\s|\d+[.)]\s)/.test(line)
    const end = () => {
      if (para.length) {
        out.push(para.join('\n'))
        lastList = isItem(para[0])
      }
      para = []
    }
    for (const line of md.replace(/\r\n?/g, '\n').split('\n')) {
      if (fence) {
        fence.push(line)
        if (/^\s*(```|~~~)/.test(line)) {
          out.push(fence.join('\n'))
          fence = null
        }
      } else if (/^\s*(```|~~~)/.test(line)) {
        end()
        fence = [line]
      } else if (!line.trim()) end()
      else if (/^\s*>/.test(line)) {
        // A quote's lines are one block: a quote line after a quote line joins it.
        if (!(para.length && /^\s*>/.test(para[0]))) end()
        para.push(line)
      } else if (/^\s{2,}([-*+]\s|\d+[.)]\s)/.test(line) && (para.length ? isItem(para[0]) : lastList && out.length > 0)) {
        // A nested list item is the item above it's child, not a block of the document's own, after a blank line too.
        if (!para.length) para = [out.pop()!]
        para.push(line)
      } else if (/^\s*(#{1,6}\s|[-*+]\s|\d+[.)]\s)/.test(line)) {
        end()
        para = [line]
        if (/^\s*#{1,6}\s/.test(line)) end()
      } else para.push(line)
    }
    if (fence) out.push(fence.join('\n'))
    end()
    return out.map((b) => b.trim())
  }
  const was = blocks(before)
  const now = blocks(after)
  for (let i = 0; i < Math.max(was.length, now.length); i++) if (was[i] !== now[i]) return Math.min(i, Math.max(now.length - 1, 0))
  return null
}

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`

type WhyWrite = { because: 'asked' | 'routine' | 'own'; quote?: string; suggest?: boolean; revision?: string }

export { revisionOf }

const READ_FIRST = 'Read the document with doc_read first and pass its `revision`: a rewrite replaces the whole text, so it must be written over the text you read.'
const CHANGED = 'The document changed since you read it (the owner or someone else edited it), so your rewrite would undo their words. Read it again with doc_read and write your change over the text as it is now.'


function writeRule(ctx: ToolCtx, a: WhyWrite & { item?: string }, t: DocTarget, shared: boolean, title: string, source: CanvasSource) {
  const item = a.item
  const said = a.because === 'asked' && ownerSaid(ctx, a.quote)
  // On a document others read, his words write at once only in a message that names this document: a request about
  // another document, quoted here, is not his ask for this one.
  const asked = said && (!shared || ownerSaid(ctx, a.quote, namesOf(t, source, item)))
  // A routine's run writes directly only where nobody else reads: on a shared document no grant covers it, so it suggests (milestone 50's hold review, finding 6).
  const routine = a.because === 'routine' && !!ctx.scope.routineRunId && !shared
  const verdict = asked ? 'asked' : routine ? 'routine' : 'own'
  const suggest = a.suggest === true || (verdict === 'own' && (shared || modeOf(ctx, t.doc) === 'suggests'))
  const note =
    a.because === 'asked' && !asked
      ? said
        ? ` Others share this document and the owner's message with that quote does not point at it ("${title}": an Ask from the document, or its path), so this counts as your own idea.`
        : " The quote was not found among the owner's words in this thread, so this counts as your own idea."
      : a.because === 'routine' && !routine
        ? ctx.scope.routineRunId
          ? ' A routine writes to what others share only under a grant he made for it, and none does, so this counts as your own idea.'
          : ' This thread runs no routine, so this counts as your own idea.'
        : ''
  return { verdict, suggest, note } as const
}

async function write(ctx: ToolCtx, a: TargetArgs & WhyWrite & { markdown: string }): Promise<WorkToolResult> {
  const { t, shared, fence, title, asked, gate, touch } = await resolve(ctx, a, true, true)
  let direct = false
  try {
    const { verdict, suggest, note } = writeRule(ctx, a, t, shared, title, asked)
    const before = ((await ctx.service.internal('/internal/docs/read', serviceTarget(t, shared, fence))) as { markdown: string }).markdown
    // A whole-text rewrite drafted from an older read would take back what was typed since: refused, never merged by guess.
    if (!a.suggest && !a.revision) return fail(READ_FIRST)
    if (a.revision && a.revision !== revisionOf(before)) return fail(CHANGED)
    const principal = agentPrincipal(ctx.host, ctx.sessionId)
    // Checked again where the service writes, in the same tick as the edit: a word typed after this read is never written over.
    // Until its answer it may have landed (`gate`).
    direct = true
    const done = (await ctx.service.internal('/internal/docs/write', { ...serviceTarget(t, shared, fence), markdown: a.markdown, because: verdict, suggest, principal, ...(a.revision ? { revision: a.revision } : {}) })) as ServiceWrite | { stale: true }
    direct = !('stale' in done) && done.mode === 'direct'
    if ('stale' in done) return fail(CHANGED)
    // Where a direct write landed; a suggestion changes nothing in the live text, so it names no place there.
    const block = done.mode === 'branch' ? null : firstChangedBlock(before, a.markdown)
    touch(done.mode === 'branch' ? 'suggest' : 'write', block === null ? undefined : { block })
    const parts = changedParts(before, a.markdown)
    if (done.mode === 'branch') {
      docsOf(ctx).push({ push: 'work.docs', doc: t.doc, branches: true }, pathOf(t))
      const why = a.suggest ? '' : shared ? ', because others share this document' : ', because he set this document to suggest'
      return workText(`${suggestedIn('document', `changes to ${plural(parts.count, parts.unit)}${why}`)}${note}`)
    }
    const text = `Wrote ${plural(parts.count, parts.unit)}`
    // His own document, on the agent's own idea: the bar says what was written, with Undo.
    // Undo is offered only for the write's own state: a word of his that landed in its after-version would go with it.
    if (verdict === 'own' && done.versionId && done.beforeVersionId) wrote(ctx, t.doc, { text, at: Date.now(), versionId: done.beforeVersionId, ...(done.undoable ? { after: done.versionId } : {}) }, pathOf(t))
    return workText(`${text}.${note}`)
  } finally {
    gate?.end(direct)
  }
}

const formatInput = z.strictObject({ ...target, ...docFormatFields })
  .refine((a) => !!a.on === !!(a.run || a.paragraph), 'Use on with run or paragraph.')
  .refine((a) => !!(a.on || a.style || a.theme || a.setup || a.header || a.footer), 'Pass a format change.')

type FormatArgs = z.infer<typeof formatInput>

async function format(ctx: ToolCtx, a: FormatArgs): Promise<WorkToolResult> {
  const { t, shared, fence, title, asked, gate, touch } = await resolve(ctx, a, true, true)
  let direct = false
  try {
    const { verdict, suggest, note } = writeRule(ctx, a, t, shared, title, asked)
    const { on, run, paragraph, style, theme, setup, header, footer } = a
    const change = {
      ...(on ? { text: { target: on, ...(run ? { run } : {}), ...(paragraph ? { paragraph } : {}) } } : {}),
      ...(style ? { style } : {}), ...(theme ? { theme } : {}), ...(setup ? { setup } : {}),
      ...(header ? { header } : {}), ...(footer ? { footer } : {})
    }
    direct = true
    const done = await ctx.service.internal('/internal/docs/format', {
      ...serviceTarget(t, shared, fence), change, because: verdict, suggest, principal: agentPrincipal(ctx.host, ctx.sessionId)
    }) as DocFormatResult & { undoable?: boolean }
    direct = done.mode !== 'branch' && !!done.changed
    if (done.missing) return workText(`Nothing in the document matches that.${note}`)
    if (!done.changed) return workText(`The document already has that formatting.${note}`)
    touch(done.mode === 'branch' ? 'suggest' : 'write')
    const page = style || theme || setup || header || footer
    const amount = plural(done.changed, on && !page ? 'paragraph' : 'formatting change')
    if (done.mode === 'branch') {
      docsOf(ctx).push({ push: 'work.docs', doc: t.doc, branches: true }, pathOf(t))
      return workText(`${suggestedIn('document', `formatting on ${amount}`)}${note}`)
    }
    const text = `${on && !page ? 'Formatted' : 'Applied'} ${amount}`
    if (verdict === 'own' && done.versionId && done.beforeVersionId) wrote(ctx, t.doc, { text, at: Date.now(), versionId: done.beforeVersionId, ...(done.undoable ? { after: done.versionId } : {}) }, pathOf(t))
    return workText(`${text}${done.words.length ? ': ' + done.words.join(', ') : ''}.${note}`)
  } finally {
    gate?.end(direct)
  }
}

/** An offset-free date or time from a thread is on the owner’s clock. */
function dateOf(text: string | undefined, name: string, zone: string): number | undefined {
  if (!text) return undefined
  const day = /^\d{4}-\d{2}-\d{2}$/.test(text)
  const local = day || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/i.test(text)
  const t = Date.parse(day ? `${text}T00:00:00Z` : local ? `${text}Z` : text)
  if (Number.isNaN(t)) throw new Error(`\`${name}\` is not a date: write it as 2026-10-01 or 2026-10-01T14:00`)
  return local ? instantIn(zone, t) : t
}

const LAST_BY = { owner: 'the owner', agent: 'an agent', guest: 'a guest' } as const

/** One found entry as a line the model reads, ending with the source `canvas_open` takes. */
function foundLine(e: FindEntry, projects: ReadonlyMap<string, string>, zone: string): string {
  const facts = [FIND_KIND_WORDS[e.kind], FIND_WHERE_WORDS[e.where]]
  const project = e.projectId && projects.get(e.projectId)
  if (project) facts.push(`project ${project}`)
  const edited = new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric', year: 'numeric' }).format(e.editedAt)
  facts.push(`edited ${edited}${e.lastBy ? ` by ${LAST_BY[e.lastBy]}` : ''}`)
  if (e.shared || e.guest) facts.push(e.guest ? 'guest link' : 'shared')
  if (e.comments) facts.push(`${e.comments} open comment${e.comments === 1 ? '' : 's'}`)
  if (e.waiting) facts.push(`${e.waiting} suggestion${e.waiting === 1 ? '' : 's'} waiting`)
  if (e.held) facts.push(`${e.held} held`)
  return `- "${e.title}": ${facts.join(', ')}. source ${JSON.stringify(e.source)}${e.snippet ? `\n  “${e.snippet}”` : ''}`
}

const findInput = z.object({
  query: z.string().max(500).optional().describe('Words in the title or written inside. Leave it out to list by the filters alone.'),
  kinds: z.array(z.enum(FIND_KINDS)).optional().describe('document, sheet, pdf, slides (a deck), media, meeting (a recording), form, dashboard'),
  where: z.array(z.enum(FIND_WHERE)).optional().describe('lifeos, folder (the workspace folder on this host), google, microsoft, thread (made in a thread)'),
  project: z.string().max(200).optional().describe('A LifeOS project, by name or id.'),
  edited_within: z.enum(EDITED_WITHIN).optional(),
  edited_after: z.string().max(40).optional().describe(`A date or time in the owner's zone (${HIS_ZONE}), as 2026-10-01 or 2026-10-01T14:00. Include an offset for another zone.`),
  edited_before: z.string().max(40).optional().describe('The same form as edited_after.'),
  by: z.array(z.enum(FIND_BY)).optional().describe('Who last changed it: owner, agent or guest.'),
  shared: z.boolean().optional().describe('Only what others can see: shared, guest-linked, or in Google or Microsoft.'),
  review: z.boolean().optional().describe('Only what has open comments or suggestions waiting.'),
  held: z.boolean().optional().describe('Only what a held act in the Outbox names.'),
  sort: z.enum(FIND_SORTS).optional().describe('edited (default), created or name'),
  limit: z.number().int().min(1).max(50).optional()
})

/**
 * `doc_find`: the docs pillar's finding (find.ts) as a tool, over the folder walk Files' search uses. A workspace's thread searches that workspace,
 * and so its sector alone; a Work Chat searches every Work workspace on this host.
 */
async function find(ctx: ToolCtx, a: z.infer<typeof findInput>): Promise<WorkToolResult> {
  const { findDocs } = await import('./find')
  if (orphaned(ctx)) return fail('This thread has no job here, so it has no documents to find.')
  const ids = ctx.scope.workspaceId
    ? [ctx.scope.workspaceId]
    : (ctx.db.prepare("SELECT id, sector FROM workspaces WHERE kind = 'work'").all() as { id: string; sector: string | null }[]).filter(w => !w.sector || AGENT_CHAT_SECTORS.includes(w.sector)).map((r) => r.id)
  const by = { kind: 'model' as const, caps: [], sessionId: ctx.sessionId }
  // One workspace that does not answer leaves the others' answers standing.
  const settled = await Promise.allSettled(ids.map((workspaceId) => findDocs(ctx, by, { workspaceId, query: a.query })))
  const answers = settled.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
  const failed = settled.flatMap((r) => (r.status === 'rejected' ? [errorText(r.reason)] : []))
  if (!answers.length && failed.length) return fail(failed[0]!)
  const projects = new Map(answers.flatMap((x) => x.projects.map((p) => [p.id, p.name] as const)))
  const filter: FindFilter = {
    ...(a.kinds ? { kinds: a.kinds } : {}),
    ...(a.where ? { where: a.where } : {}),
    ...(a.by ? { by: a.by } : {}),
    ...(a.edited_within ? { within: a.edited_within } : {}),
    ...(a.shared ? { shared: true } : {}),
    ...(a.review ? { review: true } : {}),
    ...(a.held ? { held: true } : {})
  }
  const zone = hisZone(ctx)
  const after = dateOf(a.edited_after, 'edited_after', zone)
  const before = dateOf(a.edited_before, 'edited_before', zone)
  if (after !== undefined) filter.after = after
  if (before !== undefined) filter.before = before
  if (a.project) {
    const want = a.project.trim().toLowerCase()
    const matched = [...projects].filter(([id, name]) => id === a.project || name.toLowerCase() === want || name.toLowerCase().includes(want)).map(([id]) => id)
    if (!matched.length) return workText(`No project is named "${a.project}". The projects are: ${[...projects.values()].join(', ') || 'none'}.`)
    filter.projects = matched
  }
  const hits = new Map(answers.flatMap((x) => x.hits.map((h) => [h.key, h.snippet] as const)))
  const found = findIn(answers.flatMap((x) => x.entries), { query: a.query ?? '', filter, sort: a.sort ?? 'edited' }, hits)
  const limit = a.limit ?? 20
  const missing = answers.map((x) => x.lifeos).find(Boolean)
  const head = `${missing ? `LifeOS did not answer (${missing}), so its documents are not in this list.\n` : ''}${failed.length ? `${failed.length} workspace${failed.length === 1 ? '' : 's'} did not answer (${failed[0]}).\n` : ''}`
  if (!found.length) return workText(`${head}Nothing matches.`)
  const more = found.length > limit ? `\n${found.length - limit} more match; narrow the search or raise \`limit\`.` : ''
  return workText(`${head}${found.slice(0, limit).map((e) => foundLine(e, projects, zone)).join('\n')}${more}\nOpen one with canvas_open and its source; a LifeOS document or a .tcdoc also reads with doc_read.`)
}

const tools: WorkTool[] = [
  {
    name: 'doc_find',
    description:
      'Finds documents, sheets, PDFs, decks, media, recordings, forms and dashboards in this workspace (for other Work records use work_search): by words in the title or written inside (LifeOS documents, .tcdoc and .csv files in the folder), and by kind, place, project, when and by whom it was last edited, sharing, open comments or waiting suggestions, and held acts. Each line ends with the source to open it by.',
    input: findInput,
    readOnly: true,
    run: async (args, ctx) => {
      try {
        return await find(ctx, args as z.infer<typeof findInput>)
      } catch (err) {
        return fail(errorText(err))
      }
    }
  },
  {
    name: 'doc_read',
    description:
      'Reads a document as markdown, with its open comment threads after it. Use `with: "styles"` for styles and page setup. Pass `item` for a document open in the canvas, `doc` for a LifeOS document id, or `file` for a .tcdoc.',
    input: z.object({ ...target, with: z.literal('styles').optional() }),
    readOnly: true,
    run: async (args, ctx) => {
      try {
        const a = args as TargetArgs & { with?: 'styles' }
        const { t, shared, fence, where, touch } = await resolve(ctx, a)
        const got = (await ctx.service.internal('/internal/docs/read', { ...serviceTarget(t, shared, fence), ...(a.with ? { with: a.with } : {}) })) as { markdown: string; styles?: string[]; revision: string }
        touch('read')
        const { readThreads } = await import('./threads')
        const open = (await readThreads(ctx, t)).filter((r) => !r.thread.resolved && r.thread.deletedAt === null)
        const threads = open.map((r) => `- on “${r.thread.quote ?? ''}”: ${r.comments.filter((c) => c.deletedAt === null).map((c) => plainBody(c.body)).join(' / ')}`)
        // The revision is the service's, of the very text answered here: never of a second read taken later.
        return workText(`${where}${shared ? 'Others share this document.\n\n' : ''}${got.markdown}${got.styles ? '\n\n' + got.styles.join('\n') : ''}${threads.length ? `\n\n---\nOpen comments:\n${threads.join('\n')}` : ''}\n\n---\nRevision ${got.revision}: pass it to doc_write as \`revision\`.`)
      } catch (err) {
        return fail(errorText(err))
      }
    }
  },
  {
    name: 'doc_create',
    description:
      "The one way to make a new document: it opens in this thread's canvas, ready for doc_write. In a job with LifeOS connected it is a LifeOS document, in the LifeOS project `project` names when given; otherwise a .tcdoc in the workspace's folder, which Files lists. `markdown` is its first text. Answers its item id.",
    input: z.object({
      title: z.string().trim().min(1).max(200),
      markdown: z.string().max(900_000).optional().describe('Its first text, as markdown.'),
      project: z.string().min(1).max(64).optional().describe("A LifeOS project id of this job (from LifeOS's list_projects or get_project), to keep the document with that project.")
    }),
    readOnly: false,
    run: async (args, ctx) => {
      try {
        const { makeDoc } = await import('./create')
        const a = args as { title: string; markdown?: string; project?: string }
        const made = await makeDoc(ctx, a)
        ctx.touch?.(itemTouch(made.item, 'write'))
        // Another computer made it with its text already in it (docs/far.ts): what that write said is what is told.
        const wrote = 'first' in made ? (made.first ? workText(made.first) : null) : a.markdown?.trim() ? await write(ctx, { item: made.item.id, markdown: a.markdown, because: 'own', revision: made.revision }) : null
        if (wrote?.isError) return fail(`Made ${made.where} and opened it as item ${made.item.id}, but its text was not written: ${(wrote.content[0] as { text: string }).text}`)
        return { ...workText(`Made ${made.where} and opened it in the canvas as item ${made.item.id}.${wrote ? ' ' + (wrote.content[0] as { text: string }).text : ''} Change it with doc_write.`), structuredContent: { item: made.item.id, source: made.item.source } }
      } catch (err) {
        return fail(errorText(err))
      }
    }
  },
  {
    name: 'doc_write',
    description:
      'Rewrites a document over the text you read (to make a new one, use doc_create): pass the `revision` doc_read ended with (a document changed since is refused: read it again) and its whole new text as markdown; blocks you leave as they were keep their place, comments and ids. Say why: `because: "asked"` with `quote`, the owner\'s own words asking for this change, writes at once; ' +
      '`"routine"` writes at once when this thread runs a routine; `"own"` is your own idea: on a document others share, or one he set to suggest, it waits as suggestions he steps through; on his own document it is written and he can take it back.',
    input: z.object({
      ...target,
      markdown: z.string().max(900_000).describe('The whole new text, with everything to keep.'),
      because: z.enum(['asked', 'routine', 'own']),
      quote: z.string().max(2000).optional().describe('With "asked": the owner\'s words, as he typed them in this thread.'),
      revision: z.string().max(64).optional().describe('Needed: the revision doc_read ended with.')
    }),
    readOnly: false,
    run: async (args, ctx) => {
      try {
        return await write(ctx, args as TargetArgs & { markdown: string; because: 'asked' | 'routine' | 'own'; quote?: string; revision?: string })
      } catch (err) {
        return fail(errorText(err))
      }
    }
  },
  {
    name: 'doc_format',
    description: 'Formats text by quote, block IDs, style or all. Can set a named style, theme, page setup, header or footer. Pass item, doc or file. Give because and, when asked, quote the owner’s words. Your own changes on a shared document wait as suggestions.',
    input: formatInput,
    readOnly: false,
    run: async (args, ctx) => {
      try {
        return await format(ctx, args as FormatArgs)
      } catch (err) {
        return fail(errorText(err))
      }
    }
  },
  {
    name: 'doc_suggest',
    description:
      'Proposes a rewrite of a document as suggestions: pass its whole new text as markdown. Nothing in the document changes; the owner steps through each change in the text and accepts or rejects it.',
    input: z.object({ ...target, markdown: z.string().max(900_000), revision: z.string().max(64).optional().describe('The revision doc_read ended with: a document changed since is refused.') }),
    readOnly: false,
    run: async (args, ctx) => {
      try {
        return await write(ctx, { ...(args as TargetArgs & { markdown: string; revision?: string }), because: 'own', suggest: true })
      } catch (err) {
        return fail(errorText(err))
      }
    }
  },
  {
    name: 'doc_comment',
    description:
      'Comments on words in a document only the owner sees: `quote` is the words, exactly as they stand (the first place they stand is marked); `body` is the comment, plain text. A shared document refuses it: others would read it before he did.',
    input: z.object({ ...target, quote: z.string().min(1).max(2000), body: z.string().min(1).max(20_000) }),
    readOnly: false,
    run: async (args, ctx) => {
      const a = args as TargetArgs & { quote: string; body: string }
      try {
        const { t, shared, fence } = await resolve(ctx, a, true)
        // A comment on a shared document reaches its other readers at once, with no press of his (milestone 50's hold review, finding 7).
        if (shared) return fail(SHARED_COMMENT)
        // Its words are kept on this computer, not in the file: they would never reach the job.
        if (t.at === 'file' && isJobCopy(ctx, t.path)) return fail(COPY_COMMENT)
        const principal = agentPrincipal(ctx.host, ctx.sessionId)
        const made = (await changeThread(ctx, t, { op: 'create', body: commentBody(a.body), quote: a.quote }, principal)) as { thread?: { publicId: string } }
        const threadId = made.thread?.publicId
        if (!threadId) throw new Error('the comment was not made')
        const { marked } = (await ctx.service.internal('/internal/docs/mark', { ...serviceTarget(t, shared, fence), quote: a.quote, threadId, principal })) as { marked: boolean }
        if (!marked) {
          await changeThread(ctx, t, { op: 'deleteThread', threadId }, principal)
          return fail('Those words are not in the document. Quote them exactly as they stand.')
        }
        docsOf(ctx).push({ push: 'work.docs', doc: t.doc, threads: true }, pathOf(t))
        return workText('Commented.')
      } catch (err) {
        return fail(errorText(err))
      }
    }
  }
]

/** A LifeOS document this host does not serve is read and changed by the host that does (docs/far.ts); every other call runs here. */
export const docTools: WorkTool[] = tools.map((tool) =>
  tool.name === 'doc_find' || tool.name === 'doc_create'
    ? tool
    : {
        ...tool,
        run: async (args, ctx) => {
          try {
            return (await askServer(ctx, tool.name as Parameters<typeof askServer>[1], args)) ?? (await tool.run(args, ctx))
          } catch (err) {
            return fail(errorText(err))
          }
        }
      }
)

export const SHARED_COMMENT = "Others read this document's comments, so yours would reach them before the owner saw it. Tell him in the thread, or suggest the change with doc_suggest."

export const COPY_COMMENT = "This is a working copy of a document on the job's home, and a comment here would not reach it. Say it to the owner in the thread, or write the change with doc_write."

/** A comment's body as the editor keeps it: BlockNote block JSON. */
export const commentBody = (text: string): string =>
  JSON.stringify(text.split(/\n{2,}/).map((para) => ({ type: 'paragraph', content: [{ type: 'text', text: para, styles: {} }] })))

/** A stored comment body as plain words. */
export function plainBody(body: string): string {
  try {
    const blocks = JSON.parse(body) as Array<{ content?: Array<{ text?: string }> }>
    return blocks.map((b) => (b.content ?? []).map((c) => c.text ?? '').join('')).join(' ')
  } catch {
    return body
  }
}
