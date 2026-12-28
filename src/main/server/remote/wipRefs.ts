import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, rm, stat, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { WIP_CANDIDATES_MAX, WIP_CHUNK_BYTES, WIP_NOTES_MAX, WIP_PACK_CAP, WIP_THREAD, type WipGot, type WipPutParams, type WipReplaced } from '@shared/contract-wip'
import type { SessionMeta, SessionStatus } from '@shared/events'
import { protectedBatchThread } from '@shared/work/ids'
import { isSecretPath } from '@shared/secretPaths'
import { execFileChildBudgeted } from '../spawnBudget'

/**
 * Work in progress kept on the box (docs/box.md "Work in progress on the box",
 * plan two's lane N7). At each settle of a batch thread whose cwd is on a
 * branch of its own, its host commits the tree as it stands and sends the box
 * what it lacks; the box keeps it as `refs/docket/wip/<thread>` in one bare
 * mirror a linked project, under its data folder. A later lane starts the work
 * again on another computer from that ref.
 *
 * The thread's checkout is never touched: the snapshot is made on a copy of
 * its index in a temp folder (GIT_INDEX_FILE), with hooks pointed at an empty
 * folder (`git add` writes an index, which runs `post-index-change`), no
 * fsmonitor and no auto gc. What it adds to the repository is loose objects
 * no ref names. Nothing is stashed, reset or checked out, and no ref is made
 * in the thread's repository: the commits cross as a pack (`git bundle`
 * wants a ref to name), never to origin.
 *
 * What rides: tracked changes and new files git does not ignore. What stays
 * behind: every ignored file, and every file `wipSecret` names (a key, a
 * credential file, `.env` and its kin); a changed secret that HEAD tracks
 * keeps HEAD's copy.
 */

/** A file a snapshot leaves behind by its name: the sync's secrets (secretPaths.ts) and the usual places a project keeps one. */
export function wipSecret(relPath: string): boolean {
  if (isSecretPath(relPath)) return true
  const base = (relPath.split('/').pop() ?? relPath).toLowerCase()
  if (/^\.env(\..+)?$/.test(base)) return !/\.(example|sample|template|dist)$/.test(base)
  return /^(\.npmrc|\.netrc|\.pypirc|\.pgpass|\.htpasswd|id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?|secrets?\.(json|ya?ml|toml))$/.test(base) || /\.(keystore|jks|kdbx|ovpn)$/.test(base)
}

export const WIP_REF_PREFIX = 'refs/docket/wip/'
const SHA = /^[0-9a-f]{40}$/

/** A status a thread works in, and one it settles in: a snapshot is taken on the move from the first to the second. */
const BUSY: ReadonlySet<SessionStatus> = new Set(['starting', 'running', 'waiting', 'watching'])
const SETTLED: ReadonlySet<SessionStatus> = new Set(['idle', 'done', 'error', 'stopped', 'paused'])

// ── git ─────────────────────────────────────────────────────────────────

interface GitOpts {
  env?: Record<string, string>
  input?: Buffer | string
  buffer?: boolean
  timeoutMs?: number
}

/** Settings every snapshot call runs under: no hook, no fsmonitor, no gc, no prompt. */
const QUIET = (hooks: string) => ['-c', `core.hooksPath=${hooks}`, '-c', 'core.fsmonitor=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false']

export type WipGit = (cwd: string, args: string[], opts?: GitOpts) => Promise<Buffer>

/** `git -C <cwd> …`, its stdout as bytes; a non-zero exit throws with git's last words. */
export const wipGit: WipGit = (cwd, args, opts = {}) =>
  new Promise((done, fail) => {
    void execFileChildBudgeted(
      'git',
      ['-C', cwd, ...args],
      {
        encoding: 'buffer',
        timeout: opts.timeoutMs ?? 120_000,
        maxBuffer: WIP_PACK_CAP + 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', ...opts.env }
      },
      (err, stdout, stderr) => {
        if (!err) return done(stdout as Buffer)
        const words = String(stderr).trim().split('\n').slice(-2).join(' ')
        fail(new Error(`git ${args.find((a) => !a.startsWith('-') && !a.includes('=')) ?? ''}: ${words || err.message}`))
      }
    ).then((child) => {
      if (opts.input !== undefined) child.stdin?.end(opts.input)
      else child.stdin?.end()
    })
  })

