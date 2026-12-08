/**
 * The computer proofs a publish leaves for the night (docs/release-gate.md
 * "The computer proofs at night"). The four screen rows drive windows on his
 * screen, so a publish never runs them. When the computer code changed since
 * the last published release, the publish's proofs write this record beside
 * rows-green.json (`<git-dir>/temp-code-gate/computer-due.json`, scripts/gate.ts),
 * and the Mac app runs the rows once, the next time Away is on for Code, the
 * Mac has been idle five minutes and the screen is unlocked
 * (src/main/server/nightProofs.ts). That run's gate settles the record: every
 * row green clears it, a red row marks it red for that release.
 *
 * Shared by the gate (a script) and the app, so it reads nothing from disk.
 */

import type { ProofRow } from './releasePhases'

export const COMPUTER_DUE_FILE = 'computer-due.json'

/** The gate rows that drive his screen (gate.ts's `screen` steps; gate.test.ts holds the two lists equal). */
export const SCREEN_ROWS = ['e2e-tc-computer', 'e2e-computer-bridge', 'e2e-computer-preview', 'computer-bench'] as const

/** Due and not run past this reads red at the next publish, not as a skip. */
export const DUE_STALE_MS = 3 * 86_400_000

/** Quiet at the Mac before a run may start: the rule for any proof that launches a window (memory: mac-proofs-idle-gate). */
export const NIGHT_IDLE_S = 300

export interface ComputerDue {
  /** The newest release that left the rows due, 1.0.N. */
  version: string
  /** The commit that release was cut from: the night run proves this commit and no other. */
  head: string
  /** The published release the first due one counted its change from, v1.0.M. */
  release: string
  /** The changed computer code, as the line names it: one path, or "<path> and 3 more". */
  what: string
  /** Epoch ms when the rows first fell due; a newer due release keeps it. */
  at: number
  /** The night run went red on `for`: not run again until a newer release falls due. */
  red?: { for: string; at: number; rows: string[]; log: string | null }
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0

/** The record as the file holds it; null for none, or anything unreadable. */
export function parseDue(text: string | null): ComputerDue | null {
  if (!text) return null
  try {
    const v = JSON.parse(text) as Partial<ComputerDue>
    if (!isText(v.version) || !isText(v.head) || !isText(v.release) || !isText(v.what) || typeof v.at !== 'number') return null
    const red = v.red
    const keepRed = red && isText(red.for) && typeof red.at === 'number' && Array.isArray(red.rows)
    return { version: v.version, head: v.head, release: v.release, what: v.what, at: v.at, ...(keepRed ? { red: { for: red.for, at: red.at, rows: red.rows.filter(isText), log: isText(red.log) ? red.log : null } } : {}) }
  } catch {
    return null
  }
}

/** A publish whose computer code changed: the rows fall due on its release. One already due keeps when it fell due and what it counted from. */
export function markDue(prev: ComputerDue | null, next: Omit<ComputerDue, 'red'>): ComputerDue {
  if (!prev) return next
  return { ...prev, version: next.version, head: next.head }
}

/** How a screen row came out of a run that asked for it. `left`: it did not run (the screen was locked, a lane stopped). */
export type RowVerdict = { name: string; verdict: 'passed' | 'red' | 'left'; log?: string | null }

/**
 * A run that asked for the screen rows settles the record: a red row marks it red for its release; every screen
 * row green (or untouched since its last pass) clears it; anything else leaves it as it was.
 */
export function settleDue(due: ComputerDue, rows: readonly RowVerdict[], now: number): ComputerDue | null {
  const red = rows.filter((r) => r.verdict === 'red')
  if (red.length) return { ...due, red: { for: due.version, at: now, rows: red.map((r) => r.name), log: red.find((r) => r.log)?.log ?? null } }
  const green = SCREEN_ROWS.every((name) => rows.some((r) => r.name === name && r.verdict === 'passed'))
  return green ? null : due
}

const WHEN = 'they run when Away is on for Code and the Mac is idle and unlocked'

/**
 * The publish's one line for a due record, read by src/shared/releasePhases.ts. Red when the night run went red on
 * this release, or when the rows have waited past DUE_STALE_MS; else a skip that says when they will run.
 */
export function dueLine(due: ComputerDue, now: number): string {
  if (due.red?.for === due.version) return `proof ✗ computer-proofs red on v${due.version}: ${due.red.rows.join(', ')}${due.red.log ? `, log ${due.red.log}` : ''}`
  const days = Math.floor((now - due.at) / 86_400_000)
  if (now - due.at > DUE_STALE_MS) return `proof ✗ computer-proofs due ${days} days and not run: ${due.what} changed since ${due.release}; ${WHEN}`
  return `proof – computer-proofs due: ${due.what} changed since ${due.release}; ${WHEN}`
}

/** What the Mac knows when it asks whether to run the rows now. */
export interface NightFacts {
  due: ComputerDue | null
  /** Away is on for Code on this Mac. */
  away: boolean
  screen: 'unlocked' | 'locked' | 'unknown'
  saver?: boolean
  power: 'awake' | 'asleep' | 'unknown'
  /** Whole seconds since his last input. */
  idleS: number
  /** Something else holds the checkout or the screen: a publish, a run already going. */
  busy: string | null
}

export type NightVerdict = { run: true } | { run: false; why: string }

/** Whether the night run starts now. The checkout's own checks (clean, on the due commit) come after, from git. */
export function nightVerdict(f: NightFacts): NightVerdict {
  if (!f.due) return { run: false, why: 'nothing is due' }
  if (f.due.red?.for === f.due.version) return { run: false, why: `they went red on v${f.due.version}; a newer release runs them again` }
  if (f.busy) return { run: false, why: f.busy }
  if (!f.away) return { run: false, why: 'Away is off for Code' }
  if (f.screen !== 'unlocked' || f.saver) return { run: false, why: 'the screen is locked' }
  if (f.power !== 'awake') return { run: false, why: 'the Mac is asleep' }
  if (f.idleS < NIGHT_IDLE_S) return { run: false, why: `the Mac has been idle ${f.idleS}s of ${NIGHT_IDLE_S}s` }
  return { run: true }
}

/** The night run's one line for him when a row went red; null when none did. */
export function nightNotice(version: string, rows: readonly ProofRow[]): string | null {
  const red = rows.filter((r) => r.outcome === 'failed' && (SCREEN_ROWS as readonly string[]).includes(r.row))
  if (!red.length) return null
  return `The computer proofs for v${version} went red: ${red.map((r) => r.row).join(', ')}. Log: ${red[0].log ?? 'the gate dir'}`
}
