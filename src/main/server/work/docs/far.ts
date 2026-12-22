import { z } from 'zod'
import { workText, type CanvasSource, type WorkScope, type WorkToolResult } from '@shared/work'
import type { WorkingEffect } from '@shared/work/working'
import type { WorkingWhere } from '@shared/contract-work-working'
import { jobHome } from '../files/jobTools'
import { DocsAway, JOB_DOCS } from '../files/jobLink'
import { accountTag } from '../lifeos/ctx'
import type { ToolCtx, WorkCtx } from '../modules'
import { sharedBySource } from '../scope'
import { targetOf } from './target'

/**
 * LifeOS documents from a computer that does not serve them (docs/agents/work-docs.md "From another computer"). One
 * host serves them (the box, service/config.ts), so a thread's document tool there is run by the box: its own tool,
 * over its own live text, with the owner's settings for the document as the box keeps them. The call rides the job
 * folder's ticket (files/jobLink.ts): the box asks the thread's computer for it over the registered link, checks that
 * the computer is his and where the job lives, and holds the tool to that job's sector.
 */

const TOOLS = ['doc_read', 'doc_create', 'doc_write', 'doc_format', 'doc_suggest', 'doc_comment'] as const
export type FarDocTool = (typeof TOOLS)[number]

const request = z
  .object({
    tool: z.enum(TOOLS),
    args: z.record(z.string(), z.unknown()),
    /** The LifeOS account the asking computer is signed in to (files/jobLink.ts adds it): a document's id means nothing in another's. */
    account: z.string().max(64).nullable(),
    /** What the asking computer found of the quote in his own messages: that it is his, and that the message names this document. */
    said: z.object({ his: z.boolean(), named: z.boolean() }).strict(),
    routine: z.boolean()
  })
  .strict()
type Request = z.infer<typeof request>

export interface FarAnswer {
  result: WorkToolResult
  /** What the tool said it did, for the thread's own record there. */
  did?: { effect: WorkingEffect; where?: WorkingWhere }
  /** `doc_create`: the document it made. */
  made?: { id: string; where: string }
}

/** The host to ask for a LifeOS document; null when this one serves them, or none is known. */
const serverOf = (ctx: WorkCtx): string | null => {
  const server = ctx.service.lifeosServer?.() ?? { here: true as const }
  return server.here ? null : server.host
}

/** Whether this host can neither serve LifeOS's documents nor name the one that does: an isolated instance. */
export const servedNowhere = (ctx: WorkCtx): boolean => {
  const server = ctx.service.lifeosServer?.() ?? { here: true as const }
  return !server.here && server.host === null
}

/** The way that is left, said with every refusal to make one: a document in the job's own folder. */
export const makeInFolder = (ctx: ToolCtx): string => {
  const ws = ctx.scope.workspaceId
  return ws ? ` files_make makes one in the job's folder instead (place "${jobHome(ctx, ws) ? 'job' : 'folder'}", kind "document").` : ''
}

const saidOf = (ctx: ToolCtx, a: { because?: unknown; quote?: unknown }, names: readonly string[]): Request['said'] => {
  if (a.because !== 'asked' || typeof a.quote !== 'string' || !a.quote.trim()) return { his: false, named: false }
  try {
    const his = ctx.threads.ownerSaid(ctx.sessionId, a.quote)
    return { his, named: his && names.length > 0 && ctx.threads.ownerSaid(ctx.sessionId, a.quote, names) }
  } catch {
    return { his: false, named: false }
  }
}

const ask = (ctx: ToolCtx, server: string, tool: FarDocTool, args: Record<string, unknown>, names: readonly string[] = []): Promise<FarAnswer> =>
  ctx.peer(server).call('docs', JOB_DOCS, { tool, args, said: saidOf(ctx, args, names), routine: !!ctx.scope.routineRunId } satisfies Omit<Request, 'account'>) as Promise<FarAnswer>

/**
 * A document tool's call on a LifeOS document this host does not serve, answered by the host that does. Null for
 * anything else: the tool runs here as ever, a chat of no job included (it reads what it could).
 */
export async function askServer(ctx: ToolCtx, tool: Exclude<FarDocTool, 'doc_create'>, raw: unknown): Promise<WorkToolResult | null> {
  const server = serverOf(ctx)
  if (!server || !ctx.scope.workspaceId) return null
  const { item: itemId, doc, file: _file, ...rest } = raw as { item?: string; doc?: string; file?: string } & Record<string, unknown>
  const item = itemId ? ctx.canvas.get(itemId) : null
  // An item that is not this thread's is refused here, in the tool's own words.
  if (itemId && (item?.kind !== 'document' || item.sessionId !== ctx.canvas.paneOf(ctx.sessionId))) return null
  const source: CanvasSource | null = item ? item.source : doc ? { at: 'lifeos', table: 'docs', id: doc } : null
  if (source?.at !== 'lifeos') return null
  const t = await targetOf(ctx, { kind: 'model', caps: [], sessionId: ctx.sessionId }, 'doc', source)
  if (t.at !== 'lifeos') return null
  try {
    const { result, did } = await ask(ctx, server, tool, { ...rest, doc: t.docId }, [t.docId, ...(item ? [`item:${item.id}`] : [])])
    if (did) ctx.touch?.({ kind: 'document', source, ...(item ? { item: item.id } : {}), effect: did.effect }, did.where)
    return result
  } catch (err) {
    if (!(err instanceof DocsAway)) throw err
    throw new Error(
      `The computer that keeps LifeOS's documents did not answer. ${err.sent && tool !== 'doc_read' ? 'It may have made the change: read the document before you try again.' : tool === 'doc_read' ? 'Try again.' : 'Nothing changed. Try again.'}${err.message && ` ${err.message}`}`
    )
  }
}

