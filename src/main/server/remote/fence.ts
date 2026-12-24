import { realpathSync } from 'node:fs'
import { realpath as realpathAsync } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import type { ClientRequest } from '@shared/contract'
import { isWorkMethod } from '@shared/work/wire'
import { ENVIRONMENT_ID } from './environment'

/**
 * The path fence for remote principals (R2 H1/H2). The donor `fs.*`,
 * `git.*`, `github.*` and `search.project` methods take any path or cwd;
 * the desktop's own socket may use them anywhere, a key over the tunnel
 * may not. Every path a remote request names must sit, by its REAL
 * spelling, under one of the app-managed roots the server lists: project
 * working trees (worktrees included), workspace paths (the `.temp-code`
 * dirs and plan files live there) and the configured or box work root —
 * never the bare home-directory fallback. A symlink inside a root that
 * points out is refused, the media fence's rule rather than the
 * either-spelling one of fspaths.withinRoots.
 *
 * One widening: his own desktop (an `admin` client key, remote/ownerReads.ts)
 * may READ any path but keys, sign-ins and the app's own data
 * (`OWNER_READ_METHODS`), since that key can already start a thread whose
 * shell reads any file. Its writes, listings, git and search keep the roots.
 * Two: its Work verbs (`work.*`) are refused no path but a key, a sign-in,
 * the app's own data and the denied directories; a guest's path and another
 * host's pass, and each handler's own checks decide what it may do.
 */

/** The one error a remote caller sees: typed, constant, and never carrying the path. `secret`: an owner's read of a key or sign-in. */
export class FenceError extends Error {
  readonly code: 'outside-roots' | 'secret'
  constructor(method: string, code: 'outside-roots' | 'secret' = 'outside-roots') {
    super(code === 'secret' ? `forbidden: ${method} names a key or sign-in` : `forbidden: ${method} is outside app-managed roots`)
    this.name = 'FenceError'
    this.code = code
  }
}

/** `~` the way fspaths and gitops read it, then absolute. */
export function expandPath(path: string): string {
  if (path === '~') return homedir()
  if (path.startsWith('~/') || path.startsWith(`~${sep}`)) return join(homedir(), path.slice(2))
  return resolve(path)
}

export type Realpath = (path: string) => string

let realpathOf: Realpath = realpathSync
/** A test stands in for the native realpath (`fs.realpathSync.native`) or the JavaScript one (`fs.realpathSync`); none: the JavaScript one again. */
export const setRealpath = (fn?: Realpath): void => void (realpathOf = fn ?? realpathSync)

