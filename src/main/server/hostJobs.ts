import { execFile, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  accessSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ClientRequest } from '@shared/contract'
import { alreadyRunning } from '@shared/contract-publish'
import {
  DEPLOY_BOUND_REF,
  DEPLOY_HELPERS_HINT,
  DEPLOY_REF,
  HOST_LOG_CAP,
  type DeployStatus,
  type HostJob,
  type HostJobStatus,
  type HostLogPush,
  type PublishStatus
} from '@shared/contract-host'
import { PhaseTracker, formatDuration, redProofsNotice } from '@shared/releasePhases'
import { updatePhaseLine, type SelfUpdateOutcome } from '../updateTrigger'
import { cleanCommand, spawnLowered } from './childPriority'
import { loginShell, withToolPath } from './loginShell'
import { adoptTree, killTree, treeSpawnOptions } from './procTree'
import { ReleaseTrees, type ReleaseTree, type ReleaseTreesLike } from './releaseTree'
import { writeNotesFile } from './gateRun'
import { trackChild } from './spawnBudget'

/**
 * Deploy and publish from the app (docs/box.md "Updating" → "Deploy from
 * the app"; CLAUDE.md "Releases"). Two jobs that used to be typed into a
 * terminal, each still pressed by the user, each a log the renderer tails:
 *
 *  - DeployTrigger, the box's side of "Deploy master to the box". The app
 *    runs as agents and box-update must run as root, so it never runs
 *    anything: it drops the ref into the root-owned trigger directory
 *    (`/run/temp-code/deploy/request`, stage 87), where
 *    temp-code-deploy.path starts deploy-runner as root, and reads what the
 *    runner leaves there: `ref`, `log` (box-update's output) and `exit`
 *    (last, with the status). The phase comes from those files alone, so
 *    it survives this process restarting into the new build mid-deploy: a
 *    `request` is pending, a `log` without `exit` is running, an `exit` is
 *    done, and nothing (the directory is tmpfs) is idle since boot. A
 *    request nobody picks up within PICKUP_MS means the path unit is not
 *    watching: the trigger is not installed, and the refusal names the one
 *    command to run. Each request has an id (the asker's, else one made
 *    here), kept in `run` beside the request, which the runner leaves alone:
 *    the status names it while the run it asked for is the one the files
 *    show, so a follower never takes another run's exit for its own.
 *  - Publisher, the Mac's side of the Mac release row's Publish…: `bun
 *    scripts/release.ts --notes-file <tmp>` through the login shell in the
 *    checkout `release.checkout` names (the cut commits to its master), then
 *    `bun run release:publish` in a clean tree of the release's commit, made
 *    for the run and removed after it (releaseTree.ts): never in that
 *    checkout, whose untracked files would stop the script and could reach
 *    the package. Each in a process group Stop can kill. It refuses what the
 *    cut refuses (changed tracked files, a branch other than master, a version
 *    the feed already serves) before starting, and the scripts' own refusals
 *    come through as the log's last lines. The publish peer uses train: false
 *    and names the commit: nothing is cut, and the checkout's own branch and
 *    files do not matter, only its repository.
 *    The script prints one `phase ✓ name 12s` line per phase (releasePhases.ts);
 *    when it exits green the Publisher adds the `update` phase itself: the
 *    installed app this runs in fetches what it just published (update.ts
 *    selfUpdate) and the log says `phase ✓ update 31s` once the zip is ready
 *    for the restart click, then the job is done.
 *
 * HostLog is the one shape both feed: the text so far (capped), the status,
 * and the sockets that asked for it with `host.log`.
 */

export const DEPLOY_DIR_DEFAULT = '/run/temp-code/deploy'
export const RELEASE_CHECKOUT_KEY = 'release.checkout'
export const RELEASE_CHECKOUT_DEFAULT = '~/IdeaProjects/temp-code'
/** The refusal when the feed gives no version (no network, GitHub down): a publish needs to know what is live. */
export const FEED_UNREAD = 'the feed could not be read, so nothing is published on a guess: it must say which release is live before a newer one goes out. Try again'
/** Names the gate's state folder to a script run in a release tree (scripts/lib/gateDir.ts reads it). */
export const GATE_DIR_ENV = 'TEMP_CODE_GATE_DIR'
/** The one-time command the refusal names when the trigger is not installed (from the Mac checkout). */
export const DEPLOY_INSTALL_HINT = 'bash scripts/box/apply.sh --from 87 --through 87'
export const DEPLOY_NOT_INSTALLED = `Deploy from the app is not installed on this host; run \`${DEPLOY_INSTALL_HINT}\` from the Mac checkout once`
/** A request still unread after this long: the path unit is not watching. */
export const PICKUP_MS = 15_000
const POLL_MS = 400
const KILL_GRACE_MS = 5_000
const RELEASE_REPO_FEED = 'https://github.com/LandonDev/docket/releases/latest/download/latest-mac.yml'

// ── the log ─────────────────────────────────────────────────────────────

export class HostLog {
  private text = ''
  private subscribers = new Map<number, (push: HostLogPush) => void>()
  status: HostJobStatus

  constructor(readonly job: HostJob, stoppable: boolean) {
    this.status = { job, phase: 'idle', target: null, startedAt: null, finishedAt: null, exit: null, stoppable }
  }

  snapshot(): { text: string; status: HostJobStatus } {
    return { text: this.text, status: this.status }
  }

  /** A new run: drop the text, keep the subscribers. */
  reset(status: HostJobStatus): void {
    this.text = ''
    this.status = status
    this.emit({ push: 'host-log', job: this.job, reset: true, status })
  }

