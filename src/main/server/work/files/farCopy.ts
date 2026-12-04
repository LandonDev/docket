import type { FileDone, FileRef } from '@shared/contract-work-files'
import type { FolderRef } from '@shared/work/files'
import type { Caller, ToolCtx } from '../modules'
import { bytesSink, farBytes, type FarPiece } from '../office/files/handle'
import { entryOf, freeIn, said, where } from './verbs'
import { makeFile, runOp } from './write'

/**
 * A thread's copy out of a place on another computer of his into a folder of this host only he holds (the workspace's
 * folder), once the grammar allowed it by his switch on that place (`copiesOut`, `FilePlace.copyOut`). Each file's
 * bytes come over the host link a piece at a time through that computer's own read (`work.office.filesRead`, which a
 * host lets another of his ask at Read), never landing anywhere there; here each is made under a free name in the
 * folder, never over anything. One operation, as any change here, so its Result's Undo puts the copies in Trash.
 */
export async function copyFromFar(ctx: ToolCtx, by: Caller, p: { workspaceId: string; op: string; host: string; refs: FileRef[]; to: FolderRef }, method: string): Promise<FileDone> {
  const to = where(ctx, by, p.workspaceId, p.to, method)
  if (to.vm || to.library) throw new Error('A copy from another computer goes into the workspace’s own folder.')
  const far = ctx.peer(p.host)
  return runOp(ctx.db, { id: p.op, workspaceId: p.workspaceId, verb: 'copy', refs: { refs: p.refs, to: p.to } }, async () => {
    const made: string[] = []
    const refused: FileDone['refused'] = []
    for (const ref of p.refs) {
      const path = ref.at === 'file' ? ref.path : ''
      const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
      try {
        if (ref.at !== 'file' || ref.host !== p.host) throw new Error('That is no file of that computer.')
        const sink = bytesSink()
        let named = name
        await farBytes(async (piece) => {
          const got = (await far.call('office', 'filesRead', { source: { at: 'file', host: p.host, path }, as: 'bytes', ...piece })) as FarPiece
          named = got.name || named
          return got
        }, sink)
        ctx.signal.throwIfAborted()
        made.push(await makeFile({ roots: [to.root] }, to.path, freeIn(to.path, named), sink.bytes()))
      } catch (err) {
        refused.push({ name, text: err instanceof Error ? err.message : String(err) })
      }
    }
    if (made.length) said(ctx, by, p.workspaceId, [to.path], method)
    const entries = (await Promise.all(made.map((path) => entryOf(ctx, by, p.workspaceId, path, method)))).filter((e) => e !== null)
    return { entries, refused, op: p.op } satisfies FileDone
  })
}
