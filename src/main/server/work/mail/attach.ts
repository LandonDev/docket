import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { z } from 'zod'
import { workText, type CanvasItem, type WorkToolResult } from '@shared/work'
import type { Caller, ToolCtx, WorkTool } from '../modules'
import { ATTACH_MAX, jobFileBytes } from '../files/tools'
import { locate } from '../files/policy'

/**
 * A thread attaches files to a mail draft, and takes them off (docs/agents/work-mail.md "Attachments"): a file of its
 * job, found as files_open finds one, or an item beside it in a named format. The host reads the bytes, puts them in
 * LifeOS's store as the composer's own attach does (`compose:uploadUrl`), and adds them to the draft
 * (`compose:agentAttach`, a round by the thread); the draft shows them at once. Attaching is not sending: the draft's
 * send still waits for his press, and the held send lists every file by name and size. Purdue's mail takes no file
 * others can open (a Teams or OneDrive library, a shared folder), so nothing leaves its tenant through an agent.
 */

const fail = (text: string): WorkToolResult => ({ ...workText(text), isError: true })
const ITEM_FORMATS = ['docx', 'pdf', 'xlsx', 'pptx'] as const
type ItemFormat = (typeof ITEM_FORMATS)[number]

export const PURDUE_FILES = "A file others can open at Purdue (Teams, OneDrive, a shared folder) stays in Purdue's tenant until he sends: no agent copies one into a draft. Ask him to attach it in Outlook."
export const NOT_THIS_JOB = "That draft is not in this job's mail: find yours with list_mail_drafts (mine: true)."
export const NOT_A_DRAFT = 'That mail is no longer a draft: nothing was attached.'
const MB = (n: number): string => `${(n / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} MB`
export const TOO_MUCH = (now: number, adding: number): string =>
  `That would make the mail ${MB(now + adding)}; a mail takes 25 MB at most (its files now: ${MB(now)}).`

/** What a file is, for the mail's part header, by its extension. */
const TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.doc': 'application/msword',
  '.xls': 'application/vnd.ms-excel',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.csv': 'text/csv',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.zip': 'application/zip',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg'
}
export const typeOf = (name: string): string => TYPES[extname(name).toLowerCase()] ?? 'application/octet-stream'

interface Draft {
  status: string
  sector?: string
  message: { kind: string; attachments?: Array<{ name: string; size?: number }> }
}

/** The draft as LifeOS holds it, read as the owner, held to the thread's job. */
async function draftFor(ctx: ToolCtx, id: string): Promise<Draft | string> {
  let row: Draft | undefined
  try {
    row = (await ctx.lifeos.owner().query<{ row: Draft } | null>('compose:get', { id }))?.row
  } catch {
    row = undefined
  }
  if (!row || row.message.kind !== 'mail' || row.sector !== ctx.scope.sector) return NOT_THIS_JOB
  if (row.status !== 'draft') return NOT_A_DRAFT
  return row
}

/** Who did it, as a round names it: the thread's root on this host, as the host stamps its LifeOS calls. */
const byOf = (ctx: ToolCtx): string => `agent:${ctx.host}:${ctx.canvas.paneOf(ctx.sessionId)}`

/** An item beside this thread in a format: a document drawn as Word or PDF, a deck as PowerPoint or PDF, any other item as its own file. */
async function itemBytes(ctx: ToolCtx, itemId: string, format: ItemFormat | undefined): Promise<{ name: string; data: Buffer; shared: boolean }> {
  const item = ctx.canvas.get(itemId)
  const workspaceId = ctx.scope.workspaceId
  const ours = !!item && (item.sessionId === ctx.canvas.paneOf(ctx.sessionId) || (!!workspaceId && ctx.canvas.forWorkspace(workspaceId, { open: true, panes: true }).some((i) => i.id === itemId)))
  if (!item || !ours) throw new Error('No such item beside this thread or in its job: name one by its id.')
  if (item.kind === 'document') {
    if (format && format !== 'docx' && format !== 'pdf') throw new Error('A document is attached as docx or pdf.')
    const { exportBytes } = await import('../files/saveAs')
    return { ...(await exportBytes(ctx, item.source, format ?? 'docx')), shared: sharedFile(ctx, item) }
  }
  if (item.kind === 'slides' && (format === 'pdf' || format === 'pptx')) {
    const { deckOut, outPath } = await import('../slides/out')
    const by: Caller = { kind: 'model', caps: [], sessionId: ctx.sessionId }
    const out = await deckOut(ctx as never, item, by, { format }, ctx.signal)
    return { name: out.file.name, data: await readFile(await outPath(ctx as never, item, out.file.rev)), shared: sharedFile(ctx, item) }
  }
  return ownFile(ctx, item, format)
}

/** Whether an item is a file others can open (in a library, or the workspace's folder kept where others open it). */
function sharedFile(ctx: ToolCtx, item: CanvasItem): boolean {
  const source = item.source as { at?: string; host?: string; path?: string }
  if (source.at !== 'file' || !source.path || !ctx.scope.workspaceId) return false
  if (source.host !== ctx.host) return true
  try {
    return locate(ctx, { kind: 'model', caps: [], sessionId: ctx.sessionId }, ctx.scope.workspaceId, { at: 'file', host: source.host, path: source.path }, 'work.mail.attach').in === 'library'
  } catch {
    return true
  }
}

