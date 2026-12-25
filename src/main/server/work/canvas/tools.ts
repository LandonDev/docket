import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { canvasSourcePath, CANVAS_KINDS, CanvasSourceSchema, workText, type CanvasItem, type CanvasKind, type CanvasSource, type WorkToolResult } from '@shared/work'
import type { ToolCtx, WorkTool } from '../modules'
import { isGuestPath } from '../office/vm/files'
import { itemTouch } from '../working'
import { canvasStoreOf } from './store'

/** The canvas tools: a thread opens and closes items in its own pane only, which for a subagent is its root thread's (`CanvasStore.paneOf`). */

const fail = (text: string): WorkToolResult => ({ ...workText(text), isError: true })
/** Where an item's truth lies, as the thread names it: a file's path, another source whole, nothing for one made here. */
const where = ({ source }: CanvasItem): string => (source.at === 'thread' ? '' : `  ${canvasSourcePath(source) ?? JSON.stringify(source)}`)
const lines = (items: CanvasItem[]): string => (items.length ? items.map((i) => `${i.id}  ${i.kind}  ${i.title}${where(i)}`).join('\n') : '(no items open)')
const answer = (head: string, items: CanvasItem[]): WorkToolResult => workText(`${head}\nOpen items:\n${lines(items)}`)
const message = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/**
 * The tool that makes each kind a thread can make: an item opened here with `{ at: 'thread' }` would be an empty
 * tab with nothing behind it, which no tool can write (a document so made answered every doc_write with a refusal).
 */
export const MADE_WITH: Partial<Record<CanvasKind, string>> = { document: 'doc_create', sheet: 'sheet_create', slides: 'slides_new', form: 'form_create', dashboard: 'dashboard_create' }

/** The files whose service makes one where there is none: opened with no file there, the item would be a blank that is not the file asked for. */
const MADE_BLANK = /\.tc(doc|sheet)$/i
const FAR_NAME = 'That is a name on another computer: open it with files_open, by its `place`, `path` and `host`.'

/**
 * The source a thread opens, with a file on this computer by its full path: a bare name is looked up in the job's
 * places, and nothing is opened to write outside what the thread may write. A file named for an Office app
 * (`microsoft`, by path) is held to the same: the deck tools write it where it lies.
 */
async function sourceNamed(ctx: ToolCtx, kind: CanvasKind, source: CanvasSource): Promise<CanvasSource> {
  const words = canvasSourcePath(source)
  // A drive path is the Windows VM's here, and this computer's own on Windows.
  if (words === null || (isGuestPath(words) && process.platform !== 'win32')) return source
  const { pathNamed, refuseOutside, WRITTEN_KINDS } = await import('../files/named')
  let path = words
  if (!isAbsolute(words)) {
    const host = (source as { host: string }).host
    if (host !== ctx.host && host.startsWith('env_')) throw new Error(FAR_NAME)
    path = await pathNamed(ctx, words)
    source = source.at === 'microsoft' ? { ...source, host: ctx.host, ref: { kind: 'path', path } } : { at: 'file', host: ctx.host, path }
  } else if (source.at === 'file' && source.host === ctx.host && MADE_BLANK.test(words)) await pathNamed(ctx, words)
  // Asked of a path with no file yet too: the item would be written once there is one.
  if (WRITTEN_KINDS.has(kind)) refuseOutside(ctx, path, true)
  return source
}

/** A server's terminal is opened by its own tool, which judges the server's access first (docs/agents/servers.md): canvas_open neither lists nor takes one. */
const OPENED_KINDS = CANVAS_KINDS.filter((kind) => kind !== 'terminal')
const OpenedSourceSchema = z.discriminatedUnion('at', CanvasSourceSchema.options.filter((o) => o.shape.at.value !== 'server') as unknown as typeof CanvasSourceSchema.options)

export const canvasTools: WorkTool[] = [
  {
    name: 'canvas_open',
    description:
      `Opens an item in this thread's canvas pane, the tabs beside the chat that the person sees (a subagent's items show beside its root thread). A kind is one of ${OPENED_KINDS.join(', ')}. ` +
      '`source` says where the item\'s truth lives: `{ "at": "file", "host": "<host>", "path": "/abs/path.pdf" }` for a file on this host (or its name as files_list answers it). ' +
      'Pass `item` to open one of this thread\'s items again; otherwise pass `kind`, `title` and `source`. To make a new document use doc_create (a sheet sheet_create, a deck slides_new).',
    input: z.object({
      kind: z.enum(OPENED_KINDS as [CanvasKind, ...CanvasKind[]]).optional(),
      title: z.string().min(1).max(200).optional(),
      source: OpenedSourceSchema.optional(),
      item: z.string().optional().describe('An item id an earlier canvas_open in this thread answered, to open it again. Leave it out to open a new one.')
    }),
    readOnly: false,
    run: async (args, ctx) => {
      const a = args as { kind?: CanvasKind; title?: string; source?: CanvasSource; item?: string }
      if (!a.item && !(a.kind && a.title && a.source)) return fail('Pass `item` to open an item again, or all of `kind`, `title` and `source` to open a new one.')
      const maker = !a.item && a.source?.at === 'thread' && a.kind ? MADE_WITH[a.kind] : undefined
      if (maker) return fail(`A new ${a.kind === 'slides' ? 'deck' : a.kind} is made with ${maker}, which opens it in the canvas ready to change.`)
      const store = canvasStoreOf(ctx.db)
      const pane = store.paneOf(ctx.sessionId)
      try {
        const source = a.item || !a.source ? a.source : await sourceNamed(ctx, a.kind!, a.source)
        const item = store.open(pane, a.item ? { itemId: a.item } : { kind: a.kind, title: a.title, source })
        ctx.touch?.(itemTouch(item, 'open'))
        return answer(`Opened ${item.title} (${item.id}).`, store.list(pane))
      } catch (err) {
        return fail(message(err))
      }
    }
  },
  {
    name: 'canvas_close',
    description: "Closes one of this thread's canvas items: it leaves the tab row, and `canvas_open` with its id opens it again.",
    input: z.object({ item: z.string().describe('The item id canvas_open answered.') }),
    readOnly: false,
    run: async (args, ctx) => {
      const { item: id } = args as { item: string }
      const store = canvasStoreOf(ctx.db)
      const pane = store.paneOf(ctx.sessionId)
      const item = store.get(id)
      if (!item || item.sessionId !== pane) return fail(`This thread has no canvas item ${id}.`)
      try {
        store.close(id)
      } catch (err) {
        return fail(message(err))
      }
      return answer(`Closed ${item.title} (${item.id}).`, store.list(pane))
    }
  }
]