  append(chunk: string): void {
    if (!chunk) return
    this.text += chunk
    if (this.text.length > HOST_LOG_CAP) {
      const cut = this.text.indexOf('\n', this.text.length - HOST_LOG_CAP)
      this.text = this.text.slice(cut === -1 ? this.text.length - HOST_LOG_CAP : cut + 1)
    }
    this.emit({ push: 'host-log', job: this.job, append: chunk, status: this.status })
  }

  setStatus(status: HostJobStatus): void {
    this.status = status
    this.emit({ push: 'host-log', job: this.job, status })
  }

  subscribe(connection: number, send: (push: HostLogPush) => void): () => void {
    this.subscribers.set(connection, send)
    return () => {
      if (this.subscribers.get(connection) === send) this.subscribers.delete(connection)
    }
  }

  get subscriberCount(): number {
    return this.subscribers.size
  }

  private emit(push: HostLogPush): void {
    for (const send of this.subscribers.values()) send(push)
  }
}

// ── the box: the trigger directory ──────────────────────────────────────

export interface DeployTriggerOptions {
  /** The trigger directory; TEMP_CODE_DEPLOY_DIR points a proof at a scratch one. */
  dir?: string
  /** This host's version (its package.json), for the confirm's "from". */
  version: string
  installHint?: string
  pollMs?: number
  pickupMs?: number
  now?: () => number
  /** the installed root helpers a deploy bound to a commit relies on (`enforcesCommit`); tests point at the repo's */
  helpers?: { runner: string; update: string; lib: string }
  /** Each chunk of the run's log, as whole lines (updateDrain.ts `LogDrain`: an older updater's restart is seen coming from them). */
  heard?: (lines: string[]) => void
  /** The run the files show ended. */
  ended?: () => void
}

/** The root helpers stage 85 and 87 install, which a deploy runs. */
export const DEPLOY_HELPERS = { runner: '/usr/local/lib/temp-code/deploy-runner', update: '/usr/local/sbin/box-update', lib: '/usr/local/lib/temp-code/box-update-lib.sh' }
export { DEPLOY_HELPERS_HINT }

/**
 * Whether this box's installed helpers build a commit-bound deploy's commit or nothing (the runner passes `want` on,
 * box-update and its library refuse another): null when they do, else which one does not, in words. Read from the
 * files themselves, which the app may read and never writes: an app newer than its root helpers must not ask for a
 * check they cannot make.
 */
export function enforcesCommit(helpers: { runner: string; update: string; lib: string } = DEPLOY_HELPERS): string | null {
  const has = (path: string, mark: string): boolean => {
    try {
      return readFileSync(path, 'utf8').includes(mark)
    } catch {
      return false
    }
  }
  if (!has(helpers.runner, 'BOX_UPDATE_EXPECT')) return `the installed deploy runner (${helpers.runner})`
  if (!has(helpers.update, 'expect_commit "$ref"')) return `the installed box-update (${helpers.update})`
  if (!has(helpers.lib, 'expect_commit()')) return `the installed box-update library (${helpers.lib})`
  return null
}

/**
 * Whether this box's installed updater asks the app to drain before it restarts it (updateDrain.ts `DrainDoor`): read
 * from the file, as `enforcesCommit` reads its mark. Where it does not (it is older than the drain), the app drains by
 * itself from the deploy's log and cannot hold the restart.
 */
export function updaterDrains(helpers: { update: string } = DEPLOY_HELPERS): boolean {
  try {
    return readFileSync(helpers.update, 'utf8').includes('drain_before_restart')
  } catch {
    return false
  }
}

/** A deploy asked for while another runs, which is not the same deploy (the same is joined). The words the asker
 *  reads, and the test for them where they crossed a link as text (batch.ts waits on it). */
export const DEPLOY_BUSY = /^a deploy of .* is in progress/

const mtimeMs = (path: string): number | null => {
  try {
    return Math.round(statSync(path).mtimeMs)
  } catch {
    return null
  }
}
/** The file's time as the filesystem keeps it, unrounded: two writes of `ref` never read the same. */
const rawMtime = (path: string): number | null => {
  try {
    return statSync(path).mtimeMs
  } catch {
    return null
  }
}

/** The last request this host made (`<dir>/run`): its id, its ref, and the time `ref` had then (null: none), so a
 *  run the runner started since (it rewrites `ref` as it takes a request) is known to be this one. */
interface RunRecord {
  id: string
  ref: string
  after: number | null
  /** the commit that request was bound to, when it was: a second ask for the same ref and commit joins the run */
  commit?: string
}

export class DeployTrigger {
  readonly log = new HostLog('deploy', false)
  /** The trigger directory: the drain's door is in it too (updateDrain.ts `DrainDoor`). */
  readonly dir: string
  private readonly installHint: string
  private readonly pollMs: number
  private readonly pickupMs: number
  private readonly now: () => number
  private timer: ReturnType<typeof setInterval> | null = null
  private offset = 0
  /** The ref this process dropped, until the runner's `ref` file says it. */
  private requested: { ref: string; at: number } | null = null
  /** the last request made here, as `run` keeps it across a restart */
  private run: RunRecord | null = null
  /** the commit this run's log says box-update built, read from every chunk of the whole log file as it comes (at boot
   *  the file is read from its start), and the line cut short at the end of the last chunk */
  private built: string | null = null
  private partial = ''

  constructor(opts: DeployTriggerOptions) {
    this.dir = opts.dir ?? process.env.TEMP_CODE_DEPLOY_DIR ?? DEPLOY_DIR_DEFAULT
    this.installHint = opts.installHint ?? DEPLOY_INSTALL_HINT
    this.pollMs = opts.pollMs ?? POLL_MS
    this.pickupMs = opts.pickupMs ?? PICKUP_MS
    this.now = opts.now ?? Date.now
    this.version = opts.version
    this.helpers = opts.helpers ?? DEPLOY_HELPERS
    this.onHeard = opts.heard
    this.onEnded = opts.ended
    this.run = this.readRun()
    this.sync()
  }

