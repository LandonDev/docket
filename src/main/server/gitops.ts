import { execFileChildBudgeted } from './spawnBudget'
import { constants as fsConstants } from 'node:fs'
import { access, link, lstat, mkdir, open, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { extname, isAbsolute, join, resolve } from 'node:path'
import { APP_DIR_PATHSPEC } from './appDir'
import { MEDIA_SCRATCH_DIR, fsMedia } from './media'
import type {
  FsMedia, GitBranches, GitChangedFile, GitDiffIndex, GitDiffStats, GitFileDiff, GitFileMedia,
  GitLogEntry, GitRangeContext, GitStagedContext
} from '@shared/contract-fsgit'

const MAX_TEXT_BYTES = 8 * 1024 * 1024
const rootPath = (cwd: string): string => resolve(cwd === '~' ? homedir() : cwd.startsWith('~/') ? join(homedir(), cwd.slice(2)) : cwd)

/**
 * The read cache behind the wire's `git.diffIndex` and `git.branches`
 * (`gitDiffIndexCached`, `gitBranchesCached`; the host's own readers, the
 * checkpoint store among them, call the plain functions and always see the
 * tree as it is): a repeat ask for the same checkout answers from a fresh
 * answer while nothing of the repository moved. A
 * 48-row board asks diffIndex once per row on every refresh, each ask five
 * or six git children; with the cache a refresh costs one run per repo.
 * The stamp is read with no child at all: the mtimes of the git dir's
 * HEAD, index and reflog (any commit, checkout or reset touches logs/HEAD)
 * and the common dir's packed-refs and refs/heads (a branch made or
 * deleted), found by walking up to `.git` as git itself does. A stamp that
 * moved is a miss at once; an unchanged one serves for `gitCacheTtl.ms`
 * (an untracked file appearing moves nothing in the git dir, so the window
 * is short). Concurrent asks for one checkout share the run in flight, and
 * a rejected run is never kept.
 */
export const gitCacheTtl = { ms: 3_000 }
interface CacheEntry<T> { stamp: string; at: number; value: Promise<T> }
const diffIndexCache = new Map<string, CacheEntry<GitDiffIndex>>()
const branchesCache = new Map<string, CacheEntry<GitBranches>>()
/** The runs the cache saved since boot, for a proof. */
export const gitCacheStats = { hits: 0, misses: 0 }

export function invalidateGitCache(): void {
  diffIndexCache.clear()
  branchesCache.clear()
}

const mtimeOf = async (path: string): Promise<number> => (await stat(path).catch(() => null))?.mtimeMs ?? 0

/** `{ gitDir, commonDir }` of the checkout holding `dir` (a worktree's own dir and the main repository's), null outside any repository. No child process: the `.git` dir or file, walked up as git does. */
export async function gitDirs(dir: string): Promise<{ gitDir: string; commonDir: string } | null> {
  let at = dir
  for (let depth = 0; depth < 64; depth++) {
    const dot = join(at, '.git')
    const s = await stat(dot).catch(() => null)
    if (s?.isDirectory()) return withCommon(dot)
    if (s?.isFile()) {
      const text = await readFile(dot, 'utf8').catch(() => '')
      const m = /^gitdir:\s*(.+?)\s*$/m.exec(text)
      if (m) return withCommon(resolve(at, m[1]))
      return null
    }
    const up = resolve(at, '..')
    if (up === at) return null
    at = up
  }
  return null
}
async function withCommon(gitDir: string): Promise<{ gitDir: string; commonDir: string }> {
  const common = (await readFile(join(gitDir, 'commondir'), 'utf8').catch(() => '')).trim()
  return { gitDir, commonDir: common ? resolve(gitDir, common) : gitDir }
}

/** What the cached answers depend on, as one string; '' outside a repository (never cached). */
export async function gitStamp(cwd: string): Promise<string> {
  const dirs = await gitDirs(rootPath(cwd))
  if (!dirs) return ''
  const parts = await Promise.all([
    mtimeOf(join(dirs.gitDir, 'HEAD')),
    mtimeOf(join(dirs.gitDir, 'index')),
    mtimeOf(join(dirs.gitDir, 'logs', 'HEAD')),
    mtimeOf(join(dirs.commonDir, 'packed-refs')),
    mtimeOf(join(dirs.commonDir, 'refs', 'heads'))
  ])
  return parts.join(':')
}

async function cached<T>(cache: Map<string, CacheEntry<T>>, cwd: string, run: () => Promise<T>): Promise<T> {
  const stamp = await gitStamp(cwd)
  if (!stamp) return run()
  const now = Date.now()
  const hit = cache.get(cwd)
  if (hit && hit.stamp === stamp && now - hit.at < gitCacheTtl.ms) {
    gitCacheStats.hits++
    return hit.value
  }
  gitCacheStats.misses++
  const value = run()
  const entry = { stamp, at: now, value }
  cache.set(cwd, entry)
  value.catch(() => {
    if (cache.get(cwd) === entry) cache.delete(cwd)
  })
  return value
}

/** No shell; stdin stays separate from arguments for index-only hunk staging.
 *  Paths after `--` are literal, except in a call that carries the app
 *  folder's exclusion (its only other pathspec is `.`). */
function run(cwd: string, args: string[], input?: string, extraEnv: Record<string, string> = {}, limits: { maxBuffer?: number; timeout?: number } = {}): Promise<Buffer> {
  return new Promise((resolveOutput, reject) => {
    void execFileChildBudgeted('git', ['--no-pager', '-C', rootPath(cwd), ...args], {
      encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: 120_000, ...limits,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', ...(args.includes('--') && !args.includes(APP_DIR_PATHSPEC) ? { GIT_LITERAL_PATHSPECS: '1' } : {}), ...extraEnv }
    }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(new Error(stderr.toString().trim() || stdout.toString().trim() || error.message), { killed: error.killed }))
      else resolveOutput(stdout as Buffer)
    }).then((child) => {
      child.stdin?.on('error', () => { /* execFile reports early process exit. */ })
      child.stdin?.end(input)
    })
  })
}
const text = async (cwd: string, args: string[]): Promise<string> => (await run(cwd, args)).toString('utf8')
const optional = async (cwd: string, args: string[]): Promise<string | null> => text(cwd, args).catch(() => null)
const value = async (cwd: string, args: string[]): Promise<string | null> => (await optional(cwd, args))?.trim() || null
const checked = async (cwd: string, args: string[]): Promise<void> => { await run(cwd, args) }
const headBranch = (cwd: string): Promise<string | null> => value(cwd, ['symbolic-ref', '--short', 'HEAD'])
const branch = async (cwd: string): Promise<string | null> => (await headBranch(cwd)) ?? value(cwd, ['rev-parse', '--short', 'HEAD'])
const isWorkTree = async (cwd: string): Promise<boolean> => (await value(cwd, ['rev-parse', '--is-inside-work-tree'])) === 'true'
const refExists = async (cwd: string, ref: string): Promise<boolean> => (await optional(cwd, ['show-ref', '--verify', '--quiet', ref])) !== null
/** The checkout below the project cwd, less the app's own folder. */
const CHANGES = ['--', '.', APP_DIR_PATHSPEC]

