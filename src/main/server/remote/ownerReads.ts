import { dirname, posix, win32 } from 'node:path'
import { allows, bareLocal, type Capability, type Principal } from '@shared/capabilities'
import { isSecretPath } from '@shared/secretPaths'
import { FILE_INDEX } from '../findIndex'
import { FENCED_PARAMS, realSpelling } from './fence'
import { CREDENTIAL_PATHS, WINDOWS_CREDENTIAL_PATHS } from './macBridgeRules'

/**
 * What his own desktop may read by path beyond the managed roots (docs/agents/remote-access.md "The path fence").
 * The files a thread names are mostly outside them: screenshots, logs and proof output under /tmp, a background
 * task's output, a memory file or plan in the harness's config dir. A key that holds `admin` can already start a
 * full-access thread whose shell reads any file of this host's user (`accessCeiling`), so for that key the roots
 * stopped nothing and only broke viewing. Such a key's READ methods, and its Work verbs, admit any path but keys,
 * sign-ins and the app's own data; every other write, move, delete, listing, git and search keeps the roots. A device
 * key (whose admin counts for nothing), a pending key and an `mcp` key keep the roots for reads and Work too.
 */
export const OWNER_READ_METHODS: ReadonlySet<string> = new Set([
  'fs.readText',
  'fs.readPreview',
  'fs.readBase64',
  'fs.readPart',
  'fs.statFiles',
  'fs.inspectPaths',
  'fs.digest',
  'fs.media',
  'fs.page'
])

/**
 * What else his own desktop may do past the roots (F-default-allow.md row 10a): every other `fs.*`, `git.*`,
 * `github.*` and `search.project` call that names a path, on the reads' argument. A key, a sign-in, the app's data and
 * the computer history stay refused; a path must be whole and plain; a search, a listing of a project's files, a copy
 * or a move of a folder that holds a sign-in folder or the app's data is refused whole (`ownerHolds`).
 */
export const OWNER_WIDE_METHODS: ReadonlySet<string> = new Set(Object.keys(FENCED_PARAMS).filter((m) => /^(fs|git|github|search)\./.test(m) && !OWNER_READ_METHODS.has(m)))

/**
 * Whether this caller is his own desktop, for `OWNER_READ_METHODS` and every Work verb (remote/fence.ts
 * `ownerWorkPath`): the loopback socket once it proved it is his (not bare, localCaller.ts), or a client key with
 * `admin` that is no given computer's (`device`) and no claim still waiting (`pending`), or one of his own computers'
 * (`own`). An `mcp` key never is, whatever it holds.
 */
export function ownerReader(principal: Principal): boolean {
  if (principal.kind === 'local') return !bareLocal(principal)
  return ownerKey(principal.audience, principal.caps)
}

/** `ownerReader` for a Work module's caller (work/modules.ts `Caller`): never a call from another host over the host link (`peer`). */
export function ownerCaller(by: { kind: string; caps: readonly string[]; audience?: string; peer?: string; bare?: boolean }): boolean {
  if (by.kind === 'local') return !by.bare
  return by.kind === 'remote' && !by.peer && ownerKey(by.audience, by.caps)
}

const ownerKey = (audience: string | undefined, caps: readonly string[]): boolean =>
  audience === 'client' && !caps.includes('pending') && ((allows(caps as Capability[], 'admin') && !caps.includes('device')) || caps.includes('own'))

/** A file whose name alone marks a key or a sign-in, wherever it lies. */
const KEY_NAMES = new Set(['.netrc', '.git-credentials', '.npmrc', '.pypirc', '.pgpass', 'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519'])
const isKeyName = (name: string): boolean => isSecretPath(name) || KEY_NAMES.has(name) || /^\.env(\..+)?$/.test(name)

/**
 * The parts of the app's data folder that hold what threads wrote (memory files, plans, tool results, transcripts)
 * and the uploads of a thread with no folder. The rest of it is the app's own: the database, `environment.json`,
 * TLS keys, the vault, the browser profiles, cookies.
 */
const DATA_READABLE = ['harness/claude-config', 'harness/claude-config-work', 'harness/claude-config-job', 'harness/codex', 'harness/codex-work-home', 'attachments']

/** The index of file names (findIndex.ts): the app's own data, kept outside its folder, that names every path this host's user can list. */
const INDEX_DIR = dirname(FILE_INDEX)

export interface OwnerReadRules {
  home: string
  /** The app's data folder (`<userData>`), by any spelling. */
  dataDir: string
  platform?: NodeJS.Platform
}

/**
 * Whether a real path is one the owner's desktop may not read even so: under a key or sign-in folder of home (the
 * Mac bridge's credential list), a key by its name anywhere, the app's data folder outside `DATA_READABLE`, or the
 * folder of its index of file names.
 * Case-blind on macOS and Windows, whose volumes are.
 */
/** Whether a folder, by its real path, holds a key or sign-in folder of home (the bridge's credential list), the app's data folder or its index of file names. */
export function ownerHolds(real: string, rules: OwnerReadRules): boolean {
  const platform = rules.platform ?? process.platform
  const p = platform === 'win32' ? win32 : posix
  const fold = (s: string): string => (platform === 'linux' ? s : s.toLowerCase())
  const dir = fold(real).replace(/[\\/]+$/, '')
  const holds = (inner: string): boolean => {
    const at = fold(inner)
    return dir === '' || at === dir || at.startsWith(dir + p.sep)
  }
  const homeRels = [...CREDENTIAL_PATHS, ...(platform === 'win32' ? WINDOWS_CREDENTIAL_PATHS.flatMap((w) => [`AppData/Roaming/${w}`, `AppData/Local/${w}`]) : [])]
  return homeRels.some((rel) => holds(p.join(rules.home, rel))) || holds(rules.dataDir) || holds(INDEX_DIR)
}

export function ownerSecret(real: string, rules: OwnerReadRules): boolean {
  const platform = rules.platform ?? process.platform
  const p = platform === 'win32' ? win32 : posix
  const fold = (s: string): string => (platform === 'linux' ? s : s.toLowerCase())
  const at = fold(real)
  const under = (root: string): boolean => {
    const r = fold(root).replace(/[\\/]+$/, '')
    return at === r || at.startsWith(r + p.sep)
  }
  const here = platform === process.platform
  const spell = (s: string): string[] => [...new Set([s, here ? realSpelling(s) : s])]
  const homeRels = [...CREDENTIAL_PATHS, ...(platform === 'win32' ? WINDOWS_CREDENTIAL_PATHS.flatMap((w) => [`AppData/Roaming/${w}`, `AppData/Local/${w}`]) : [])]
  for (const home of spell(rules.home)) if (homeRels.some((rel) => under(p.join(home, rel)))) return true
  if (isKeyName(p.basename(real)) || isKeyName(p.basename(at))) return true
  if (spell(INDEX_DIR).some(under)) return true
  for (const data of spell(rules.dataDir)) if (under(data) && !DATA_READABLE.some((rel) => under(p.join(data, rel)))) return true
  return false
}