  private readRun(): RunRecord | null {
    try {
      const v = JSON.parse(readFileSync(join(this.dir, 'run'), 'utf8')) as Partial<RunRecord>
      return typeof v.id === 'string' && typeof v.ref === 'string'
        ? { id: v.id, ref: v.ref, after: typeof v.after === 'number' ? v.after : null, ...(typeof v.commit === 'string' ? { commit: v.commit } : {}) }
        : null
    } catch {
      return null
    }
  }

  /** A chunk of the run's log: the commit box-update names as built is kept as the run's own, before any tail cuts it. */
  private heard(text: string): void {
    const lines = (this.partial + text).split('\n')
    this.partial = lines.pop() ?? ''
    for (const line of lines) {
      const m = /SOURCE: (?:clone of \S+ at|release asset \S+ \(sha256 verified\)) ([0-9a-f]{40})/.exec(line)
      if (m) this.built = m[1]
    }
    if (lines.length) this.onHeard?.(lines)
  }
  private readonly onHeard?: (lines: string[]) => void
  private readonly onEnded?: () => void

  /** Whether the deploy the files show (pending or running) is the one now asked for: the same ref and, where both
   *  were bound, the same commit. A tag names its commit. A run this host did not ask for (no record of it) is the
   *  same only for a tag. */
  private sameAsRunning(ref: string, commit: string | undefined): boolean {
    if (this.log.status.target !== ref) return false
    if (ref !== 'master') return true
    const running = this.idNow(this.log.status.phase === 'pending') ? this.run : null
    return !!running && !!commit && running.commit === commit
  }

  /** The id of the run the files show: the last request's while it waits or once the runner took it, else null (a run
   *  from before any request here, or the files of an earlier run when that request never reached the runner). */
  private idNow(requestWaits: boolean): string | null {
    if (!this.run) return null
    if (requestWaits) return this.run.id
    const ref = rawMtime(this.file('ref'))
    return ref !== null && ref !== this.run.after ? this.run.id : null
  }

  private readonly version: string
  private readonly helpers: { runner: string; update: string; lib: string }
  private file(name: 'request' | 'log' | 'exit' | 'ref' | 'run' | 'want' | 'now'): string {
    return join(this.dir, name)
  }

  installed(): boolean {
    try {
      accessSync(this.dir, constants.W_OK | constants.X_OK)
      return true
    } catch {
      return false
    }
  }

  /** The job's status as the files say it, after a read of what the runner left. */
  status(): DeployStatus {
    this.sync()
    const last = this.log.status.phase === 'done' ? this.log.snapshot().text.split('\n').filter((l) => l.trim()).at(-1)?.trim() : undefined
    return { ...this.log.status, job: 'deploy', installed: this.installed(), installHint: this.installHint, version: this.version, ...(last ? { last } : {}) }
  }

  /** `commit`: the commit the ref must be when the runner fetches it (a batch's deploy, the one it released), written
   *  beside the request as `want`; without one an earlier `want` is taken away, and the ref deploys as it stands. */
  /** `_live`: the batch's check before a plain retry (DeployLike); the box asks no retry of its own, so it is unused here.
   *  `now`: restart without the drain (box-update's `BOX_DRAIN=0`), written beside the request as `now`. */
  async deploy(ref: string, id: string = randomUUID(), commit?: string, _live?: () => void, now = false): Promise<DeployStatus> {
    if (!DEPLOY_REF.test(ref)) throw new Error(`refused ref '${ref}': master or a v1.0.N tag only`)
    if (!this.installed()) throw new Error(DEPLOY_NOT_INSTALLED)
    // A deploy bound to a commit is bound only where the root helpers that run it refuse any other. Where one is older
    // it goes unbound, as a deploy of the branch did before, and the answer says so: the asker checks what went live.
    const unbound = commit ? enforcesCommit(this.helpers) : null
    const asked = commit
    if (unbound) commit = undefined
    this.sync()
    const phase = this.log.status.phase
    if (phase === 'pending' || phase === 'running') {
      // The same deploy, asked for again (the step ran again after the restart its own deploy made, or another
      // master's batch released the same commit): it joins the run, whose id the answer carries, and nothing new is
      // requested. The asker follows that id to the run's end.
      if (this.sameAsRunning(ref, asked)) {
        this.log.append(`== deploy ${ref} asked for again; joined the one running\n`)
        this.watch()
        return this.status()
      }
      throw new Error(`a deploy of ${this.log.status.target ?? 'the box'} is in progress; wait for it to finish`)
    }
    const at = this.now()
    // The id first, then the request: a restart between the two leaves an id that no run's files match.
    this.run = { id, ref, after: rawMtime(this.file('ref')), ...(asked ? { commit: asked } : {}) }
    const runTmp = join(this.dir, `.run.${process.pid}.tmp`)
    writeFileSync(runTmp, JSON.stringify(this.run), { mode: 0o644 })
    renameSync(runTmp, this.file('run'))
    // Before the request: the runner takes the request and `want` together.
    if (commit) {
      const wantTmp = join(this.dir, `.want.${process.pid}.tmp`)
      writeFileSync(wantTmp, `${commit}\n`, { mode: 0o644 })
      renameSync(wantTmp, this.file('want'))
    } else rmSync(this.file('want'), { force: true })
    // Before the request too: the runner takes it with the request, and an earlier one never outlives its own.
    if (now) {
      const nowTmp = join(this.dir, `.now.${process.pid}.tmp`)
      writeFileSync(nowTmp, '1\n', { mode: 0o644 })
      renameSync(nowTmp, this.file('now'))
    } else rmSync(this.file('now'), { force: true })
    const tmp = join(this.dir, `.request.${process.pid}.tmp`)
    writeFileSync(tmp, `${ref}\n`, { mode: 0o644 })
    renameSync(tmp, this.file('request'))
    this.requested = { ref, at }
    this.offset = 0
    this.built = null
    this.partial = ''
    this.log.reset({ job: 'deploy', phase: 'pending', target: ref, startedAt: at, finishedAt: null, exit: null, stoppable: false, id })
    this.log.append(`== deploy ${ref} requested; waiting for the trigger\n`)
    if (unbound) this.log.append(`== not bound to ${asked}: ${unbound} is older than the commit check\n`)
    if (now) this.log.append('== now: the restart does not wait for running work\n')
    if (!updaterDrains(this.helpers))
      this.log.append(`== the installed box-update is older than the drain: the restart is not held for running work; \`${DEPLOY_HELPERS_HINT}\` as root installs it\n`)
    this.watch()
    return unbound ? { ...this.status(), unbound } : this.status()
  }