function repoPath(relative: string): string {
  const rel = relative.replace(/\\/g, '/')
  if (!rel || isAbsolute(rel) || rel.split('/').some((p) => !p || p === '..') || rel.includes('\0')) throw new Error('Invalid path')
  return rel
}
async function requireRepo(cwd: string): Promise<void> {
  if (!(await isWorkTree(cwd))) throw new Error('Not a git repository')
}
async function remoteName(cwd: string): Promise<string | null> {
  const names = (await value(cwd, ['remote']))?.split('\n') ?? []
  return names.includes('origin') ? 'origin' : names[0] ?? null
}
async function defaultBranch(cwd: string, remote: string | null): Promise<string | null> {
  if (remote) {
    const head = await value(cwd, ['symbolic-ref', '--short', `refs/remotes/${remote}/HEAD`])
    if (head) return head.slice(head.indexOf('/') + 1)
    for (const name of ['main', 'master']) if (await refExists(cwd, `refs/remotes/${remote}/${name}`)) return name
  }
  for (const name of ['main', 'master']) if (await refExists(cwd, `refs/heads/${name}`)) return name
  return null
}
async function aheadBehind(cwd: string, base: string): Promise<{ ahead: number; behind: number }> {
  const counts = (await value(cwd, ['rev-list', '--left-right', '--count', `${base}...HEAD`]))?.split(/\s+/).map(Number)
  return { ahead: counts?.[1] ?? 0, behind: counts?.[0] ?? 0 }
}

interface FileAcc { additions: number; deletions: number; staged: boolean; unstaged: boolean; untracked: boolean }
function entry(files: Map<string, FileAcc>, rel: string): FileAcc {
  let acc = files.get(rel)
  if (!acc) { acc = { additions: 0, deletions: 0, staged: false, unstaged: false, untracked: false }; files.set(rel, acc) }
  return acc
}
function addNumstat(output: string, files: Map<string, FileAcc>): void {
  const fields = output.split('\0')
  for (let i = 0; i < fields.length; i++) {
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(fields[i])
    if (!match) continue
    // -z rename records carry old/new names in the next two fields.
    const rel = match[3] || fields[(i += 2)]
    if (!rel) continue
    const acc = entry(files, rel)
    acc.additions += match[1] === '-' ? 0 : Number(match[1])
    acc.deletions += match[2] === '-' ? 0 : Number(match[2])
  }
}
async function limitedFile(path: string, limit: number): Promise<{ bytes: Buffer; tooLarge: boolean }> {
  const file = await open(path, 'r')
  try {
    const meta = await file.stat()
    if (!meta.isFile()) return { bytes: Buffer.alloc(0), tooLarge: false }
    const bytes = Buffer.alloc(Math.min(meta.size, limit + 1))
    let length = 0
    while (length < bytes.length) {
      const result = await file.read(bytes, length, bytes.length - length, null)
      if (!result.bytesRead) break
      length += result.bytesRead
    }
    return { bytes: bytes.subarray(0, length), tooLarge: meta.size > limit || length > limit }
  } finally { await file.close() }
}
/** Line counts of untracked files, reused while a file's size and mtime hold:
 *  a checkout with hundreds of untracked files is re-indexed after every tool
 *  result, and almost none of them changed since the last run. */