const UNC = /^(?:\\\\\?\\UNC\\|[\\/]{2})/i
/** A share's path in one spelling: `\\?\UNC\` and forward slashes as `\\`, no trailing separator. */
const plainUnc = (p: string): string => p.replace(UNC, '\\\\').replace(/\//g, '\\').replace(/\\+$/, '')

/**
 * A path's real spelling with its drive letter kept. On a mapped network drive Windows' own realpath (Node's
 * `fs.realpathSync.native`) answers the share, `J:\Esports` as `\\server\share\Esports`, and the fence's
 * roots, the place keys and every saved path name the drive. A share answered for a drive path is spelled
 * back onto the drive; one this drive does not map stays as he wrote it.
 */
export function keepDrive(path: string, realpath: Realpath = realpathOf, shareOf: (drive: string) => string = (drive) => realpath(`${drive}\\`)): string {
  const real = realpath(path)
  const drive = driveOfPath(path, real)
  if (!drive) return real
  let share: string
  try {
    share = shareOf(drive)
  } catch {
    return path
  }
  return onDrive(path, drive, real, share)
}

/** The drive letter whose share a real path may be spelled back onto, or null (no letter, or a real path that is no share). */
const driveOfPath = (path: string, real: string): string | null => {
  const drive = /^([a-zA-Z]:)[\\/]/.exec(path)
  return drive && UNC.test(real) ? drive[1]! : null
}
/** A share's real path spelled back onto the drive that maps it; one this drive does not map stays as he wrote it. */
function onDrive(path: string, drive: string, real: string, shareOfDrive: string): string {
  const share = plainUnc(shareOfDrive).toLowerCase()
  const at = plainUnc(real)
  if (!UNC.test(share) || (at.toLowerCase() !== share && !at.toLowerCase().startsWith(`${share}\\`))) return path
  return `${drive}\\${at.slice(share.length + 1)}`
}

let nativeOf: Realpath = realpathSync.native
/** A test stands in for Windows' own realpath under `hostReal`; none: Node's native one again. */
export const setNativeRealpath = (fn?: Realpath): void => void ((nativeOf = fn ?? realpathSync.native), shares.clear())

/** How long the share a drive letter maps answers before it is asked again: `net use` changes it, nothing else does. */
export const SHARE_FRESH_MS = 30_000
const shares = new Map<string, { share: string; at: number }>()

/**
 * A path's real spelling for a host's own reads of its files (Files' fence, a library's door), as strict as
 * `keepDrive`. On Windows the JavaScript realpath looks at every folder of the path, each a round trip on a mapped
 * network drive and all of it holding the host; Windows' own answers in one call however deep the path, and the
 * share a drive maps is kept a while. Elsewhere it is `keepDrive` as it was.
 */
export function hostReal(path: string, o: { platform?: NodeJS.Platform; now?: number } = {}): string {
  if ((o.platform ?? process.platform) !== 'win32') return keepDrive(path)
  const now = o.now ?? Date.now()
  return keepDrive(path, nativeOf, (drive) => {
    const key = drive.toUpperCase()
    const was = shares.get(key)
    if (was && now - was.at < SHARE_FRESH_MS) return was.share
    const share = nativeOf(`${drive}\\`)
    shares.set(key, { share, at: now })
    return share
  })
}

let nativeAsyncOf: (path: string) => Promise<string> = (path) => realpathAsync(path)
/** A test stands in for Windows' own realpath run off the event loop (`fs.promises.realpath`); none: Node's again. */
export const setNativeRealpathAsync = (fn?: (path: string) => Promise<string>): void => void (nativeAsyncOf = fn ?? ((path) => realpathAsync(path)))

/**
 * `hostReal`'s answer, the same spelling by the same rules, with Windows' own realpath run on libuv's threads instead
 * of the event loop (`fs.promises.realpath` is the native one), and the share a drive maps kept as `hostReal` keeps it.
 * A request primes the paths it names with it (requestMemo.ts), so the door's own sync check of them finds them
 * resolved and holds nothing. Elsewhere it is `hostReal` itself.
 */
export async function hostRealAsync(path: string, o: { platform?: NodeJS.Platform; now?: number } = {}): Promise<string> {
  if ((o.platform ?? process.platform) !== 'win32') return hostReal(path, o)
  const now = o.now ?? Date.now()
  const real = await nativeAsyncOf(path)
  const drive = driveOfPath(path, real)
  if (!drive) return real
  let share: string
  try {
    const key = drive.toUpperCase()
    const was = shares.get(key)
    if (was && now - was.at < SHARE_FRESH_MS) share = was.share
    else {
      share = await nativeAsyncOf(`${drive}\\`)
      shares.set(key, { share, at: now })
    }
  } catch {
    return path
  }
  return onDrive(path, drive, real, share)
}

/** The real spelling of a path whose tail may not exist yet: the deepest
 *  existing ancestor is resolved and the missing tail put back. A mapped
 *  drive keeps its letter (`keepDrive`). */
export function realSpelling(path: string): string {
  const tail: string[] = []
  let head = path
  for (;;) {
    try {
      return join(keepDrive(head), ...tail.reverse())
    } catch {
      const parent = dirname(head)
      if (parent === head) return path
      tail.push(basename(head))
      head = parent
    }
  }
}

/**
 * A path a Windows host may take from a remote caller: a drive path (`C:\…`),
 * a relative one or `~`. Never a UNC share or device path (`\\host\share`,
 * `\\?\`, `\\.\`, `//host`), an alternate data stream (`file.txt:hidden`),
 * a drive-relative `C:foo`, or a root with no drive (`\x`, the box's `/srv/…`).
 */
export function plainWindowsPath(path: string): boolean {
  if (/^[\\/]/.test(path)) return false
  const drive = /^[a-zA-Z]:/.test(path)
  if (drive && !/^[a-zA-Z]:[\\/]/.test(path)) return false
  return !(drive ? path.slice(2) : path).includes(':')
}

/** Strict containment on a segment boundary, real path against real root; on win32 also case-blind, and only for a plain Windows path. */
export function insideRoots(path: string, roots: readonly string[], platform: NodeJS.Platform = process.platform): boolean {
  if (platform === 'win32' && !plainWindowsPath(path)) return false
  // NTFS names are case-blind: C:\Work and c:\work are one folder.
  const fold = (p: string): string => (platform === 'win32' ? p.toLowerCase() : p)
  const real = fold(realSpelling(expandPath(path)))
  return roots.some((root) => {
    const r = fold(realSpelling(resolve(root)))
    return real === r || real.startsWith(r + sep)
  })
}

type Params<M extends ClientRequest['method']> = Extract<ClientRequest, { method: M; params: unknown }>['params']
type Picker<M extends ClientRequest['method']> = (params: Params<M>) => string[]

/** The pickers shared by every `cwd` method and every one-`path` method. */
const cwd = (p: { cwd: string }): string[] => [p.cwd]
const path = (p: { path: string }): string[] => [p.path]

/**
 * Which params of a request name a path or working directory. Project-
 * scoped methods (`fs.list`, `fs.read`, `fs.write`, … by projectId) and
 * `fs.media` (its own realpath fence) are not here; the test asserts the
 * table covers every other path-taking method in the contract.
 */
export const FENCED_PARAMS: { [M in ClientRequest['method']]?: Picker<M> } = {
  'fs.deletePath': path,
  'fs.listPath': path,
  'fs.readBase64': path,
  'fs.readPreview': path,
  'fs.readText': path,
  'fs.readPart': path,
  'fs.tree': path,
  'fs.writeText': path,
  // A new name must land inside the root too.
  'fs.createPath': (p) => [p.parent, join(expandPath(p.parent), p.name)],
  'fs.renamePath': (p) => [p.path, join(dirname(expandPath(p.path)), p.name)],
  'fs.copyPath': (p) => [p.from, p.destParent],
  'fs.movePath': (p) => [p.from, p.destParent],
  'fs.statFiles': (p) => p.paths,
  'fs.digest': (p) => p.paths,
  'fs.inspectPaths': (p) => p.paths,
  'fs.projectFiles': cwd,
  'git.branches': cwd,
  'git.checkout': cwd,
  'git.clone': (p) => [p.parent],
  'git.commitStaged': cwd,
  'git.compare': cwd,
  'git.createBranch': cwd,
  'git.diffIndex': cwd,
  'git.diffStats': cwd,
  'git.discardFile': cwd,
  'git.fileDiff': cwd,
  'git.fileMedia': cwd,
  'git.log': cwd,
  'git.pull': cwd,
  'git.push': cwd,
  'git.rangeContext': cwd,
  'git.stageAll': cwd,
  'git.stageContents': cwd,
  'git.stageFile': cwd,
  'git.stagedContext': cwd,
  'git.stash': cwd,
  'git.sync': cwd,
  'git.unstageAll': cwd,
  'git.unstageFile': cwd,
  'github.comment': cwd,
  'github.createPr': cwd,
  'github.details': cwd,
  'github.prDiff': cwd,
  'github.prStatus': cwd,
  'github.thread': cwd,
  'search.project': (p) => [p.options.cwd],
  // These widen the roots, read files by path, or run something in a cwd:
  // a remote key may only do so inside them.
  // A Work workspace names no folder: the host makes its own (work/scope.ts).
  'workspace.create': (p) => (p.path === undefined ? [] : [p.path]),
  'projectLogo.save': (p) => [p.projectPath, p.sourcePath],
  'projectLogo.remove': (p) => [p.projectPath],
  'build.detect': (p) => [p.path],
  'commands.list': (p) => [p.cwd],
  'text.generate': (p) => (p.cwd ? [p.cwd] : []),
  'session.create': (p) => (p.cwd ? [p.cwd] : []),
  // An uploader reads a file on this host in ranges (contract-attachments.ts).
  'attachment.digest': path,
  'attachment.readRange': path
}

type WireAttachment = { path: string; kind: string; textPath?: string }
/** The file paths a turn's attachments name. A `thread` reference names a
 *  session (its `path` is `thread:<id>`), not a file. */
const attachmentFiles = (p: { attachments?: WireAttachment[] }): string[] =>
  (p.attachments ?? []).filter((a) => a.kind !== 'thread').flatMap((a) => (a.textPath ? [a.path, a.textPath] : [a.path]))

/**
 * Methods whose attachments name files the harness will read. A remote
 * caller may name only paths under the managed roots or the attachment
 * directories (the thread dirs live under those roots or `<userData>/
 * attachments`, which managedRoots lists; `attachment.save`'s paste dir is
 * the extra root the server passes). A Mac path sent to the box is refused
 * here with the one typed error instead of failing inside the turn.
 */
export const ATTACHMENT_PARAMS: { [M in ClientRequest['method']]?: Picker<M> } = {
  'session.send': attachmentFiles,
  // A create that carries its first message carries that message's files (createSteps.ts).
  'session.create': attachmentFiles,
  'queue.add': attachmentFiles,
  // His message to a master with "go" on is a send (index.ts hands its attachments to the same `registry.send`).
  'runPlan.sendGo': attachmentFiles,
  // A thumbnail read: the same roots readAttachment admits a remote caller.
  'attachment.read': path
}

/** The paths of a request whose whole folder it reads or carries: past the roots, his desktop may not name one that holds a key, a sign-in or the app's data. */
const OWNER_CARRIED: Record<string, (params: Record<string, unknown>) => unknown[]> = {
  'fs.copyPath': (p) => [p.from],
  'fs.movePath': (p) => [p.from],
  'fs.projectFiles': (p) => [p.cwd],
  'fs.tree': (p) => [p.path],
  'search.project': (p) => [(p.options as { cwd?: unknown } | undefined)?.cwd]
}

/** The paths a request names, or null when the method takes none. */
export function fencedPaths(req: ClientRequest): string[] | null {
  const pick = (FENCED_PARAMS as Record<string, ((params: unknown) => string[]) | undefined>)[req.method]
  return pick ? pick((req as { params?: unknown }).params) : null
}

/** The attachment file paths a request names, or null when it takes none. */
export function attachmentPaths(req: ClientRequest): string[] | null {
  const pick = (ATTACHMENT_PARAMS as Record<string, ((params: unknown) => string[]) | undefined>)[req.method]
  return pick ? pick((req as { params?: unknown }).params) : null
}

// ── Work: a file is named inside a CanvasSource ─────────────────────────

/**
 * How deep a Work request's params are read for sources; a deeper one is refused, never passed unread. A sheet's
 * edit carries a cell's rich text (mutation, params, cell value, row, column, text, runs, style, colour…), which
 * passes 12; at 12 every edit his Mac's window made to such a cell on the box was refused (F-edits-lost.md).
 */
export const SOURCE_DEPTH_MAX = 64

/**
 * Collects the file paths of every `CanvasSource` in a value (src/shared/work/canvas.ts `canvasSourcePath`), in the
 * order they are written; false when it is deeper than `max` reads. A walk with a stack of its own, so no depth a
 * request can carry overflows the call stack.
 */
function sourcePaths(value: unknown, out: WorkSourcePath[], max = SOURCE_DEPTH_MAX): boolean {
  const stack: [unknown, number][] = [[value, 0]]
  while (stack.length) {
    const [v, depth] = stack.pop()!
    if (depth > max) return false
    if (!v || typeof v !== 'object') continue
    const children = Array.isArray(v) ? v : Object.values(v)
    if (!Array.isArray(v)) {
      const o = v as { at?: unknown; host?: unknown; path?: unknown; ref?: { kind?: unknown; path?: unknown } }
      const host = typeof o.host === 'string' ? o.host : null
      if (o.at === 'file' && typeof o.path === 'string') out.push({ path: o.path, host })
      if (o.at === 'microsoft' && o.ref && o.ref.kind === 'path' && typeof o.ref.path === 'string') out.push({ path: o.ref.path, host })
    }
    for (let i = children.length - 1; i >= 0; i--) stack.push([children[i], depth + 1])
  }
  return true
}

/** A path named inside a `CanvasSource`, with the host that source says holds it (null when it names none). */
export interface WorkSourcePath {
  path: string
  host: string | null
}

/**
 * The file paths a Work request names, or null when the method is not one
 * that carries sources. A Work method (`work.*`, `app.work*`) has no `path`
 * or `cwd` param of its own (fence.test.ts holds every pillar's contract to
 * that): a file reaches it only as a `CanvasSource`, `{ at: 'file', path }`
 * or a Microsoft file's `ref: { kind: 'path', path }`, anywhere in its
 * params, and `session.create` carries one in `about`. Every such path is
 * fenced like any other path param, whatever host the source names.
 */
export function workSourcePaths(req: ClientRequest): string[] | null {
  return workSources(req)?.map((s) => s.path) ?? null
}

/** `workSourcePaths` with each path's host, as its source names it. `max`: how deep it reads (his own desktop's Work request, every level). */
export function workSources(req: ClientRequest, max = SOURCE_DEPTH_MAX): WorkSourcePath[] | null {
  if (!isWorkMethod(req.method) && req.method !== 'session.create') return null
  const params = (req as { params?: unknown }).params
  const out: WorkSourcePath[] = []
  if (!sourcePaths(req.method === 'session.create' ? (params as { about?: unknown } | undefined)?.about : params, out, max)) throw new FenceError(req.method)
  return out
}

/**
 * The fence's one answer for one path: under a root and under no denied
 * directory, by the real spelling. `fenceRequest` asks it of every path a
 * remote request names; Work's context asks it for a file a module reaches
 * through an id (`ctx.reaches`, work/ctx.ts), so both say the same.
 */
export function admitsPath(path: string, roots: readonly string[], denied: readonly string[] = []): boolean {
  return insideRoots(path, roots) && !insideRoots(path, denied)
}

/**
 * The verbs that may name a file or folder in the Windows VM: the Teams files verbs that name one by a
 * `CanvasSource`, the phone's ask for a shared Office file's web address (`work.office.live.address`, matched to a
 * mount's namespace alone), the Files place's verbs that read, open or mark one, and the four that change one there (`make`,
 * `rename`, `move`, `trash`: docs/agents/work-files.md "The Windows VM's verbs"). Listed one verb at a time, never
 * a pillar whole. Each handler holds the path to a mount OneDrive names in the guest (work/files/policy.ts
 * `locate`) and a change to the caller's row of the door (`admitWrite`: a key needs `approve` there, since others
 * can open it) before the guest's helper is asked. `work.files.export` takes the file in by `open`'s own copy step
 * (work/files/handle.ts `exportCopy`, the same checks and words) and hands back only the file made of that copy. An
 * editor's `read` and `write` are not here: a file in the VM goes to his own window alone. `work.msforms.make`, `move`
 * and `movePlan` match the folder to a library by its words and hand the carrier its web address (msforms/forms.ts
 * `make`, `moveTarget`, place.ts `libraryAt`), never opening the path.
 */
export const GUEST_METHODS = /^work\.office\.files(List|Fetch|Read|Open|Copy|Threads)$|^work\.office\.live\.address$|^work\.msforms\.(make|move|movePlan)$|^work\.files\.(list|stat|fetch|open|export|toThread|threads|tabOpen|tabSet|star|seen|make|rename|move|trash|saveAsWord|saveAs)$/

/**
 * A file in the Windows VM a host keeps (docs/agents/work-teams-files.md "The Windows VM"), named by the guest's own
 * path (`C:\Users\…`): no path of this host's disk, so the roots have nothing to say of it. Only the verbs
 * `GUEST_METHODS` lists may carry one, and they hold it to the libraries OneDrive syncs in the guest
 * (work/office/files/handle.ts `admitted`, work/files/policy.ts `locate`). Each path is judged alone: in one
 * request a guest path passes and a path of this host outside the roots still fails. On a host that is not Windows such a string has no separator in it: at worst it names
 * a file of that literal name in the working directory, never a way out of it. A Windows host's own paths look
 * the same and stay fenced.
 */
export function guestPath(method: string, path: string, platform: NodeJS.Platform = process.platform): boolean {
  return GUEST_METHODS.test(method) && guestShaped(path, platform)
}

/** A path spelled as the Windows VM's own (`C:\…`, no `/`, no NUL) on a host that is not Windows, whose own paths look the same. */
export function guestShaped(path: string, platform: NodeJS.Platform = process.platform): boolean {
  return platform !== 'win32' && /^[A-Za-z]:\\/.test(path) && !path.includes('/') && !path.includes('\0')
}

/**
 * The verbs that may name a file of ANOTHER host of his without this host ever opening that path: each handler
 * either sends the source to the host it names (`work.office.filesCopy`: the bytes come over the host link, and
 * that host holds the path to a library it syncs, office/files/handle.ts `admitted`) or keeps it as words alone
 * (`filesThreads` and `work.files.threads` match it against the canvas's items; a tab or a mark keeps its address,
 * work/files/handle.ts `admitPage`, `markedOf`; `work.files.open` hands it to the same copy `filesCopy` makes,
 * `openCopy`, and never looks at the path here, and so does `work.files.toThread`, for a thread's own copy (`copyIn`),
 * and `work.files.export`, which makes a file of that same copy (`exportCopy`) and lets the copy go; `work.office.live.address` matches it to that host's list of libraries,
 * office/live/handle.ts `libraryFile`), and treats a source as this host's only when its `host` is this
 * host's own id. `work.files.across` sends a listing to the desktop its `host` names and is refused for this host
 * (work/files/across.ts). `work.files.copiesMoved` re-points the workspace's records of another host's file to its
 * new path there and refuses this host's own (files/copies.ts). `work.files.trash` of another host's files sends them to
 * that host's own bin and opens none here (files/across.ts `trashElsewhere`); its Put back names Trash ids, no path.
 * `work.files.rename` and `work.files.move` of another host's files are sent there, a move only inside that host
 * (`changeElsewhere`); naming this host's path, each is fenced by its roots as before. `work.files.carryRead`,
 * `carryPut`, `carryDrop`, `carryTake`, `carryDirs` and `carryPrune` (a held copy or move between two computers, files/carry.ts), and `carry` (his
 * window's, sent to the workspace's host, which carries it), name both ends of the act: the end on
 * another host is used only for the act's digest, never opened, and the end here is located and fenced as any path. `work.msforms.make`, `move` and `movePlan` match a
 * folder to a library of this host by its words alone and refuse another host's (msforms/forms.ts `make`, `moveTarget`). Listed one verb at a time, never a pillar whole; a verb that reads or changes a file here is
 * never among them. docs/agents/work-teams-files.md "Another host's file, from a remote key".
 */
export const ELSEWHERE_METHODS = /^work\.office\.files(Copy|Threads)$|^work\.office\.live\.address$|^work\.msforms\.(make|move|movePlan)$|^work\.files\.(threads|open|export|toThread|tabOpen|tabSet|star|seen|saveAsWord|saveAs|across|copiesMoved|trash|rename|move|carry|carryRead|carryPut|carryDrop|carryTake|carryDirs|carryPrune)$/

/**
 * A file another host holds (his Mac's OneDrive, named by the Mac's own path), in a verb `ELSEWHERE_METHODS` lists:
 * no path of this host's disk, so this host's roots have nothing to say of it. `self` is this host's own id, the one
 * Work's handlers call `ctx.host`; a source that names no host, or this one, is this host's and stays fenced, so
 * claiming another host never opens a path here: the handler then sends it away or keeps it as words, never reads
 * it. Without `self` nothing passes as another host's. The host must be spelled as a host's id is
 * (`ENVIRONMENT_ID`): no other word and no `:`, so a key kept as `<host>:<path>` (a mark's) never meets one of
 * this host's.
 */
export function elsewherePath(method: string, source: WorkSourcePath, self: string | undefined): boolean {
  return ELSEWHERE_METHODS.test(method) && farSource(source, self)
}

/** A source that names another host by its id (`ENVIRONMENT_ID`, not `self`); without `self` none does. */
export function farSource(source: WorkSourcePath, self: string | undefined): boolean {
  return !!self && source.host !== null && source.host !== self && ENVIRONMENT_ID.test(source.host)
}

/**
 * A path of this host his own desktop may name past the roots: whole (`/…` or `~/…`; on Windows a plain drive path)
 * and with no `..` segment. The fence judges a path normalized, and the file system follows a link before it walks
 * `..`, so `<link>/../x` could be judged as one file and open another; a relative name, a VM spelling or a drive
 * path with `/` on this host names nothing he meant here.
 */
export function ownerPlainPath(path: string, platform: NodeJS.Platform = process.platform): boolean {
  if (path.split(/[\\/]/).includes('..')) return false
  if (platform === 'win32') return plainWindowsPath(path) && /^[a-zA-Z]:[\\/]/.test(path)
  return path.startsWith('/') || path.startsWith('~/')
}

/**
 * His own desktop's Work request (docs/agents/remote-access.md "His own desktop's Work verbs"): the path fence refuses
 * it nothing but a key, a sign-in or the app's own data, and the denied directories. Every path is judged by its
 * spelling on this host, a guest's and another host's too: a handler that opened one here would meet only what the
 * owner's reads may (remote/ownerReads.ts `ownerSecret`). The handlers' own checks (`locate`, `admitted`,
 * `admitWrite`, the hold, `mustBePerson`) decide what the verb may do with it.
 */
function ownerWorkPath(method: string, source: WorkSourcePath, self: string | undefined, denied: readonly string[], secret: (real: string) => boolean): void {
  const elsewhere = guestShaped(source.path) || farSource(source, self)
  if (!elsewhere && !ownerPlainPath(source.path)) throw new FenceError(method)
  if (insideRoots(source.path, denied)) throw new FenceError(method)
  if (secret(realSpelling(expandPath(source.path)))) throw new FenceError(method, 'secret')
}

/**
 * Throw the typed error when a request names a path outside the roots.
 * `attachmentRoots` widen the roots for attachment paths only. `denied` are
 * directories no remote request may name even inside a root (the computer
 * history, whose pictures are the person's windows): a workspace that
 * contains the data directory, by a symlink too, does not open them.
 * `self` is this host's own id: a Work source naming another host is that
 * host's to fence, in the verbs `elsewherePath` allows.
 * `owner` is given for his own desktop alone (remote/ownerReads.ts): in a
 * method of `owner.methods`, and in every Work verb, a path outside the roots
 * passes unless its real spelling is a key, a sign-in or the app's data
 * (`secret` true), which is refused with the `secret` error; the denied
 * directories hold all the same.
 */
export function fenceRequest(
  req: ClientRequest,
  roots: readonly string[],
  attachmentRoots: readonly string[] = [],
  denied: readonly string[] = [],
  self?: string,
  owner?: {
    methods: ReadonlySet<string>
    secret: (real: string) => boolean
    /** of `methods`, those that change, list, run git or search: a path past the roots must be whole and plain (`ownerPlainPath`) */
    plain?: ReadonlySet<string>
    /** whether a folder holds a key or sign-in folder, or the app's data: a search or a copy of it would carry them out */
    holds?: (real: string) => boolean
  }
): void {
  const admits = (p: unknown, within: readonly string[]): boolean => typeof p === 'string' && admitsPath(p, within, denied)
  const wide = owner?.methods.has(req.method) ? owner : null
  const paths = fencedPaths(req)
  const carried = new Set(wide ? (OWNER_CARRIED[req.method]?.((req as { params?: unknown }).params as never) ?? []) : [])
  if (paths)
    for (const p of paths) {
      if (admits(p, roots)) continue
      if (!wide || typeof p !== 'string' || (process.platform === 'win32' && !plainWindowsPath(p)) || insideRoots(p, denied)) throw new FenceError(req.method)
      if (wide.plain?.has(req.method) && !ownerPlainPath(p)) throw new FenceError(req.method)
      const real = realSpelling(expandPath(p))
      if (wide.secret(real)) throw new FenceError(req.method, 'secret')
      if (carried.has(p) && wide.holds?.(real)) throw new FenceError(req.method, 'secret')
    }
  // Work: the files named inside a CanvasSource, by the same roots and the same denied directories, unless the
  // source puts it in this host's Windows VM or on another host, in a verb that never opens it here. His own
  // desktop's Work verbs are refused only a key, a sign-in, the app's data and the denied directories, at any depth.
  const ownWork = owner && isWorkMethod(req.method) ? owner : null
  for (const s of workSources(req, ownWork ? Infinity : SOURCE_DEPTH_MAX) ?? []) {
    if (ownWork) ownerWorkPath(req.method, s, self, denied, ownWork.secret)
    else if (!guestPath(req.method, s.path) && !elsewherePath(req.method, s, self) && !admits(s.path, roots)) throw new FenceError(req.method)
  }
  const files = attachmentPaths(req)
  if (!files?.length) return
  const all = [...roots, ...attachmentRoots]
  for (const p of files) if (!admits(p, all)) throw new FenceError(req.method)
}

// ── the denied directories, through every file method ───────────────────

/** The methods whose params may name a file: only their strings are read as paths. */
const FILE_METHOD = /^(fs|file|git|github|project|search|attachment|lsp|fim|build|projectLogo)\./
/** No file system opens a path longer than this: a candidate that is still longer once normalized names no file. */
const PATH_MAX = 4096
/** More strings than any real request names (a sync's path lists run to thousands); past it the request is refused. */
const STRINGS_MAX = 100_000
const DEPTH_MAX = 8

/** Methods that carry a whole directory along: their source may not hold a denied one. */
const CARRIED: Record<string, (params: Record<string, unknown>) => unknown[]> = {
  'fs.copyPath': (p) => [p.from],
  'fs.movePath': (p) => [p.from],
  'fs.tree': (p) => [p.path]
}

/** Params that hold what a file says or a person wrote, never where a file is. */
const CONTENT_KEYS: ReadonlySet<string> = new Set(['content', 'query', 'text', 'message', 'body', 'title', 'prefix', 'suffix'])

/** The strings of a request's params that could be paths; false when there are more, or deeper, than this reads: such a request is refused, never passed unread. */
function pathStrings(value: unknown, out: string[], depth = 0): boolean {
  if (depth > DEPTH_MAX) return false
  if (typeof value === 'string') {
    // every string: one of several lines or of great length may still normalize to a path ("a/\n/../b")
    if (value) out.push(value)
    return out.length <= STRINGS_MAX
  }
  if (Array.isArray(value)) return value.every((v) => pathStrings(v, out, depth + 1))
  if (value && typeof value === 'object') return Object.entries(value).every(([k, v]) => CONTENT_KEYS.has(k) || pathStrings(v, out, depth + 1))
  return true
}

/**
 * No remote file request reaches a denied directory (the computer history,
 * whose pictures are the person's windows) by any of its params: a path
 * given whole, or one relative to a directory the request works in
 * (`bases`: its project's checkout, its `cwd`). `fenceRequest` covers the
 * methods that name a path outright; this covers the ones scoped by a
 * project id (`fs.read`, `fs.list`, `project.blame`, …) and a file named
 * inside a `cwd`, which that table leaves to their own handlers. A copy or
 * a move whose source holds a denied directory is refused too: it would
 * carry the directory out to where nothing denies it. Throws the fence's
 * one typed error.
 */
export function fenceDenied(req: ClientRequest, bases: readonly string[], denied: readonly string[]): void {
  if (!denied.length || !FILE_METHOD.test(req.method)) return
  const params = (req as { params?: unknown }).params
  const strings: string[] = []
  if (!pathStrings(params, strings)) throw new FenceError(req.method)
  // the paths the request names outright were judged by fenceRequest already
  const judged = new Set(fencedPaths(req) ?? [])
  for (const s of strings) {
    if (judged.has(s)) continue
    const whole = s.startsWith('~') || isAbsolute(s)
    // as the handlers will read it: normalized, so a way round through `..` or an odd segment is the place it ends at
    const candidates = (whole ? [expandPath(s)] : bases.map((base) => join(expandPath(base), s))).filter((c) => c.length <= PATH_MAX)
    if (candidates.some((c) => insideRoots(c, denied))) throw new FenceError(req.method)
  }
  const carried = CARRIED[req.method]?.((params ?? {}) as Record<string, unknown>) ?? []
  for (const from of carried) if (typeof from === 'string' && denied.some((d) => insideRoots(d, [from]))) throw new FenceError(req.method)
}

/** The directories a request works in, for `fenceDenied`: its `cwd` (or its search's), and its project's checkout. */
export function requestBases(req: ClientRequest, projectCwd: (projectId: string) => string | undefined): string[] {
  const p = ((req as { params?: unknown }).params ?? {}) as { cwd?: unknown; options?: { cwd?: unknown }; projectId?: unknown }
  const bases = [p.cwd, p.options?.cwd, typeof p.projectId === 'string' ? projectCwd(p.projectId) : undefined]
  return bases.filter((b): b is string => typeof b === 'string' && b !== '')
}
