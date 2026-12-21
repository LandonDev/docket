/**
 * One publish at a time on a host, across masters (docs/agents/releases.md "One publish at a time"). Two masters
 * published at once twice in December 2026, and the second was told "a publish is already running" and ran its
 * whole end again. The lock is the host's, held in memory by the batch engine:
 *
 *   - a publish of the version another master is already publishing JOINS it: it starts nothing, and reports the
 *     first one's result as its own;
 *   - a publish of another version waits its turn, in the order asked, until every publish ahead of it is gone. What
 *     it does when its turn comes is the step's own (batch.ts): it reads the feed first, so one the earlier publish
 *     made older is not published; and one still waiting for its Mac ends when a later version is in line;
 *   - a publish held before it ran (its master gone) settles `retry`: those that joined it take the lock again;
 *   - a publish whose Mac half is live frees the line (`free`) while its own step still waits for the Windows files
 *     (up to an hour when the box builds them): the next version's publish starts at once, and one of the same
 *     version still joins it and takes its whole result.
 *
 * A host restart empties it with the process; each step found running then looks at the feed again by itself.
 */

/** How a publish ended, as the step that ran it says it and a step that joined it repeats it. */
export interface PublishResult {
  /** `retry`: the publish was held (its master gone, a branch held) and made nothing: those that joined it take the
   *  lock again themselves, and one of them publishes */
  status: 'passed' | 'failed' | 'skipped' | 'retry'
  /** the step's one line: "v1.0.537 published in 6m02s" */
  detail: string
  /** the whole sentence a failure was told in */
  text: string
}

interface Entry {
  version: string
  /** the master whose step runs it */
  by: string
  result: Promise<PublishResult>
  settle: (result: PublishResult) => void
  /** resolves when the entries ahead of it are gone */
  turn: Promise<void>
  gone: Promise<void>
  /** its Mac half is live: it holds no later publish back, and stays in line only to be joined */
  freed: boolean
  leave: () => void
}

export type Entered =
  /** another master's step is publishing this version: its result is this one's */
  | { joined: Promise<PublishResult>; by: string }
  | {
      joined?: undefined
      /** the publish that must end first, when there is one */
      behind: { version: string; by: string } | null
      /** resolves when this publish may start */
      turn: Promise<void>
      /** the result, for the steps that joined */
      settle: (result: PublishResult) => void
      /** the Mac half is live: publishes of other versions behind this one may start; it can still be joined */
      free: () => void
      /** out of the line, however it ended; a result never given reads as failed to those that joined */
      leave: () => void
    }

export class PublishLock {
  private readonly line: Entry[] = []

  enter(version: string, by: string): Entered {
    const same = this.line.find((e) => e.version === version)
    if (same) return { joined: same.result, by: same.by }
    const ahead = this.line.filter((e) => !e.freed).at(-1) ?? null
    // Its turn comes when every entry ahead of it is gone, not just the last: one that leaves early (Stop, held) must
    // not let this one start beside the first.
    const turn = Promise.all(this.line.map((e) => e.gone)).then(() => undefined)
    let settle!: (result: PublishResult) => void
    let settled = false
    const result = new Promise<PublishResult>((resolve) => {
      settle = (r) => {
        settled = true
        resolve(r)
      }
    })
    let gone!: () => void
    const entry: Entry = {
      version,
      by,
      result,
      settle,
      turn,
      gone: new Promise<void>((resolve) => (gone = resolve)),
      freed: false,
      leave: () => {
        const at = this.line.indexOf(entry)
        if (at >= 0) this.line.splice(at, 1)
        if (!settled) settle({ status: 'retry', detail: 'the publish did not run', text: `The publish of v${version} did not run.` })
        gone()
      }
    }
    this.line.push(entry)
    const free = (): void => {
      entry.freed = true
      gone()
    }
    return { behind: ahead ? { version: ahead.version, by: ahead.by } : null, turn: entry.turn, settle: entry.settle, free, leave: entry.leave }
  }

  /** A later version than `version` in line, the newest; null when none. A publish of an older one still waiting for
   *  its Mac ends there: the later release holds everything it has. */
  newerThan(version: string): string | null {
    const n = (v: string): number => Number(/^1\.0\.(\d+)$/.exec(v)?.[1] ?? -1)
    const newer = this.line.filter((e) => n(e.version) > n(version)).map((e) => e.version)
    return newer.sort((a, b) => n(b) - n(a))[0] ?? null
  }

  /** The versions in line, first to last. */
  get versions(): string[] {
    return this.line.map((e) => e.version)
  }
}