const untrackedLines = new Map<string, { size: number; mtimeMs: number; lines: number }>()
const UNTRACKED_CACHE_MAX = 50_000
async function untrackedLineCount(path: string): Promise<number> {
  const meta = await stat(path)
  if (!meta.isFile()) return 0
  const hit = untrackedLines.get(path)
  if (hit && hit.size === meta.size && hit.mtimeMs === meta.mtimeMs) return hit.lines
  let lines = 0
  const { bytes, tooLarge } = await limitedFile(path, 1024 * 1024)
  if (!tooLarge && bytes.length && !bytes.includes(0)) {
    lines = bytes.reduce((n, b) => n + Number(b === 10), 0) + Number(bytes.at(-1) !== 10)
  }
  if (untrackedLines.size >= UNTRACKED_CACHE_MAX) untrackedLines.clear()
  untrackedLines.set(path, { size: meta.size, mtimeMs: meta.mtimeMs, lines })
  return lines
}
/** `git status --porcelain=v2 --branch` in one spawn: every tracked change
 *  with its staged/unstaged split and status letter, the untracked list,
 *  the branch, its upstream and the ahead/behind counts — what took
 *  ls-files, three diffs, rev-parse, rev-list and symbolic-ref before. */
interface StatusInfo { head: string | null; upstream: string | null; ab: { ahead: number; behind: number } | null; commit?: string; ignored?: Buffer }
/** One field of a whole `status --porcelain=v2 -z` answer: a header, a path no commit has, a change with its eight facts, a conflict with its ten. */
const STATUS_FIELD = /^(?:# |[?!] [^]|1 (?:[^ ]+ ){7}[^]|u (?:[^ ]+ ){9}[^])/
/** Throws unless `out` is all of a `status --porcelain=v2 -z --branch` answer: it opens with the branch, so an empty one
 *  is no "nothing changed", and every field is one git writes, the last one ended. */
export function wholeStatus(out: string): string {
  if (!out.startsWith('# branch.') || !out.endsWith('\0') || !out.slice(0, -1).split('\0').every((field) => STATUS_FIELD.test(field))) {
    throw new Error('git status gave no whole answer')
  }
  return out
}
/** What git may spend on naming the ignored files, and how long a checkout where it took more is not asked again. */
export const ignoredAsk = { ms: 5_000, bytes: 16 * 1024 * 1024, restMs: 10 * 60_000 }
const resting = new Map<string, number>()
/** There are too many to name in this checkout: the next asks go without them. */
export const restIgnored = (cwd: string): void => void resting.set(rootPath(cwd), Date.now() + ignoredAsk.restMs)
/** A whole status with the ignored files' names, as git's own bytes. Undefined when git failed, was cut off or took too
 *  long, which is never the same as no ignored files. */
async function withIgnored(cwd: string, args: string[]): Promise<{ out: string; ignored: Buffer } | undefined> {
  if ((resting.get(rootPath(cwd)) ?? 0) > Date.now()) return undefined
  resting.delete(rootPath(cwd))
  try {
    const all = await run(cwd, args, undefined, {}, { timeout: ignoredAsk.ms, maxBuffer: ignoredAsk.bytes })
    // git writes them last.
    const at = all.indexOf('\0! ') + 1 || all.length
    if (all.at(-1) !== 0) return undefined
    return { out: wholeStatus(all.toString('utf8', 0, at)), ignored: all.subarray(at) }
  } catch (error) {
    if ((error as { killed?: boolean }).killed) restIgnored(cwd)
    return undefined
  }
}
async function status(cwd: string, files: Map<string, FileAcc>, statuses: Map<string, string>, whole = false, ignored = false): Promise<StatusInfo> {
  const args = (...more: string[]): string[] => ['status', '--porcelain=v2', '-z', '--branch', '--no-renames', '--untracked-files=all', ...more, '--', APP_DIR_PATHSPEC]
  const named = ignored ? await withIgnored(cwd, args('--ignored=matching')) : undefined
  const out = named?.out ?? (whole ? wholeStatus(await text(cwd, args())) : (await optional(cwd, args())) ?? '')
  const info: StatusInfo = { head: null, upstream: null, ab: null, ignored: named?.ignored }
  for (const field of out.split('\0')) {
    if (field.startsWith('# branch.head ')) info.head = field.slice(14)
    else if (field.startsWith('# branch.oid ')) info.commit = field.slice(13)
    else if (field.startsWith('# branch.upstream ')) info.upstream = field.slice(18)
    else if (field.startsWith('# branch.ab ')) {
      const m = /^\+(\d+) -(\d+)$/.exec(field.slice(12))
      if (m) info.ab = { ahead: Number(m[1]), behind: Number(m[2]) }
    } else if (field.startsWith('? ')) entry(files, field.slice(2)).untracked = true
    else if (field.startsWith('1 ') || field.startsWith('u ')) {
      const unmerged = field[0] === 'u'
      const parts = field.split(' ')
      const [x, y] = parts[1]
      const rel = parts.slice(unmerged ? 10 : 8).join(' ')
      const acc = entry(files, rel)
      acc.staged = unmerged || x !== '.'
      acc.unstaged = unmerged || y !== '.'
      statuses.set(rel, y === 'D' || (x === 'D' && y === '.') ? 'deleted' : x === 'A' || y === 'A' ? 'added' : 'modified')
    }
  }
  return info
}
async function changes(cwd: string): Promise<{ files: Map<string, FileAcc>; statuses: Map<string, string>; info: StatusInfo }> {
  const files = new Map<string, FileAcc>()
  const statuses = new Map<string, string>()
  const head = await optional(cwd, ['diff', '--no-ext-diff', '--numstat', '-z', 'HEAD', ...CHANGES])
  if (head !== null) addNumstat(head, files)
  else for (const base of [[], ['--cached']]) addNumstat((await optional(cwd, ['diff', '--no-ext-diff', '--numstat', '-z', ...base, ...CHANGES])) ?? '', files)
  const info = await status(cwd, files, statuses)
  for (const [rel, acc] of files) {
    if (!acc.untracked || acc.additions) continue
    try {
      acc.additions = await untrackedLineCount(join(rootPath(cwd), rel))
    } catch { /* Unreadable untracked files still appear, with zero line counts. */ }
  }
  return { files, statuses, info }
}
export async function gitDiffStats(cwd: string): Promise<GitDiffStats> {
  if (!(await isWorkTree(cwd))) return { files: 0, additions: 0, deletions: 0 }
  const { files } = await changes(cwd)
  return { files: files.size, additions: [...files.values()].reduce((n, f) => n + f.additions, 0), deletions: [...files.values()].reduce((n, f) => n + f.deletions, 0) }
}
/** Each side's counts for the files both staged and unstaged: two numstats
 *  limited to those paths, run only when such a file exists, so the common
 *  index spawns nothing more. */
async function sideCounts(cwd: string, partly: string[]): Promise<{ staged: Map<string, FileAcc>; unstaged: Map<string, FileAcc> }> {
  const staged = new Map<string, FileAcc>()
  const unstaged = new Map<string, FileAcc>()
  if (!partly.length) return { staged, unstaged }
  const [cached, worktree] = await Promise.all([
    optional(cwd, ['diff', '--no-ext-diff', '--numstat', '-z', '--cached', '--', ...partly]),
    optional(cwd, ['diff', '--no-ext-diff', '--numstat', '-z', '--', ...partly])
  ])
  addNumstat(cached ?? '', staged)
  addNumstat(worktree ?? '', unstaged)
  return { staged, unstaged }
}
const countsOf = (acc: FileAcc | undefined): { additions: number; deletions: number } => ({ additions: acc?.additions ?? 0, deletions: acc?.deletions ?? 0 })
export function gitDiffIndexCached(cwd: string): Promise<GitDiffIndex> {
  return cached(diffIndexCache, cwd, async () => {
    const started = Date.now()
    const out = await gitDiffIndex(cwd)
    if (Date.now() - started >= indexRefresh.slowMs) refreshIndexLater(cwd)
    return out
  })
}

/**
 * Our reads run with GIT_OPTIONAL_LOCKS=0, so `git status` never writes back
 * the stat data it refreshed: a file touched but unchanged (a rewrite with the
 * same bytes, a checkout elsewhere) is read and hashed again on every poll,
 * until his own git writes the index. After a slow status, at most once a
 * minute a repository, `saveIndexRefresh` writes it for him, without ever
 * holding index.lock: `git update-index -q --refresh` runs on a hard link of
 * the index (GIT_INDEX_FILE), which git replaces with a new file, and that file
 * is renamed over the index only if no index.lock exists and the index is still
 * the file linked. Skipped in a linked worktree, on Windows and where the git
 * dir is not writable.
 */
export const indexRefresh = { slowMs: 250, everyMs: 60_000 }
const indexRefreshAt = new Map<string, number>()
let indexRefreshSeq = 0

function refreshIndexLater(cwd: string): void {
  const now = Date.now()
  if (now - (indexRefreshAt.get(cwd) ?? -Infinity) < indexRefresh.everyMs) return
  indexRefreshAt.set(cwd, now)
  if (indexRefreshAt.size > 1_000) indexRefreshAt.delete(indexRefreshAt.keys().next().value!)
  void saveIndexRefresh(cwd).catch(() => {})
}

const sameStat = (a: { ino: number; size: number; mtimeMs: number }, b: { ino: number; size: number; mtimeMs: number }): boolean =>
  a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs

/** `beforeSwap` is a test's way into the window between the refresh and the rename. */
export async function saveIndexRefresh(cwd: string, beforeSwap?: () => Promise<void>): Promise<'saved' | 'clean' | 'skipped' | 'raced'> {
  if (process.platform === 'win32') return 'skipped'
  const dirs = await gitDirs(rootPath(cwd))
  if (!dirs || dirs.gitDir !== dirs.commonDir) return 'skipped'
  const index = join(dirs.gitDir, 'index')
  const lock = `${index}.lock`
  const linked = await stat(index).catch(() => null)
  if (!linked?.isFile() || (await stat(lock).catch(() => null))) return 'skipped'
  if (!(await access(dirs.gitDir, fsConstants.W_OK).then(() => true, () => false))) return 'skipped'
  const temp = join(dirs.gitDir, `index.docket-refresh-${process.pid}-${++indexRefreshSeq}`)
  try {
    await link(index, temp)
    // -q: files changed for real are left as they are; only stat data is written.
    await run(cwd, ['update-index', '-q', '--refresh'], undefined, { GIT_INDEX_FILE: temp })
    const fresh = await stat(temp)
    if (fresh.ino === linked.ino) return 'clean'
    await beforeSwap?.()
    const now = await stat(index).catch(() => null)
    if (!now || !sameStat(now, linked) || (await stat(lock).catch(() => null))) return 'raced'
    await rename(temp, index)
    return 'saved'
  } finally {
    await unlink(temp).catch(() => {})
    await unlink(`${temp}.lock`).catch(() => {})
  }
}
/** Every changed file, from one `git status` alone: the commit it was read at (`(initial)` for none), no line counts, and,
 *  asked for, the `ignored` files as git writes them (checkpointNames.ts); undefined where git did not name them all. */
export interface WholeIndex { files: GitChangedFile[]; commit: string; ignored?: Buffer }
/** For a caller to whom "nothing changed" and "no answer" are not the same (checkpoint.ts): it throws where git fails. */
export async function gitWholeIndex(cwd: string, { ignored = false } = {}): Promise<WholeIndex> {
  const files = new Map<string, FileAcc>()
  const statuses = new Map<string, string>()
  const info = await status(cwd, files, statuses, true, ignored)
  const root = rootPath(cwd)
  const out = [...files].map(([relative, { staged, unstaged, untracked }]): GitChangedFile =>
    ({ path: join(root, relative), relative, status: untracked ? 'untracked' : statuses.get(relative)!, additions: 0, deletions: 0, staged, unstaged: untracked || unstaged }))
  return { files: out.sort((a, b) => (a.relative < b.relative ? -1 : a.relative > b.relative ? 1 : 0)), commit: info.commit ?? '', ignored: info.ignored }
}
/** A git that fails reads as an empty checkout here, as the panels want it. */
export async function gitDiffIndex(cwd: string): Promise<GitDiffIndex> {
  const { files, statuses, info } = await changes(cwd)
  const partly = [...files].filter(([, acc]) => acc.staged && acc.unstaged && !acc.untracked).map(([rel]) => rel)
  const sides = await sideCounts(cwd, partly)
  const out: GitChangedFile[] = []
  for (const [relative, acc] of files) {
    const path = join(rootPath(cwd), relative)
    const split = acc.staged && acc.unstaged && !acc.untracked
      ? { stagedCounts: countsOf(sides.staged.get(relative)), unstagedCounts: countsOf(sides.unstaged.get(relative)) }
      : {}
    out.push({ path, relative, status: acc.untracked ? 'untracked' : statuses.get(relative) ?? ((await stat(path).catch(() => null)) ? 'modified' : 'deleted'), additions: acc.additions, deletions: acc.deletions, staged: acc.staged, unstaged: acc.untracked || acc.unstaged, ...split })
  }
  out.sort((a, b) => a.relative < b.relative ? -1 : a.relative > b.relative ? 1 : 0)
  const remote = await remoteName(cwd)
  const upstream = info.upstream
  const defaultName = await defaultBranch(cwd, remote)
  const defaultRef = remote && defaultName ? `${remote}/${defaultName}` : null
  const counts = upstream ? info.ab ?? { ahead: 0, behind: 0 } : defaultRef ? await aheadBehind(cwd, defaultRef) : { ahead: 0, behind: 0 }
  const aheadOfDefault = defaultRef && defaultRef !== upstream ? (await aheadBehind(cwd, defaultRef)).ahead : counts.ahead
  const head = info.head && info.head !== '(detached)' ? info.head : await branch(cwd)
  return { branch: head, files: out, additions: out.reduce((n, f) => n + f.additions, 0), deletions: out.reduce((n, f) => n + f.deletions, 0), remote, upstream, defaultBranch: defaultName, ...counts, aheadOfDefault }
}
/** A ref a caller named, never a flag nor a path. */
export function gitRef(ref: string): string {
  if (!ref || ref.startsWith('-') || ref.includes(':') || /\s/.test(ref)) throw new Error('Invalid ref')
  return ref
}
/** Which of `files` (names below `cwd`) HEAD holds, a submodule too. cat-file answers for each by name, a missing one as
 *  well, so a "no" is git's word and never its silence: throws unless every one is answered. HEAD's tree must say no as
 *  well, since cat-file calls a submodule missing, and a file whose bytes a partial clone lacks. */
export async function gitHeadFiles(cwd: string, files: readonly string[]): Promise<Set<string>> {
  if (!files.length) return new Set()
  const asks = files.map((file) => `HEAD:./${file}`)
  const answers = (await run(cwd, ['cat-file', '--batch-check=%(objecttype)'], `${asks.join('\n')}\n`)).toString('utf8').split('\n')
  if (answers.pop() !== '' || answers.length !== asks.length) throw new Error('git cat-file gave no whole answer')
  const held = new Set<string>()
  for (const [i, answer] of answers.entries()) {
    if (answer === 'blob') held.add(files[i])
    else if (answer !== `${asks[i]} missing` && !/^[a-z]+$/.test(answer)) throw new Error('git cat-file gave no whole answer')
  }
  const rest = files.filter((file) => !held.has(file))
  // A HEAD with no commit has no tree to ask; that it has none is the status's word.
  if (!rest.length || wholeStatus(await text(cwd, ['status', '--porcelain=v2', '-z', '--branch', '--no-renames', '--untracked-files=no'])).startsWith('# branch.oid (initial)\0')) return held
  for (const name of (await text(cwd, ['ls-tree', '-r', '--name-only', '-z', 'HEAD', '--', ...rest])).split('\0')) if (rest.includes(name)) held.add(name)
  return held
}
export async function gitFileDiff(cwd: string, relative: string, base = 'index'): Promise<GitFileDiff> {
  relative = repoPath(relative)
  gitRef(base)
  await requireRepo(cwd)
  const path = join(rootPath(cwd), relative)
  const prefix = (await value(cwd, ['rev-parse', '--show-prefix'])) ?? ''
  const spec = `${base === 'index' ? '' : base}:${prefix}${relative}`
  const size = await value(cwd, ['cat-file', '-s', spec])
  const inIndex = size !== null
  const originalTooLarge = Number(size) > MAX_TEXT_BYTES
  const original = inIndex && !originalTooLarge ? await run(cwd, ['cat-file', '-p', spec]) : Buffer.alloc(0)
  const current = await limitedFile(path, MAX_TEXT_BYTES).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'EISDIR') return { bytes: Buffer.alloc(0), tooLarge: false }
    throw error
  })
  const meta = await stat(path).catch(() => null)
  const binary = original.includes(0) || current.bytes.includes(0)
  const tooLarge = originalTooLarge || current.tooLarge
  return { path, relative, status: !inIndex ? (meta?.isFile() ? 'untracked' : 'deleted') : !meta ? 'deleted' : 'modified', original: binary || tooLarge ? '' : original.toString('utf8'), current: binary || tooLarge ? '' : current.bytes.toString('utf8'), binary, tooLarge }
}
/**
 * The media review: the file's git side (the index by default, or any ref)
 * materialised under MEDIA_SCRATCH_DIR, named by blob hash so a revisit
 * costs nothing, and both sides described as media the file host will
 * serve. `original` is null for an untracked file, `current` for a deleted one.
 */
