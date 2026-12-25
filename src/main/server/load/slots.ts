import { basename, join } from 'node:path'
import { PIDS_TIGHT } from '@shared/hostLoad'
import { limitDirs, numberOf, slotsLook, type LookIo } from './look'

/**
 * Who holds the process slots, said once in the log each time they pass 80% of their cap (docs/agents/host-load.md
 * "Process slots"). The cap is shared by every group under it, so the one that fills it may be no part of Docket's:
 * a service a thread left behind once took them all, and nothing said its name. Asked on the running cap's own 15 s
 * read: under the line it costs two small files per group above the unit, over it one walk of the capped group.
 */

export interface SlotsIo extends Pick<LookIo, 'readFile'> {
  /** The names of a folder's folders; null when it cannot be read. */
  dirs(path: string): Promise<string[] | null>
}

/** How many groups the line names. */
const NAMED = 3
/** Said again only after the count fell this far under the line: a count that sits on it does not fill the log. */
const REARM = PIDS_TIGHT - 0.05

/** The groups under one, itself among them, by the slots each holds in its own processes, most first; each named by where it sits under it. */
export async function slotHolders(io: SlotsIo, dir: string, root = '/sys/fs/cgroup'): Promise<{ name: string; slots: number }[]> {
  const out: { name: string; slots: number }[] = []
  const walk = async (path: string): Promise<number> => {
    const all = numberOf(await io.readFile(`${root}${path}/pids.current`)) ?? 0
    let under = 0
    for (const name of (await io.dirs(root + path)) ?? []) under += await walk(join(path, name))
    // `pids.current` counts the groups below too: what is left is its own.
    if (all > under) out.push({ name: path.slice(dir.length + 1) || basename(path), slots: all - under })
    return all
  }
  await walk(dir)
  return out.sort((a, b) => b.slots - a.slots)
}

const figure = (n: number): string => n.toLocaleString('en-US')

/** One check at a time; says one line when the slots pass the line. */
export function slotWatch(io: SlotsIo, log: (line: string) => void): () => Promise<void> {
  let said = false
  let out = false
  return async () => {
    if (out) return
    out = true
    try {
      const near = await slotsLook(io, limitDirs(await io.readFile('/proc/self/cgroup')))
      const share = near ? near.used / near.max : 0
      if (share < REARM) said = false
      if (!near || said || share < PIDS_TIGHT) return
      said = true
      const holders = (await slotHolders(io, near.dir)).slice(0, NAMED).map((h) => `${h.name} ${figure(h.slots)}`)
      log(`[slots] ${figure(near.used)} of ${figure(near.max)} process slots in ${basename(near.dir)}. Most: ${holders.join(', ')}`)
    } finally {
      out = false
    }
  }
}
