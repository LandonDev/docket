import type { DocketUpdate } from '../shared/hostFacts'
import type { CodeUpdateStatus } from '../shared/codeUpdate'
import { compareVersions, type InstallFailure } from './updateInstall'

/**
 * The rules of a release the app is TOLD about (update.ts `selfUpdate`),
 * as against one its poll finds: the Publish button's script exiting
 * green in this very process, or the box saying `release-available` over
 * the peer link after its deploy. A told release is fetched at once and
 * offered as "Restart to update"; a polled one is offered and fetched only
 * when the person asks, as before. Pure, so the decisions are unit-tested
 * without Electron.
 */

/** The poll: every five minutes, so a release nobody told this app about is seen within that. */
export const CHECK_EVERY_MS = 5 * 60 * 1000
/** A told release the feed does not show yet (the CDN lagging the script's own check): look again this many times, this far apart. */
export const FEED_RETRIES = 3
export const FEED_RETRY_MS = 15_000
/** How long `selfUpdate` waits for the download before giving up on the wait (the download itself goes on). */
export const SELF_UPDATE_TIMEOUT_MS = 4 * 60 * 1000

export type FetchDecision =
  /** the told version is no newer than the one running: nothing to do */
  | 'current'
  /** that version (or a newer one) is already downloaded, or a download is in flight */
  | 'already'
  /** check the feed now and download what it offers */
  | 'fetch'

export interface FetchState {
  phase: 'idle' | 'checking' | 'downloading' | 'ready' | 'error'
  latest: string | null
}

/** Whether a told `version` is worth fetching on an app running `current` in `state`. */
export function decideFetch(version: string, current: string, state: FetchState): FetchDecision {
  if (!/^\d+\.\d+\.\d+$/.test(version) || compareVersions(version, current) <= 0) return 'current'
  if (state.phase === 'downloading') return 'already'
  if (state.phase === 'ready' && state.latest && compareVersions(state.latest, version) >= 0) return 'already'
  return 'fetch'
}

export type SelfUpdateOutcome =
  /** downloaded and waiting for the restart click */
  | 'ready'
  /** the told version is the one running, or older */
  | 'current'
  /** a dev instance, or the feed never showed the version */
  | 'unavailable'
  /** the download failed; the error is in the update status */
  | 'error'
  /** the download is still going after the wait; it finishes on its own */
  | 'timeout'

/** The line the publish log carries for the outcome: `phase ✓ update 31s`, `phase – update skipped (current)`, `phase ✗ update 4m00s timeout`. */
export function updatePhaseLine(outcome: SelfUpdateOutcome, ms: number, format: (ms: number) => string): string {
  if (outcome === 'ready') return `phase ✓ update ${format(ms)}`
  if (outcome === 'current' || outcome === 'unavailable') return `phase – update skipped (${outcome})`
  return `phase ✗ update ${format(ms)} ${outcome}`
}

// ── Update without a click (plan one's D2, docs/agents/releases.md "Update when idle") ──────────────────────────────
// The rules are pure and know no platform: the Mac's Squirrel and the PC's installer (G4) carry them out alike.

/** Nothing has run for this long before a waiting update installs by itself. */
export const IDLE_INSTALL_MS = 120_000

/** The setting in the host's store: '1', '0', or never set (the default for how the computer joined). */
export const UPDATE_IDLE_KEY = 'updates.idle'

/** On for one of his own computers joined by setup link, off everywhere else (the giver too) until he turns it on. */
export function updatesWhenIdle(stored: string | null, kind: 'own' | 'given' | 'managed' | null): boolean {
  return stored === null ? kind === 'own' : stored === '1'
}

/** What the computer is doing, read on the host's 15 s tick. */
export interface IdleFacts {
  /** What waits for a restart: a downloaded release, staged code, or nothing. */
  waiting: 'release' | 'code' | null
  /** Threads running or waiting for a slot here. */
  threads: number
  /** Mac-bridge calls here: asking, held or running. */
  bridge: number
  /** Computer-use sessions live here. */
  computer: number
  /** A publish runs here: its Windows files and its proofs come after the release this very app then downloads. */
  publishing: boolean
  /** He is at this computer (the 120 s idle rule, screen awake and unlocked). */
  here: boolean
  /** A Docket window is in front. */
  front: boolean
}

