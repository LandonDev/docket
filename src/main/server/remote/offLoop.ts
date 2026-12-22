import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

/**
 * What a receiver of another host's files (memory, harness config, skills) uses to keep its file work off the
 * host's loop (docs/box.md "Memory: synced both ways", "Off the loop"). On 2026-12-07 one memory exchange held
 * the box's loop 27.5 s with four synchronous file calls a file.
 */

/** How long a pass over files works before it gives the loop a turn. */
export const SLICE_MS = 20

/** The share of the last ten seconds some task waited on the disk or on memory (/proc/pressure `some avg10`)
 *  past which a pass waits: the sender is told to come back later. */
export const PRESSURE_MARK = 40

/** A turn of the loop once `SLICE_MS` of work has gone by: sockets and timers run between the slices of a long pass. */
export function slicer(sliceMs = SLICE_MS): () => Promise<void> {
  let at = performance.now()
  return async () => {
    if (performance.now() - at < sliceMs) return
    await new Promise((resolve) => setImmediate(resolve))
    at = performance.now()
  }
}

export const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false)

/** A path's real spelling, its missing tail kept as written (fence.ts `realSpelling`, off the loop). */
export async function realSpellingOf(path: string): Promise<string> {
  const tail: string[] = []
  let head = path
  for (;;) {
    try {
      return join(await realpath(head), ...tail.reverse())
    } catch {
      const parent = dirname(head)
      if (parent === head) return path
      tail.push(basename(head))
      head = parent
    }
  }
}

/** One pass's answers about directories, by path: a pass over thousands of files asks each directory once. */
export type Probe = Map<string, Promise<unknown>>

export function once<T>(memo: Probe | undefined, key: string, ask: () => Promise<T>): Promise<T> {
  if (!memo) return ask()
  let answer = memo.get(key) as Promise<T> | undefined
  if (!answer) memo.set(key, (answer = ask()))
  return answer
}

/** The worst of the disk's and memory's pressure (`some avg10`, percent) on Linux; null where there is none to read,
 *  and in a test, which gives its own (a busy build machine must not turn a test's sync away). */
export async function hostPressure(): Promise<number | null> {
  if (process.platform !== 'linux' || process.env.NODE_ENV === 'test') return null
  let worst: number | null = null
  for (const kind of ['io', 'memory']) {
    try {
      const some = /^some avg10=([\d.]+)/m.exec(await readFile(`/proc/pressure/${kind}`, 'utf8'))
      if (some) worst = Math.max(worst ?? 0, Number(some[1]))
    } catch {
      /* no pressure file here */
    }
  }
  return worst
}
