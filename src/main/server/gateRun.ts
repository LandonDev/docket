import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { cleanCommand, spawnLowered } from './childPriority'
import { pathOf } from './loginShell'
import { GATE_LOG_TAIL, isErrorLine, type GateStep } from '@shared/gate'
import { trackChild } from './spawnBudget'
import { killTree } from './procTree'

/**
 * One gate step as a child process (shared/gate.ts says where each runs):
 * `typecheck` is `bun run typecheck` and `gate` is `bun scripts/gate.ts
 * --tier commit [--since <ref>]`, each in the folder its caller names: a
 * landing's, in the app's own checkout of the commit (mergeReview.ts
 * `land`); a batch's own gate, on the project checkout. `guards` is
 * `bun run guards`, the repo's own script of that name, run beside a batch
 * thread's typecheck where the commit declares one (`declaresGuards`); it
 * is the runner's step alone, never a notice's (its row is a `gate` row,
 * so the phone's contract is as it was). `release` is
 * `bun scripts/release.ts --notes-file <tmp> --push` on the project
 * checkout, the notes written to a file under the host's tmp dir and removed
 * when the run ends (Linux refuses one argv string over 128 KiB: a batch of
 * forty landings once failed with `spawn E2BIG`). Output
 * is one merged stream; the caller hears every line (the batch streams the
 * gate's `✓ step 12s` lines as its detail) and gets the tail back.
 *
 * Seam: `TEMP_CODE_GATE_STUB=<json>` (or `stub` on the options) is a list of
 * rules `{ step, branch?, ok, log? }`; the first rule whose step (and
 * branch, when named) matches decides the run and no command is spawned,
 * so a proof never runs the real gate on a scratch repo. An unmatched step
 * passes with a one-line log.
 */

/** The package.json script a repo declares its rule tests under: what a batch thread's landing runs beside its
 *  typecheck. This repo's is the gate's guards row (`bun scripts/gate.ts --tier commit --only guards`). */
export const GUARDS_SCRIPT = 'guards'

/** What the runner runs: a gate step, or a repo's guards script at a landing. */
export type RunStep = GateStep | typeof GUARDS_SCRIPT

/**
 * Does the checkout declare guards? The same way a repo declares its typecheck: a script of that name in the
 * package.json at its root, read in the checkout of the commit that would land (so a branch that adds or changes the
 * script is judged by its own). A repo without one has no guards step, and its landing is as it was. A package.json
 * that cannot be read declares nothing here: the typecheck beside it runs from the same file and fails by name.
 */
export function declaresGuards(cwd: string): boolean {
  try {
    return guardsIn(readFileSync(join(cwd, 'package.json'), 'utf8'))
  } catch {
    return false
  }
}

/** Does a package.json's text declare guards (a `guards` script with something in it)? */
export function guardsIn(packageJson: string): boolean {
  try {
    const script = (JSON.parse(packageJson) as { scripts?: Record<string, unknown> }).scripts?.[GUARDS_SCRIPT]
    return typeof script === 'string' && script.trim() !== ''
  } catch {
    return false
  }
}

/** Does the package.json at `ref` in the repo declare guards? What a landing compares the commit's with: a branch
 *  that takes out the script its target has is said to have done so. False when git cannot read it. */
export function declaresGuardsAt(repo: string, ref: string): Promise<boolean> {
  return new Promise((done) => {
    const git = cleanCommand('git', ['-C', repo, 'show', `${ref}:package.json`])
    execFile(git.file, git.args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }, (err, out) => done(!err && guardsIn(out)))
  })
}

export interface GateRunOptions {
  cwd: string
  step: RunStep
  /** the branch under test, for the row and the stub's match */
  branch: string
  /** `gate`: `--since <ref>`, the commit tier's path map decides the tiers */
  since?: string
  /** `release`: push the branch and the release tag to origin after tagging (`--push`) */
  push?: boolean
  /** `release`: the notes, handed to release.ts in a file (`--notes-file`) */
  notes?: string
  /** `release`: the commit the gate judged on `branch` (`--expect <branch>@<sha>`): release.ts refuses a checkout
   *  anywhere else, and its tag and push name the release commit made on that one */
  expect?: string
  /** `release`: the app's own checkout the gate just ran in, at the same commit (`--green-from`): its typecheck's green
   *  record is carried over, so the release does not run the same typecheck again */
  greenFrom?: string
  /** `release`: the version the box runs (`--box-version`), for release.ts's line on its host half; null when the box
   *  was asked and gave no answer (`--box-version none`: release.ts reads none of its own) */
  boxVersion?: string | null
  onLine?: (line: string) => void
  env?: NodeJS.ProcessEnv
  /** the landing's own step, in the app's checkout of a commit about to land: a green typecheck there leaves the seed
   *  new worktrees start from (scripts/lib/tscSeed.ts `leavesSeed`); every other step leaves none */
  seed?: boolean
  stub?: string | null
  timeoutMs?: number
  /** aborting ends the run: the step's whole process group is told to stop (SIGTERM, SIGKILL after STOP_GRACE_MS) and the run answers red with a "cancelled" line (a stopped landing, mergeReview.ts) */
  signal?: AbortSignal
}

