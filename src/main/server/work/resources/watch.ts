import { lstatSync, watch, type FSWatcher } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { MadeRow } from '@shared/contract-resources-made'
import { fenced, folderOf, type House } from './house'
import { kindOf, previewWords, readBytes } from './file'
import { FILE_BYTES } from './limits'
import { isSet, readSetFile, setWords } from './pictures'
import { homeRow, Store, type RecordOf } from './store'
import { renderPageThumbs, photoThumb, textThumbs } from './thumbs'

/** Reconcile again on every list: fs.watch can coalesce writes or miss a directory replacement. */
export class FolderWatch {
  private watches = new Map<string, FSWatcher>()
  private active = new Map<string, Promise<void>>()
  constructor(private store: Store) {}
  close() {
    for (const w of this.watches.values()) w.close()
    this.watches.clear()
  }
  scan(h: House) {
    const busy = this.active.get(h.key)
    if (busy) return busy
    const run = this.read(h).finally(() => this.active.delete(h.key))
    this.active.set(h.key, run)
    return run
  }
  private async read(h: House) {
    const store = this.store
    let folder: string
    try {
      folder = folderOf(store.ctx, h)
    } catch {
      return
    }
    if (!this.watches.has(folder)) {
      try {
        let timer: NodeJS.Timeout | undefined
        const w = watch(folder, { persistent: false }, () => {
          clearTimeout(timer)
          timer = setTimeout(() => void this.scan(h).catch(() => {}), 300)
          timer.unref()
        })
        w.on('error', () => w.close()).on('close', () => this.watches.delete(folder))
        this.watches.set(folder, w)
      } catch {
        /* Refresh still reads the directory. */
      }
    }
    const names = await readdir(folder).catch(() => [] as string[])
    for (const name of names) {
      if (name.startsWith('.') || name.toLowerCase().endsWith('.tcrun')) continue
      const path = join(folder, name)
      const id = store.db.prepare('SELECT id FROM resources WHERE at=? ORDER BY gone_at IS NULL DESC LIMIT 1').get(path)?.id
      const old = id ? store.get(String(id)) : undefined
      if (old && (old.house.key !== h.key || old.trash)) continue
      // The file a row already holds, as it was: the folder was judged above, and nothing is read from it.
      if (old) {
        const same = lstatSync(path, { throwIfNoEntry: false })
        if (same?.isFile() && same.nlink === 1 && same.mtimeMs === old.stamp) continue
      }
      let info
      try {
        info = fenced(store.ctx, h, path, old?.row.private)
      } catch {
        continue
      }
      if (!info || info.size > FILE_BYTES || info.mtimeMs === old?.stamp) continue
      const title = basename(name, extname(name))
      const row: MadeRow = {
        id: randomUUID(),
        title,
        kind: kindOf(path),
        by: { sessionId: '', title: 'Files', provider: '', model: '', reasoning: null },
        madeAt: info.birthtimeMs,
        house: homeRow(h),
        open: { at: 'saved' },
        filed: true,
        ...old?.row,
        changedAt: info.mtimeMs
      }
      const record: RecordOf = { source: old?.source ?? 'folder', house: h, row, path, stamp: info.mtimeMs }
      let words = '',
        img: string | undefined
      if (isSet(record)) {
        // A copy or a rename outside the app must not turn private proof into indexed text.
        try {
          const doc = await readSetFile(store, record)
          row.private = row.private || !!doc.private
          if (!row.private) words = setWords(doc)
        } catch {
          /* Listed with no words: its viewer says it cannot be read. */
        }
      } else if (!row.private) {
        try {
          const bytes = await readBytes(store, record, FILE_BYTES)
          words = previewWords(path, bytes)
          if (/\.(png|jpe?g|gif|webp)$/i.test(name)) img = await photoThumb(bytes)
        } catch {
          /* A partial write can still be listed. */
        }
      }
      const latest = store.db.prepare('SELECT id FROM resources WHERE at=? AND gone_at IS NULL').get(path)?.id
      if (latest !== id || !store.visible(record)) continue
      store.put(record, words)
      store.savePreviews(row, img ? { light: img, dark: img } : textThumbs(row, words))
      void renderPageThumbs(store, record, () => readBytes(store, record, FILE_BYTES))
    }
  }
}
