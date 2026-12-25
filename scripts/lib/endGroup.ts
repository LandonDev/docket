/** Ends a proof's child with its process group: SIGTERM, then SIGKILL for what is left after `graceMs`. It returns as
 *  soon as the group is gone, so a proof waits only as long as its instances take to quit. */
import type { ChildProcess } from 'node:child_process'

export const END_GRACE_MS = 1_500
const POLL_MS = 25

export async function endGroup(
  child: Pick<ChildProcess, 'pid'> | undefined,
  opts: { graceMs?: number; kill?: (pid: number, signal: NodeJS.Signals | 0) => void; sleep?: (ms: number) => Promise<void> } = {}
): Promise<'gone' | 'killed'> {
  const pid = child?.pid
  if (!pid) return 'gone'
  const kill = opts.kill ?? process.kill.bind(process)
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  /** False once no process of the group is left (ESRCH); any other refusal still counts as there. */
  const signal = (s: NodeJS.Signals | 0): boolean => {
    try {
      kill(-pid, s)
      return true
    } catch (err) {
      return (err as NodeJS.ErrnoException).code !== 'ESRCH'
    }
  }
  if (!signal('SIGTERM')) return 'gone'
  for (let waited = 0; waited < (opts.graceMs ?? END_GRACE_MS); waited += POLL_MS) {
    await sleep(POLL_MS)
    if (!signal(0)) return 'gone'
  }
  signal('SIGKILL')
  return 'killed'
}
