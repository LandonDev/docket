/**
 * The release's phase lines, as scripts/release-publish.sh prints them and
 * the app reads them (hostJobs.ts Publisher, batch.ts's publish step, the
 * board's foot). One fixed prefix, one line per event:
 *
 *   phase › gate                   the phase started
 *   phase ✓ gate 71s               it passed, in that long
 *   phase ✗ build 12s              it failed
 *   phase – gate skipped           it was skipped (GATE_SKIP=1)
 *   phase – windows left to the box: no cargo-xwin on this Mac
 *                                  skipped here, and still owed: the box builds the Windows files
 *   phase – windows left to the box, since 12:01:05 UTC, last heard from 20s ago
 *                                  the box owns them already (scripts/lib/releaseClaim.ts)
 *   phase ✓ total 4m12s 1.0.283    the release is live: the feed serves it
 *
 * The script's phases are install, gate, build, sign (one electron-builder call:
 * pack, codesign and zip), pack, upload and feed;
 * the app that ran it adds `update` (its own download of what it just
 * published, update.ts), started at the total line. By default the gate
 * runs after the total line as `proofs` (`phase – gate after the release`
 * before it); each red or retried row is a proof line, and a red row never
 * fails the run:
 *
 *   proof ✗ ios failed twice, log <path>   red: the row and its log
 *   proof ✓ hub passed on the second try
 *   proof – no row's paths changed since v1.0.282 A box deploy's lines (box-update.sh) name their
 * stage with an upper-case word and a colon: SOURCE, MODULES, BUILD, TRIAL,
 * SNAPSHOT, COMMIT, PRUNE; `deployStageOf` maps them onto the same shape.
 */

export const PUBLISH_PHASES = ['install', 'gate', 'build', 'sign', 'pack', 'upload', 'feed', 'update', 'proofs'] as const
export type PublishPhase = (typeof PUBLISH_PHASES)[number]

/** The script's own phases: what a run without the app's update counts. */
export const SCRIPT_PHASES: readonly PublishPhase[] = PUBLISH_PHASES.filter((p) => p !== 'update')

export const DEPLOY_STAGES = ['source', 'modules', 'build', 'trial', 'snapshot', 'commit', 'prune'] as const
export type DeployStage = (typeof DEPLOY_STAGES)[number]

export type PhaseLine =
  | { kind: 'start'; phase: string }
  | { kind: 'end'; phase: string; ok: boolean; ms: number }
  | { kind: 'skipped'; phase: string; handed?: true }
  | { kind: 'total'; ms: number; version: string | null }

const PHASE_LINE = /^phase ([›✓✗–]) (\S+)(?: (.+))?$/
const PROOF_LINE = /^proof ([✓✗–]) (\S+)(?: (.+))?$/

/** One row of the proofs after a release, as its proof line names it. */
export interface ProofRow {
  row: string
  outcome: 'passed' | 'failed' | 'skipped'
  note: string
  /** A red row's log, on the host that ran it. */
  log: string | null
}

/** A `proof` line; null for anything else, and for the line that says no row ran. */
export function parseProofLine(line: string): ProofRow | null {
  const m = PROOF_LINE.exec(line.trim())
  if (!m) return null
  const [, mark, row, rest = ''] = m
  if (mark === '–' && row === 'no' && rest.startsWith("row's paths")) return null
  const outcome = mark === '✓' ? 'passed' : mark === '✗' ? 'failed' : 'skipped'
  const log = outcome === 'failed' ? (/, log (\S+)$/.exec(rest)?.[1] ?? null) : null
  return { row, outcome, note: log ? rest.slice(0, rest.lastIndexOf(', log ')) : rest, log }
}

/** The publish asks the host that started it to build the zip from its changed blocks (scripts/release-relay.ts):
 *  "relay › 1.0.568 from 1.0.567"; null for any other line. */
export function readRelayAsk(line: string): { version: string; from: string } | null {
  const m = /^relay › (1\.0\.\d+) from (1\.0\.\d+)$/.exec(line.trim())
  return m ? { version: m[1], from: m[2] } : null
}

/** The notice for red proofs: each red row and its log; null when none is red. */
export function redProofsNotice(version: string | null, rows: readonly ProofRow[]): string | null {
  const red = rows.filter((r) => r.outcome === 'failed')
  if (!red.length) return null
  const what = red.map((r) => `${r.row} (${r.note}${r.log ? `, log ${r.log}` : ''})`).join('; ')
  return `The proofs after ${version ? `v${version}` : 'the release'} are red: ${what}. The release stays live.`
}

/** "71s", "4m12s", "4m 12s", "1.2s", "2h3m" → ms; null for anything else. */
export function parseDuration(text: string): number | null {
  const t = text.trim()
  if (!t) return null
  const re = /(\d+(?:\.\d+)?)\s*(h|m|s)/g
  let ms = 0
  let seen = 0
  let m: RegExpExecArray | null
  let last = 0
  while ((m = re.exec(t))) {
    if (t.slice(last, m.index).trim()) return null
    last = re.lastIndex
    const n = Number(m[1])
    ms += n * (m[2] === 'h' ? 3_600_000 : m[2] === 'm' ? 60_000 : 1_000)
    seen++
  }
  if (!seen || t.slice(last).trim()) return null
  return Math.round(ms)
}

