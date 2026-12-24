import { app, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { link, open, rename, rm, writeFile, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { freeName, opensSafely, safeFileName } from '@shared/fileName'
import { linkCopies, type CopyBegin, type CopyOf } from './linkCopies'

/**
 * Saving a file the window already holds into the person's Downloads folder
 * (Mail's Save and Save all). The window sends the bytes; main only names
 * the file and writes it, so nothing here fetches an address. The name is
 * the sender's, so it is made safe first, and a name already taken gets a
 * number rather than replacing what is there.
 */

/** Bytes one save may carry: Gmail's own limit for a whole mail, with room. */
export const SAVE_MAX_BYTES = 64 * 1024 * 1024

export { freeName, safeFileName } from '@shared/fileName'

/**
 * A download written part by part as the window reads it (the Files place's Download): begun under a short name of its
 * own in `dir` ("TempCode download <id>.download", so a long name that fits the folder still fits while it is
 * written), each part added in turn, and ended kept (named then: the file under its
 * own free name, its path answered) or taken away, so a file of any size never sits whole in the window, "Downloaded"
 * is said only once the file is on the disk, and a part-written file never wears the real name. `watch` hands the
 * caller the way to take it away when the window that reads it goes (closed or reloaded mid-file). A part for an id
 * it never began, or one already ended, is refused.
 */
export function partWriter(dir: () => string): {
  begin(name: unknown, watch?: (gone: () => void) => (() => void) | void): Promise<string>
  part(id: unknown, bytes: unknown): Promise<void>
  end(id: unknown, keep: unknown): Promise<string | null>
} {
  const writing = new Map<string, { at: string; name: string; path: string; file: FileHandle; unwatch?: () => void }>()
  const of = (id: unknown): { at: string; name: string; path: string; file: FileHandle; unwatch?: () => void } => {
    const one = typeof id === 'string' ? writing.get(id) : undefined
    if (!one) throw new Error('that download is not open')
    return one
  }
  const end = async (id: unknown, keep: unknown): Promise<string | null> => {
    const one = of(id)
    writing.delete(id as string)
    one.unwatch?.()
    await one.file.close()
    if (keep === true) {
      try {
        // Named under a name free now; `link` never goes over a file that took it since the check.
        for (;;) {
          const path = join(one.at, freeName(one.name, (candidate) => existsSync(join(one.at, candidate))))
          try {
            await link(one.path, path)
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue
            // A disk with no links (FAT): the name is taken first with `wx` (never over a file that took it since),
            // then the whole part renamed onto it in one step, so the name never holds a part-copied file.
            try {
              await (await open(path, 'wx')).close()
            } catch (claimErr) {
              if ((claimErr as NodeJS.ErrnoException).code === 'EEXIST') continue
              throw claimErr
            }
            try {
              await rename(one.path, path)
            } catch (renameErr) {
              await rm(path, { force: true }).catch(() => undefined)
              throw renameErr
            }
            return path
          }
          await rm(one.path, { force: true })
          return path
        }
      } catch (err) {
        // The disk refused the name: the download fails, and its part goes with it rather than stranded.
        await rm(one.path, { force: true }).catch(() => undefined)
        throw err
      }
    }
    await rm(one.path, { force: true })
    return null
  }
  return {
    async begin(name, watch) {
      const at = dir()
      const safe = safeFileName(String(name ?? ''))
      const id = randomUUID()
      // A short name of its own, never the real one with ".download" after it: a long name that fits the folder
      // would not fit with the ending, and the download would fail before its first part.
      const part = `TempCode download ${id.slice(0, 8)}.download`
      const path = join(at, freeName(part, (candidate) => existsSync(join(at, candidate))))
      // `wx`: never over a file that appeared since the check.
      const file = await open(path, 'wx')
      writing.set(id, { at, name: safe, path, file })
      const unwatch = watch?.(() => void end(id, false).catch(() => undefined))
      if (unwatch) writing.get(id)!.unwatch = unwatch
      return id
    },
    async part(id, bytes) {
      if (!(bytes instanceof Uint8Array) && !(bytes instanceof ArrayBuffer)) throw new Error('nothing to save')
      const file = of(id).file
      const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
      // A disk may take only some of a write (space running short): the rest follows, and one that takes nothing
      // fails the part, so the caller takes the file away rather than keep it cut.
      for (let at = 0; at < data.byteLength; ) {
        const { bytesWritten } = await file.write(data, at, data.byteLength - at)
        if (bytesWritten <= 0) throw new Error('the disk took no more of the file')
        at += bytesWritten
      }
    },
    end,
  }
}

/** The window's way to `linkCopies`: a linked thing of another computer copied into Downloads/Docket, and a thing of this one opened. */
function registerLinkCopies(watching: (e: IpcMainInvokeEvent) => (gone: () => void) => () => void): void {
  const copies = linkCopies({
    root: () => join(app.getPath('downloads'), 'Docket'),
    index: join(app.getPath('userData'), 'linked-copies.json'),
    open: async (path) => (process.platform === 'linux' ? (await import('./printOut')).xdgOpen(path) : shell.openPath(path)),
    reveal: (path) => shell.showItemInFolder(path)
  })
  void copies.sweep()
  ipcMain.handle('links:open', (_e, path: string) => copies.open(path))
  ipcMain.handle('links:kept', (_e, of: CopyOf) => copies.kept(of))
  ipcMain.handle('links:begin', (e, of: CopyBegin) => copies.begin(of, watching(e)))
  ipcMain.handle('links:folder', (_e, id: string, relative: string) => copies.folder(id, relative))
  ipcMain.handle('links:part', (_e, id: string, relative: string, bytes: Uint8Array, mtimeMs?: number) => copies.part(id, relative, bytes, mtimeMs))
  ipcMain.handle('links:end', (_e, id: string, keep: boolean) => copies.end(id, keep === true))
}

/** Opens a file the app itself saved, in the system's own program for it, when its kind only shows (`opensSafely`): never one that could run. */
export async function openSaved(path: unknown, wrote: ReadonlySet<string>, open: (path: string) => Promise<string>): Promise<void> {
  if (typeof path !== 'string' || !wrote.has(path)) throw new Error('the app did not save that file')
  if (!opensSafely(path)) throw new Error('a file of that kind is not opened from here')
  const refused = await open(path)
  if (refused) throw new Error(refused)
}

export function registerDownloads(): void {
  const parts = partWriter(() => app.getPath('downloads'))
  // A window closed or reloaded mid-file takes its part-written file away.
  const watching = (e: IpcMainInvokeEvent) => (gone: () => void): (() => void) => {
    const sender = e.sender
    sender.once('destroyed', gone)
    sender.once('did-navigate', gone)
    return () => {
      if (sender.isDestroyed()) return
      sender.off('destroyed', gone)
      sender.off('did-navigate', gone)
    }
  }
  ipcMain.handle('files:download-begin', (e, name: unknown) => parts.begin(name, watching(e)))
  ipcMain.handle('files:download-part', (_e, id: unknown, bytes: unknown) => parts.part(id, bytes))
  // The files this run of the app wrote itself: the only ones a window may have opened.
  const wrote = new Set<string>()
  ipcMain.handle('files:download-end', async (_e, id: unknown, keep: unknown) => {
    const path = await parts.end(id, keep)
    if (path) wrote.add(path)
    return path
  })
  ipcMain.handle('files:open-saved', (_e, path: unknown) => openSaved(path, wrote, (file) => shell.openPath(file)))
  ipcMain.handle('files:save-download', async (_e, name: unknown, bytes: unknown): Promise<string> => {
    if (!(bytes instanceof Uint8Array) && !(bytes instanceof ArrayBuffer)) throw new Error('nothing to save')
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    if (data.byteLength > SAVE_MAX_BYTES) throw new Error('that file is too large to save from here')
    const dir = app.getPath('downloads')
    const file = freeName(safeFileName(String(name ?? '')), (candidate) => existsSync(join(dir, candidate)))
    // `wx`: never over a file that appeared since the check.
    await writeFile(join(dir, file), data, { flag: 'wx' })
    return join(dir, file)
  })
  registerLinkCopies(watching)
}
