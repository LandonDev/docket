import { doneRefusal, logLine, markOf, refusedMark, SECURE_WHAT, type AimDone, type AimIn, type AimMarkLine, type AimOut, type AimRect, type AimTarget, type Capture, type Mark } from '@shared/aim'
import { setAimLive } from '../server/computer/aimLive'
import type { DraftStore } from './drafts'

/**
 * One aim from its start to his Send, as Electron holds it (docs/agents/
 * capture.md "The act"). The engine's lines come in through `line`; the
 * sheet's page asks through `send`, `sent`, `failed` and `cancel`. Nothing
 * here sends: a finished aim becomes a draft, and only the page's `send`,
 * his press, hands a draft to the page to upload. A `done` the page did not
 * ask for (Return or a second double ⌘ in the engine) makes the draft and
 * shows the sheet on it; it waits there for his Send like any other.
 */

export type SheetPhase = 'idle' | 'aiming' | 'ready' | 'sending' | 'failed' | 'refused'

/** One row of the sheet: a mark and what was under it. */
export interface SheetMark {
  n: number
  kind: 'thing' | 'area'
  what: string
  /** his words, when a draft came back from a failed send */
  note?: string
}

export interface SheetState {
  phase: SheetPhase
  /** counts aims: a new one clears the page's notes */
  aim: number
  marks: SheetMark[]
  /** the last removal's renumbering, old to new: the page's notes follow it */
  moved?: [number, number][]
  /** a take with no mark: the window whole */
  window?: { app: string; title: string; note?: string }
  captureId?: string
  /** why a send failed or an aim was refused, as a code the page words */
  why?: string
  /** a picture of more than one window, small, as a data URL: he sees what goes before it goes */
  picture?: string
  /** his last click fell on a never-captured app: the sheet names it in one muted line */
  skipped?: string
  /** a draft is on the sheet: Send has something to send */
  sendable?: boolean
}

export type SendAnswer = { ok: true; capture: Capture } | { ok: false; why: string }

export interface SessionDeps {
  write(input: AimIn): boolean
  drafts: DraftStore
  now(): number
  newId(): string
  takenOn(): string
  /** what a double ⌘ does, by his setting */
  onDouble(): 'aim' | 'shot'
  sheet: {
    /** show beside these marks (global points), taking the keyboard */
    show(marks: readonly AimRect[]): void
    /** back on screen without the keyboard */
    showInactive(): void
    hide(): void
    push(state: SheetState): void
  }
  /** the instant shot, as an appshot is delivered to a composer */
  shot(done: AimDone): void
  /** his pick, kept for the next capture of the same source */
  remember(capture: Capture, target: AimTarget): void
  log(line: string): void
  setTimeout?: (fn: () => void, ms: number) => unknown
  /** a small copy of a picture file for the sheet, as a data URL; none where it cannot be read */
  preview?(path: string): string | null
}

/** How long a Send waits for the engine's picture before it gives up (the engine's own limit is 1 s). */
export const DONE_WAIT_MS = 6_000

interface Live {
  phase: Exclude<SheetPhase, 'idle'> | 'finishing'
  shot: boolean
  marks: AimMarkLine[]
  moved?: [number, number][]
  capture?: Capture
  why?: string
  pending?: { notes: Record<number, string>; note?: string; target?: AimTarget }
  waiting?: (answer: SendAnswer) => void
  /** the never-captured app his last click fell on, until his next mark */
  skipped?: string
}

const rowOf = (m: AimMarkLine): SheetMark => ({ n: m.n, kind: m.kind, what: /secure/i.test(m.role ?? '') ? SECURE_WHAT : m.what })

export class AimSession {
  private live: Live | null = null
  private aims = 0
  /** A `begin` of ours is out: a refusal that answers it is shown, one that answers a double ⌘ is not. */
  private asked = false
  /** the last picture made small for the sheet: each push reads it, the file is read once */
  private small: { path: string; url: string | null } | null = null

  constructor(private readonly deps: SessionDeps) {}

  private previewOf(path: string): string | null {
    if (this.small?.path !== path) this.small = { path, url: this.deps.preview?.(path) ?? null }
    return this.small.url
  }

  state(): SheetState {
    const live = this.live
    if (!live) return { phase: 'idle', aim: this.aims, marks: [] }
    const capture = live.capture
    const notes = live.pending?.notes ?? {}
    const marks: SheetMark[] = capture
      ? capture.marks.map((m) => ({ n: m.n, kind: m.kind, what: m.what, note: m.note }))
      : live.marks.map((m) => (notes[m.n] ? { ...rowOf(m), note: notes[m.n] } : rowOf(m)))
    const shows = capture?.picture?.of === 'display' && (live.phase === 'ready' || live.phase === 'failed')
    const picture = shows ? this.previewOf(capture!.picture!.path) : null
    return {
      phase: live.phase === 'finishing' ? 'sending' : live.phase,
      aim: this.aims,
      marks,
      ...(live.moved ? { moved: live.moved } : {}),
      ...(capture?.window ? { window: { app: capture.window.app, title: capture.window.title, ...(capture.note ? { note: capture.note } : {}) } } : {}),
      ...(capture ? { captureId: capture.id } : {}),
      ...(live.why ? { why: live.why } : {}),
      ...(picture ? { picture } : {}),
      ...(live.skipped && live.phase === 'aiming' ? { skipped: live.skipped } : {}),
      sendable: live.phase === 'aiming' || ((live.phase === 'ready' || live.phase === 'failed') && !!capture)
    }
  }