/** ms → "71s", "4m12s", "1h02m": the script's own spelling, no spaces. */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`
}

/** One line of a publish log; null when it is not a phase line. */
export function parsePhaseLine(line: string): PhaseLine | null {
  const m = PHASE_LINE.exec(line.trim())
  if (!m) return null
  const [, mark, name, rest = ''] = m
  if (mark === '›') return { kind: 'start', phase: name }
  // "phase – windows left to the box: …": not run here, and owed by another host (release-publish.sh `windows_pass`).
  if (mark === '–') return { kind: 'skipped', phase: name, ...(rest.startsWith('left to ') ? { handed: true as const } : {}) }
  const [dur, ...tail] = rest.split(/\s+/).filter(Boolean)
  const ms = dur ? parseDuration(dur) : null
  if (name === 'total') {
    const version = tail.find((t) => /^v?\d+\.\d+\.\d+$/.test(t))?.replace(/^v/, '') ?? null
    return { kind: 'total', ms: ms ?? 0, version }
  }
  return { kind: 'end', phase: name, ok: mark === '✓', ms: ms ?? 0 }
}

export interface PhaseProgress {
  done: number
  total: number
  label?: string
}

/**
 * The run so far, from its lines: which phases ended and how long each
 * took, which one runs, the version and total the last line names.
 * `expected` is the phase list the progress counts against; a phase the
 * list does not name is kept in `times` but not counted.
 */
export class PhaseTracker {
  readonly times = new Map<string, number>()
  readonly failed = new Set<string>()
  readonly skipped = new Set<string>()
  /** Skipped here and left to another host to do ("phase – windows left to the box: …"): still owed. The words it was
   *  left with ("left to the box: …") by phase. */
  readonly handed = new Map<string, string>()
  running: string | null = null
  version: string | null = null
  totalMs: number | null = null
  /** The release is live: the total line came (the proofs may still run). */
  live = false
  /** Each row the proofs reported: red, retried or left out for its screen or host. */
  readonly proofs: ProofRow[] = []
  private readonly expected: readonly string[]

  constructor(expected: readonly string[] = PUBLISH_PHASES) {
    this.expected = expected
  }

  /** Feed one line; the parsed event when it was a phase line. */
  feed(line: string): PhaseLine | null {
    const event = parsePhaseLine(line)
    if (!event) {
      const proof = parseProofLine(line)
      if (proof) this.proofs.push(proof)
      return null
    }
    switch (event.kind) {
      case 'start':
        this.running = event.phase
        break
      case 'end':
        this.times.set(event.phase, event.ms)
        if (!event.ok) this.failed.add(event.phase)
        if (this.running === event.phase) this.running = null
        break
      case 'skipped':
        this.skipped.add(event.phase)
        if (event.handed) this.handed.set(event.phase, line.trim().slice(`phase – ${event.phase} `.length))
        if (this.running === event.phase) this.running = null
        break
      case 'total':
        this.totalMs = event.ms
        this.version = event.version
        this.live = true
        this.running = null
        break
    }
    return event
  }

  /** Phases of the expected list that ended (passed, failed or skipped). */
  get done(): number {
    return this.expected.filter((p) => this.times.has(p) || this.skipped.has(p)).length
  }

  /** `done of total` with the running phase as the label; after the end, no label. */
  progress(): PhaseProgress {
    const p: PhaseProgress = { done: this.done, total: this.expected.length }
    if (this.running) p.label = this.running
    return p
  }

  /** "gate 71s · build 84s · sign 40s", in the expected order then the rest. */
  summary(): string {
    const order = [...this.expected, ...[...this.times.keys()].filter((k) => !this.expected.includes(k))]
    return order
      .filter((p) => this.times.has(p))
      .map((p) => `${p} ${formatDuration(this.times.get(p)!)}${this.failed.has(p) ? ' failed' : ''}`)
      .join(' · ')
  }
}

/** The stage a box-update line names ("SOURCE: release asset …" → source, "TRIAL PASS: …" → trial), else null. */
export function deployStageOf(line: string): DeployStage | null {
  const m = /^([A-Z]+)(?: PASS)?:/.exec(line.trim())
  if (!m) return null
  const word = m[1].toLowerCase()
  return (DEPLOY_STAGES as readonly string[]).includes(word) ? (word as DeployStage) : null
}

/** A box deploy's progress from its lines so far: stages seen of the whole list, the latest as the label. */
export function deployProgress(lines: readonly string[]): PhaseProgress {
  const seen = new Set<DeployStage>()
  let latest: DeployStage | null = null
  for (const line of lines) {
    const stage = deployStageOf(line)
    if (!stage) continue
    seen.add(stage)
    latest = stage
  }
  const p: PhaseProgress = { done: seen.size, total: DEPLOY_STAGES.length }
  if (latest) p.label = latest
  return p
}