  /** This socket hears the job from now on; the snapshot to answer with is `log.snapshot()` after this. */
  subscribe(connection: number, send: (push: HostLogPush) => void): () => void {
    this.sync()
    const off = this.log.subscribe(connection, send)
    if (this.log.status.phase === 'pending' || this.log.status.phase === 'running') this.watch()
    return off
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private watch(): void {
    if (this.timer) return
    this.timer = setInterval(() => this.sync(), this.pollMs)
    this.timer.unref?.()
  }

  private unwatch(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** Read the directory and bring the log and status up to it. */
  sync(): void {
    const request = this.file('request')
    const prev = this.log.status
    if (existsSync(request)) {
      const at = this.requested?.at ?? mtimeMs(request) ?? this.now()
      const ref = this.requested?.ref ?? readFileSync(request, 'utf8').trim()
      if (this.now() - at > this.pickupMs) {
        // Nobody read it: the path unit is not watching. The request is ours to withdraw.
        try {
          unlinkSync(request)
        } catch {
          // root may have taken it between the check and now
        }
        this.requested = null
        this.log.append(`ERROR: ${DEPLOY_NOT_INSTALLED}\n`)
        this.log.setStatus({ ...prev, phase: 'done', target: ref, startedAt: at, finishedAt: this.now(), exit: null })
        this.unwatch()
        return
      }
      const id = this.idNow(true)
      if (prev.phase !== 'pending' || prev.target !== ref || prev.id !== id)
        this.log.setStatus({ job: 'deploy', phase: 'pending', target: ref, startedAt: at, finishedAt: null, exit: null, stoppable: false, id })
      return
    }
    const logPath = this.file('log')
    let size: number
    let fd: number
    try {
      fd = openSync(logPath, 'r')
    } catch {
      // No log and no request: nothing since boot, or the runner has not
      // opened it yet (a request it just took), or a withdrawn request.
      if (prev.phase !== 'pending') this.unwatch()
      return
    }
    try {
      size = fstatSync(fd).size
      if (size < this.offset || (prev.phase !== 'running' && prev.phase !== 'pending' && this.offset === 0 && this.log.snapshot().text)) {
        // The runner started over (a run this process did not request).
        this.offset = 0
        this.built = null
        this.partial = ''
        this.log.reset({ ...prev, phase: 'running', finishedAt: null, exit: null, id: this.idNow(false) })
      }
      if (size > this.offset) {
        const buf = Buffer.alloc(size - this.offset)
        const n = readSync(fd, buf, 0, buf.length, this.offset)
        this.offset += n
        const text = buf.toString('utf8', 0, n)
        this.heard(text)
        this.log.append(text)
      }
    } finally {
      closeSync(fd)
    }
    const refFile = this.file('ref')
    const target = (() => {
      try {
        return readFileSync(refFile, 'utf8').trim() || this.requested?.ref || prev.target
      } catch {
        return this.requested?.ref ?? prev.target
      }
    })()
    const startedAt = this.requested?.at ?? mtimeMs(refFile) ?? prev.startedAt
    const exitPath = this.file('exit')
    let exit: number | null = null
    let finished = false
    try {
      const raw = readFileSync(exitPath, 'utf8').trim()
      finished = true
      exit = /^\d+$/.test(raw) ? Number(raw) : null
    } catch {
      finished = false
    }
    const id = this.idNow(false)
    if (finished) {
      const finishedAt = mtimeMs(exitPath) ?? this.now()
      if (prev.phase !== 'done' || prev.exit !== exit || prev.id !== id)
        this.log.setStatus({ job: 'deploy', phase: 'done', target, startedAt, finishedAt, exit, stoppable: false, id, ...(this.built ? { built: this.built } : {}) })
      this.requested = null
      this.unwatch()
      if (prev.phase !== 'done') this.onEnded?.()
      return
    }
    if (prev.phase !== 'running' || prev.target !== target || prev.id !== id)
      this.log.setStatus({ job: 'deploy', phase: 'running', target, startedAt, finishedAt: null, exit: null, stoppable: false, id })
    if (this.log.subscriberCount > 0 || this.requested) this.watch()
  }
}

// ── the Mac: the release scripts ────────────────────────────────────────

export interface PublisherDeps {
  store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void }
  shell?: string
  home?: string
  env?: NodeJS.ProcessEnv
  /** `git <args>` in the checkout → stdout. The default runs the binary the login shell finds. */
  git?: (args: string[], cwd: string) => Promise<string>
  /** The version the GitHub feed serves now, or null when unreachable; the scripts check too. */
  feedVersion?: () => Promise<string | null>
  /** One of the release's scripts as a child in a process group of its own; stdout and stderr piped. */
  spawnScripts?: (opts: { cwd: string; notes: string; shell: string; env: NodeJS.ProcessEnv; step: ReleaseStep }) => ChildProcess
  /** The publish's clean tree (releaseTree.ts); unset, trees under the tmp dir. */
  trees?: ReleaseTreesLike
  /** The app bundle this process runs from, when it is an installed app: the ShipIt check's first reference
   *  (`installedAppOf`). Null on a dev run and a headless host. */
  installedApp?: () => string | null
  /** This app's own updater (update.ts selfUpdate): fetch the version just published; absent on a headless host. */
  selfUpdate?: (version: string) => Promise<SelfUpdateOutcome>
  now?: () => number
}

/** The main-process environment the scripts get: PATH from the login shell (-l), nothing of Electron's or the post-commit hook's. */
export function scriptsEnv(src: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(src)) {
    if (key.startsWith('ELECTRON_') || key.startsWith('npm_') || key.startsWith('GIT_') || key.startsWith('TEMP_CODE_')) continue
    if (key === 'NODE_ENV' || key === 'NODE_ENV_ELECTRON_VITE' || key === 'NODE') continue
    env[key] = value
  }
  env.TERM = 'dumb'
  env.NO_COLOR = '1'
  env.FORCE_COLOR = '0'
  return env
}

