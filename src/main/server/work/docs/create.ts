import {defaultResource,markCreated} from '../resources/defaults'
import { constants,copyFileSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CanvasItem } from '@shared/work'
import type { ToolCtx } from '../modules'
import { blankOf } from '../files/make'
import { sharedOf } from '../files/policy'
import { workspaceFolder } from '../winvm/files'
import { makeAtServer } from './far'
import { serviceTarget, targetOf } from './target'
import { revisionOf } from './revision'

/**
 * `doc_create`, the one way a thread makes a document it can write (docs/agents/work-docs.md "Making a document"):
 * a LifeOS document of the thread's job while LifeOS is connected (kept with a project of that job when one is
 * named), else a `.tcdoc` in the workspace's own folder, where Files lists it. Opened in the thread's pane (a
 * subagent's in its root thread's), and answered with the revision its first write goes over, or with `first`, what
 * its first write said, when another computer made and wrote it (docs/far.ts).
 */
export async function makeDoc(ctx: ToolCtx, a: { title: string; markdown?: string; project?: string }): Promise<{ item: CanvasItem; where: string } & ({ revision: string } | { first: string })> {
  const pane = ctx.canvas.paneOf(ctx.sessionId)
  // Asked before anything is made, so a refusal leaves no empty document behind.
  ctx.canvas.check(pane)
  const sector = ctx.scope.sector
  const save=a.project?undefined:defaultResource(ctx,ctx.sessionId,a.title,'.tcdoc')
  if (!save && sector && ctx.lifeos.connected()) {
    // Another host serves LifeOS's documents: it makes this one, words and all, and only then is it opened here.
    const far = await makeAtServer(ctx, a)
    const made = far ? { id: far.id, where: far.where, first: far.said } : await makeLifeosDoc(ctx, a).then(({ id, where, revision }) => ({ id, where, revision }))
    const item = ctx.canvas.open(pane, 'document', { at: 'lifeos', table: 'docs', id: made.id }, a.title)
    markCreated(ctx, ctx.sessionId, item)
    return { item, ...made }
  }
  const folder = workspaceFolder(ctx, ctx.scope.workspaceId)
  if (!folder) throw new Error(sector ? 'LifeOS is not connected on this computer, and this thread has no workspace folder to keep a document in.' : "This chat is in no job, so it has no folder to keep a document in. Make it from a job's thread.")
  const path = save ?? freePath(folder, a.title)
  if (sharedOf(ctx, { at: 'file', host: ctx.host, path })) throw new Error("This workspace's folder is a place other people can open, so a thread does not make a document there.")
  const blank = blankOf('tcdoc')
  if ('from' in blank) copyFileSync(blank.from, path, constants.COPYFILE_EXCL)
  else writeFileSync(path, blank, { flag: 'wx' })
  const item = ctx.canvas.open(pane, 'document', { at: 'file', host: ctx.host, path }, a.title)
  markCreated(ctx, ctx.sessionId, item)
  const t = await targetOf(ctx, { kind: 'model', caps: [], sessionId: ctx.sessionId }, 'doc', item.source)
  const read = (await ctx.service.internal('/internal/docs/read', serviceTarget(t, false, sector ? [sector] : 'all'))) as { markdown: string }
  return { item, where: `${path.slice(folder.length + 1)} in the workspace's folder`, revision: revisionOf(read.markdown) }
}

interface Made {
  id: string
  where: string
  revision: string
}

/**
 * A LifeOS document of the thread's job, on the host that serves them: made, then read for its revision, then written
 * by `write` when given. Anything that fails after it was made takes it away again, so no empty document is left.
 */
export async function makeLifeosDoc(ctx: ToolCtx, a: { title: string; project?: string }, write?: (id: string, revision: string) => Promise<string>): Promise<Made & { first: string }> {
  const sector = ctx.scope.sector!
  const owner = ctx.lifeos.owner()
  let projectId: string | undefined
  if (a.project) {
    // A project is named by the model: it must be one of this job's, as work.docs.create holds a window to.
    const project = (await owner.query<{ _id: string; name?: string; shared?: boolean }[]>('projects:list', { sector })).find((p) => p._id === a.project)
    if (!project) throw new Error(`This job has no LifeOS project ${a.project}. Leave \`project\` out to keep the document in the job, or pass an id from list_projects.`)
    if (project.shared) throw new Error(`${project.name ?? 'That project'} is shown to a guest, so a document in it would be shown too. Leave \`project\` out; Landon can link it.`)
    projectId = project._id
  }
  const id = await owner.mutation<string>('docs:create', { ...(projectId ? { projectId } : { sector }), title: a.title })
  try {
    const read = (await ctx.service.internal('/internal/docs/read', { docId: id, fence: { sectors: [sector] } })) as { markdown: string }
    const revision = revisionOf(read.markdown)
    return { id, where: projectId ? 'a LifeOS document in the project' : 'a LifeOS document in this job', revision, first: write ? await write(id, revision) : '' }
  } catch (err) {
    await owner.mutation('docs:remove', { id }).catch((gone: unknown) => ctx.log(`docs: an empty document (${id}) was not taken back: ${gone instanceof Error ? gone.message : String(gone)}`))
    throw err
  }
}

/** `<title>.tcdoc` in the folder, or `<title> 2.tcdoc` and on: never over a file there. */
function freePath(folder: string, title: string): string {
  const base = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '') || 'Document'
  for (let n = 1; ; n++) {
    const path = join(folder, `${n === 1 ? base : `${base} ${n}`}.tcdoc`)
    if (!existsSync(path)) return path
  }
}
