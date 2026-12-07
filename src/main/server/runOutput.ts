/**
 * The end of a running call's live output, for a harness that streams it
 * and writes no file (codex's `item/commandExecution/outputDelta`, muse's
 * `item/delta`): what `session.taskLog` reads while the call runs, and what
 * the run watch stats for its last output (runWatch.ts). Memory only, per
 * thread and call, capped; a call's keep goes when its result lands in the
 * transcript, which then holds the whole of it. Every read names the thread:
 * a call id alone reaches nothing.
 */

/** The most of one call's output kept, in characters. */
export const RUN_OUTPUT_KEEP = 1024 * 1024
/** The most calls kept at once, across threads. */
const RUN_OUTPUT_CALLS = 64

interface Kept {
  sessionId: string
  /** The kept text: the last RUN_OUTPUT_KEEP characters written. */
  text: string
  /** How many characters were ever written; `text` is the end of that. */
  written: number
  lastAt: number
}

const key = (sessionId: string, callId: string): string => `${sessionId}\n${callId}`

export class RunOutputs {
  private readonly calls = new Map<string, Kept>()

  append(sessionId: string, callId: string, text: string, now: number): void {
    if (!text) return
    const k = key(sessionId, callId)
    let kept = this.calls.get(k)
    if (!kept) {
      this.calls.set(k, (kept = { sessionId, text: '', written: 0, lastAt: now }))
      if (this.calls.size > RUN_OUTPUT_CALLS) this.calls.delete(this.calls.keys().next().value as string)
    }
    kept.text = (kept.text + text).slice(-RUN_OUTPUT_KEEP)
    kept.written += text.length
    kept.lastAt = now
  }

  /** The call's output from `from` on (an offset into everything written), the kept end when `from` is absent or
   *  before it; null for a call of this thread with no keep. `next` is the offset to ask from next. */
  read(sessionId: string, callId: string, from: number | undefined): { data: string; next: number } | null {
    const kept = this.calls.get(key(sessionId, callId))
    if (!kept) return null
    const start = kept.written - kept.text.length
    const at = from === undefined || from < start || from > kept.written ? start : from
    return { data: kept.text.slice(at - start), next: kept.written }
  }

  /** How much was written and when last, as a file's stat says it; null for a call with no keep. */
  stat(sessionId: string, callId: string): { size: number; mtimeMs: number } | null {
    const kept = this.calls.get(key(sessionId, callId))
    return kept ? { size: kept.written, mtimeMs: kept.lastAt } : null
  }

  /** The last `chars` of the call's output. */
  tail(sessionId: string, callId: string, chars: number): string {
    return this.calls.get(key(sessionId, callId))?.text.slice(-chars) ?? ''
  }

  has(sessionId: string, callId: string): boolean {
    return this.calls.has(key(sessionId, callId))
  }

  /** The call ended: its result holds the whole output now. */
  drop(sessionId: string, callId: string): void {
    this.calls.delete(key(sessionId, callId))
  }

  forget(sessionId: string): void {
    for (const [k, kept] of this.calls) if (kept.sessionId === sessionId) this.calls.delete(k)
  }
}