export function expandHome(path: string, home: string = homedir()): string {
  if (path === '~') return home
  if (path.startsWith('~/')) return join(home, path.slice(2))
  return path
}

/** The first clause of a commit subject, for the notes field: up to its first ": ", else about 100 characters. */
export function subjectClause(subject: string): string {
  const line = subject.split('\n')[0]?.trim() ?? ''
  const colon = line.indexOf(': ')
  const head = colon > 10 ? line.slice(0, colon) : line
  if (head.length <= 100) return head
  const cut = head.lastIndexOf(' ', 100)
  return `${head.slice(0, cut > 40 ? cut : 100)}…`
}

/** The notes the field is prefilled with: the clauses, newest first, within one line. */
export function notesFrom(subjects: string[]): string {
  const out: string[] = []
  let length = 0
  for (const subject of subjects) {
    if (/^release: v\d+/.test(subject)) continue
    const clause = subjectClause(subject)
    if (!clause) continue
    if (length + clause.length > 500 && out.length) break
    out.push(clause)
    length += clause.length + 2
  }
  return out.join('; ')
}

/** The release a peer asks for: cut and pushed already, named by its commit. */
export interface ReleaseAt {
  sha: string
  version: string
}

/** What tells release-publish.sh to leave the Windows files out, and who makes them (`windows_pass`). */
export const LEAVE_WINDOWS_ENV = { TEMP_CODE_WIN: '0', TEMP_CODE_WIN_LEFT: 'the box: its batch builds them' }

/** The release's two scripts: the cut (release.ts, in the checkout) and the publish (in the clean tree). */
export type ReleaseStep = 'cut' | 'publish'

/**
 * The installed app a process runs from, by its executable's path: the outermost `.app` bundle, so a helper inside
 * the bundle names the app itself. Null off a Mac, and for the Electron of a dev run (inside node_modules), which
 * is no installed app.
 */
export function installedAppOf(execPath: string = process.execPath, platform: NodeJS.Platform = process.platform): string | null {
  if (platform !== 'darwin') return null
  const bundle = /^(\/.*?\.app)\/Contents\//.exec(execPath)?.[1] ?? null
  return bundle && !bundle.includes('/node_modules/') ? bundle : null
}

const versionOf = (packageJson: string): string | null => {
  try {
    const v = (JSON.parse(packageJson) as { version?: unknown }).version
    return typeof v === 'string' ? v : null
  } catch {
    return null
  }
}
const releaseNumber = (version: string | null): number | null => {
  const m = version?.match(/^1\.0\.(\d+)$/)
  return m ? Number(m[1]) : null
}

export class Publisher {
  readonly log = new HostLog('publish', true)
  private child: ChildProcess | null = null
  /** Stop was asked of the run in progress: no further script of it starts */
  private stopping = false
  private readonly trees: ReleaseTreesLike
  private readonly deps: Required<Pick<PublisherDeps, 'shell' | 'home' | 'env' | 'git' | 'feedVersion' | 'spawnScripts' | 'now'>> & PublisherDeps

  constructor(deps: PublisherDeps) {
    const shell = deps.shell ?? loginShell()
    this.deps = {
      ...deps,
      shell,
      home: deps.home ?? homedir(),
      env: deps.env ?? scriptsEnv(),
      git: deps.git ?? ((args, cwd) => gitThroughShell(shell, args, cwd, deps.env ?? scriptsEnv())),
      feedVersion: deps.feedVersion ?? fetchFeedVersion,
      spawnScripts: deps.spawnScripts ?? spawnReleaseScripts,
      now: deps.now ?? Date.now
    }
    this.trees = deps.trees ?? new ReleaseTrees({ root: join(tmpdir(), 'docket-publish'), git: this.deps.git })
  }

  /** What a publish before this process left on the disk (the app quit under it) is removed. Never throws. */
  sweepTrees(): Promise<void> {
    return this.trees.sweep(this.checkout()).catch(() => undefined)
  }

  checkout(): string {
    const raw = this.deps.store.getSetting(RELEASE_CHECKOUT_KEY)?.trim() || RELEASE_CHECKOUT_DEFAULT
    return expandHome(raw, this.deps.home)
  }

