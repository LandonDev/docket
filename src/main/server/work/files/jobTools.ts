import { basename } from 'node:path'
import { type WorkToolResult, workText } from '@shared/work'
import type { ActCtx, ToolCtx, WorkCtx } from '../modules'
import { jobName, standInHome } from '../../jobAuthority'
import { JobAct, jobBound, JOB_PLACE, type JobReply } from './jobFolder'
import { JOB_FILES } from './jobLink'
import { unsent } from './jobDrafts'
import { openJobCopy, retryJobCopy } from './farCopy'

export function jobHome(ctx: WorkCtx, id: string): string | null {
  if (jobBound(ctx) || !standInHome(ctx.db, id)) return null
  return String(ctx.db.prepare('SELECT home FROM workspaces WHERE id=?').get(id)!.home)
}

export async function jobPlace(ctx: ToolCtx, home: string) {
  const on = jobName(ctx.db, home)
  const name = `Job folder on ${on}`
  const edits = unsent(ctx, home)
  const request = { place: JOB_PLACE, host: home, name, ...(edits.length ? { unsaved: edits } : {}) }
  try {
    const { result } = await ctx.peer(home).call('files', JOB_FILES, { tool: 'describe' }) as JobReply
    if (result.isError || typeof result.structuredContent?.shared !== 'boolean') throw new Error('The home could not open this folder.')
    return { ...request, who: result.structuredContent.shared ? 'Others can open this folder.' : 'The owner and his threads.',
      may: { list: 'yes', read: 'yes, a working copy saves back to the home' } }
  } catch {
    const why = `${on} is out of reach. Retry when Work is available there.`
    return { ...request, state: 'unreachable', may: { list: why, read: why }, retry: 'files_places' }
  }
}

export function jobResult(ctx: ToolCtx, home: string, reply: JobReply): WorkToolResult {
  if (reply.held) {
    const payload = JobAct.parse(reply.held)
    if (payload.host !== home || !payload.jobFolder) throw new Error('The change did not come from this job.')
    const held = ctx.held.create({ sessionId: ctx.sessionId, kind: 'file.act', waits: true, payload })
    return { ...workText(`Held for the owner’s press. Nothing changed on ${jobName(ctx.db, home)}.`), structuredContent: { held: held.ref.id } }
  }
  const result = reply.result
  const undo = result.structuredContent?.undo as { op: string } | undefined
  if (undo && !result.isError) {
    const op = 'job:' + undo.op
    const text = result.content.find(c => c.type === 'text')?.text ?? 'Changed the job folder.'
    ctx.results.add({ sessionId: ctx.sessionId, kind: 'file.job', summary: text.split('\n')[0]!,
      undo: { pillar: 'files', verb: 'files_undo', args: { op }, label: 'Undo' } })
    return { ...workText(text.includes(undo.op) ? text.replace(undo.op, op) : text + ' Undo with files_undo ' + op),
      structuredContent: { ...result.structuredContent, undo: { op } } }
  }
  return result
}

export async function pressJobChange(ctx: ActCtx, op: string, home: string) {
  const sessionId = ctx.item.sessionId
  const scope = sessionId && ctx.scopeOf(sessionId, { workspaceId: ctx.item.workspaceId })
  if (ctx.decidedBy !== 'owner' || !scope || !scope.workspaceId || jobHome(ctx, scope.workspaceId) !== home ||
      scope.workspaceId !== ctx.item.workspaceId) throw new Error('This change no longer belongs to the same job.')
  const tool: ToolCtx = { ...ctx, scope, sessionId: scope.sessionId, signal: AbortSignal.timeout(30_000) }
  const { result } = await tool.peer(home).call('files', JOB_FILES, { tool: 'press', op }) as JobReply
  const summary = result.content.find(c => c.type === 'text')?.text
  if (!summary || result.isError) throw new Error(summary || 'The home did not confirm the change.')
  return { summary }
}

type Args = { saveAgain?: string; place?: string; path?: string; name?: string; host?: string; op?: string; to?: { place: string; host?: string; path: string } }
export async function jobTool(ctx: ToolCtx, tool: string, raw: unknown): Promise<WorkToolResult | null> {
  const id = ctx.scope.workspaceId
  if (!id || jobBound(ctx) || tool === 'files_places') return null
  const a = raw as Args
  const undo = tool === 'files_undo' && a.op?.startsWith('job:')
  const home = jobHome(ctx, id)
  const byName = tool === 'files_open' && !a.place && !!a.name
  if (!home || (!undo && a.place !== JOB_PLACE && !((byName || tool === 'files_search') && !a.place && !a.host))) return null
  if ((a.host && a.host !== home) || (a.to && (a.to.place !== JOB_PLACE || (a.to.host && a.to.host !== home))))
    throw new Error('A job file must stay inside its job folder.')
  const ask = async (request: unknown) => ctx.peer(home).call('files', JOB_FILES, request) as Promise<JobReply>
  if (undo) {
    const op = a.op!.slice(4)
    return jobResult(ctx, home, await ask(op.startsWith('edit:') ? { tool: 'undoEdit', op: op.slice(5) } : { tool, args: { op } }))
  }
  if (tool === 'files_open') {
    if (a.saveAgain) {
      await retryJobCopy(ctx, id, a.saveAgain, { kind: 'model', sessionId: ctx.sessionId, caps: [] })
      return workText('The home received the edit. Shared edits still need approval.')
    }
    let path = a.path
    if (a.name && !path) {
      const { result } = await ask({ tool: 'files_search', args: { query: a.name } })
      if (result.isError) return result
      if (result.structuredContent?.stopped) throw new Error('The search stopped early. Name the file by path in the job place.')
      const found = result.structuredContent?.found
      const hits = Array.isArray(found) ? found.filter(h => h.kind !== 'folder' && typeof h.file === 'string') : []
      const exact = hits.filter(h => basename(h.file).toLowerCase() === a.name!.trim().toLowerCase())
      const pick = exact.length === 1 ? exact : hits
      if (!pick.length && byName) return null
      if (pick.length > 1) throw new Error('Several job files match. Name one by path in the job place.\n' +
        JSON.stringify(pick.slice(0, 20).map(h => h.file)))
      path = pick[0]?.file
    }
    if (!path) throw new Error('Name a file by its path in the job folder.')
    const reply = await ask({ tool: 'open', path })
    if (reply.result.isError) return reply.result
    return openJobCopy(ctx, home, path, basename(path), reply.result.structuredContent)
  }
  const { place: _place, host: _host, to, ...args } = a
  const result = jobResult(ctx, home, await ask({ tool, args: { ...args, ...(to ? { to: { path: to.path } } : {}) } }))
  if (tool === 'files_search' && Array.isArray(result.structuredContent?.found)) {
    const found = result.structuredContent.found.map(hit => ({ ...hit, place: JOB_PLACE, host: home }))
    if (found.length) {
      const structuredContent = { ...result.structuredContent, found }
      return { ...workText(JSON.stringify(structuredContent)), structuredContent }
    }
  }
  return result
}
