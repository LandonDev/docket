import { createHash } from 'node:crypto'
import { lstatSync, realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import type { WorkspaceMeta } from '@shared/domain'
import { FileActSchema } from '@shared/contract-work-files'
import { workText, type WorkScope, type WorkToolResult } from '@shared/work'
import { PLACE } from '@shared/work/files'
import type { ActCtx, ToolCtx, WorkCtx } from '../modules'
import { folderPlace } from './places/folder'
import { sharedOf, workspaceHere } from './policy'
import { withRequestMemo } from '../../requestMemo'

export const JOB_PLACE = 'job'
const outside = 'Name a path inside this job’s folder. Links and parent paths are not allowed.'
const stale = 'This change no longer matches the job folder.'
const part = (s: string) => !!s && s !== '.' && s !== '..' && !/[\\/:\0]/.test(s)

/** Reject links even into another allowed library. Every existing component
 * must still have the real spelling underneath the home row's own root. */
export function jobPath(root: string, words: string, allowMissingLeaf = false): string {
  if (!lstatSync(root).isDirectory()) throw new Error(outside)
  const top = realpathSync.native(root)
  let path = top
  const parts = words ? words.split('/') : []
  for (const [i, name] of parts.entries()) {
    if (!part(name)) throw new Error(outside)
    path = resolve(path, name)
    const stat = lstatSync(path, { throwIfNoEntry: false })
    // A held move checks that the destination name is still free.
    if (!stat && allowMissingLeaf && i === parts.length - 1) return path
    if (!stat) throw new Error('That path is missing from the job folder.')
    if (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1)) throw new Error(outside)
    const real = realpathSync.native(path)
    const rel = relative(top, real)
    if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel) || real !== path) throw new Error(outside)
  }
  return path
}

type Bound = { root: string; check(): void }
const bound = new WeakMap<WorkCtx, Bound>()
export function inheritFolder(from: WorkCtx, to: WorkCtx): void {
  const folder = bound.get(from)
  if (folder) bound.set(to, folder)
}
export const jobBound = (ctx: WorkCtx) => bound.get(ctx)
export function guardJobRefs(ctx: WorkCtx, refs: readonly unknown[], allowMissingLeaf = false): void {
  const job = jobBound(ctx)
  if (!job) return
  job.check()
  for (const ref of refs) {
    if (!ref) continue
    const f = ref as { at: string; path: string; host: string }
    if (f.at !== 'file' || f.host !== ctx.host || !isAbsolute(f.path)) throw new Error(outside)
    const words = relative(job.root, f.path).split(sep).join('/')
    jobPath(job.root, words, allowMissingLeaf)
  }
}

export const JobAct = FileActSchema.extend({ jobFolder: z.enum(['change', 'edit']).optional() })
type Card = z.infer<typeof JobAct>
export type JobReply = { result: WorkToolResult; held?: Card }
const toolRequest = z.object({
  tool: z.enum(['files_list', 'files_search', 'files_make', 'files_move', 'files_copy', 'files_trash', 'files_undo']),
  args: z.object({
    path: z.string().max(4096).optional(), paths: z.array(z.string().min(1).max(4096)).max(100).optional(),
    kind: z.string().optional(), name: z.string().max(500).optional(), form: z.string().optional(),
    to: z.object({ path: z.string().max(4096) }).strict().optional(),
    cursor: z.string().max(2000).optional(), query: z.string().max(200).optional(), op: z.string().max(100).optional()
  }).strict()
}).strict()

/** Only the relative tool grammar crosses. The home picks the workspace,
 * the folder, and a private operation owner for this exact source thread. */
export async function serveJobFolder(ctx: WorkCtx, row: WorkspaceMeta, owner: string[], raw: unknown, guard: () => void): Promise<JobReply> {
  const workspace = workspaceHere(ctx.db, row.id)
  if (!workspace || workspace.path !== row.path) throw new Error(stale)
  const sessionId = 'job-' + createHash('sha256').update(JSON.stringify([row.id, ...owner])).digest('hex')
  const scope: WorkScope = { sessionId, host: ctx.host, sector: workspace.sector, workspaceId: row.id,
    away: false, routineRunId: null, shared: () => false }
  const root = jobPath(row.path, '')
  const check = () => {
    guard()
    if (jobPath(row.path, '') !== root) throw new Error(stale)
  }
  const tool: ToolCtx = { ...ctx, scope, sessionId, signal: AbortSignal.timeout(30_000),
    scopeOf: id => id === sessionId ? scope : null,
    peer: () => { throw new Error(outside) }
  }
  bound.set(tool, { root, check })
  const { filesTools, fileActKind } = await import('./tools')
  check()
  const request = raw as { tool?: string }
  if (request?.tool === 'describe') {
    return { result: { ...workText(''), structuredContent: { shared: sharedOf(ctx, { at: 'file', host: ctx.host, path: root }) } } }
  }
  if (request?.tool === 'version' || request?.tool === 'open' || request?.tool === 'save' || request?.tool === 'undoEdit') {
    const { jobBytes } = await import('./jobBytes')
    return jobBytes(tool, root, raw, check)
  }
  if (request?.tool === 'press') {
    const p = z.object({ tool: z.literal('press'), op: z.string().uuid() }).strict().parse(raw)
    const { takeChange } = await import('./jobBytes')
    return takeChange(tool, root, p.op, check, async payload => {
      guardJobRefs(tool, [...payload.request.refs, payload.request.to])
      const act: ActCtx = { ...tool, decidedBy: 'owner', item: {
        sessionId, workspaceId: row.id, sector: workspace.sector, ref: { at: 'host', id: p.op },
        kind: 'file.act', state: 'sending', payload, ...fileActKind.words(payload),
        account: null, createdAt: Date.now(), decidedAt: Date.now(), decidedBy: 'owner'
      } }
      bound.set(act, { root, check })
      const done = await fileActKind.execute(payload, act)
      return { result: workText(done.summary) }
    })
  }
  const { tool: name, args } = toolRequest.parse(raw)
  if (args.name && !part(args.name)) throw new Error(outside)
  if (args.paths?.some(p => !p)) throw new Error(outside)
  for (const path of [args.path, ...args.paths ?? [], args.to?.path]) if (path !== undefined) jobPath(root, path)
  const entry = filesTools.find(t => t.name === name)!
  const input = entry.input.parse({ ...args, place: PLACE.folder, ...(args.to ? { to: { place: PLACE.folder, path: args.to.path } } : {}) })
  const result = await withRequestMemo(() => entry.run(input, tool))
  check()
  const held = result.structuredContent?.jobHold
  if (held) {
    const { keepChange } = await import('./jobBytes')
    return keepChange(tool, FileActSchema.parse(held))
  }
  return { result }
}

export const homePlace = (ctx: ToolCtx) => folderPlace(ctx.host, workspaceHere(ctx.db, ctx.scope.workspaceId!)!)