export interface GateRunResult {
  ok: boolean
  /** the last GATE_LOG_TAIL lines */
  log: string
  ms: number
  exitCode: number | null
  /** the first error line the run printed (shared/gate.ts isErrorLine), kept
   *  past the tail: the one line a red step is named by (gateFailureDetail) */
  firstError?: string | null
}

export interface GateStubRule {
  step: RunStep
  branch?: string
  ok: boolean
  log?: string
}

export const DEFAULT_GATE_TIMEOUT_MS = 60 * 60_000
/** How long a stopped step has to end by itself (gate.ts ends its own steps on SIGTERM) before it is killed. */
export const STOP_GRACE_MS = 5000

/** bun as the app finds it: BUN_INSTALL, the user's ~/.bun, Homebrew, else PATH. */
export function bunBinary(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  const bun = platform === 'win32' ? 'bun.exe' : 'bun'
  const candidates = [
    env.BUN_INSTALL ? join(env.BUN_INSTALL, 'bin', bun) : null,
    join(env.HOME ?? homedir(), '.bun', 'bin', bun),
    '/opt/homebrew/bin/bun',
    '/usr/local/bin/bun'
  ]
  return candidates.find((c): c is string => !!c && existsSync(c)) ?? 'bun'
}

/** node as the app finds it when its own PATH has none: Homebrew, /usr/local, else nothing. */
export function nodeBinary(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | null {
  const onPath = pathOf(env, platform).split(platform === 'win32' ? ';' : ':').filter(Boolean).map((d) => join(d, platform === 'win32' ? 'node.exe' : 'node'))
  return [...onPath, '/opt/homebrew/bin/node', '/usr/local/bin/node'].find((c) => existsSync(c)) ?? null
}

/** Says to scripts/typecheck.ts that it runs in the app's own checkout of a commit (scripts/lib/tscSeed.ts reads the same name). */
export const TSC_SEED_ENV = 'TEMP_CODE_TSC_SEED'

/** The child's environment: the post-commit hook's GIT_* dropped (every
 *  git call in a test would act as the hook's commit; release.ts says the
 *  same), and bun's and node's own directories ahead of PATH, since the
 *  steps gate.ts and release.ts spawn say `bun` by name and the app's
 *  service on the box has no bun on its PATH, and `bunx vitest` runs
 *  vitest under Bun when no node is on the PATH (the installed Mac app,
 *  launched by Finder or ShipIt, has only /usr/bin:/bin:/usr/sbin:/sbin),
 *  where the DOM suites fail by the hundreds. */
export function gateEnv(env: NodeJS.ProcessEnv = process.env, seed = false): NodeJS.ProcessEnv {
  const out = Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith('GIT_') && k !== TSC_SEED_ENV)) as NodeJS.ProcessEnv
  // The landing's own step, in the app's checkout of a commit about to land: a green typecheck there leaves the seed
  // new worktrees start from (scripts/lib/tscSeed.ts `leavesSeed`, docs/agents/releases.md). A batch's gate, a
  // job's step and a thread's own detached tree leave none.
  if (seed) out[TSC_SEED_ENV] = '1'
  for (const bin of [nodeBinary(env), bunBinary(env)]) {
    if (!bin?.startsWith('/')) continue
    const dir = dirname(bin)
    const path = (out.PATH ?? '').split(':').filter(Boolean)
    if (!path.includes(dir)) out.PATH = [dir, ...path].join(':')
  }
  return out
}

/** The step's argv after bun; a release names the file its notes were written to. */
export function gateCommand(opts: Pick<GateRunOptions, 'step' | 'since' | 'push' | 'expect' | 'greenFrom' | 'boxVersion'> & { branch?: string; notesFile?: string }): string[] {
  switch (opts.step) {
    case 'typecheck':
      return ['run', 'typecheck']
    case 'guards':
      return ['run', GUARDS_SCRIPT]
    case 'gate':
      return ['scripts/gate.ts', '--tier', 'commit', ...(opts.since ? ['--since', opts.since] : [])]
    case 'release':
      return ['scripts/release.ts', '--notes-file', opts.notesFile ?? '/dev/null', ...(opts.push ? ['--push'] : []), ...(opts.expect ? ['--expect', `${opts.branch ?? ''}@${opts.expect}`] : []), ...(opts.greenFrom ? ['--green-from', opts.greenFrom] : []), ...(opts.boxVersion !== undefined ? ['--box-version', opts.boxVersion ?? 'none'] : [])]
  }
}

export function parseGateStub(raw: string | null | undefined): GateStubRule[] | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as unknown
    const list = Array.isArray(v) ? v : [v]
    return list.filter((r): r is GateStubRule => !!r && typeof r === 'object' && 'step' in r && 'ok' in r)
  } catch {
    return null
  }
}