const text = async (git: WipGit, cwd: string, args: string[], opts?: GitOpts): Promise<string> => (await git(cwd, args, opts)).toString('utf8').trim()
const maybe = async (git: WipGit, cwd: string, args: string[]): Promise<string | null> => text(git, cwd, args).catch(() => null)

// ── the snapshot, on the thread's host ──────────────────────────────────

export interface WipSnapshot {
  branch: string
  head: string
  /** The snapshot's tree: HEAD's when nothing is uncommitted. */
  tree: string
  /** HEAD itself when the tree is HEAD's, else a commit on top of it. */
  commit: string
  /** Paths left behind as secrets. */
  leftOut: string[]
}

/** The branch a thread works on when it is its own: checked out, and not the repository's default. */
async function ownBranch(git: WipGit, cwd: string): Promise<{ branch: string; head: string } | null> {
  if (!existsSync(cwd)) return null
  const head = await maybe(git, cwd, ['rev-parse', '--verify', '-q', 'HEAD^{commit}'])
  const branch = await maybe(git, cwd, ['symbolic-ref', '-q', '--short', 'HEAD'])
  if (!head || !SHA.test(head) || !branch) return null
  const origin = (await maybe(git, cwd, ['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD']))?.replace(/^origin\//, '')
  const defaults = origin ? [origin] : ['main', 'master']
  return defaults.includes(branch) ? null : { branch, head }
}

/**
 * The tree as it stands, committed on top of HEAD, made on a copy of the
 * index so the thread's own index, worktree and refs stay as they were. Null
 * when the cwd has no branch of its own.
 */
export async function snapshot(cwd: string, git: WipGit = wipGit): Promise<WipSnapshot | null> {
  const own = await ownBranch(git, cwd)
  if (!own) return null
  const scratch = await mkdtemp(join(tmpdir(), 'docket-wip-'))
  try {
    const hooks = join(scratch, 'hooks')
    await mkdir(hooks)
    const index = join(scratch, 'index')
    const real = await text(git, cwd, ['rev-parse', '--git-path', 'index'])
    const realPath = isAbsolute(real) ? real : resolve(cwd, real)
    // A copy keeps the stat cache, so only changed files are read; a fresh one is read from HEAD. The copy
    // keeps the index's own time, a second early: git trusts no entry as clean that is not older than it.
    if (existsSync(realPath)) {
      await copyFile(realPath, index)
      const { atimeMs, mtimeMs } = await stat(realPath)
      await utimes(index, atimeMs / 1000, mtimeMs / 1000 - 1)
    }
    const env = { GIT_INDEX_FILE: index }
    if (!existsSync(realPath)) await git(cwd, [...QUIET(hooks), 'read-tree', 'HEAD'], { env })
    await git(cwd, [...QUIET(hooks), 'add', '-A', '--', '.'], { env })
    const changed = (await git(cwd, [...QUIET(hooks), 'diff', '--cached', '--name-only', '-z', '--no-renames', 'HEAD'], { env }))
      .toString('utf8')
      .split('\0')
      .filter(Boolean)
    const leftOut = changed.filter(wipSecret)
    // A secret HEAD tracks keeps HEAD's copy; one it does not leaves the index.
    if (leftOut.length) await git(cwd, [...QUIET(hooks), 'reset', '-q', 'HEAD', '--pathspec-from-file=-', '--pathspec-file-nul'], { env, input: leftOut.join('\0') })
    const tree = await text(git, cwd, [...QUIET(hooks), 'write-tree'], { env })
    const headTree = await text(git, cwd, ['rev-parse', `${own.head}^{tree}`])
    if (tree === headTree) return { ...own, tree, commit: own.head, leftOut }
    const who = { GIT_AUTHOR_NAME: 'Docket', GIT_AUTHOR_EMAIL: 'docket@localhost', GIT_COMMITTER_NAME: 'Docket', GIT_COMMITTER_EMAIL: 'docket@localhost' }
    const commit = await text(git, cwd, [...QUIET(hooks), 'commit-tree', tree, '-p', own.head, '-m', `Work in progress on ${own.branch}`], { env: who })
    return { ...own, tree, commit, leftOut }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/**
 * The commits the box may already hold, newest first: the last one sent,
 * HEAD, where the branch leaves each remote's branches, then HEAD's own line
 * back by doubling steps (1, 2, 4 … 2048), so a box that fetched long ago
 * still names a near base.
 */
export async function candidatesOf(cwd: string, head: string, lastSent: string | null, git: WipGit = wipGit): Promise<string[]> {
  const out: string[] = []
  const add = (s: string | null | undefined) => {
    if (s && SHA.test(s) && !out.includes(s) && out.length < WIP_CANDIDATES_MAX) out.push(s)
  }
  add(lastSent)
  add(head)
  const remotes = ((await maybe(git, cwd, ['for-each-ref', '--format=%(objectname)', '--count=8', 'refs/remotes/'])) ?? '').split('\n')
  for (const r of remotes) if (r) add(await maybe(git, cwd, ['merge-base', head, r]))
  const line = ((await maybe(git, cwd, ['rev-list', '--first-parent', '--max-count=2049', head])) ?? '').split('\n')
  for (let step = 1; step < line.length; step *= 2) add(line[step])
  return out
}

/**
 * What reaches `commit` and none of `base`, as a thin pack: a changed file
 * goes as a delta on the copy the box holds, which the box's index-pack
 * fills in. Each base's tree is named too, since git leaves out only what a
 * base it walks to holds, and the last snapshot is a sibling, never an
 * ancestor, of the next.
 */
export async function packOf(cwd: string, commit: string, base: readonly string[], git: WipGit = wipGit): Promise<Buffer> {
  const trees = base.length ? (await text(git, cwd, ['rev-parse', ...base.map((b) => `${b}^{tree}`)])).split('\n') : []
  const input = [commit, ...[...base, ...trees].map((b) => `^${b}`)].join('\n') + '\n'
  return git(cwd, ['pack-objects', '--revs', '--thin', '--stdout', '-q'], { input, buffer: true, timeoutMs: 300_000 })
}

// ── the mirror, on the box ──────────────────────────────────────────────

export interface WipMirrorDeps {
  /** `<dataDir>/wip`. */
  root: string
  /** The box's own checkout of a project, by its link id or its id; null when the box has none. */
  checkoutOf: (project: string) => string | null
  git?: WipGit
  log?: (line: string) => void
}

interface Incoming {
  key: string
  commit: string
  parts: Buffer[]
  at: number
}

/** What the box keeps beside a thread's ref (`<mirror>/docket/<thread>.json`): what a start again takes with the work,
 *  and who replaced the thread. It outlives the ref's drop once the thread was replaced, so its old host still hears. */
export interface WipSide {
  from: string
  head?: string
  branch?: string | null
  notes?: string | null
  replaced?: { by: { host: string; thread: string }; at: number }
}

/** A `get`'s pack, made once and kept while its parts are asked. */
interface Outgoing {
  pack: Buffer
  at: number
}

/**
 * One bare repository a linked project, borrowing the objects of the box's
 * own checkout of it (objects/info/alternates), so what a host sends is only
 * what is new. Refs under refs/docket/wip/; nothing else is ever set.
 */
export class WipMirror {
  private readonly incoming = new Map<string, Incoming>()
  private readonly outgoing = new Map<string, Outgoing>()
  /** Each project's mirror as last made, by the checkout it borrows from: a settle asks no git to find it again. */
  private readonly mirrors = new Map<string, { checkout: string; dir: string }>()
  private readonly preparing = new Map<string, Promise<string | null>>()
  private readonly git: WipGit

  constructor(private readonly deps: WipMirrorDeps) {
    this.git = deps.git ?? wipGit
  }

  /** git in the bare mirror, named with --git-dir (a host may set safe.bareRepository=explicit). */
  private bare(dir: string, args: string[], opts?: GitOpts): Promise<Buffer> {
    return this.git(dir, [`--git-dir=${dir}`, ...args], opts)
  }

  /** The mirror's path for a project, made (or its alternates refreshed) now; null when the box has no checkout of it. */
  async mirrorOf(project: string): Promise<string | null> {
    // Two first snapshots can race git init and its config lock. Only setup
    // needs to wait. Check the current checkout again once the writer finishes.
    const pending = this.preparing.get(project)
    if (pending) {
      await pending
      return this.mirrorOf(project)
    }
    const checkout = this.deps.checkoutOf(project)
    if (!checkout || !existsSync(checkout)) return null
    const known = this.mirrors.get(project)
    if (known?.checkout === checkout && existsSync(join(known.dir, 'HEAD'))) return known.dir
    const making = this.prepareMirror(project, checkout)
    this.preparing.set(project, making)
    try {
      return await making
    } finally {
      this.preparing.delete(project)
    }
  }

  private async prepareMirror(project: string, checkout: string): Promise<string | null> {
    const common = await maybe(this.git, checkout, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
    if (!common) return null
    const dir = join(this.deps.root, `${project.replace(/[^A-Za-z0-9_-]/g, '_')}.git`)
    if (!existsSync(join(dir, 'HEAD'))) {
      mkdirSync(dir, { recursive: true })
      await this.git(this.deps.root, ['init', '--bare', '-q', dir])
      // Housekeeping in line with the call, and a dropped thread's objects gone a day later.
      for (const [k, v] of [['gc.autoDetach', 'false'], ['gc.pruneExpire', '1.day.ago']]) await this.bare(dir, ['config', k, v])
    }
    writeFileSync(join(dir, 'objects', 'info', 'alternates'), `${join(common, 'objects')}\n`)
    this.mirrors.set(project, { checkout, dir })
    return dir
  }

  /** Which of `candidates` the mirror (or the checkout it borrows from) holds as commits. */
  async have(project: string, candidates: readonly string[]): Promise<string[]> {
    const dir = await this.mirrorOf(project)
    if (!dir) throw new Error(`refused: the box has no checkout of project ${project}`)
    if (!candidates.length) return []
    const out = (await this.bare(dir, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], { input: candidates.join('\n') + '\n' })).toString('utf8')
    return out
      .split('\n')
      .map((l) => l.split(' '))
      .filter(([s, kind]) => kind === 'commit' && candidates.includes(s))
      .map(([s]) => s)
  }

  /** One part of a sent pack; the last indexes it, checks it reaches `commit` from `base`, and sets the thread's ref. */
  async put(p: Extract<WipPutParams, { ask: 'put' }>): Promise<{ ok: true; stored: boolean; replaced?: WipReplaced }> {
    // A replaced thread's work stays as it was when its replacement took it: what it sends now is its host's to keep.
    const was = await this.sideOf(p.project, p.thread)
    if (was?.replaced) return { ok: true, stored: false, replaced: { thread: p.thread, ...was.replaced } }
    const key = `${p.from}:${p.thread}:${p.sendId}`
    for (const [k, v] of this.incoming) if (Date.now() - v.at > 10 * 60_000) this.incoming.delete(k)
    if (p.parts > 0) {
      const into = this.incoming.get(key) ?? { key, commit: p.commit, parts: [], at: Date.now() }
      if (p.part !== into.parts.length || into.commit !== p.commit) throw new Error(`wip.put: part ${p.part} out of order`)
      into.parts.push(Buffer.from(p.data, 'base64'))
      into.at = Date.now()
      this.incoming.set(key, into)
      if (into.parts.reduce((n, b) => n + b.length, 0) > WIP_PACK_CAP) {
        this.incoming.delete(key)
        throw new Error('wip.put: the pack is over the cap')
      }
      if (p.part < p.parts - 1) return { ok: true, stored: false }
    }
    const dir = await this.mirrorOf(p.project)
    if (!dir) throw new Error(`refused: the box has no checkout of project ${p.project}`)
    const parts = this.incoming.get(key)?.parts ?? []
    this.incoming.delete(key)
    if (parts.length) await this.bare(dir, ['index-pack', '--stdin', '--fix-thin'], { input: Buffer.concat(parts), timeoutMs: 300_000 })
    // Every object from `commit` down to what the sender left out is here, or the ref is not set. With no pack the
    // mirror already held the commit (the box's own checkout made it, or a checked put brought it): its own objects
    // down to its parents are walked, never the whole history.
    const not = parts.length ? p.base : [`${p.commit}^@`]
    await this.bare(dir, ['rev-list', '--objects', '--quiet', p.commit, ...(not.length ? ['--not', ...not] : [])], { timeoutMs: 300_000 })
    await this.bare(dir, ['update-ref', `${WIP_REF_PREFIX}${p.thread}`, p.commit])
    this.writeSide(dir, p.thread, { from: p.from, ...(p.head ? { head: p.head } : {}), branch: p.branch ?? null, notes: p.notes ?? null })
    this.deps.log?.(`wip: ${p.thread} from ${p.from} at ${p.commit.slice(0, 9)}`)
    return { ok: true, stored: true }
  }

  private sidePath(dir: string, thread: string): string {
    return join(dir, 'docket', `${thread}.json`)
  }

  private readSide(dir: string, thread: string): WipSide | null {
    try {
      return JSON.parse(readFileSync(this.sidePath(dir, thread), 'utf8')) as WipSide
    } catch {
      return null
    }
  }

  private writeSide(dir: string, thread: string, side: WipSide | null): void {
    const path = this.sidePath(dir, thread)
    if (!side) return void rmSync(path, { force: true })
    mkdirSync(join(dir, 'docket'), { recursive: true })
    writeFileSync(path, JSON.stringify(side))
  }

  /** What the box keeps beside a thread's ref, or null. */
  async sideOf(project: string, thread: string): Promise<WipSide | null> {
    if (!WIP_THREAD.test(thread)) return null
    const dir = await this.mirrorOf(project)
    return dir ? this.readSide(dir, thread) : null
  }

  /** The commit the thread's ref names, or null. */
  private async refOf(dir: string, thread: string): Promise<string | null> {
    const out = await this.bare(dir, ['rev-parse', '--verify', '-q', `${WIP_REF_PREFIX}${thread}^{commit}`]).catch(() => null)
    const sha = out?.toString('utf8').trim() ?? ''
    return SHA.test(sha) ? sha : null
  }

  /** A start again claims the thread's work: from now its old host hears it was replaced. Refused with no work kept. */
  async replace(p: Extract<WipPutParams, { ask: 'replace' }>): Promise<{ ok: true; commit: string; branch: string | null }> {
    const dir = await this.mirrorOf(p.project)
    if (!dir) throw new Error(`refused: the box has no checkout of project ${p.project}`)
    const commit = await this.refOf(dir, p.thread)
    if (!commit) throw new Error('refused: the box keeps no work of that thread (it never settled on a branch of its own, or it landed)')
    const side = this.readSide(dir, p.thread) ?? { from: '' }
    this.writeSide(dir, p.thread, { ...side, replaced: { by: p.by, at: Date.now() } })
    this.deps.log?.(`wip: ${p.thread} replaced by ${p.by.thread} on ${p.by.host}, asked by ${p.from}`)
    return { ok: true, commit, branch: side.branch ?? null }
  }

  /** One part of the thread's work for the host that starts it again: a pack of what it lacks. */
  async get(p: Extract<WipPutParams, { ask: 'get' }>): Promise<WipGot> {
    const dir = await this.mirrorOf(p.project)
    if (!dir) throw new Error(`refused: the box has no checkout of project ${p.project}`)
    const commit = await this.refOf(dir, p.thread)
    if (!commit) throw new Error('refused: the box keeps no work of that thread')
    const side = this.readSide(dir, p.thread)
    for (const [k, v] of this.outgoing) if (Date.now() - v.at > 10 * 60_000) this.outgoing.delete(k)
    const key = `${p.from}:${p.thread}:${p.getId}`
    let out = this.outgoing.get(key)
    if (!out) {
      // Only what the asker names and the mirror holds is left out: an unknown commit would fail the walk.
      const have = (await this.have(p.project, p.have)).filter((h) => h !== commit)
      const held = p.have.includes(commit)
      const pack = held ? Buffer.alloc(0) : await this.bare(dir, ['pack-objects', '--revs', '--thin', '--stdout', '-q'], { input: [commit, ...have.map((h) => `^${h}`)].join('\n') + '\n', timeoutMs: 300_000 })
      if (pack.length > WIP_PACK_CAP) throw new Error('refused: the work is over what one fetch carries')
      out = { pack, at: Date.now() }
      this.outgoing.set(key, out)
    }
    const parts = out.pack.length ? Math.ceil(out.pack.length / WIP_CHUNK_BYTES) : 0
    if (p.part >= parts - 1) this.outgoing.delete(key)
    return {
      commit,
      head: side?.head ?? commit,
      branch: side?.branch ?? null,
      notes: side?.notes ?? null,
      parts,
      part: p.part,
      data: out.pack.subarray(p.part * WIP_CHUNK_BYTES, (p.part + 1) * WIP_CHUNK_BYTES).toString('base64')
    }
  }

  /** Which of a host's threads were replaced while it was away. */
  async state(p: Extract<WipPutParams, { ask: 'state' }>): Promise<{ replaced: WipReplaced[] }> {
    const replaced: WipReplaced[] = []
    for (const t of p.threads) {
      const side = await this.sideOf(t.project, t.thread)
      if (side?.replaced) replaced.push({ thread: t.thread, ...side.replaced })
    }
    return { replaced }
  }

  /** The thread landed or was archived: its ref goes, and git's own housekeeping takes what nothing names. */
  async drop(project: string, thread: string): Promise<{ ok: true }> {
    if (!WIP_THREAD.test(thread)) throw new Error('wip.put: bad thread id')
    const dir = await this.mirrorOf(project)
    if (!dir) return { ok: true }
    await this.bare(dir, ['update-ref', '-d', `${WIP_REF_PREFIX}${thread}`]).catch(() => undefined)
    // Who replaced it stays: its old host may not have heard yet.
    if (!this.readSide(dir, thread)?.replaced) this.writeSide(dir, thread, null)
    await this.bare(dir, ['gc', '--auto', '-q']).catch(() => undefined)
    return { ok: true }
  }

  /** The box's side of a `wip.put`. */
  handle(p: WipPutParams): Promise<unknown> {
    if (p.ask === 'have') return this.have(p.project, p.candidates).then((have) => ({ have }))
    if (p.ask === 'put') return this.put(p)
    if (p.ask === 'replace') return this.replace(p)
    if (p.ask === 'get') return this.get(p)
    if (p.ask === 'state') return this.state(p)
    return this.drop(p.project, p.thread)
  }
}

// ── the sender, on every host ───────────────────────────────────────────

export interface WipBox {
  request: (params: WipPutParams) => Promise<unknown>
  /** The box itself, in this process: its mirror borrows the objects a snapshot here writes, so nothing is packed. */
  local?: boolean
}

/** Snapshots and sends at once on one host, whatever the threads: a batch settling together waits in line. */
export const WIP_AT_ONCE = 2

export interface WipRefsDeps {
  environmentId: string
  /** The box's side, reached over the link (a Mac or a PC) or in this process (the box itself); null while out of reach. */
  box: () => WipBox | null
  /** The project key the box knows a thread's project by: its link id, or on the box its id; null to skip. */
  projectOf: (meta: SessionMeta) => string | null
  get: (id: string) => SessionMeta | null | undefined
  /** The folder the thread works in, a worktree it made among them (moveFolder.ts `keptFolder`), and those whose work stays behind; absent: its cwd. */
  folderOf?: (meta: SessionMeta) => Promise<{ folder: string; left: string[] }>
  getSetting: (key: string) => string | null
  setSetting: (key: string, value: string | null) => void
  /** Every setting under a prefix: the threads sent, which a host back on its link asks about. */
  settingsWithPrefix?: (prefix: string) => Map<string, string>
  /** A thread's notes as they stand (threadNotes.ts), sent with its work. */
  notesOf?: (id: string) => string | null
  /** The box says the thread was started again elsewhere: its host stops it (startAgain.ts `retire`). */
  onReplaced?: (id: string, replaced: WipReplaced) => void
  /** A thread this host already retired as replaced: nothing of it is sent again. */
  isRetired?: (id: string) => boolean
  git?: WipGit
  log?: (line: string) => void
  debounceMs?: number
  /** At most this many snapshots at once (`WIP_AT_ONCE`). */
  atOnce?: number
}

interface Sent {
  project: string
  head: string
  tree: string
  commit: string
  /** The notes sent with it: a change to them alone is sent too. */
  notes?: string | null
}

const SENT_PREFIX = 'wip.sent.'
const DROPS_KEY = 'wip.drops'

/** Only ordinary code members may send their work and notes to the batch mirror. */
const isBatchThread = (m: SessionMeta): boolean => !!m.masterId && !m.isMaster && m.scope !== 'work' && !protectedBatchThread(m)

export class WipRefs {
  private readonly last = new Map<string, SessionStatus>()
  private readonly timers = new Map<string, NodeJS.Timeout>()
  private readonly running = new Map<string, Promise<void>>()
  private readonly again = new Set<string>()
  /** Sends in flight, and those waiting for one of the `atOnce` slots. */
  private active = 0
  private readonly queue: (() => void)[] = []
  private readonly git: WipGit

  constructor(private readonly deps: WipRefsDeps) {
    this.git = deps.git ?? wipGit
  }

  private log(line: string): void {
    this.deps.log?.(`wip: ${line}`)
  }

  private sentOf(id: string): Sent | null {
    const raw = this.deps.getSetting(`${SENT_PREFIX}${id}`)
    try {
      return raw ? (JSON.parse(raw) as Sent) : null
    } catch {
      return null
    }
  }

  /** Every row change (registry.onMeta): a batch thread that settles is sent; one archived has its ref dropped. */
  onMeta(m: SessionMeta): void {
    const before = this.last.get(m.id)
    this.last.set(m.id, m.status)
    if (m.archived) return void this.drop(m.id)
    if (!isBatchThread(m) || !before || !BUSY.has(before) || !SETTLED.has(m.status)) return
    clearTimeout(this.timers.get(m.id))
    const timer = setTimeout(() => {
      this.timers.delete(m.id)
      void this.send(m.id)
    }, this.deps.debounceMs ?? 2_000)
    timer.unref?.()
    this.timers.set(m.id, timer)
  }

  /** Snapshot a thread now and send what is new; one at a time a thread, a settle during a send runs once after it. */
  send(id: string): Promise<void> {
    const busy = this.running.get(id)
    if (busy) {
      this.again.add(id)
      return busy
    }
    const run = this.inLine(() => this.sendNow(id))
      .catch((err: Error) => this.log(`${id}: ${err.message}`))
      .finally(() => {
        this.running.delete(id)
        if (this.again.delete(id)) void this.send(id)
      })
    this.running.set(id, run)
    return run
  }

  /** Runs `fn` once fewer than `atOnce` sends run. */
  private async inLine(fn: () => Promise<void>): Promise<void> {
    if (this.active >= (this.deps.atOnce ?? WIP_AT_ONCE)) await new Promise<void>((go) => this.queue.push(go))
    else this.active++
    try {
      await fn()
    } finally {
      const next = this.queue.shift()
      if (next) next()
      else this.active--
    }
  }

  private async sendNow(id: string): Promise<void> {
    // A protected message can arrive while Git runs or while the box answers.
    const eligible = () => {
      const row = this.deps.get(id)
      return row && !row.archived && isBatchThread(row) && !this.deps.isRetired?.(id) ? row : null
    }
    const meta = eligible()
    if (!meta) return
    const project = this.deps.projectOf(meta)
    if (!project) return
    const box = this.deps.box()
    if (!box) return
    const { folder, left } = (await this.deps.folderOf?.(meta)) ?? { folder: meta.cwd, left: [] }
    const snap = await snapshot(folder, this.git)
    if (!snap || !eligible()) return
    const sent = this.sentOf(id)
    // Work the copy does not hold is named in the notes that go with it: whoever takes over reads them.
    const behind = left.length ? `\n\n## Not copied\n\nWork in ${left.join(', ')} is on its first computer alone.\n` : ''
    const own = this.deps.notesOf?.(id) ?? null
    const notes = own === null && !behind ? null : (own ?? '').slice(0, WIP_NOTES_MAX - behind.length) + behind
    // Nothing changed since the last send: nothing goes.
    if (sent && sent.project === project && sent.head === snap.head && sent.tree === snap.tree && (sent.notes ?? null) === notes) return
    if (snap.leftOut.length) this.log(`${id}: left out ${snap.leftOut.length} secret file${snap.leftOut.length === 1 ? '' : 's'}`)
    const from = this.deps.environmentId
    const ask = async (candidates: string[]) => ((await box.request({ ask: 'have', from, project, thread: id, candidates })) as { have: string[] }).have
    // On the box the snapshot's objects are the mirror's already when the thread's repository is the checkout it
    // borrows from (a worktree of it): asked first, it is set with no pack, no candidates walked.
    let have = box.local ? await ask([snap.commit]) : []
    if (!have.includes(snap.commit)) {
      const candidates = [...new Set([snap.commit, ...(await candidatesOf(folder, snap.head, sent?.project === project ? sent.commit : null, this.git))])].slice(0, WIP_CANDIDATES_MAX)
      if (!eligible()) return
      have = await ask(candidates)
    }
    if (!eligible()) return
    const sendId = randomUUID()
    const side = { head: snap.head, branch: snap.branch, ...(notes !== null ? { notes } : {}) }
    let answer: { replaced?: WipReplaced } | undefined
    if (have.includes(snap.commit)) {
      answer = (await box.request({ ask: 'put', from, project, thread: id, commit: snap.commit, base: [], sendId, part: 0, parts: 0, data: '', ...side })) as typeof answer
    } else {
      const pack = await packOf(folder, snap.commit, have, this.git)
      if (pack.length > WIP_PACK_CAP) return this.log(`${id}: ${Math.round(pack.length / 1048576)} MiB is over what a snapshot carries; not sent`)
      const parts = Math.max(1, Math.ceil(pack.length / WIP_CHUNK_BYTES))
      for (let part = 0; part < parts; part++) {
        if (!eligible()) return
        const data = pack.subarray(part * WIP_CHUNK_BYTES, (part + 1) * WIP_CHUNK_BYTES).toString('base64')
        answer = (await box.request({ ask: 'put', from, project, thread: id, commit: snap.commit, base: have, sendId, part, parts, data, ...side })) as typeof answer
        if (answer?.replaced) break
      }
    }
    // Started again elsewhere while this host was away: the box kept the work its replacement took, and this one stops.
    if (answer?.replaced) return this.deps.onReplaced?.(id, answer.replaced)
    this.deps.setSetting(`${SENT_PREFIX}${id}`, JSON.stringify({ project, head: snap.head, tree: snap.tree, commit: snap.commit, notes } satisfies Sent))
  }

  /** The box as this host reaches it now (over the link, or in this process on the box); null while out of reach. */
  boxNow(): WipBox | null {
    return this.deps.box()
  }

  /** What this host last sent of a thread: the commit the box holds, which its replacement started from. */
  lastSent(id: string): { project: string; commit: string } | null {
    const sent = this.sentOf(id)
    return sent ? { project: sent.project, commit: sent.commit } : null
  }

  /** Back on the link to the box: ask which threads this host sent were started again elsewhere meanwhile, and stop those. */
  async checkReplaced(): Promise<void> {
    const box = this.deps.box()
    if (!box || !this.deps.settingsWithPrefix) return
    const threads: { project: string; thread: string }[] = []
    for (const [key, raw] of this.deps.settingsWithPrefix(SENT_PREFIX)) {
      const id = key.slice(SENT_PREFIX.length)
      if (!WIP_THREAD.test(id) || this.deps.isRetired?.(id)) continue
      try {
        threads.push({ project: (JSON.parse(raw) as Sent).project, thread: id })
      } catch {
        continue
      }
    }
    for (let i = 0; i < threads.length; i += 500) {
      try {
        const { replaced } = (await box.request({ ask: 'state', from: this.deps.environmentId, threads: threads.slice(i, i + 500) })) as { replaced: WipReplaced[] }
        for (const r of replaced) this.deps.onReplaced?.(r.thread, r)
      } catch (err) {
        return this.log(`the replaced threads were not asked (${(err as Error).message})`)
      }
    }
  }

  /** The thread landed or was archived: the box forgets its work in progress (kept to retry while the box is out of reach). */
  async drop(id: string): Promise<void> {
    const sent = this.sentOf(id)
    if (!sent) return
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
    const drops = this.drops()
    if (!drops.includes(id)) this.deps.setSetting(DROPS_KEY, JSON.stringify([...drops, id]))
    await this.flush()
  }

  private drops(): string[] {
    try {
      return JSON.parse(this.deps.getSetting(DROPS_KEY) ?? '[]') as string[]
    } catch {
      return []
    }
  }

  /** Send every owed drop (at a drop, and when the link to the box comes up). */
  async flush(): Promise<void> {
    const box = this.deps.box()
    if (!box) return
    for (const id of this.drops()) {
      const sent = this.sentOf(id)
      try {
        if (sent) await box.request({ ask: 'drop', from: this.deps.environmentId, project: sent.project, thread: id })
        this.deps.setSetting(`${SENT_PREFIX}${id}`, null)
        const left = this.drops().filter((d) => d !== id)
        this.deps.setSetting(DROPS_KEY, left.length ? JSON.stringify(left) : null)
      } catch (err) {
        this.log(`${id}: drop not sent (${(err as Error).message})`)
        return
      }
    }
  }

  close(): void {
    for (const t of this.timers.values()) clearTimeout(t)
    this.timers.clear()
  }
}
