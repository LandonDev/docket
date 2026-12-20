import { randomUUID } from 'node:crypto'
import { basename, extname, join } from 'node:path'
import type { MadeKind, MadeRow } from '@shared/contract-resources-made'
import { refKey } from '@shared/work/files'
import { openChecked } from '../../taskLog'
import { journal } from '../files/jobHistory'
import { saveFile, versionWord } from '../files/save'
import { makeFile, versionOf, withFileLocks } from '../files/write'
import { fenced, leaf, type House } from './house'
import { fileRef, homeRow, type RecordOf, Store } from './store'
import { renderPageThumbs, photoThumb, textThumbs } from './thumbs'
import { entriesOf } from './pageFile'

export async function checkedBytes(path: string, allowed: (name: string) => boolean | Promise<boolean>) {
  const opened = await openChecked(path, allowed)
  if (!opened) throw new Error('That file is outside this thread’s reach.')
  try {
    if (opened.st.nlink !== 1 || opened.st.size > 256 * 1024 * 1024) throw new Error('That file cannot be previewed.')
    return await opened.fh.readFile()
  } finally {
    await opened.fh.close()
  }
}

export async function readBytes(store: Store, r: RecordOf) {
  if (r.trash) throw new Error('This file is in Trash.')
  fenced(store.ctx, r.house, r.path, r.row.private)
  return checkedBytes(r.path, (path) => path === r.path)
}

export function previewWords(path: string, bytes: Uint8Array) {
  if (/\.(tcpage|tcpics|tcdoc|tcsheet|tcboard|tcrun)$/i.test(path)) {
    const preview = entriesOf(bytes, true)['preview.md']
    return preview ? Buffer.from(preview).toString('utf8') : ''
  }
  return /\.(md|txt|csv|json|log|tsv|xml|html?)$/i.test(path) ? Buffer.from(bytes).toString('utf8') : ''
}
export function kindOf(path: string): MadeKind {
  const types: Record<string, MadeKind> = {
    '.tcpage': 'page',
    '.tcpics': 'looks',
    '.tcdoc': 'document',
    '.tcsheet': 'sheet',
    '.tcrun': 'run',
    '.pptx': 'deck',
    '.md': 'report'
  }
  return types[extname(path).toLowerCase()] ?? 'file'
}

export interface Filing {
  id?: string
  kind?: 'report' | 'plan'
  house: House
  by: MadeRow['by']
  source: RecordOf['source']
  title: string
  ext: string
  bytes: Uint8Array
  words: string
  picture?: Uint8Array
  at?: number
  private?: boolean
  count?: MadeRow['count']
}
export async function file(store: Store, input: Filing) {
  const { ctx } = store
  const id = input.id ?? randomUUID()
  return withFileLocks(['resource:' + id], async () => {
    const old = store.get(id)
    if (old?.trash) throw new Error('This resource was deleted.')
    if (old && (old.house.key !== input.house.key || old.source !== input.source || old.row.by.sessionId !== input.by.sessionId))
      throw new Error('This resource moved.')
    const h = input.house
    const title = old?.row.title ?? (input.title.trim().slice(0, 200) || 'Untitled')
    if (!/^\.[a-zA-Z0-9]{1,16}$/.test(input.ext) || input.ext.toLowerCase() === '.tcrun')
      throw new Error('Choose a regular file. Only Docket writes run records.')
    const path = old?.path ?? join(h.folder, leaf(title) + input.ext)
    const info = fenced(ctx, h, path, input.private, true)
    const fence = { roots: [h.folder] }
    let target = path
    if (old) {
      if (!info || info.mtimeMs !== old.stamp) throw new Error('This resource changed outside Docket.')
      const expect = versionWord(await versionOf(path))
      const before = await readBytes(store, old)
      if (before.equals(input.bytes)) return old
      const history = await journal({ ...ctx, sessionId: input.by.sessionId, scope: { workspaceId: h.job } }).stage(before)
      try {
        fenced(ctx, h, path, input.private)
        const saved = await saveFile(fence, refKey(fileRef(ctx, path)), path, input.bytes, expect)
        if ('conflict' in saved) throw new Error('The file changed during filing.')
        history.publish('undo', path, saved.version)
      } catch (e) {
        history.cancel()
        throw e
      }
    } else {
      if (info) target = join(h.folder, leaf(title) + ' (' + randomUUID().slice(0, 8) + ')' + input.ext)
      fenced(ctx, h, target, input.private, true)
      await makeFile(fence, h.folder, basename(target), input.bytes)
    }
    const stamp = fenced(ctx, h, target, input.private)!.mtimeMs
    const at = input.at ?? Date.now()
    const row: MadeRow = {
      id,
      kind: input.kind ?? kindOf(target),
      title,
      by: input.by,
      house: homeRow(h),
      madeAt: old?.row.madeAt ?? at,
      changedAt: at,
      open: { at: 'saved' },
      filed: true,
      private: input.private,
      count: input.count
    }
    const r: RecordOf = { house: h, row, path: target, stamp, source: input.source }
    store.put(r, input.words)
    store.mark(r, 'made')
    if (!row.private) {
      const img = input.picture ? await photoThumb(input.picture).catch(() => undefined) : undefined
      store.savePreviews(row, img ? { dark: img, light: img } : textThumbs(row, input.words))
      void renderPageThumbs(store, r, () => readBytes(store, r))
    }
    return r
  })
}