  /** Use the same login-shell git as the publish checks. */
  git(args: string[], cwd: string = this.checkout()): Promise<string> {
    return this.deps.git(args, cwd)
  }

  setCheckout(value: string): void {
    const trimmed = value.trim()
    this.deps.store.setSetting(RELEASE_CHECKOUT_KEY, trimmed && trimmed !== RELEASE_CHECKOUT_DEFAULT ? trimmed : null)
  }

  async status(): Promise<PublishStatus> {
    const checkout = this.checkout()
    const base: PublishStatus = {
      ...this.log.status,
      job: 'publish',
      checkout,
      readable: false,
      branch: null,
      dirty: false,
      version: null,
      masterVersion: null,
      publishedVersion: null,
      commits: [],
      notes: '',
      refusal: null
    }
    if (!existsSync(join(checkout, '.git')) && !existsSync(join(checkout, 'package.json'))) {
      return { ...base, refusal: `${checkout} is not a checkout of temp-code` }
    }
    const git = (args: string[]): Promise<string> => this.deps.git(args, checkout)
    try {
      const [porcelain, branch, head, lastTag] = await Promise.all([
        git(['status', '--porcelain']),
        git(['rev-parse', '--abbrev-ref', 'HEAD']),
        git(['show', 'HEAD:package.json']),
        git(['describe', '--tags', '--match', 'v1.0.*', '--abbrev=0']).catch(() => '')
      ])
      const dirty = porcelain.split('\n').some((l) => l && !l.startsWith('??'))
      const version = versionOf(head)
      const master = await git(['show', 'origin/master:package.json']).catch(() => head)
      const publishedVersion = lastTag.trim().replace(/^v/, '') || null
      const subjects = lastTag.trim()
        ? (await git(['log', '--format=%s', `${lastTag.trim()}..HEAD`]).catch(() => '')).split('\n').filter(Boolean)
        : (await git(['log', '--format=%s', '-n', '20']).catch(() => '')).split('\n').filter(Boolean)
      const status: PublishStatus = {
        ...base,
        readable: true,
        branch: branch.trim() || null,
        dirty,
        version,
        masterVersion: versionOf(master) ?? version,
        publishedVersion,
        commits: subjects.filter((s) => !/^release: v\d+/.test(s)).map(subjectClause),
        notes: notesFrom(subjects)
      }
      status.refusal = this.refusalFor(status)
      return status
    } catch (err) {
      return { ...base, refusal: `cannot read ${checkout}: ${err instanceof Error ? err.message : String(err)}` }
    }
  }

  private refusalFor(status: PublishStatus): string | null {
    if (this.log.status.phase === 'running') return alreadyRunning(this.log.status.target)
    if (status.dirty) return 'the tree has uncommitted changes; commit first'
    if (status.branch !== 'master') return `the checkout is on ${status.branch ?? 'no branch'}, not master`
    const n = releaseNumber(status.version)
    const published = releaseNumber(status.publishedVersion)
    if (n !== null && published !== null && published > n) return `v${status.publishedVersion} is already published past v${status.version}`
    return null
  }

  /** What stops a peer's publish before it starts: one already running, or no repository to read. The checkout's
   *  own branch and changed files do not: the release is built from a clean tree of its commit. */
  private peerRefusal(status: PublishStatus): string | null {
    if (this.log.status.phase === 'running') return alreadyRunning(this.log.status.target)
    return status.readable ? null : status.refusal
  }

  /**
   * The button (`train`): cut the next release in the checkout, then publish it. A peer (`train: false`, `at`): the
   * release is cut and pushed already, and `at` names its commit and version. Either way `release:publish` runs in a
   * clean tree of that commit, made for this run and removed when it ends. `leaveWindows`: the peer builds the Windows
   * files itself, and the script leaves them out and says so. `relay`: the peer can build the zip from its changed
   * blocks (publishRelay.ts).
   */
  async publish(notes: string, { train = true, at, leaveWindows = false, relay = false }: { train?: boolean; at?: ReleaseAt; leaveWindows?: boolean; relay?: boolean } = {}): Promise<PublishStatus> {
    const status = await this.status()
    const refusal = train ? status.refusal : this.peerRefusal(status)
    if (refusal) throw new Error(refusal)
    const trimmed = notes.trim()
    if (!trimmed) throw new Error('release notes are empty')
    const feed = await this.deps.feedVersion().catch(() => null)
    // The button cuts the next release; a peer publishes the release already cut.
    let next: number | null = releaseNumber(at?.version ?? status.version)
    if (train) {
      try {
        next = (JSON.parse(readFileSync(join(status.checkout, 'release.json'), 'utf8')) as { n: number }).n + 1
      } catch {
        next = null
      }
    }
    const feedN = releaseNumber(feed)
    // Unread, nothing is published on a guess: the commit a peer names may be any release on master, an old one
    // too, and only the feed says it is newer than what his computers run (an older one would take Latest).
    if (feedN === null) throw new Error(FEED_UNREAD)
    if (next !== null && feedN >= next) throw new Error(`v1.0.${feedN} is already published; the feed serves it`)
    const target = next !== null ? `v1.0.${next}` : null
    this.stopping = false
    this.log.reset({ job: 'publish', phase: 'running', target, startedAt: this.deps.now(), finishedAt: null, exit: null, stoppable: true })
    this.log.append(`== release ${target ?? ''} from ${status.checkout}\n`)
    void this.run({ checkout: status.checkout, notes: trimmed, train, at: at ?? null, feed, leaveWindows, relay })
    return this.status()
  }

