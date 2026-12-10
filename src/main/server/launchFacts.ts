import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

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

const pending = new Map<string, { version: number; value: unknown }>()
let flushTimer: NodeJS.Timeout | null = null

/** Keep a fact for the next launch. Writes are gathered for a second and never throw; the newest value wins. */
export function writeLaunchFact(name: string, version: number, value: unknown): void {
  if (!dirOf) return
  pending.set(name, { version, value })
  if (flushTimer) return
  flushTimer = setTimeout(flushLaunchFacts, 1_000)
  flushTimer.unref?.()
}

/** Write what is waiting now (a write is a small file, renamed into place so a reader never sees half). */
export function flushLaunchFacts(): void {
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = null
  for (const [name, kept] of pending) {
    const file = fileOf(name)
    if (!file) continue
    try {
      mkdirSync(join(file, '..'), { recursive: true })
      writeFileSync(`${file}.tmp`, JSON.stringify(kept))
      renameSync(`${file}.tmp`, file)
    } catch {
      // Best effort: the next launch waits for the read, as before.
    }
  }
  pending.clear()
}

/** A read the launch needs soon, but not in its first second (the Keychain, ioreg). */
export const PAST_FIRST_SECOND_MS = 1_500

/** How long a launch is left alone before the reads behind its kept facts run. */
export const LAUNCH_SETTLE_MS = 8_000

/** Run `fn` once the launch has settled; the timer never holds the process open. */
export function afterLaunch(fn: () => void, ms = LAUNCH_SETTLE_MS): void {
  setTimeout(fn, ms).unref?.()
}