export async function gitFileMedia(cwd: string, relative: string, base = 'index'): Promise<GitFileMedia> {
  relative = repoPath(relative)
  gitRef(base)
  await requireRepo(cwd)
  const path = join(rootPath(cwd), relative)
  const prefix = (await value(cwd, ['rev-parse', '--show-prefix'])) ?? ''
  const spec = `${base === 'index' ? '' : base}:${prefix}${relative}`
  const hash = await value(cwd, ['rev-parse', '--verify', '--quiet', spec])
  let original: FsMedia | null = null
  if (hash) {
    const scratch = join(MEDIA_SCRATCH_DIR, `${hash}${extname(relative)}`)
    if (!(await stat(scratch).catch(() => null))) {
      await mkdir(MEDIA_SCRATCH_DIR, { recursive: true })
      const bytes = await run(cwd, ['cat-file', '-p', spec])
      const tmp = `${scratch}.${process.pid}.part`
      await writeFile(tmp, bytes)
      await rename(tmp, scratch)
    }
    original = await fsMedia(scratch)
  }
  return { original, current: await fsMedia(path) }
}
export async function gitStageFile(cwd: string, relative: string): Promise<void> { await checked(cwd, ['add', '--', repoPath(relative)]) }
export async function gitStageContents(cwd: string, relative: string, contents: string): Promise<void> {
  relative = repoPath(relative)
  if (Buffer.byteLength(contents) > MAX_TEXT_BYTES) throw new Error('File too large')
  const hash = (await run(cwd, ['hash-object', '-w', '--path', relative, '--stdin'], contents)).toString().trim()
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash)) throw new Error('git hash-object returned an invalid hash')
  const mode = (await value(cwd, ['ls-files', '--stage', '--', relative]))?.match(/^\d{6}/)?.[0] ?? '100644'
  const prefix = (await value(cwd, ['rev-parse', '--show-prefix'])) ?? ''
  await checked(cwd, ['update-index', '--add', '--cacheinfo', mode, hash, `${prefix}${relative}`])
}
export async function gitUnstageFile(cwd: string, relative: string): Promise<void> { await checked(cwd, ['restore', '--staged', '--', repoPath(relative)]) }
export async function gitDiscardFile(cwd: string, relative: string): Promise<void> {
  relative = repoPath(relative)
  await requireRepo(cwd)
  if (await optional(cwd, ['ls-files', '--error-unmatch', '--', relative]) === null) {
    const path = join(rootPath(cwd), relative)
    const meta = await lstat(path).catch(() => null)
    if (meta?.isFile() || meta?.isSymbolicLink()) await unlink(path)
    else if (meta) await checked(cwd, ['clean', '-fd', '--', relative])
    return
  }
  await checked(cwd, ['restore', '--worktree', '--', relative])
}
export async function gitStageAll(cwd: string): Promise<void> { await checked(cwd, ['add', '-A', ...CHANGES]) }
export async function gitUnstageAll(cwd: string): Promise<void> { await checked(cwd, ['restore', '--staged', '--', '.']) }
export async function gitCommitStaged(cwd: string, message: string): Promise<void> {
  if (!message.trim()) throw new Error('Commit message cannot be empty')
  await checked(cwd, ['commit', '--cleanup=strip', '-m', message.trim()])
}
export async function gitStagedContext(cwd: string): Promise<GitStagedContext> {
  let summary = (await optional(cwd, ['diff', '--cached', '--stat', ...CHANGES])) ?? ''
  let patch = (await optional(cwd, ['diff', '--cached', '--no-ext-diff', ...CHANGES])) ?? ''
  if (!summary.trim() && !patch.trim()) {
    summary = (await optional(cwd, ['diff', 'HEAD', '--stat', ...CHANGES])) ?? ''
    patch = (await optional(cwd, ['diff', 'HEAD', '--no-ext-diff', ...CHANGES])) ?? ''
    const names = await value(cwd, ['ls-files', '--others', '--exclude-standard', '--', APP_DIR_PATHSPEC])
    if (names) summary += `${summary.trim() ? '\n' : ''}Untracked files:\n${names}`
  }
  if (!summary.trim() && !patch.trim()) throw new Error('No changes to summarize')
  return { branch: await branch(cwd), summary, patch }
}
export async function gitPush(cwd: string): Promise<void> {
  if (await value(cwd, ['rev-parse', '--abbrev-ref', '@{upstream}'])) return checked(cwd, ['push'])
  const remote = await remoteName(cwd)
  if (!remote) throw new Error('No git remote to push to')
  await checked(cwd, ['push', '-u', remote, 'HEAD'])
}
export async function gitPull(cwd: string): Promise<void> { await checked(cwd, ['pull', '--ff-only']) }