  /** What is marked now, for the target rule: the draft, else the live marks. */
  subject(): Pick<Capture, 'marks' | 'window'> | null {
    const live = this.live
    if (!live) return null
    if (live.capture) return live.capture
    return { marks: live.marks.map((m) => markOf(m)).filter((m): m is Mark => m !== null) }
  }

  private push(): void {
    // While an aim is live or the sheet shows, computer use posts nothing anywhere (computer/policy.ts).
    setAimLive(this.live !== null)
    this.deps.sheet.push(this.state())
    if (this.live) delete this.live.moved
  }

  private end(): void {
    this.live = null
    this.deps.sheet.hide()
    this.push()
  }

  /** The key, the menu or Docket's own button: aim now. False when the engine is not up. */
  begin(): boolean {
    if (this.live?.phase === 'aiming' || this.live?.phase === 'finishing') return true
    this.asked = this.deps.write({ type: 'begin' })
    return this.asked
  }

  line(out: AimOut): void {
    switch (out.type) {
      case 'started': {
        this.asked = false
        this.aims += 1
        this.live = { phase: 'aiming', shot: out.via === 'double-command' && this.deps.onDouble() === 'shot', marks: [] }
        this.deps.sheet.hide()
        this.push()
        return
      }
      case 'mark': {
        const live = this.live
        if (!live || live.phase !== 'aiming' || live.shot) return
        // A never-captured app's mark is not listed; the engine draws none there, and the record keeps none.
        if (refusedMark(out.mark)) return
        delete live.skipped
        const at = live.marks.findIndex((m) => m.n === out.mark.n)
        if (at >= 0) live.marks[at] = out.mark
        else live.marks.push(out.mark)
        live.marks.sort((a, b) => a.n - b.n)
        this.push()
        this.deps.sheet.show(live.marks.map((m) => m.frame))
        return
      }
      case 'unmark': {
        const live = this.live
        if (!live || live.phase !== 'aiming') return
        const to = new Map(out.moved)
        live.marks = live.marks.filter((m) => m.n !== out.n).map((m) => (to.has(m.n) ? { ...m, n: to.get(m.n)! } : m))
        live.moved = out.moved
        if (live.marks.length === 0) this.deps.sheet.hide()
        this.push()
        if (live.marks.length > 0) this.deps.sheet.show(live.marks.map((m) => m.frame))
        return
      }
      case 'skipped': {
        const live = this.live
        if (!live || live.phase !== 'aiming' || live.shot) return
        live.skipped = out.app
        this.push()
        this.deps.sheet.show(live.marks.map((m) => m.frame))
        return
      }
      case 'done':
        return this.done(out)
      case 'cancelled':
      case 'refused': {
        const live = this.live
        const shown = this.asked && out.type === 'refused' && (out.why === 'accessibility' || out.why === 'screen-recording')
        this.asked = false
        // A draft on screen (ready, sending, failed) is not this line's: the aim it answers never began.
        if (live && live.phase !== 'aiming' && live.phase !== 'finishing') {
          if (!shown) return
        }
        this.deps.log(logLine(out.type, null, `why=${out.why}`))
        // After his Send the aim could not finish: his words stay, with the reason.
        if (live?.phase === 'finishing') return this.fail(out.why)
        live?.waiting?.({ ok: false, why: out.why })
        if (!shown) return this.end()
        this.aims += 1
        this.live = { phase: 'refused', shot: false, marks: [], why: out.why }
        this.push()
        this.deps.sheet.show([])
        return
      }
      default:
        return
    }
  }

  private done(done: AimDone): void {
    const live = this.live
    if (!live || (live.phase !== 'aiming' && live.phase !== 'finishing')) return this.deps.drafts.discard(done)
    if (live.shot) {
      this.live = null
      // The instant shot is today's appshot: the window whole, into a composer. A password app's is refused here too.
      if (doneRefusal(done)) return this.deps.drafts.discard(done)
      return this.deps.shot(done)
    }
    const kept = this.deps.drafts.keep(done, { id: this.deps.newId(), at: this.deps.now(), takenOn: this.deps.takenOn(), notes: live.pending?.notes, note: live.pending?.note })
    if (typeof kept === 'string') {
      this.deps.log(logLine('refused', null, `why=${kept}`))
      return this.fail(kept)
    }
    let capture = kept
    if (live.pending?.target) capture = this.deps.drafts.patch(capture.id, { target: live.pending.target }) ?? capture
    live.capture = capture
    live.marks = []
    // How long the engine took from the key to each point, by its own clock: numbers alone.
    const t = done.timings
    this.deps.log(logLine('draft', capture, [t.outlinedMs, t.elementMs, t.frozenMs].map((ms, i) => (ms === undefined ? '' : `${['outlined', 'element', 'frozen'][i]}=${Math.round(ms)}ms`)).filter(Boolean).join(' ')))
    // A picture of more than one window is shown on the sheet before it goes: he sees what lies between his marks.
    if (live.waiting && capture.picture?.of !== 'display') {
      const waiting = live.waiting
      delete live.waiting
      live.phase = 'sending'
      this.push()
      return waiting({ ok: true, capture })
    }
    live.waiting?.({ ok: false, why: 'look' })
    delete live.waiting
    // Finished in the engine (Return, a second double ⌘): the draft waits on the sheet for his Send.
    live.phase = 'ready'
    this.push()
    this.deps.sheet.show(done.marks.map((m) => m.frame))
  }