  /** The run itself: the cut when asked, the clean tree, the publish in it, the tree removed, then the status done. */
  private async run(job: { checkout: string; notes: string; train: boolean; at: ReleaseAt | null; feed: string | null; leaveWindows: boolean; relay: boolean }): Promise<void> {
    // The release is live at the total line, before the proofs that follow it:
    // the update starts there. Whole lines only, so the update's own lines
    // never land inside one of the script's.
    const phases = new PhaseTracker()
    let updating: Promise<void> | null = null
    const lines = (): ((chunk: Buffer | string) => void) => {
      let rest = ''
      return (chunk) => {
        // the exit's empty chunk ends a last line that has no newline
        rest += chunk === '' && rest ? '\n' : String(chunk)
        const cut = rest.lastIndexOf('\n') + 1
        if (!cut) return
        const whole = rest.slice(0, cut)
        rest = rest.slice(cut)
        this.log.append(whole)
        for (const line of whole.split(/\r?\n/)) phases.feed(line)
        if (phases.live && !updating && phases.version && this.deps.selfUpdate) updating = this.update(phases.version)
      }
    }
    type Ended = { exit: number; signal: NodeJS.Signals | null }
    /** One script, to its exit: its lines into the log. A script that cannot start ends as exit 1, with why. */
    const script = (step: ReleaseStep, cwd: string, env: NodeJS.ProcessEnv): Promise<Ended> =>
      new Promise((resolve) => {
        let child: ChildProcess
        try {
          child = this.deps.spawnScripts({ cwd, notes: job.notes, shell: this.deps.shell, env, step })
        } catch (err) {
          this.log.append(`ERROR: ${err instanceof Error ? err.message : String(err)}\n`)
          return resolve({ exit: 1, signal: null })
        }
        this.child = child
        const out = lines()
        const err = lines()
        let ended = false
        const end = (result: Ended): void => {
          if (ended) return
          ended = true
          if (this.child === child) this.child = null
          out('')
          err('')
          resolve(result)
        }
        child.stdout?.on('data', out)
        child.stderr?.on('data', err)
        child.once('error', (e) => {
          this.log.append(`ERROR: ${e.message}\n`)
          // A child that never started has no exit to wait for.
          if (!child.pid) end({ exit: 1, signal: null })
        })
        child.once('exit', (code, signal) => end({ exit: code ?? (signal ? 128 + 15 : 1), signal }))
      })
    const stopped: Ended = { exit: 128 + 15, signal: 'SIGTERM' }

    let ended: Ended = { exit: 1, signal: null }
    let tree: ReleaseTree | null = null
    try {
      const git = (args: string[]): Promise<string> => this.deps.git(args, job.checkout)
      if (job.train) ended = await script('cut', job.checkout, this.deps.env)
      if (this.stopping) ended = stopped
      else if (!job.train || ended.exit === 0) {
        const sha = job.at?.sha ?? (await git(['rev-parse', 'HEAD'])).trim()
        const version = job.at?.version ?? versionOf(await git(['show', `${sha}:package.json`]))
        if (!version || releaseNumber(version) === null) throw new Error(`the commit ${sha.slice(0, 10)} names no 1.0.N version`)
        // The tag of the release the feed serves: the notes and the proofs count from it, and a checkout that is
        // behind may not hold it. By its exact ref: a whole tag fetch fails on one old tag that moved.
        if (job.feed && releaseNumber(job.feed) !== null && job.feed !== version)
          await git(['fetch', '-q', '--no-tags', 'origin', `+refs/tags/v${job.feed}:refs/tags/v${job.feed}`]).catch(() => undefined)
        // The gate's state (the rows that passed, the computer proofs the night owes, every proof's log) is kept in
        // the checkout's own git dir, as when the publish ran there: the tree's own goes with the tree.
        const gateDir = join((await git(['rev-parse', '--absolute-git-dir'])).trim(), 'temp-code-gate')
        tree = await this.trees.make({ repo: job.checkout, sha, name: `publish-${version}` })
        this.log.append(`== release tree at ${sha.slice(0, 10)}, made for this run and removed after it: ${tree.dir}\n`)
        if (this.stopping) ended = stopped
        else {
          const installed = this.deps.installedApp?.() ?? null
          ended = await script('publish', tree.dir, { ...this.deps.env, [GATE_DIR_ENV]: gateDir, ...(installed ? { TEMP_CODE_INSTALLED_APP: installed } : {}), ...(job.leaveWindows ? LEAVE_WINDOWS_ENV : {}), ...(job.relay ? { TEMP_CODE_RELAY: '1' } : {}) })
        }
      }
    } catch (err) {
      this.log.append(`ERROR: ${err instanceof Error ? err.message : String(err)}\n`)
      ended = this.stopping ? stopped : { exit: 1, signal: null }
    }
    // Removed however it ended: an install, an out/ and a dist are gigabytes.
    if (tree) await tree.drop()
    const { exit, signal } = ended
    this.log.append(signal ? `== stopped (${signal})\n` : `== exited ${exit}\n`)
    const notice = redProofsNotice(phases.version, phases.proofs)
    if (notice) this.log.append(`== ${notice}\n`)
    const finish = (): void => this.log.setStatus({ ...this.log.status, phase: 'done', finishedAt: this.deps.now(), exit })
    // A script with no total line before its exit (an older one) still gets its update.
    const version = exit === 0 && !updating ? (phases.version ?? this.log.status.target?.replace(/^v/, '') ?? null) : null
    if (version && this.deps.selfUpdate) updating = this.update(version)
    if (updating) void updating.finally(finish)
    else finish()
  }

