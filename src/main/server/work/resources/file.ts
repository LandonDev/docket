import { constants, fstatSync, lstatSync, realpathSync, type Stats } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import { CALL_BYTES, reserveDaily } from './limits'
import { randomUUID } from 'node:crypto'
import { basename, extname, join } from 'node:path'
import type { MadeKind, MadeRow } from '@shared/contract-resources-made'
import { refKey } from '@shared/work/files'
import { openChecked } from '../../taskLog'
import { journal } from '../files/jobHistory'
import { fileWritten, saveFile, versionWord } from '../files/save'
import { makeFile, versionOf, withFileLocks } from '../files/write'
import { fenced, folderOf, leaf, type House } from './house'
import { fileRef, homeRow, type RecordOf, Store } from './store'
import { renderPageThumbs, photoThumb, textThumbs } from './thumbs'
import { entriesOf } from './pageFile'

// A bounded stream from the admitted descriptor. A growing source cannot enlarge the buffer.
export async function streamBytes(fh: FileHandle, size: number) {
  const bytes = Buffer.alloc(size)
  const stream = fh.createReadStream({ start: 0, end: size, autoClose: false })
  let offset = 0
  for await (const chunk of stream) {
    if (offset + chunk.length > size) throw new Error('The source file grew. Try again.')
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  if (offset !== size) throw new Error('The source file changed. Try again.')
  return bytes
}
export async function checkedBytes(path: string, allowed: (name: string) => boolean | Promise<boolean>, max = CALL_BYTES) {
  const opened = await openChecked(path, allowed)
  if (!opened) throw new Error('That file is outside this thread’s reach.')
  try {
    if (opened.st.nlink !== 1 || opened.st.size > max) throw new Error('That file cannot be previewed.')
    return await streamBytes(opened.fh, opened.st.size)
  } finally {
    await opened.fh.close()
  }
}

export async function readBytes(store: Store, r: RecordOf, max?: number) {
  if (r.trash) throw new Error('This file is in Trash.')
  fenced(store.ctx, r.house, r.path, r.row.private)
  return checkedBytes(r.path, (path) => path === r.path, max)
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

/**
 * The write off Linux: no rename over a path. The open file must be the fenced file (one link, the same inode) and
 * still the version read; the old bytes are already staged in the Files journal, so a torn write restores.
 */
async function writeInPlace(fence: () => Stats | undefined, path: string, bytes: Uint8Array, expect: string) {
  const fh = await open(path, constants.O_RDWR | constants.O_NOFOLLOW)
  try {
    const st = await fh.stat()
    const info = fence()
    if (!info || !st.isFile() || st.nlink !== 1 || st.ino !== info.ino || st.dev !== info.dev) return { conflict: true } as const
    if (versionWord(await versionOf(path)) !== expect) return { conflict: true } as const
    await fh.write(bytes, 0, bytes.length, 0)
    await fh.truncate(bytes.length)
    await fh.sync()
  } finally {
    await fh.close()
  }
  fileWritten(path)
  return { version: versionWord(await versionOf(path)) }
}

export interface Filing {
  id?: string
  kind?: 'report' | 'plan'
  house: House
  by: MadeRow['by']
  source: RecordOf['source']
  title: string
  ext: string
  sourceBytes?: number
  bytes: Uint8Array
  words: string
  picture?: Uint8Array
  at?: number
  private?: boolean
  count?: MadeRow['count']
  /** A picture set: where no folder handle can address the write (off Linux), write it in place. */
  inPlace?: boolean
}
/** Off Linux no directory handle addresses a replace; a test turns this on to run that path anywhere. */
export const writes = { inPlace: process.platform !== 'linux' }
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
    // A refused write still consumes the attempt. In particular, a writer cannot
    // race the folder check indefinitely by rolling back a failed reservation.
    if (input.sourceBytes !== undefined || input.source === 'tool')
      reserveDaily(ctx.db, input.by.sessionId, Math.max(1, input.sourceBytes ?? input.bytes.length))
    if (old && writes.inPlace && !input.inPlace) throw new Error('Cannot safely replace this resource on this computer.')
    const info = fenced(ctx, h, path, input.private, true)
    // Open once, compare the directory identity after every await at the Files boundary,
    // and on Linux address the write through that descriptor even across a parent swap.
    const dir = await open(h.folder, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
    let stamp: number
    let target = path
    try {
      const held = fstatSync(dir.fd)
      const bindWrite = (admitted: string) => {
        const current = lstatSync(folderOf(ctx, h))
        if (admitted !== target || held.ino !== current.ino || held.dev !== current.dev)
          throw new Error('The Resources folder changed during filing.')
        if (process.platform !== 'linux') return admitted
        const pinned = '/proc/self/fd/' + dir.fd
        if (realpathSync(pinned) !== h.folder) throw new Error('The Resources folder moved.')
        return join(pinned, basename(target))
      }
      const fence = { roots: [h.root], bindWrite }
      if (old) {
        if (!info || info.mtimeMs !== old.stamp) throw new Error('This resource changed outside Docket.')
        const expect = versionWord(await versionOf(bindWrite(path)))
        const before = await readBytes(store, old)
        if (before.equals(input.bytes)) return old
        const history = await journal({ ...ctx, sessionId: input.by.sessionId, scope: { workspaceId: h.job } }).stage(before)
        try {
          fenced(ctx, h, path, input.private)
          const saved = writes.inPlace
            ? await writeInPlace(() => fenced(ctx, h, path, input.private), path, input.bytes, expect)
            : await saveFile(fence, refKey(fileRef(ctx, path)), path, input.bytes, expect)
          if ('conflict' in saved) throw new Error('The file changed during filing.')
          bindWrite(path)
          fenced(ctx, h, path, input.private)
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
      bindWrite(target)
      stamp = fenced(ctx, h, target, input.private)!.mtimeMs
    } finally {
      await dir.close()
    }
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
