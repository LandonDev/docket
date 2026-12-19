/**
 * One publish at a time on a host, across masters (docs/agents/releases.md "One publish at a time"). Two masters
 * published at once twice in December 2026, and the second was told "a publish is already running" and ran its
 * whole end again. The lock is the host's, held in memory by the batch engine:
 *
 *   - a publish of the version another master is already publishing JOINS it: it starts nothing, and reports the
 *     first one's result as its own;
 *   - a publish of another version waits its turn, in the order asked. What it does when its turn comes is the
 *     step's own (batch.ts): it reads the feed first, so one the earlier publish made older is not published.
 *
 * A host restart empties it with the process; each step found running then looks at the feed again by itself.
 */

/** How a publish ended, as the step that ran it says it and a step that joined it repeats it. */
export interface PublishResult {
  status: 'passed' | 'failed' | 'skipped'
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
      /** out of the line, however it ended; a result never given reads as failed to those that joined */
      leave: () => void
    }

export class PublishLock {
  private readonly line: Entry[] = []

  enter(version: string, by: string): Entered {
    const same = this.line.find((e) => e.version === version)
    if (same) return { joined: same.result, by: same.by }
    const ahead = this.line.at(-1) ?? null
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
      turn: ahead ? ahead.gone : Promise.resolve(),
      gone: new Promise<void>((resolve) => (gone = resolve)),
      leave: () => {
        const at = this.line.indexOf(entry)
        if (at >= 0) this.line.splice(at, 1)
        if (!settled) settle({ status: 'failed', detail: 'the publish did not run', text: `The publish of v${version} did not run.` })
        gone()
      }
    }
    this.line.push(entry)
    return { behind: ahead ? { version: ahead.version, by: ahead.by } : null, turn: entry.turn, settle: entry.settle, leave: entry.leave }
  }

  /** The versions in line, first to last. */
  get versions(): string[] {
    return this.line.map((e) => e.version)
  }
}