  /** The `update` phase: this app fetches what it just published, and the log says how it went. */
  private async update(version: string): Promise<void> {
    const started = this.deps.now()
    this.log.append('phase › update\n')
    let outcome: SelfUpdateOutcome
    try {
      outcome = await this.deps.selfUpdate!(version)
    } catch (err) {
      this.log.append(`ERROR: ${err instanceof Error ? err.message : String(err)}\n`)
      outcome = 'error'
    }
    this.log.append(`${updatePhaseLine(outcome, this.deps.now() - started, formatDuration)}\n`)
  }

  subscribe(connection: number, send: (push: HostLogPush) => void): () => void {
    return this.log.subscribe(connection, send)
  }

  /** Kill the scripts' process group: SIGTERM, then SIGKILL after a grace. */
  stop(): void {
    if (this.log.status.phase !== 'running' || this.log.status.job !== 'publish') return
    const child = this.child
    // Between two scripts (the tree is being made): the run ends at its next step.
    if (!this.stopping) this.log.append('== stop requested\n')
    this.stopping = true
    if (!child?.pid) return
    const pid = child.pid
    const signal = (sig: NodeJS.Signals): void => {
      if (!killTree(pid, sig)) {
        try {
          child.kill(sig)
        } catch {
          // already gone
        }
      }
    }
    signal('SIGTERM')
    const hard = setTimeout(() => {
      if (this.child === child) signal('SIGKILL')
    }, KILL_GRACE_MS)
    hard.unref?.()
  }

  dispose(): void {
    this.stop()
  }
}

function gitThroughShell(shell: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    // A release's git (a fetch, a push) can run for minutes: on the box, in the jobs group (childPriority.ts).
    const c = cleanCommand(shell, ['-lc', withToolPath('exec git "$@"'), 'git', ...args], { cwd })
    execFile(c.file, c.args, { cwd, env, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim()))
      else resolve(String(stdout))
    })
  })
}

async function fetchFeedVersion(): Promise<string | null> {
  try {
    const res = await fetch(RELEASE_REPO_FEED, { redirect: 'follow', signal: AbortSignal.timeout(5_000) })
    if (!res.ok) return null
    const m = (await res.text()).match(/^version:\s*(\S+)/m)
    return m?.[1] ?? null
  } catch {
    return null
  }
}

/** One of the release's two scripts, through the login shell's tool path. */
export function releaseCommand(step: ReleaseStep): string {
  return withToolPath(step === 'cut' ? 'bun scripts/release.ts --notes-file "$TC_RELEASE_NOTES_FILE"' : 'bun run release:publish')
}

/** The notes reach release.ts in a file (`TC_RELEASE_NOTES_FILE`), removed
 *  when the script closes: Linux refuses one argv or environment string over
 *  128 KiB. The publish carries none: its notes are the commits' subjects. */
function spawnReleaseScripts(opts: { cwd: string; notes: string; shell: string; env: NodeJS.ProcessEnv; step: ReleaseStep }): ChildProcess {
  const file = opts.step === 'cut' ? writeNotesFile(opts.notes) : null
  try {
    // The release's build and publish run below the server (childPriority.ts).
    const child = trackChild(
      adoptTree(spawnLowered('job')(opts.shell, ['-lc', releaseCommand(opts.step)], {
        cwd: opts.cwd,
        env: file ? { ...opts.env, TC_RELEASE_NOTES_FILE: file.path } : opts.env,
        ...treeSpawnOptions(),
        stdio: ['ignore', 'pipe', 'pipe']
      }))
    )
    if (file) child.once('close', file.remove)
    return child
  } catch (err) {
    file?.remove()
    throw err
  }
}

// ── the dispatch ────────────────────────────────────────────────────────

export interface HostJobs {
  deploy: DeployTrigger
  publish: Publisher
}

export interface HostCaller {
  connection: number
  send: (push: HostLogPush) => void
  /** Registers what the socket's close must undo. */
  onClose: (off: () => void) => void
}

type Handled = { handled: true; result: unknown } | { handled: false }

/** A Windows host is never deployed: it takes the Windows build from the feed (docs/agents/windows-host.md). The refusal hides its Deploy row. */
export const DEPLOY_NOT_ON_WINDOWS = 'a Windows host is not deployed: it updates itself from the feed once the Mac publishes with --win'

export async function handleHost(req: ClientRequest, jobs: HostJobs, caller: HostCaller, platform: NodeJS.Platform = process.platform): Promise<Handled> {
  const done = (result: unknown): Handled => ({ handled: true, result })
  if (platform === 'win32' && (req.method === 'host.deployStatus' || req.method === 'host.deploy')) throw new Error(DEPLOY_NOT_ON_WINDOWS)
  switch (req.method) {
    case 'host.deployStatus':
      return done(jobs.deploy.status())
    case 'host.deploy':
    {
      // `master@<sha>`: master, bound to that commit.
      const bound = DEPLOY_BOUND_REF.exec(req.params.ref)
      return done(await jobs.deploy.deploy(bound ? 'master' : req.params.ref, req.params.id, bound?.[1], undefined, req.params.now === true))
    }
    case 'host.publishStatus':
      return done(await jobs.publish.status())
    case 'host.publish':
      return done(await jobs.publish.publish(req.params.notes))
    case 'host.publishStop':
      jobs.publish.stop()
      return done(await jobs.publish.status())
    case 'host.releaseCheckout.set':
      jobs.publish.setCheckout(req.params.checkout)
      return done(await jobs.publish.status())
    case 'host.log': {
      const job = req.params.job === 'deploy' ? jobs.deploy : jobs.publish
      caller.onClose(job.subscribe(caller.connection, caller.send))
      return done(job.log.snapshot())
    }
    default:
      return { handled: false }
  }
}