/** A checkout as the host facts say it (L4, shared/checkouts.ts): its branch, how far it is from its upstream as last
 *  fetched (null with none), and how many files differ from HEAD. One `git status` says all of it, each ten minutes
 *  on every linked checkout. Read only: GIT_OPTIONAL_LOCKS keeps the index as is. */
export async function gitCheckoutRead(cwd: string): Promise<{ branch: string | null; ahead: number | null; behind: number | null; uncommitted: number }> {
  const out = await text(cwd, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=normal', ...CHANGES]).catch(() => {
    throw new Error('Not a git repository')
  })
  let branch: string | null = null
  let counts: { ahead: number; behind: number } | null = null
  let uncommitted = 0
  const fields = out.split('\0')
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i]
    if (f.startsWith('# branch.head ')) branch = f.slice(14) === '(detached)' ? null : f.slice(14)
    else if (f.startsWith('# branch.ab ')) {
      const [ahead, behind] = f.slice(12).split(' ').map((n) => Math.abs(Number(n)))
      counts = { ahead, behind }
    } else if (/^[12u?] /.test(f)) {
      uncommitted++
      // A rename's or copy's entry is followed by its old path, a field of its own.
      if (f.startsWith('2 ')) i++
    }
  }
  return { branch, ahead: counts?.ahead ?? null, behind: counts?.behind ?? null, uncommitted }
}