/** `doc_create` for a host that does not serve LifeOS's documents: made and written where they are served. Null when they are served here. */
export async function makeAtServer(ctx: ToolCtx, a: { title: string; markdown?: string; project?: string }): Promise<{ id: string; where: string; said: string } | null> {
  if (servedNowhere(ctx)) throw new Error(`No computer that keeps LifeOS's documents is known here, so nothing was made.${makeInFolder(ctx)}`)
  const server = serverOf(ctx)
  if (!server) return null
  let answer: FarAnswer
  try {
    answer = await ask(ctx, server, 'doc_create', { title: a.title, ...(a.markdown !== undefined ? { markdown: a.markdown } : {}), ...(a.project ? { project: a.project } : {}) })
  } catch (err) {
    if (!(err instanceof DocsAway)) throw err
    throw new Error(
      err.sent
        ? `The computer that keeps LifeOS's documents did not answer in time. It may have made "${a.title}": look with doc_find before you make it again.`
        : `The computer that keeps LifeOS's documents did not answer, so nothing was made.${err.message && ` ${err.message}`}${makeInFolder(ctx)}`
    )
  }
  const said = answer.result.content.find((c) => c.type === 'text')?.text ?? ''
  if (answer.result.isError || !answer.made) throw new Error(`${said || 'It was not made.'} Nothing was made.${makeInFolder(ctx)}`)
  return { ...answer.made, said }
}

/** A refusal as the thread hears it. The call was answered, so nothing was made or changed: never thrown, which would read as an answer lost. */
export const no = (text: string): FarAnswer => ({ result: { ...workText(text), isError: true } })

/** The box's side: one document tool for a thread of the job on another of his computers. */
export async function serveDocs(ctx: WorkCtx, from: { source: string; session: string; sector: string }, raw: unknown): Promise<FarAnswer> {
  const got = request.safeParse(raw)
  if (!got.success) return no('That computer needs an update to ask for LifeOS documents.')
  const p = got.data
  if (serverOf(ctx) || servedNowhere(ctx)) return no('That computer does not keep LifeOS documents.')
  if (!ctx.lifeos.connected()) return no("LifeOS is not connected on the computer that keeps its documents.")
  if (p.account !== accountTag(ctx)) return no('That computer is signed in to another LifeOS account.')
  const scope: WorkScope = { sessionId: from.session, host: from.source, sector: from.sector, workspaceId: null, away: false, routineRunId: p.routine ? 'far' : null, shared: sharedBySource }
  let did: FarAnswer['did']
  const refuse = (): never => {
    throw new Error('A document tool from another computer reaches its document alone.')
  }
  const tool: ToolCtx = {
    ...ctx,
    // Credited to the thread that asked, on the computer it runs on.
    host: from.source,
    sessionId: from.session,
    scope,
    scopeOf: (id) => (id === from.session ? scope : null),
    signal: AbortSignal.timeout(90_000),
    // His words are in the thread, so its own computer looks them up; the verdict is still made here.
    threads: { ...ctx.threads, ownerSaid: (_id, _quote, about) => (about ? p.said.named : p.said.his) },
    canvas: { ...ctx.canvas, get: () => null, open: refuse },
    peer: refuse,
    touch: (thing, where) => void (did = { effect: thing.effect, ...(where ? { where } : {}) })
  }
  const { docTools } = await import('./tools')
  const entry = docTools.find((t) => t.name === p.tool)!
  // By its LifeOS id alone: an item of that computer's canvas and a path mean nothing here, and a path would be this host's own.
  const parsed = entry.input.safeParse(p.args)
  if (!parsed.success || 'item' in p.args || 'file' in p.args || (p.tool !== 'doc_create' && typeof p.args.doc !== 'string')) return no('That call names no LifeOS document.')
  if (p.tool === 'doc_create') {
    const { makeLifeosDoc } = await import('./create')
    const a = parsed.data as { title: string; markdown?: string; project?: string }
    try {
      const made = await makeLifeosDoc(tool, a, async (id, revision) => {
        if (!a.markdown?.trim()) return ''
        const wrote = await docTools.find((t) => t.name === 'doc_write')!.run({ doc: id, markdown: a.markdown, because: 'own', revision }, tool)
        const words = wrote.content.map((c) => (c.type === 'text' ? c.text : '')).join(' ')
        // No empty document is left for him to find: the thread is told, and may make it again.
        if (wrote.isError) throw new Error(words)
        return words
      })
      return { result: workText(made.first), made: { id: made.id, where: made.where } }
    } catch (err) {
      return no(err instanceof Error ? err.message : String(err))
    }
  }
  const result = await entry.run(parsed.data, tool)
  return { result, ...(did ? { did } : {}) }
}
