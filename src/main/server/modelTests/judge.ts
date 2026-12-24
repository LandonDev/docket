import { closeSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs'
import { extname } from 'node:path'
import type { BlindFile, BlindPage, BlindResult, JudgeFileAnswer, JudgeListAnswer, JudgeTask, RevealedSeat } from '@shared/contract-modelTests'
import { CATALOG } from '@shared/catalog'
import { attemptFenced, judgmentComplete, judgmentProblem, lettersFor, scrub, scrubCode, type Judgment, type JudgmentInput, type Made, type TestAttempt, type TestRun } from '@shared/modelTests'
import { bytesUrl, classifyMedia, MEDIA_SNIFF_BYTES } from '../media'
import { readKept } from './capture'
import { drawPage, drawSvg, type Scrubbers } from './drawn'
import { keptPath, PIECE_BYTES } from './made'
import type { TestStore } from './store'

/**
 * Judging, blind by construction (docs/agents/model-tests.md "Judging"). The
 * host answers a task's results under letters, each a shuffle made once and
 * kept on the run, every text scrubbed of the names of makers and models, and
 * nothing else of an attempt: no model, provider, thread, attempt id, time or
 * tokens, until he presses Reveal on that task. Each save is a revision.
 */

/** Every name the catalog knows: model ids and labels, provider labels. */
export function catalogNames(): string[] {
  return Object.values(CATALOG).flatMap((p) => [p.label, ...p.models.flatMap((m) => [m.id, m.label])])
}

const escaped = (word: string): string => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/**
 * `text` with each of `words` put out as `mark`, longest first. `whole`: a name (a computer's, a model's), put out
 * in any case and only where it stands by itself, never inside a longer word or identifier (a computer named "box"
 * leaves "checkbox", "check_box" and "check-box" alone). Without it: an id, put out wherever it is.
 */
function putOut(text: string, words: readonly string[], mark: string, whole: boolean): string {
  const sorted = [...words].sort((a, b) => b.length - a.length)
  if (!sorted.length) return text
  const any = sorted.map(escaped).join('|')
  return text.replace(whole ? new RegExp(`(?<![A-Za-z0-9_-])(?:${any})(?![A-Za-z0-9_-])`, 'gi') : new RegExp(any, 'g'), mark)
}

/**
 * A task's letters, made once when its last attempt ended (the runner calls it at each end) and kept on the run, so
 * B stays B. Nothing when some attempt of the task has not ended, or the letters exist already.
 */
export function sealLetters(store: TestStore, runId: string, taskId: string, random: () => number = Math.random): void {
  const run = store.run(runId)
  if (!run || run.letters?.[taskId]) return
  const attempts = store.attempts(runId).filter((a) => a.taskId === taskId)
  if (!attempts.length || attempts.some((a) => a.state === 'waiting' || a.state === 'setup' || a.state === 'running' || a.state === 'capturing')) return
  store.putRun({ ...run, letters: { ...run.letters, [taskId]: lettersFor(attempts.filter(judgeable).map((a) => a.id), random) } })
}

/** The attempts a task's letters stand for: ended, with something captured. */
const judgeable = (a: TestAttempt): boolean => (a.state === 'done' || a.state === 'stopped' || a.state === 'failed') && !!a.result

/** Most of a file's words one read answers, as for a reply. */
const WORDS_MOST = 512 * 1024
/** Files of plain words, scrubbed as a reply is; any other is code, where `cursor` is not a name. */
const PLAIN: ReadonlySet<string> = new Set(['', '.txt', '.text', '.log', '.csv', '.tsv'])

function must(bytes: Buffer | null): Buffer {
  if (!bytes) throw new Error('it is gone')
  return bytes
}

export class Judge {
  constructor(
    private readonly store: TestStore,
    private readonly outOf: (runId: string, attemptId: string) => string,
    private readonly now: () => number = Date.now
  ) {}

  /** The task's letters, sealed by the runner once its attempts ended (`sealLetters`); null before. A read never makes them. */
  lettersOf(run: TestRun, taskId: string): Record<string, string> | null {
    return run.letters?.[taskId] ?? null
  }

  private runOf(runId: string): TestRun {
    const run = this.store.run(runId)
    if (!run) throw new Error(`no run ${runId}`)
    return run
  }

  list(runId: string): JudgeListAnswer {
    const run = this.runOf(runId)
    const tasks = run.taskIds.map((taskId) => {
      const task = this.store.task(taskId)
      const letters = this.lettersOf(this.runOf(runId), taskId)
      const latest = this.store.latestJudgment(runId, taskId)
      return {
        taskId,
        title: task?.title ?? 'Removed task',
        kind: task?.kind ?? '',
        letters: letters ? Object.keys(letters) : null,
        judged: !latest ? ('none' as const) : latest.complete ? ('done' as const) : ('part' as const),
        revealed: !!this.runOf(runId).revealed?.[taskId]
      }
    })
    return { runId, tasks, judged: tasks.filter((t) => t.judged === 'done').length, total: tasks.length }
  }

  /** What puts every name out of a run's words, and out of what runs in a page: models, attempts, threads, computers and their folders. */
  private scrubbers(runId: string): Scrubbers {
    // An attempt's own ids reach its words (its folder's path, its thread's mark in an env dump): put out too.
    const attempts = this.store.attempts(runId)
    const names = catalogNames()
    // A seat's own model id, whole and in any case: one another computer serves may be in no catalog of this host's.
    const models = [...new Set(attempts.map((a) => a.seat.model).filter((m) => m.length > 3))]
    const ids = attempts.flatMap((a) => [a.id, a.sessionId]).filter((x): x is string => !!x)
    // The computers that ran them are said only after Reveal: a name or an id in a result (a prompt, a path, an env
    // dump), in any case, would say which ran where.
    const computers = [...new Set(attempts.flatMap((a) => (a.computer?.name && a.computer.name.length > 2 ? [a.computer.name] : [])))]
    const computerIds = [...new Set(attempts.flatMap((a) => (a.computer?.id && a.computer.id.length > 5 ? [a.computer.id] : [])))]
    // A path says which computer ran an attempt (a Mac's home is not the box's): each attempt's folder and each
    // computer's home are put out before anything else, so every result reads from the same place.
    const folders = [...new Set(attempts.flatMap((a) => (a.folder && a.folder.length > 3 ? [a.folder] : [])))]
    const homes = [...new Set(attempts.flatMap((a) => (a.home && a.home.length > 3 ? [a.home] : [])))]
    const placed = (text: string): string => putOut(putOut(text, folders, '[folder]', false), homes, '~', false)
    const kept = (text: string): string => putOut(putOut(placed(text), ids, '[attempt]', false), computerIds, '[computer]', false)
    // A computer named by one plain word ("box") may be a class or a property in code: put out there only where it could be nothing else.
    const plain = computers.filter((name) => !/^[a-z]+$/i.test(name))
    return {
      words: (text) => putOut(putOut(putOut(putOut(scrub(placed(text), names), models, '[model]', true), ids, '[attempt]', false), computerIds, '[computer]', false), computers, '[computer]', true),
      code: (text, mark) => putOut(scrubCode(kept(text), [...names, ...models], mark), plain, '[computer]', true)
    }
  }

  /** A letter's attempt and where its result is kept. */
  private attemptAt(runId: string, taskId: string, letter: string): { made: Made | undefined; out: string; folder: string | null } {
    const id = this.lettersOf(this.runOf(runId), taskId)?.[letter]
    const a = id ? this.store.attempt(id) : null
    if (!a) throw new Error(`no result ${letter}`)
    return { made: a.result?.made, out: this.outOf(runId, a.id), folder: a.folder ?? null }
  }

  /** The pages drawn last, scrubbed and fenced: a window on another computer reads one in pieces, each a call. */
  private readonly drawn = new Map<string, Uint8Array>()
  private draw(key: string, make: () => string): Uint8Array {
    const bytes = this.drawn.get(key) ?? Buffer.from(make())
    this.drawn.delete(key)
    this.drawn.set(key, bytes)
    if (this.drawn.size > 8) this.drawn.delete(this.drawn.keys().next().value!)
    return bytes
  }

  /** What a letter's attempt made, as the pane lists it: names scrubbed, each page and picture at an address that says nothing of the attempt. */
  private madeOf(runId: string, taskId: string, letter: string, scrub: Scrubbers): Pick<BlindResult, 'pages' | 'files' | 'moreFiles' | 'filesLost'> {
    const { made, out, folder } = this.attemptAt(runId, taskId, letter)
    const key = (what: string): string => `trial:${out}:${what}`
    const read = (of: 'files' | 'pages', path: string): Buffer | null => {
      const at = keptPath(out, of, path)
      try {
        return at ? readFileSync(at) : null
      } catch {
        return null
      }
    }
    // Read when a window asks, never here: the address is all a list of results needs.
    const page = (what: string, make: () => string): string => bytesUrl(key(what), `${letter}.html`, 'text/html; charset=utf-8', async () => this.draw(key(what), make))
    const kept = new Set((made?.files ?? []).filter((f) => f.kept).map((f) => f.path))
    const beside = (path: string): Buffer | null => (kept.has(path) ? read('files', path) : null)
    const pages: BlindPage[] = (made?.pages ?? []).map((p) => ({
      title: scrub.words(p.title),
      url: page(`pages/${p.file}`, () => drawPage(must(read('pages', p.file)).toString('utf8'), { scrub })),
      from: p.draft ? 'draft' : 'shown',
      kit: !!p.kit
    }))
    const files: BlindFile[] = []
    for (const [i, f] of (made?.files ?? []).entries()) {
      if (f.kind === 'page' && f.kept) pages.push({ title: scrub.words(f.path), url: page(`files/${f.path}`, () => drawPage(must(beside(f.path)).toString('utf8'), { scrub, path: f.path, beside, folder })), from: 'file', kit: false })
      else files.push({ file: i, name: scrub.words(f.path), size: f.size, kind: f.kind, kept: f.kept, ...(f.kind === 'image' && f.kept ? { url: this.picture(key(`files/${f.path}`), letter, f.path, () => beside(f.path), scrub) } : {}) })
    }
    return { pages, files, moreFiles: made?.more ?? 0, filesLost: !!made?.lost }
  }

  private picture(key: string, letter: string, path: string, read: () => Buffer | null, scrub: Scrubbers): string {
    const ext = extname(path).toLowerCase()
    // By its name here; a picture under another's name is told from its bytes by the window's own decoder.
    const mime = classifyMedia(path, Buffer.alloc(MEDIA_SNIFF_BYTES))?.mime ?? 'image/png'
    return bytesUrl(key, `${letter}${/^\.[a-z0-9]{1,5}$/.test(ext) ? ext : ''}`, mime, async () => {
      const bytes = read()
      return bytes && mime === 'image/svg+xml' ? Buffer.from(drawSvg(bytes.toString('utf8'), scrub)) : bytes
    })
  }

  /** One of a letter's files: its words, scrubbed; or, for a file with none to read, its bytes from `from`. */
  file(runId: string, taskId: string, letter: string, index: number, from?: number): JudgeFileAnswer {
    const { made, out } = this.attemptAt(runId, taskId, letter)
    const file = made?.files[index]
    const path = file?.kept ? keptPath(out, 'files', file.path) : null
    if (!file || !path) throw new Error('that file was not kept')
    const words = file.kind === 'markdown' || file.kind === 'text'
    if (words === (from !== undefined) || (!words && file.kind !== 'other')) throw new Error(words ? 'that file is read as words' : 'that file has no words to read')
    const fd = openSync(path, 'r')
    try {
      const { size } = fstatSync(fd)
      const buffer = Buffer.alloc(Math.max(0, Math.min(words ? WORDS_MOST : PIECE_BYTES, size - (from ?? 0))))
      const read = buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, from ?? 0))
      if (!words) return { dataBase64: read.toString('base64'), size }
      const { words: said, code } = this.scrubbers(runId)
      const text = read.toString('utf8')
      return { text: file.kind === 'markdown' || PLAIN.has(extname(file.path).toLowerCase()) ? said(text) : code(text, '[model]'), cut: size > WORDS_MOST }
    } finally {
      closeSync(fd)
    }
  }

  get(runId: string, taskId: string): JudgeTask {
    const run = this.runOf(runId)
    if (!run.taskIds.includes(taskId)) throw new Error(`no task ${taskId} in this run`)
    const letters = this.lettersOf(run, taskId)
    if (!letters) throw new Error('not ready: some of this task\'s attempts are still running')
    const task = this.store.task(taskId)
    const scrubbers = this.scrubbers(runId)
    const unnamed = scrubbers.words
    const clean = (text: string | null): string | null => (text === null ? null : unnamed(text))
    const results: BlindResult[] = Object.entries(letters).map(([letter, attemptId]) => {
      let cut = false
      const a = this.store.attempt(attemptId)
      const out = this.outOf(runId, attemptId)
      const read = (name?: string): string | null => {
        const kept = readKept(out, name)
        if (kept?.cut) cut = true
        return kept?.text ?? null
      }
      const files = a?.result?.files ?? {}
      return {
        letter,
        reply: clean(read(files.reply)),
        diff: clean(read(files.diff)),
        file: clean(read(files.file)),
        check: a?.result?.check ? { exit: a.result.check.exit, tail: unnamed(a.result.check.tail) } : null,
        diffStat: a?.result?.diff ? { files: a.result.diff.files, additions: a.result.diff.additions, deletions: a.result.diff.deletions } : null,
        unfinished: a?.state !== 'done' || !a.result?.stoppedItself,
        cut,
        ...this.madeOf(runId, taskId, letter, scrubbers)
      }
    })
    const revealedAt = this.runOf(runId).revealed?.[taskId]
    return {
      runId,
      taskId,
      title: task?.title ?? 'Removed task',
      kind: task?.kind ?? '',
      brief: task?.brief ?? '',
      results,
      judgment: this.store.latestJudgment(runId, taskId),
      revisions: this.store.judgments(runId, taskId).length,
      revealed: revealedAt ? this.seatsOf(letters) : null
    }
  }

  private seatsOf(letters: Record<string, string>): Record<string, RevealedSeat> {
    return Object.fromEntries(
      Object.entries(letters).map(([letter, attemptId]) => {
        const a = this.store.attempt(attemptId)
        const seat: RevealedSeat = {
          attemptId,
          computer: a?.computer?.name ?? null,
          fenced: a ? attemptFenced(a) : true,
          provider: a?.seat.provider ?? '',
          model: a?.seat.model ?? '',
          reasoning: a?.seat.reasoning ?? '',
          workedMs: a?.result?.workedMs ?? 0,
          wallMs: a?.result?.wallMs ?? 0,
          tokens: a?.result?.tokens ?? null
        }
        return [letter, seat]
      })
    )
  }

  set(runId: string, taskId: string, input: JudgmentInput): Judgment {
    const run = this.runOf(runId)
    const letters = this.lettersOf(run, taskId)
    if (!letters) throw new Error('not ready: some of this task\'s attempts are still running')
    const keys = Object.keys(letters)
    const problem = judgmentProblem(input, keys)
    if (problem) throw new Error(problem)
    return this.store.addJudgment({
      ...input,
      runId,
      taskId,
      at: this.now(),
      blind: !this.runOf(runId).revealed?.[taskId],
      complete: judgmentComplete(input, keys)
    })
  }

  history(runId: string, taskId: string): Judgment[] {
    return this.store.judgments(runId, taskId)
  }

  /** His Reveal: one task, or every task whose attempts ended. Stamped once; a later judgement reads "not blind". */
  reveal(runId: string, taskId?: string): JudgeListAnswer {
    const run = this.runOf(runId)
    const at = this.now()
    const revealed = { ...run.revealed }
    for (const id of taskId ? [taskId] : run.taskIds) if (this.lettersOf(this.runOf(runId), id)) revealed[id] ??= at
    this.store.putRun({ ...this.runOf(runId), revealed })
    return this.list(runId)
  }

  /** Whether an attempt's own read (its model with its words) may be answered: only after Reveal on its task. */
  mayShow(attempt: TestAttempt): boolean {
    return !!this.store.run(attempt.runId)?.revealed?.[attempt.taskId]
  }
}
