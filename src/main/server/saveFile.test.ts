import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { finishSavesNow, saveFile, saveFileNow } from './saveFile'

/** Each off-loop write and rename waits for the test to let it go; `fail` refuses the next write. */
const disk = vi.hoisted(() => ({ written: [] as string[], write: null as Promise<void> | null, rename: null as Promise<void> | null, fail: false }))
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return {
    ...fs,
    writeFile: async (path: string, text: string) => {
      disk.written.push(text)
      await disk.write
      if (disk.fail) {
        disk.fail = false
        throw new Error('disk full')
      }
      await fs.writeFile(path, text)
    },
    rename: async (from: string, to: string) => {
      await disk.rename
      await fs.rename(from, to)
    }
  }
})

let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tc-save-file-'))
  file = join(dir, 'kept', 'a.json')
  Object.assign(disk, { written: [], write: null, rename: null, fail: false })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const kept = (): string => readFileSync(file, 'utf8')
/** Hold the off-loop writes or renames; the answer lets them go. */
function hold(step: 'write' | 'rename'): () => void {
  let go!: () => void
  disk[step] = new Promise((resolve) => (go = resolve))
  return go
}

it('writes one at a time, and of the values that came meanwhile only the newest', async () => {
  const go = hold('write')
  const saved = saveFile(file, 'one')
  void saveFile(file, 'two')
  void saveFile(file, 'three')
  go()
  await saved
  expect(disk.written).toEqual(['one', 'three'])
  expect(kept()).toBe('three')
  expect(readdirSync(join(dir, 'kept'))).toEqual(['a.json'])
})

it('says a write failed, and still writes the value that waited', async () => {
  disk.fail = true
  await expect(saveFile(file, 'lost')).rejects.toThrow('disk full')
  disk.fail = true
  const saved = saveFile(file, 'one')
  void saveFile(file, 'two')
  await saved
  expect(kept()).toBe('two')
})

it('quit writes the newest at once, and a save still out never puts an older one over it', async () => {
  let go = hold('write')
  let saved = saveFile(file, 'one')
  await vi.waitFor(() => expect(disk.written).toEqual(['one']))
  saveFileNow(file, 'quit')
  expect(kept()).toBe('quit')
  go()
  await saved
  expect(kept()).toBe('quit')
  expect(readdirSync(join(dir, 'kept'))).toEqual(['a.json'])

  // Caught in its rename, the older value lands last; the newest follows it.
  disk.written = []
  go = hold('rename')
  saved = saveFile(file, 'two')
  await vi.waitFor(() => expect(disk.written).toEqual(['two']))
  await new Promise((resolve) => setTimeout(resolve, 20))
  saveFileNow(file, 'quit again')
  go()
  await saved
  expect(kept()).toBe('quit again')
})

it('quit writes what the saves still out hold', async () => {
  const go = hold('write')
  const saved = saveFile(file, 'one')
  void saveFile(file, 'two')
  finishSavesNow()
  expect(kept()).toBe('two')
  go()
  await saved
  expect(kept()).toBe('two')
})