function stubbed(rules: GateStubRule[], opts: GateRunOptions): GateRunResult {
  const rule = rules.find((r) => r.step === opts.step && (!r.branch || r.branch === opts.branch))
  const ok = rule?.ok ?? true
  const log = rule?.log ?? `stub: ${opts.step} ${ok ? 'passed' : 'failed'} on ${opts.branch}`
  for (const line of log.split('\n')) if (line.trim()) opts.onLine?.(line)
  return { ok, log: tailOf(log), ms: 0, exitCode: ok ? 0 : 1, firstError: log.split('\n').find(isErrorLine) ?? null }
}

export function tailOf(log: string, n = GATE_LOG_TAIL): string {
  const lines = log.split('\n').filter((l) => l.trim())
  return lines.slice(-n).join('\n')
}

/** A release's notes in a file of their own under the tmp dir; `remove` takes the file and its dir. */
export function writeNotesFile(notes: string | undefined, dir: string = tmpdir()): { path: string; remove: () => void } {
  const own = mkdtempSync(join(dir, 'tc-release-notes-'))
  const path = join(own, 'notes.txt')
  writeFileSync(path, notes?.trim() || 'batch release')
  return { path, remove: () => rmSync(own, { recursive: true, force: true }) }
}

/** Runs the step and answers its outcome; never throws for a red run. */
export function runGateStep(opts: GateRunOptions): Promise<GateRunResult> {
  const rules = parseGateStub(opts.stub ?? process.env.TEMP_CODE_GATE_STUB)
  if (rules) return Promise.resolve(stubbed(rules, opts))
  return new Promise((resolve) => {
    const started = Date.now()
    const env = gateEnv(opts.env ?? process.env, opts.seed === true)
    const lines: string[] = []
    let firstError: string | null = null
    let partial = ''
    const feed = (chunk: Buffer): void => {
      partial += chunk.toString('utf8')
      const parts = partial.split('\n')
      partial = parts.pop() ?? ''
      for (const raw of parts) {
        const line = raw.replace(/\r/g, '').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
        if (!line.trim()) continue
        if (firstError === null && isErrorLine(line)) firstError = line
        lines.push(line)
        if (lines.length > GATE_LOG_TAIL * 5) lines.splice(0, lines.length - GATE_LOG_TAIL * 5)
        opts.onLine?.(line)
      }
    }
    let notes: { path: string; remove: () => void } | null = null
    let child
    try {
      if (opts.step === 'release') notes = writeNotesFile(opts.notes)
      // The gate, typecheck and release run below the server (childPriority.ts).
      // A group of its own (POSIX), so a stop reaches what the step started: `bun run typecheck` runs its compilers as children.
      child = trackChild(spawnLowered('job')(bunBinary(env), gateCommand({ ...opts, notesFile: notes?.path }), { cwd: opts.cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' }))
    } catch (err) {
      notes?.remove()
      const msg = err instanceof Error ? err.message : String(err)
      resolve({ ok: false, log: `could not start ${opts.step}: ${msg}`, ms: Date.now() - started, exitCode: null })
      return
    }
    child.stdout?.on('data', feed)
    child.stderr?.on('data', feed)
    let kill: ReturnType<typeof setTimeout> | null = null
    // A run that was stopped is red whatever its process answers on the way out.
    let stopped = false
    // The whole group is told, gently first: gate.ts ends its own steps on SIGTERM (each runs in a group of its
    // own, which a kill of gate.ts alone would leave running in a checkout the next landing is about to point).
    const stopTree = (): void => {
      stopped = true
      if (!child.pid || kill) return
      killTree(child.pid, 'SIGTERM')
      kill = setTimeout(() => child.pid && killTree(child.pid, 'SIGKILL'), STOP_GRACE_MS)
    }
    const timer = setTimeout(() => {
      lines.push(`${opts.step} timed out after ${Math.round((opts.timeoutMs ?? DEFAULT_GATE_TIMEOUT_MS) / 60_000)} min`)
      stopTree()
    }, opts.timeoutMs ?? DEFAULT_GATE_TIMEOUT_MS)
    const onAbort = (): void => {
      lines.push(`${opts.step} cancelled`)
      stopTree()
    }
    if (opts.signal?.aborted) onAbort()
    else opts.signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', (err) => {
      lines.push(`could not start ${opts.step}: ${err.message}`)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (kill) clearTimeout(kill)
      // The wrapper is gone; what it started in its group and did not take with it goes now, before the caller reuses the folder.
      if (stopped && child.pid) killTree(child.pid, 'SIGKILL')
      opts.signal?.removeEventListener('abort', onAbort)
      notes?.remove()
      if (partial.trim()) feed(Buffer.from('\n'))
      resolve({ ok: code === 0 && !stopped, log: tailOf(lines.join('\n')), ms: Date.now() - started, exitCode: code, firstError })
    })
  })
}