async function fetchRemote(cwd: string): Promise<string | null> {
  const upstream = await value(cwd, ['rev-parse', '--abbrev-ref', '@{upstream}'])
  return upstream?.includes('/') ? upstream.slice(0, upstream.indexOf('/')) : remoteName(cwd)
}
/** What `gitFetchQuiet` brings up to date here: the repository's common folder and the remote. Worktrees with the same
 *  answer share those refs, so one fetch serves them all. Null outside a repository and with no remote. */
export async function gitFetchKey(cwd: string): Promise<string | null> {
  const dirs = await gitDirs(rootPath(cwd))
  if (!dirs) return null
  const remote = await fetchRemote(cwd)
  return remote ? `${await realpath(dirs.commonDir)}\0${remote}` : null
}
/** The upstream's remote fetched quietly (L4's fetch each 30 minutes): no prompt, no tags, nothing in the tree moves. */
export async function gitFetchQuiet(cwd: string): Promise<void> {
  await requireRepo(cwd)
  const remote = await fetchRemote(cwd)
  if (!remote) throw new Error('No git remote to fetch from')
  await checked(cwd, ['fetch', '--quiet', '--no-tags', '--prune', remote])
}
export async function gitSync(cwd: string): Promise<void> {
  if (await value(cwd, ['rev-parse', '--abbrev-ref', '@{upstream}'])) {
    await checked(cwd, ['pull', '--no-edit', '--ff'])
    await checked(cwd, ['push'])
  } else await gitPush(cwd)
}
export async function gitRangeContext(cwd: string): Promise<GitRangeContext> {
  const head = await branch(cwd)
  if (!head) throw new Error('Not on a branch')
  const remote = await remoteName(cwd)
  const base = await defaultBranch(cwd, remote)
  if (!base) throw new Error('Could not resolve the default branch')
  const baseRef = remote && await refExists(cwd, `refs/remotes/${remote}/${base}`) ? `${remote}/${base}` : base
  const commitSummary = await text(cwd, ['log', '--format=%s', `${baseRef}..HEAD`])
  const diffSummary = await text(cwd, ['diff', '--stat', `${baseRef}...HEAD`])
  const diffPatch = await text(cwd, ['diff', '--no-ext-diff', `${baseRef}...HEAD`])
  if (!commitSummary.trim() && !diffPatch.trim()) throw new Error('No commits to include in a pull request')
  return { base, head, commitSummary, diffSummary, diffPatch }
}
export function gitBranchesCached(cwd: string): Promise<GitBranches> {
  return cached(branchesCache, cwd, () => gitBranches(cwd))
}
export async function gitBranches(cwd: string): Promise<GitBranches> {
  if (!(await isWorkTree(cwd))) return { current: null, detached: false, branches: [] }
  const currentBranch = await headBranch(cwd)
  const current = currentBranch ?? await value(cwd, ['rev-parse', '--short', 'HEAD'])
  const branches: GitBranches['branches'] = []
  const names = new Set<string>()
  const local = await text(cwd, ['for-each-ref', '--format=%(refname:short)%09%(HEAD)', 'refs/heads'])
  for (const line of local.split('\n').filter(Boolean)) {
    const [name, marker] = line.split('\t')
    names.add(name)
    branches.push({ name, current: marker.trim() === '*', remote: null })
  }
  if (currentBranch && !names.has(currentBranch)) { names.add(currentBranch); branches.push({ name: currentBranch, current: true, remote: null }) }
  const remotes = await text(cwd, ['for-each-ref', '--format=%(refname:short)', 'refs/remotes'])
  for (const full of remotes.split('\n').filter(Boolean)) {
    const slash = full.indexOf('/')
    const remote = full.slice(0, slash)
    const name = full.slice(slash + 1)
    if (slash < 1 || name === 'HEAD' || name.endsWith('/HEAD') || names.has(name)) continue
    branches.push({ name, current: false, remote })
  }
  branches.sort((a, b) => Number(b.current) - Number(a.current) || Number(!!a.remote) - Number(!!b.remote) || a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || (a.remote ?? '').localeCompare(b.remote ?? ''))
  return { current, detached: !currentBranch && !!current, branches }
}
async function branchName(cwd: string, name: string): Promise<string> {
  name = name.trim()
  if (!name) throw new Error('Branch name cannot be empty')
  const normalized = await value(cwd, ['check-ref-format', '--branch', name])
  if (!normalized) throw new Error(`'${name}' is not a valid branch name`)
  return normalized
}
async function switchBranch(cwd: string, args: string[]): Promise<void> {
  try { await checked(cwd, args) } catch (error) {
    if (error instanceof Error && /would be overwritten|commit your changes or stash|please move or remove them before/i.test(error.message)) throw new Error('Your local changes would be overwritten. Commit or stash them first.')
    throw error
  }
}
export async function gitCheckout(cwd: string, name: string, remote?: string | null): Promise<string> {
  await requireRepo(cwd)
  name = await branchName(cwd, name)
  if (await headBranch(cwd) === name) return name
  if (remote?.trim()) {
    if (remote.trim().startsWith('-')) throw new Error('Invalid remote')
    await switchBranch(cwd, ['checkout', '--track', `${remote.trim()}/${name}`])
  } else if (await refExists(cwd, `refs/heads/${name}`)) await switchBranch(cwd, ['checkout', name])
  else {
    const selectedRemote = await remoteName(cwd)
    if (!selectedRemote || !(await refExists(cwd, `refs/remotes/${selectedRemote}/${name}`))) throw new Error(`Branch ${name} not found`)
    await switchBranch(cwd, ['checkout', '--track', `${selectedRemote}/${name}`])
  }
  return name
}
export async function gitCreateBranch(cwd: string, name: string): Promise<string> {
  await requireRepo(cwd)
  name = await branchName(cwd, name)
  if (await refExists(cwd, `refs/heads/${name}`) || await headBranch(cwd) === name) throw new Error(`Branch ${name} already exists`)
  await switchBranch(cwd, ['checkout', '-b', name])
  return name
}
export async function gitStash(cwd: string, message?: string | null): Promise<void> {
  await requireRepo(cwd)
  // The app's folder stays: threads keep writing into it while it is stashed.
  await checked(cwd, ['stash', 'push', '--include-untracked', ...(message?.trim() ? ['-m', message.trim()] : []), '--', APP_DIR_PATHSPEC])
}
export async function gitClone(url: string, parent: string): Promise<string> {
  url = url.trim()
  if (!/^(?:https?:\/\/|git@|ssh:\/\/|git:\/\/)/.test(url)) throw new Error('Enter an https, ssh, or git URL')
  const name = url.replace(/\/+$/, '').replace(/\.git$/, '').split(/[/:]/).at(-1)?.trim()
  if (!name || name === '.' || name === '..' || /[\\/\0]/.test(name)) throw new Error('Could not infer repository name from URL')
  const dest = join(rootPath(parent), name)
  if (await lstat(dest).catch(() => null)) throw new Error(`${dest} already exists`)
  try { await checked(parent, ['clone', '--', url, dest]) } catch (error) {
    throw new Error(error instanceof Error ? error.message.trim().split('\n').at(-1) : 'git clone failed')
  }
  return dest
}
export async function gitLog(cwd: string, limit = 50): Promise<GitLogEntry[]> {
  await requireRepo(cwd)
  if (!(await value(cwd, ['rev-parse', '--verify', 'HEAD']))) return []
  const output = await text(cwd, ['log', `-${Math.max(1, Math.min(limit, 100))}`, '--format=%H%x00%h%x00%s%x00%an%x00%aI'])
  return output.trimEnd().split('\n').filter(Boolean).map((line) => {
    const [hash, short, subject, author, date] = line.split('\0')
    return { hash, short, subject, author, date }
  })
}