/** An item that is a file of the job, attached as it is. */
async function ownFile(ctx: ToolCtx, item: CanvasItem, format: ItemFormat | undefined): Promise<{ name: string; data: Buffer; shared: boolean }> {
  const source = item.source as { at?: string; host?: string; path?: string }
  if (source.at !== 'file' || !source.path || source.host !== ctx.host || !ctx.scope.workspaceId) throw new Error('That item is not a file of this computer: attach it by its place and path.')
  const name = source.path.split(/[\\/]/).pop() ?? item.title
  if (format && extname(name).toLowerCase() !== `.${format}`) throw new Error(`That item is attached as its own file (${name}), not as ${format}.`)
  const at = locate(ctx, { kind: 'model', caps: [], sessionId: ctx.sessionId }, ctx.scope.workspaceId, { at: 'file', host: source.host, path: source.path }, 'work.mail.attach')
  if (at.in !== 'folder' && at.in !== 'library') throw new Error('That item is not a file.')
  const data = await readFile(at.path)
  if (data.length > ATTACH_MAX) throw new Error(`${name} is over 25 MB, more than a mail can carry.`)
  return { name, data, shared: at.in === 'library' }
}

/** Puts the bytes in LifeOS's store as the composer's own attach does, and answers the storage id. */
async function upload(ctx: ToolCtx, name: string, data: Buffer): Promise<string> {
  const url = await ctx.lifeos.owner().mutation<string>('compose:uploadUrl', {})
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': typeOf(name) }, body: new Uint8Array(data), signal: ctx.signal })
  if (!res.ok) throw new Error(`LifeOS did not take the file (${res.status}).`)
  const { storageId } = (await res.json()) as { storageId?: string }
  if (!storageId) throw new Error('LifeOS did not take the file.')
  return storageId
}

const Input = z.object({
  draft: z.string().min(1).max(200).describe('The draft: its id from draft_mail, or from list_mail_drafts (mine: true lists the drafts this thread made).'),
  place: z.string().max(200).optional().describe('A job file: the place it is in, as files_places names it, with path.'),
  path: z.string().max(2000).optional().describe('With place: the file inside it, forward slashes (Events/Poster.png).'),
  name: z.string().max(500).optional().describe('A job file found by its name, when place and path are left out.'),
  host: z.string().max(200).optional().describe('With place: the computer, when two have a place of that name.'),
  item: z.string().max(200).optional().describe('An item beside this thread (its id), in place of a file.'),
  format: z.enum(ITEM_FORMATS).optional().describe('With item: docx or pdf for a document, pptx or pdf for a deck; any other item goes as its own file.')
})

export const attachTool: WorkTool = {
  name: 'mail_attach',
  description:
    'Attach a file to a mail draft: a file of this job (by place and path, or by name, as files_open finds it) or an item beside this thread in a format (a document as docx or pdf, a deck as pptx or pdf). It shows in his composer at once. Nothing is sent: he sends. A mail carries 25 MB at most.',
  input: Input,
  readOnly: false,
  run: async (args, ctx) => {
    const a = Input.parse(args)
    const sector = ctx.scope.sector
    if (!sector || !ctx.scope.workspaceId) return fail('This thread has no job, so it has no mail to attach to.')
    if (!ctx.lifeos.connected()) return fail('LifeOS is not connected.')
    const draft = await draftFor(ctx, a.draft)
    if (typeof draft === 'string') return fail(draft)
    let file: { name: string; data: Buffer; shared: boolean }
    try {
      file = a.item ? await itemBytes(ctx, a.item, a.format) : await jobFileBytes(ctx, ctx.scope.workspaceId, a)
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err))
    }
    if (sector === 'purdue' && file.shared) return fail(PURDUE_FILES)
    const now = (draft.message.attachments ?? []).reduce((n, f) => n + (f.size ?? 0), 0)
    if (now + file.data.length > ATTACH_MAX) return fail(TOO_MUCH(now, file.data.length))
    try {
      const storageId = await upload(ctx, file.name, file.data)
      await ctx.lifeos.owner().mutation('compose:agentAttach', { id: a.draft, files: [{ storageId, name: file.name, contentType: typeOf(file.name), size: file.data.length }], by: byOf(ctx) })
    } catch (err) {
      return fail(err instanceof Error ? err.message.replace(/^.*ConvexError:\s*/s, '') : String(err))
    }
    return workText(`Attached ${file.name} (${MB(file.data.length)}) to the draft. It shows in his composer now. Nothing was sent: he sends.`)
  }
}

const DetachInput = z.object({
  draft: z.string().min(1).max(200).describe('The draft, by its id.'),
  names: z.array(z.string().min(1).max(500)).min(1).max(50).describe('The attached files to take off, by name as the draft lists them.')
})

export const detachTool: WorkTool = {
  name: 'mail_detach',
  description: 'Take files off a mail draft, by name. The draft changes at once in his composer; nothing is sent.',
  input: DetachInput,
  readOnly: false,
  run: async (args, ctx) => {
    const a = DetachInput.parse(args)
    if (!ctx.scope.sector) return fail('This thread has no job, so it has no mail.')
    if (!ctx.lifeos.connected()) return fail('LifeOS is not connected.')
    const draft = await draftFor(ctx, a.draft)
    if (typeof draft === 'string') return fail(draft)
    try {
      await ctx.lifeos.owner().mutation('compose:agentDetach', { id: a.draft, names: a.names, by: byOf(ctx) })
    } catch (err) {
      return fail(err instanceof Error ? err.message.replace(/^.*ConvexError:\s*/s, '') : String(err))
    }
    return workText(`Took ${a.names.join(', ')} off the draft. Nothing was sent.`)
  }
}
