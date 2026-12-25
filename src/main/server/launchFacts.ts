import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { saveFile, saveFileNow } from './saveFile'

/**
 * What a launch answers from before the slow reads behind it come back: the
 * last accounts picture (accounts.ts) and the doctor's rows (binaries.ts
 * runDoctor), kept in `<userData>/launch-facts/`. On a Mac those reads ask the
 * Keychain, poll each provider's usage and run every agent CLI's --version,
 * about 2 s and 600 ms at launch. Nothing secret is kept: profile names,
 * emails, usage windows, paths and versions. The read behind a kept fact still
 * runs and its answer replaces it; a host never configured (tests, a script)
 * keeps nothing and waits as before.
 */
let dirOf: (() => string) | null = null

/** Where the facts live, read when first used (aliax.ts sets it from the app's userData). */
export function keepLaunchFactsIn(dir: (() => string) | null): void {
  dirOf = dir
}

const fileOf = (name: string): string | null => {
  try {
    return dirOf ? join(dirOf(), 'launch-facts', `${name}.json`) : null
  } catch {
    return null
  }
}

/** A kept fact as it was written, or null: none kept, unreadable, or another version's. */
export function readLaunchFact<T>(name: string, version: number): T | null {
  const file = fileOf(name)
  if (!file) return null
  try {
    const kept = JSON.parse(readFileSync(file, 'utf8')) as { version?: number; value?: T }
    return kept.version === version && kept.value !== undefined ? kept.value : null
  } catch {
    return null
  }
}

/** The facts waiting to be written, and when each was last written. */
const pending = new Map<string, { version: number; value: unknown; timer: NodeJS.Timeout }>()
const writtenAt = new Map<string, number>()

/** Keep a fact for the next launch, written off the loop a second later and at most once in `everyMs`. Never throws; the newest value wins. */
export function writeLaunchFact(name: string, version: number, value: unknown, everyMs = 1_000): void {
  if (!dirOf) return
  const waiting = pending.get(name)
  if (waiting) {
    Object.assign(waiting, { version, value })
    return
  }
  const last = writtenAt.get(name)
  const wait = last === undefined ? 1_000 : Math.max(1_000, last + everyMs - performance.now())
  const timer = setTimeout(() => void write(name, saveFile), wait)
  timer.unref?.()
  pending.set(name, { version, value, timer })
}

/** Write what is waiting now, on the loop (quit, tests). */
export function flushLaunchFacts(): void {
  for (const name of [...pending.keys()]) void write(name, saveFileNow)
}

/** Best effort: without the fact the next launch waits for the read, as before. */
async function write(name: string, save: (path: string, text: string) => void | Promise<void>): Promise<void> {
  const kept = pending.get(name)
  const file = fileOf(name)
  if (!kept) return
  clearTimeout(kept.timer)
  pending.delete(name)
  if (!file) return
  writtenAt.set(name, performance.now())
  try {
    await save(file, JSON.stringify({ version: kept.version, value: kept.value }))
  } catch {
    // The file keeps its last value.
  }
}

/** A read the launch needs soon, but not in its first second (the Keychain, ioreg). */
export const PAST_FIRST_SECOND_MS = 1_500

/** How long a launch is left alone before the reads behind its kept facts run. */
export const LAUNCH_SETTLE_MS = 8_000

/** Run `fn` once the launch has settled; the timer never holds the process open. */
export function afterLaunch(fn: () => void, ms = LAUNCH_SETTLE_MS): void {
  setTimeout(fn, ms).unref?.()
}
