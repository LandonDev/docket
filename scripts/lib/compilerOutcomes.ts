/**
 * What the React Compiler said of each renderer file, kept between runs of
 * scripts/react-compiler-tally.ts (docs/agents/releases.md). The compiler
 * reads one file at a time, so its answer holds while the file's text and
 * path, the compiler, Babel and the tally itself are the same: all of them
 * are in an entry's key.
 *
 * The store only saves work. One that is missing, broken or cannot be
 * written gives no answers, and the tally compiles every file.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

/** A function's name and line, then why the compiler left it alone. */
export type Compiled = [name: string, line: number]
export type Skipped = [name: string, line: number, reason: string]
export type Refused = [name: string, line: number, category: string, reason: string]

export interface Outcome {
  ok: Compiled[]
  skipped: Skipped[]
  failed: Refused[]
  /** Kinds of event the tally only counts. */
  other: string[]
}

/** Entries kept, the last used first: about four times the renderer's files, under 2 MB. */
export const OUTCOMES_KEPT = 10_000

const DAY = 86_400_000

/** The repo's one store, shared by every worktree and the landing's checkout. */
export const outcomesPathOf = (commonDir: string): string => join(commonDir, 'temp-code-compiler-outcomes.json')

const sha = (...parts: string[]): string => {
  const hash = createHash('sha256')
  // Each part's length first, so no two lists of parts read the same.
  for (const part of parts) hash.update(`${part.length}:`).update(part)
  return hash.digest('hex')
}

/**
 * What every answer rests on besides the file: the installed compiler and
 * Babel, and the tally's own text, which holds the options and what it keeps
 * of an event. Null when a package cannot be read: then nothing is kept.
 */
export function compilerStamp(tally: string): string | null {
  try {
    const here = createRequire(tally)
    const core = createRequire(here.resolve('@babel/core/package.json'))
    const version = (from: NodeJS.Require, name: string): string => {
      const read = (JSON.parse(readFileSync(from.resolve(`${name}/package.json`), 'utf8')) as { version?: unknown }).version
      if (typeof read !== 'string') throw new Error(`${name} has no version`)
      return `${name}@${read}`
    }
    return sha(
      version(here, 'babel-plugin-react-compiler'),
      version(here, '@babel/core'),
      ...['@babel/parser', '@babel/traverse', '@babel/types'].map((name) => version(core, name)),
      readFileSync(tally, 'utf8')
    )
  } catch {
    return null
  }
}

const rowsOf = (rows: unknown, texts: number): boolean =>
  Array.isArray(rows) &&
  rows.every(
    (row) => Array.isArray(row) && row.length === 2 + texts && typeof row[0] === 'string' && typeof row[1] === 'number' && row.slice(2).every((text) => typeof text === 'string')
  )

function isOutcome(value: unknown): value is Outcome {
  if (!value || typeof value !== 'object') return false
  const o = value as Record<string, unknown>
  return rowsOf(o.ok, 0) && rowsOf(o.skipped, 1) && rowsOf(o.failed, 2) && Array.isArray(o.other) && o.other.every((kind) => typeof kind === 'string')
}

/** Each entry: the day it was last used, and the answer. */
type Entries = Record<string, [day: number, outcome: Outcome]>

function readEntries(path: string): Entries {
  const entries: Entries = Object.create(null) as Entries
  try {
    const read = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    for (const [key, entry] of Object.entries(read)) {
      if (Array.isArray(entry) && typeof entry[0] === 'number' && isOutcome(entry[1])) entries[key] = [entry[0], entry[1]]
    }
  } catch {
    /* none yet, or not ours to read: every file is compiled */
  }
  return entries
}

export interface Outcomes {
  get(file: string, text: string): Outcome | null
  put(file: string, text: string, outcome: Outcome): void
  /** Writes what this run learned. Never throws. */
  save(): void
}

/** Opens the store. No path or no stamp: one that holds nothing and keeps nothing. */
export function openOutcomes(path: string | null, stamp: string | null, opts: { now?: number; kept?: number } = {}): Outcomes {
  if (!path || !stamp) return { get: () => null, put: () => {}, save: () => {} }
  const today = Math.floor((opts.now ?? Date.now()) / DAY)
  const had = readEntries(path)
  const news: Entries = Object.create(null) as Entries
  const keyOf = (file: string, text: string): string => sha(stamp, file, text)
  return {
    get(file, text) {
      const key = keyOf(file, text)
      const entry = had[key]
      if (!entry) return null
      if (entry[0] !== today) news[key] = [today, entry[1]]
      return entry[1]
    },
    put(file, text, outcome) {
      news[keyOf(file, text)] = [today, outcome]
    },
    save() {
      if (!Object.keys(news).length) return
      const tmp = `${path}.${process.pid}.tmp`
      try {
        // Read again: another checkout may have written since. Two at the same moment lose one's news, which that
        // checkout's next run compiles again.
        const entries = Object.entries({ ...readEntries(path), ...news })
        entries.sort((a, b) => b[1][0] - a[1][0])
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(tmp, JSON.stringify(Object.fromEntries(entries.slice(0, opts.kept ?? OUTCOMES_KEPT))))
        renameSync(tmp, path)
      } catch {
        try {
          rmSync(tmp, { force: true })
        } catch {
          /* nothing to clear, or no right to */
        }
      }
    }
  }
}