/** Why an update waits, or `install`. `nothing`: no update waits; `busy`: something runs; `front`: he is at it with Docket in front. */
export type IdleVerdict = 'install' | 'nothing' | 'busy' | 'front'

/** Whether an update may install now, this tick alone (the quiet clock is `IdleClock`'s). */
export function idleVerdict(f: IdleFacts): IdleVerdict {
  if (!f.waiting) return 'nothing'
  if (f.threads > 0 || f.bridge > 0 || f.computer > 0 || f.publishing) return 'busy'
  if (f.here && f.front) return 'front'
  return 'install'
}

/**
 * The quiet clock: `install` once every tick for `IDLE_INSTALL_MS` said it could, so an update waits two minutes past
 * the last thing that ran (or the last time he had Docket in front). `armed`: the setting is on, or another of his
 * computers asked for this computer's next idle moment (`host.update {when: 'idle'}`).
 */
export class IdleClock {
  private quietSince: number | null = null

  /** `quiet`: nothing runs, the two minutes are not up; `off`: it could install, but nothing armed it. */
  observe(f: IdleFacts, armed: boolean, now: number): IdleVerdict | 'quiet' | 'off' {
    const verdict = idleVerdict(f)
    if (verdict !== 'install') {
      this.quietSince = null
      return verdict
    }
    if (!armed) {
      this.quietSince = null
      return 'off'
    }
    this.quietSince ??= now
    return now - this.quietSince >= IDLE_INSTALL_MS ? 'install' : 'quiet'
  }
}

/** What the updater holds, as `host.update` reads it. */
export interface UpdaterHolds {
  /** A downloaded release or staged code waits for the restart. */
  waiting: 'release' | 'code' | null
  /** A download runs. */
  downloading: boolean
  /** The build can be updated at all: the installed app, not a dev build or a headless host. */
  canApply: boolean
}

/**
 * `host.update {when}` on another of his computers' word, as against a want (K3), which answers the same way:
 * - `install`: restart into what waits now (`now`), its threads pausing and resuming as at any restart;
 * - `fetch`: fetch the feed's newest first, then install as `when` says;
 * - `idle`: something waits; it installs at the next idle moment;
 * - `unavailable`: this build cannot update (a dev build, a headless host).
 */
export type HostUpdatePlan = 'install' | 'fetch' | 'idle' | 'unavailable'

export function planHostUpdate(when: 'now' | 'idle', holds: UpdaterHolds): HostUpdatePlan {
  if (!holds.canApply) return 'unavailable'
  if (!holds.waiting) return 'fetch'
  return when === 'now' ? 'install' : 'idle'
}

/** The updater's status as `docketUpdateOf` reads it (update.ts `UpdateStatus`). */
export interface UpdaterStatus {
  latest: string | null
  phase: 'idle' | 'checking' | 'downloading' | 'ready' | 'error'
  error?: string
  installFailure?: InstallFailure
  code?: CodeUpdateStatus
  /** The restart into what waited has begun. */
  installing?: boolean
}

/** What waits for the restart: a downloaded release first (boot.ts still runs staged code over it when newer). */
export function waitingOf(s: Pick<UpdaterStatus, 'phase' | 'code'>): 'release' | 'code' | null {
  if (s.phase === 'ready') return 'release'
  return s.code?.offer?.phase === 'ready' ? 'code' : null
}

/** The `update` of a computer's `docket` fact: what another of his computers reads of its updater. */
export function docketUpdateOf(s: UpdaterStatus): DocketUpdate | undefined {
  const waiting = waitingOf(s)
  const release = s.latest ?? undefined
  const offer = s.code?.offer
  const of = waiting === 'code' && offer ? { version: `release ${offer.release}`, quick: true } : release ? { version: release } : {}
  if (s.installing && waiting) return { phase: 'installing', ...of }
  if (s.installFailure) return { phase: 'failed', version: s.installFailure.version, why: s.installFailure.reason }
  if (s.phase === 'error' && s.latest) return { phase: 'failed', version: s.latest, ...(s.error ? { why: s.error } : {}) }
  if (waiting) return { phase: 'waiting', ...of }
  if (s.phase === 'downloading') return { phase: 'downloading', ...of }
  if (offer?.phase === 'downloading') return { phase: 'downloading', version: `release ${offer.release}`, quick: true }
  return undefined
}
