import { chmodSync, copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { CaptureSchema, DRAFT_KEEP_MS, captureName, captureOf, doneRefusal, factsFile, windowTextFile, type AimDone, type AimTarget, type Capture } from '@shared/aim'

/**
 * Capture's drafts (docs/agents/capture.md "Stored"): one folder per capture
 * under `<userData>/captures/`, holding the marked picture, its crops, the
 * facts file and `draft.json`. Nothing of a capture is kept anywhere else on
 * this computer: no database row, no setting, no sync kind, no log line
 * beyond an id and a count (`logLine`). Folders are 0700 and files 0600.
 *
 * The engine writes its pictures into `incoming/`; a finished aim's files
 * are moved from there into the draft's folder, and a picture path that is
 * not a plain file inside `incoming/` is refused, so a line can never name
 * another file of this computer as the picture to send. The pictures are
 * deleted once the thread's host says it holds them (`sent`); the record
 * stays, without them, for the list of what he asked for. A draft is swept
 * seven days after it was taken.
 */

/** The largest picture a draft takes; the engine's are well under 2 MB. */
export const PICTURE_MAX_BYTES = 20 * 1024 * 1024

export type KeepRefusal = 'refused-app' | 'picture'

export class DraftStore {
  readonly incoming: string

  constructor(readonly root: string) {
    this.incoming = join(root, 'incoming')
    this.dir(root)
    this.dir(this.incoming)
  }

  private dir(path: string): void {
    mkdirSync(path, { recursive: true, mode: 0o700 })
    chmodSync(path, 0o700)
  }

  private folder(id: string): string {
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(id) || id === 'incoming') throw new Error('not a capture id')
    return join(this.root, id)
  }

  /** The engine's file, if it is a plain file of `incoming/` and no larger than a picture is. */
  private engineFile(path: string): string | null {
    try {
      const info = lstatSync(path)
      if (!info.isFile() || info.size > PICTURE_MAX_BYTES) return null
      const real = realpathSync(path)
      return real.startsWith(realpathSync(this.incoming) + sep) ? real : null
    } catch {
      return null
    }
  }

  private move(from: string, to: string): void {
    try {
      renameSync(from, to)
    } catch {
      copyFileSync(from, to)
      rmSync(from, { force: true })
    }
    chmodSync(to, 0o600)
  }

  private write(path: string, text: string): void {
    writeFileSync(path, text, { mode: 0o600 })
  }

  /**
   * A finished aim becomes a draft: its files moved in, the facts written. Refused, with its files deleted, when it
   * names a never-captured app or a picture that is not the engine's own.
   */
  keep(done: AimDone, opts: { id: string; at: number; takenOn: string; notes?: Readonly<Record<number, string>>; note?: string }): Capture | KeepRefusal {
    // a Mac that never quits keeps no draft past its days: each keep sweeps the old ones (not `incoming/`, which holds this one)
    this.sweep(opts.at, false)
    const drop = (): void => {
      for (const path of [done.picture.path, ...done.crops.map((c) => c.path)]) {
        const real = this.engineFile(path)
        if (real) rmSync(real, { force: true })
      }
    }
    const refusal = doneRefusal(done)
    if (refusal) {
      drop()
      return refusal
    }
    const picture = this.engineFile(done.picture.path)
    if (!picture) {
      drop()
      return 'picture'
    }
    const folder = this.folder(opts.id)
    this.dir(folder)
    const record = captureOf(done, opts)
    const picturePath = join(folder, 'picture.jpg')
    this.move(picture, picturePath)
    const crops: Capture['crops'] = []
    for (const crop of record.crops) {
      const real = this.engineFile(crop.path)
      if (!real) continue
      const to = join(folder, `crop-${crop.n}.jpg`)
      this.move(real, to)
      crops.push({ ...crop, path: to })
    }
    // A crop of a mark the record did not keep never leaves `incoming/`.
    for (const crop of done.crops) {
      const real = this.engineFile(crop.path)
      if (real) rmSync(real, { force: true })
    }
    let capture: Capture = { ...record, picture: { ...done.picture, path: picturePath }, crops }
    const whole = done.marks.length === 0 ? done.window : undefined
    if (capture.marks.length > 0) {
      const textPath = join(folder, 'capture.md')
      capture = { ...capture, textPath }
      this.write(textPath, factsFile(capture))
    } else if (whole && !whole.thin && whole.text) {
      const textPath = join(folder, 'window.md')
      capture = { ...capture, textPath }
      this.write(textPath, windowTextFile(captureName(capture), whole.text))
    }
    this.save(capture)
    return capture
  }

  /** A finished aim nobody keeps (an instant shot's leftovers, a line with no aim): its files go. */
  discard(done: AimDone): void {
    for (const path of [done.picture.path, ...done.crops.map((c) => c.path)]) {
      const real = this.engineFile(path)
      if (real) rmSync(real, { force: true })
    }
  }

  /** An instant shot's picture, moved out to where an appshot lives; its crops go. False when it is not the engine's own file. */
  moveOut(done: AimDone, to: string): boolean {
    const picture = this.engineFile(done.picture.path)
    if (picture) this.move(picture, to)
    this.discard(done)
    return picture !== null
  }

  private save(capture: Capture): void {
    this.write(join(this.folder(capture.id), 'draft.json'), JSON.stringify(capture))
  }

  get(id: string): Capture | null {
    try {
      const parsed = CaptureSchema.safeParse(JSON.parse(readFileSync(join(this.folder(id), 'draft.json'), 'utf8')))
      return parsed.success ? parsed.data : null
    } catch {
      return null
    }
  }

  /** Every draft, newest first: what the list of what he asked for reads (`aim.drafts`). */
  list(): Capture[] {
    const out: Capture[] = []
    for (const name of this.names()) {
      const capture = this.get(name)
      if (capture) out.push(capture)
    }
    return out.sort((a, b) => b.at - a.at)
  }

  private names(): string[] {
    try {
      return readdirSync(this.root).filter((n) => n !== 'incoming')
    } catch {
      return []
    }
  }

  /** His words and his pick, before the send: the facts file follows the notes. */
  patch(id: string, change: { notes?: Readonly<Record<number, string>>; note?: string; target?: AimTarget }): Capture | null {
    const before = this.get(id)
    if (!before || before.sent) return before
    const capture: Capture = {
      ...before,
      marks: before.marks.map((m) => (change.notes && change.notes[m.n] !== undefined ? { ...m, note: change.notes[m.n]! } : m)),
      ...(change.note !== undefined ? { note: change.note } : {}),
      ...(change.target ? { target: change.target } : {})
    }
    if (capture.marks.length > 0 && capture.textPath) this.write(capture.textPath, factsFile(capture))
    this.save(capture)
    return capture
  }

  /** The thread's host holds the files: this computer's copies go, the record stays with where it went. */
  sent(id: string, place: { environmentId: string; sessionId: string; seq?: number; at: number }): Capture | null {
    const before = this.get(id)
    if (!before) return null
    const folder = this.folder(id)
    for (const name of safeList(folder)) if (name !== 'draft.json') rmSync(join(folder, name), { force: true, recursive: true })
    const { picture: _picture, textPath: _text, ...rest } = before
    const capture: Capture = { ...rest, crops: [], sent: place }
    this.save(capture)
    return capture
  }

  drop(id: string): void {
    rmSync(this.folder(id), { recursive: true, force: true })
  }

  /** A draft's own file by its real path, or null for anything outside the drafts: what the sheet may show. */
  own(path: string): string | null {
    try {
      const real = realpathSync(path)
      return real.startsWith(realpathSync(this.root) + sep) && lstatSync(real).isFile() ? real : null
    } catch {
      return null
    }
  }

  /**
   * At launch and at each keep: a draft older than seven days goes, sent or not; a folder with no readable record
   * goes by its own age. At launch `incoming/` is emptied too, of what a dead aim left. Answers how many folders went.
   */
  sweep(now: number, incoming = true): number {
    let gone = 0
    for (const name of this.names()) {
      const path = join(this.root, name)
      let at: number
      try {
        at = this.get(name)?.at ?? statSync(path).mtimeMs
      } catch {
        continue
      }
      if (now - at < DRAFT_KEEP_MS) continue
      rmSync(path, { recursive: true, force: true })
      gone += 1
    }
    if (incoming) for (const name of safeList(this.incoming)) rmSync(join(this.incoming, name), { recursive: true, force: true })
    return gone
  }
}

function safeList(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}
