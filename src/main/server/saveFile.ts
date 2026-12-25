import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/**
 * The host's own small files (headroom.json, launch-facts/), saved whole: a tmp
 * file renamed into place off the loop, so a slow disk never holds it (box.md
 * "A disk stall froze the loop"). One save per path at a time; a value that
 * comes while one is out waits, and only the newest of those is written.
 */
interface Save {
  newest: string
  /** Written on the loop at quit: the save still out must not put an older value over it. */
  finished: boolean
}

const saves = new Map<string, Save>()

/** Save `text` at `path` off the loop. A call that finds a save out leaves it the value; that save's caller hears of a failure. */
export async function saveFile(path: string, text: string): Promise<void> {
  const out = saves.get(path)
  if (out) {
    out.newest = text
    out.finished = false
    return
  }
  const save: Save = { newest: text, finished: false }
  saves.set(path, save)
  const tmp = `${path}.${process.pid}.tmp`
  try {
    for (;;) {
      const writing = save.newest
      try {
        await mkdir(dirname(path), { recursive: true })
        await writeFile(tmp, writing)
        if (!save.finished) await rename(tmp, path)
        else {
          await rm(tmp, { force: true })
          if (save.finished) return
        }
      } catch (err) {
        await rm(tmp, { force: true }).catch(() => {})
        if (save.newest === writing) throw err
      }
      if (save.newest === writing) return
      // Finished during the rename, which may have landed last: the newest goes again.
      save.finished = false
    }
  } finally {
    saves.delete(path)
  }
}

/** Save `text` before returning, for quit: it holds the loop. */
export function saveFileNow(path: string, text: string): void {
  const out = saves.get(path)
  if (out) Object.assign(out, { newest: text, finished: true })
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.now.tmp`
  writeFileSync(tmp, text)
  renameSync(tmp, path)
}

/** Quit: write what the saves still out would have, before the process goes. */
export function finishSavesNow(): void {
  for (const [path, save] of saves) {
    if (save.finished) continue
    try {
      saveFileNow(path, save.newest)
    } catch {
      // Best effort: the file keeps its last value.
    }
  }
}
