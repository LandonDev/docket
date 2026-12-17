import { isAbsolute } from 'node:path'
import * as Y from 'yjs'
import { DOCUMENT_FRAGMENT } from 'work-kit/collab'
import { fileDocName, readBlocks, writeBlocks } from 'work-kit/collab-server'
import { diffBlocks, type BlockDiff } from 'work-kit/formats/diff'
import { docStateRev } from '../service/docRevision'
import { fenceOf } from '../service/routes/internal'
import { RouteError, type InternalRoute, type RouteCtx } from '../service/routes/route'
import { withTheirs, underMine, type PlainBlock } from './theirs'

/**
 * A changed Word file's version against the document he has of it, on the Work service (files/word.ts `wordTheirs`;
 * docs/agents/work-files.md "A Word file that changed there"). Main reads the file and hands its blocks over
 * (`theirs`), with the blocks of the file as this host last read or wrote it where it has them (`base`):
 *
 *  - `see`: the compare of his live document against it with their changes made in it (theirs.ts), nothing written;
 *  - `use`: a named version of his document is cut, then their document is written over it;
 *  - `suggest`: a named version is cut and their changes become a pending branch over his document, credited to
 *    `author`, which he accepts or rejects row by row in Review Changes. `drop` names the branch of an older change
 *    he never finished, rejected whole first.
 *
 * Always the owner's act, on a `.tcdoc` main already fenced. Loaded by the service's entry: nothing of the database,
 * the store, Electron or `@shared/work` (service/boundary.test.ts).
 */

const blocksOf = (value: unknown, key: string): PlainBlock[] => {
  if (!Array.isArray(value) || value.length > 50_000) throw new RouteError(400, `${key} is a list of blocks`)
  return value as PlainBlock[]
}

const fragmentOf = (doc: Y.Doc): Y.XmlFragment => doc.getXmlFragment(DOCUMENT_FRAGMENT)

/** Blocks as the editor's schema holds them: a reader's blocks leave out what the document fills in, and would never match his. */
function asHeld(blocks: PlainBlock[]): PlainBlock[] {
  const doc = new Y.Doc({ gc: false })
  try {
    writeBlocks(fragmentOf(doc), blocks as never)
    return readBlocks(fragmentOf(doc)) as PlainBlock[]
  } finally {
    doc.destroy()
  }
}

const changes = (diff: BlockDiff): number => diff.rows.length + (diff.page?.length ?? 0)

export const theirsRoutes: InternalRoute[] = [
  {
    path: '/internal/word/theirs',
    milestone: 44,
    async run(body, ctx: RouteCtx) {
      const fence = fenceOf(body)
      if (fence.botId !== undefined || fence.client !== undefined || fence.draftOnly || fence.sectors !== 'all') throw new RouteError(403, "a changed Word file is the owner's to take in")
      const path = body.file
      if (typeof path !== 'string' || path.length > 4096 || !isAbsolute(path) || !path.toLowerCase().endsWith('.tcdoc') || path.split(/[\\/]/).slice(1).some((p) => p === '' || p === '.' || p === '..')) throw new RouteError(400, 'file is not a .tcdoc path')
      const act = body.act
      if (act !== 'see' && act !== 'use' && act !== 'suggest') throw new RouteError(400, 'act is see, use or suggest')
      const label = typeof body.label === 'string' && body.label.trim() ? body.label.trim().slice(0, 200) : 'Before their version'
      const author = typeof body.author === 'string' && /^external:.{1,200}$/.test(body.author) ? body.author : 'external:Someone'
      const theirs = asHeld(blocksOf(body.theirs, 'theirs'))
      const base = body.base === undefined ? null : asHeld(blocksOf(body.base, 'base'))
      const drop = typeof body.drop === 'string' && body.drop.length <= 64 ? body.drop : null
      const name = fileDocName(path)
      const file = { path }
      return ctx.history.inTurn(name, async (h) => {
        // An older change's suggestions he never finished: this look replaces them, so none is shown twice.
        if (drop && act !== 'see') await h.reject(name, drop, 'all', file).catch(() => undefined)
        let mine: PlainBlock[] = []
        let state: Uint8Array = new Uint8Array()
        await ctx.collab.edit(name, 'owner', (doc) => {
          mine = readBlocks(fragmentOf(doc)) as PlainBlock[]
          state = Y.encodeStateAsUpdate(doc)
        }, file)
        // Use theirs: the file's document whole. See and suggest: his own, with what they changed.
        const target = act === 'use' ? underMine(mine, theirs) : withTheirs(mine, base, theirs)
        const diff = diffBlocks(mine, target)
        if (act === 'see') return { diff, based: base !== null }
        if (changes(diff) === 0) return { changed: 0 }
        const before = await h.cut(name, 'named', { force: true, label, file })
        if (act === 'use') {
          let rev = ''
          await ctx.collab.edit(name, 'owner', (doc) => {
            writeBlocks(fragmentOf(doc), target as never)
          }, file)
          await ctx.collab.edit(name, 'owner', (doc) => void (rev = docStateRev(doc)), file)
          return { changed: changes(diff), versionId: before.id, rev }
        }
        if (!ctx.fileBranches) throw new RouteError(501, 'this service keeps no branches of a file')
        const fork = new Y.Doc({ gc: false })
        let forked: Uint8Array
        try {
          Y.applyUpdate(fork, state)
          writeBlocks(fragmentOf(fork), target as never)
          forked = Y.encodeStateAsUpdate(fork)
        } finally {
          fork.destroy()
        }
        const branchId = await ctx.fileBranches.createBranch(name, { state: forked, baseVersionId: before.id, authors: [author], label }, file)
        return { changed: changes(diff), versionId: before.id, branchId }
      })
    }
  }
]