  /** His Send. While aiming it closes the aim and waits for the picture; on a draft it hands the draft over. */
  send(req: { notes: Record<number, string>; note?: string; target?: AimTarget }): Promise<SendAnswer> {
    const live = this.live
    if (!live) return Promise.resolve({ ok: false, why: 'gone' })
    if (live.phase === 'aiming') {
      if (!this.deps.write({ type: 'end', send: true })) return Promise.resolve({ ok: false, why: 'engine' })
      live.phase = 'finishing'
      live.pending = req
      this.deps.sheet.hide()
      this.push()
      return new Promise((resolve) => {
        let settled = false
        const settle = (answer: SendAnswer): void => {
          if (settled) return
          settled = true
          resolve(answer)
        }
        live.waiting = settle
        ;(this.deps.setTimeout ?? setTimeout)(() => {
          if (settled) return
          settle({ ok: false, why: 'picture' })
          if (this.live === live && live.phase === 'finishing') this.fail('picture')
        }, DONE_WAIT_MS)
      })
    }
    if ((live.phase === 'ready' || live.phase === 'failed') && live.capture) {
      const capture = this.deps.drafts.patch(live.capture.id, req) ?? live.capture
      live.capture = capture
      live.phase = 'sending'
      delete live.why
      this.deps.sheet.hide()
      this.push()
      return Promise.resolve({ ok: true, capture })
    }
    return Promise.resolve({ ok: false, why: 'busy' })
  }

  /** The thread's host took the message and holds the files: this computer's pictures go. */
  sent(id: string, place: { environmentId: string; sessionId: string; seq?: number }, target: AimTarget): void {
    const capture = this.deps.drafts.sent(id, { ...place, at: this.deps.now() })
    if (capture) {
      this.deps.remember(capture, target)
      this.deps.log(logLine('sent', capture))
    }
    if (this.live?.capture?.id === id) this.end()
  }

  /** The send did not go: the draft stays, and the sheet comes back with the reason, without the keyboard. */
  failed(id: string, why: string): void {
    const live = this.live
    this.deps.log(logLine('failed', live?.capture?.id === id ? live.capture : null, `why=${why.slice(0, 40).replace(/\s+/g, '-')}`))
    if (!live || live.capture?.id !== id) return
    live.phase = 'failed'
    live.why = why
    // the notes as the draft holds them, so the page shows his words again
    live.capture = this.deps.drafts.get(id) ?? live.capture
    this.push()
    this.deps.sheet.showInactive()
  }

  /** Esc or the close. An aim is cancelled in the engine; a draft he never sent is dropped; one whose send failed
   *  leaves the screen and stays on disk its seven days. */
  cancel(): void {
    const live = this.live
    if (!live) return
    if (live.phase === 'aiming' || live.phase === 'finishing') {
      if (!this.deps.write({ type: 'end', send: false })) this.end()
      return
    }
    if (live.phase === 'sending') return
    if (live.phase === 'ready' && live.capture) this.deps.drafts.drop(live.capture.id)
    this.end()
  }

  /** The engine's process ended: an aim under way is over; a draft on the sheet is untouched. */
  down(): void {
    this.asked = false
    const live = this.live
    if (!live || (live.phase !== 'aiming' && live.phase !== 'finishing')) return
    // marks he made, and words he wrote for them, stay on the sheet with the reason
    if (live.phase === 'finishing' || live.marks.length > 0) return this.fail('engine')
    this.end()
  }

  /**
   * An aim that ended without a draft after he marked or sent: the sheet comes back without the keyboard, his rows
   * and words as they were, the reason in red and Send held (there is no picture to send). With nothing marked it is
   * the one-line refused sheet. Either way Close or Escape ends it.
   */
  private fail(why: string): void {
    const live = this.live
    if (!live) return
    live.waiting?.({ ok: false, why })
    delete live.waiting
    live.why = why
    if (live.marks.length === 0 && !live.capture) {
      live.phase = 'refused'
      this.aims += 1
    } else {
      live.phase = 'failed'
    }
    this.push()
    this.deps.sheet.showInactive()
  }
}
