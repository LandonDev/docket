import { createHash } from 'node:crypto'
import { createReadStream, readdirSync, statSync, type Stats } from 'node:fs'
import { open, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join, relative, resolve, sep, win32 } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { teamsKindOf, type TeamsEntry, type TeamsFileKind, type TeamsLibrary, type TeamsPlace, type TeamsRoot } from '@shared/contract-work-office'
import { readMacOneDrive } from './macOneDrive'
import { readWindowsOneDrive, type WindowsOneDriveMount } from './oneDrive'
import { hostReal } from '../../../remote/fence'
import { DRIVE_FRESH_MS, driveOf, driveUp } from './reach'
import { zipEntries } from './zip'
import { inRequest } from '../../../requestMemo'

/**
 * Teams files (docs/agents/work-teams-files.md): the Teams and SharePoint libraries the OneDrive app
 * syncs on this host, read where they lie. Nothing here copies a file anywhere; a file OneDrive
 * keeps in the cloud is downloaded only by `fetch` (or by reading it), when he or a thread opens it.
 *
 * On a Mac, OneDrive syncs under ~/Library/CloudStorage:
 *  - `OneDrive-<Tenant>/`: his own files (with any "Add shortcut to My files" folders in it);
 *  - `OneDrive-SharedLibraries-<Tenant>/<Team or site> - <Library>/`: each synced library. A team's
 *    library is "Documents" (or "Shared Documents"), and its top folders are the team's channels.
 * His own edits to that list (a folder added, a found one off, a folder's web address) are a row of
 * this pillar's own table.
 */

let cloudDir = (_host: string): string => join(homedir(), 'Library', 'CloudStorage')
/** A test points the finder at a dummy CloudStorage, per host. */
export const setCloudDir = (dir: (host: string) => string): void => void (cloudDir = dir)
/** Where OneDrive and the other cloud apps keep their folders on this host. */
export const cloudDirOf = (host: string): string => cloudDir(host)

export function ensureFilesTables(db: DatabaseSync): void {
  db.exec('CREATE TABLE IF NOT EXISTS work_office_files (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
}

const getValue = (db: DatabaseSync, key: string): string | null => (db.prepare('SELECT value FROM work_office_files WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null
const setValue = (db: DatabaseSync, key: string, value: string | null): void =>
  void (value === null ? db.prepare('DELETE FROM work_office_files WHERE key = ?').run(key) : db.prepare('INSERT OR REPLACE INTO work_office_files (key, value) VALUES (?, ?)').run(key, value))

export function rootsOf(db: DatabaseSync): TeamsRoot[] {
  try {
    const v = JSON.parse(getValue(db, 'roots') ?? '[]') as TeamsRoot[]
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}
/** A folder as the list keeps it: `~` read as home, then absolute. */
export const rootFolder = (folder: string): string => resolve(folder.replace(/^~(?=\/|$)/, homedir()))

/** His edits, one row per folder; a row that says nothing is dropped. A folder setup added that is no longer listed leaves the setup ledger. */
export function setRoots(db: DatabaseSync, roots: readonly TeamsRoot[]): TeamsRoot[] {
  const byFolder = new Map<string, TeamsRoot>()
  for (const r of roots) {
    const folder = rootFolder(r.folder)
    byFolder.set(folder, { folder, ...(r.off ? { off: true } : {}), ...(r.web ? { web: r.web } : {}) })
  }
  const kept = [...byFolder.values()]
  setValue(db, 'roots', JSON.stringify(kept))
  const ledger = setupLedger(db)
  if (ledger.some((f) => !byFolder.has(f))) setSetupLedger(db, ledger.filter((f) => byFolder.has(f)))
  return kept
}

/**
 * The folders whose files threads may not copy out (his switch, off): every other place copies out, the owner's word of
 * 2026-12-04 ("default allow"). Kept apart from his list of folders, by each folder's path as its library names it, so
 * a switch never adds or lists a folder.
 */
export function copyOffOf(db: DatabaseSync): string[] {
  try {
    const v = JSON.parse(getValue(db, 'copyOff') ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}
export function setCopyOut(db: DatabaseSync, folder: string, on: boolean): void {
  const rest = copyOffOf(db).filter((f) => f !== folder)
  setValue(db, 'copyOff', rest.length || !on ? JSON.stringify(on ? rest : [...rest, folder]) : null)
}

/** The folders of the list that a computer's setup added (files/setupFolders.ts), so that its Remove takes those away and nothing else. */
export function setupLedger(db: DatabaseSync): string[] {
  try {
    const v = JSON.parse(getValue(db, 'setup') ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((f): f is string => typeof f === 'string') : []
  } catch {
    return []
  }
}
export const setSetupLedger = (db: DatabaseSync, folders: readonly string[]): void => setValue(db, 'setup', folders.length ? JSON.stringify([...new Set(folders)]) : null)

/** Whether a workspace here may copy Teams files from another host: on unless he turned it off (nothing stored reads on: F-default-allow.md row 5). */
export const copyAllowed = (db: DatabaseSync, workspaceId: string): boolean => getValue(db, `copy:${workspaceId}`) !== '0'
export const setCopyAllowed = (db: DatabaseSync, workspaceId: string, on: boolean): void => setValue(db, `copy:${workspaceId}`, on ? '1' : '0')

const TEAM_LIBRARIES = /^(shared )?documents$/i
const hidden = (name: string): boolean => name.startsWith('.') || name.startsWith('~$') || name === 'Icon\r' || name.endsWith('.tmp')

const dirsIn = (dir: string): string[] => {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !hidden(d.name))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b))
  } catch {
    return []
  }
}

export const libraryId = (host: string, path: string): string => `${host}~${createHash('sha1').update(path).digest('hex').slice(0, 10)}`

/** `<Team or site> - <Library>`: the last " - " parts them, since a team's own name may hold one. */
export function splitLibraryName(name: string): { team: string; library: string | null } {
  const at = name.lastIndexOf(' - ')
  return at > 0 ? { team: name.slice(0, at), library: name.slice(at + 3) } : { team: name, library: null }
}

/**
 * The tenant a top folder `OneDrive-<name>` belongs to, when another top folder is that tenant's
 * own OneDrive: OneDrive 26 names a library synced from Teams `OneDrive-<tenant>-<rest>` beside his
 * `OneDrive-<tenant>` (observed: `OneDrive-purdue.edu-RecWell-TeamRecWell` beside
 * `OneDrive-purdue.edu`). The longest tenant that fits wins; null: his own OneDrive.
 */
export function tenantOfSynced(name: string, tenants: readonly string[]): string | null {
  const fits = tenants.filter((t) => t !== name && name.startsWith(`${t}-`) && name.length > t.length + 1)
  return fits.sort((a, b) => b.length - a.length)[0] ?? null
}

/** Every team has a General channel, and its folder sits at the top of the team's library: the one sign on disk that the top folders are channels. */
const hasChannels = (dirs: readonly string[]): boolean => dirs.some((d) => d.toLowerCase() === 'general')

/** Both the PC's registry and the VM helper describe the same kinds of Windows mounts. */
/**
 * Whether a team mount OneDrive registered lies inside his own OneDrive's folder: an "Add shortcut to My files"
 * folder, which Windows records as a provider row of its own (MountPoint inside My OneDrive). It is the team's
 * folder, not his: one place, named by its folder, others can open it.
 */
export const isShortcut = (mount: Pick<WindowsOneDriveMount, 'path' | 'type'>, mounts: readonly Pick<WindowsOneDriveMount, 'path' | 'type'>[]): boolean =>
  mount.type === 'team' && mounts.some((m) => m.type === 'mine' && mount.path.toLowerCase().startsWith(`${m.path.replace(/\\+$/, '').toLowerCase()}\\`))

export function windowsLibrary(host: string, mount: WindowsOneDriveMount, tops: readonly string[], vm?: true, shortcut = false): TeamsLibrary {
  const { path, web } = mount
  const base: Pick<TeamsLibrary, 'host' | 'path' | 'id' | 'web' | 'webSource' | 'found' | 'vm'> = {
    host, path, id: libraryId(host, vm ? `vm:${path.toLowerCase()}` : path), web, ...(web ? { webSource: 'onedrive' } : {}), found: true, ...(vm ? { vm } : {})
  }
  const name = win32.basename(path)
  if (mount.type === 'mine') {
    return { ...base, team: 'My files', library: null, tenant: /^OneDrive - (.+)$/.exec(name)?.[1] ?? null, kind: 'mine', channels: [] }
  }
  // A shortcut in My files is one folder of a team, whatever it is named: never split into channels.
  if (shortcut) return { ...base, team: name, library: null, tenant: null, kind: 'folder', channels: [] }
  const { team, library } = splitLibraryName(name)
  const channels = library === null || TEAM_LIBRARIES.test(library)
  const parent = win32.basename(win32.dirname(path))
  return { ...base, team, library: channels ? null : library, tenant: parent || null, kind: channels ? 'channels' : 'library', channels: channels ? [...tops] : [] }
}

function foundOnWindows(host: string): TeamsLibrary[] {
  const mounts = readWindowsOneDrive()
  return mounts.flatMap((mount) => {
    try {
      if (!statSync(mount.path).isDirectory()) return []
      const shortcut = isShortcut(mount, mounts)
      return [windowsLibrary(host, mount, mount.type === 'team' && !shortcut ? dirsIn(mount.path) : [], undefined, shortcut)]
    } catch {
      return []
    }
  })
}

/** What OneDrive syncs here, as it lies on disk, in either of the two layouts docs/agents/work-teams-files.md describes. */
function found(host: string): TeamsLibrary[] {
  if (process.platform === 'win32') return foundOnWindows(host)
  const base = cloudDir(host)
  const out: TeamsLibrary[] = []
  const tops = dirsIn(base)
  // `OneDrive-<name>` folders, less the older layout's SharedLibraries and a consumer OneDrive (no Teams file).
  const names = tops.map((top) => /^OneDrive-(.+)$/.exec(top)?.[1]).filter((n): n is string => !!n && !n.startsWith('SharedLibraries-') && n !== 'Personal')
  for (const top of tops) {
    const shared = /^OneDrive-SharedLibraries-(.+)$/.exec(top)
    const mine = /^OneDrive-(.+)$/.exec(top)
    if (shared) {
      for (const name of dirsIn(join(base, top))) {
        const path = join(base, top, name)
        const { team, library } = splitLibraryName(name)
        const channels = library === null || TEAM_LIBRARIES.test(library)
        out.push({ id: libraryId(host, path), host, path, team, library: channels ? null : library, tenant: shared[1]!, kind: channels ? 'channels' : 'library', channels: channels ? dirsIn(path) : [], web: null, found: true })
      }
    } else if (mine && names.includes(mine[1]!)) {
      const path = join(base, top)
      const tenant = tenantOfSynced(mine[1]!, names)
      if (!tenant) {
        // His own OneDrive, which holds the shortcuts he adds to My files.
        out.push({ id: libraryId(host, path), host, path, team: 'My files', library: null, tenant: mine[1]!, kind: 'mine', channels: [], web: null, found: true })
        continue
      }
      // A synced library: its name as OneDrive wrote it. Site and library are joined by a dash, as a name's own dashes and
      // its dropped spaces are, so the two cannot be told apart from the name alone; nothing is guessed.
      const dirs = dirsIn(path)
      const channels = hasChannels(dirs)
      out.push({ id: libraryId(host, path), host, path, team: mine[1]!.slice(tenant.length + 1), library: null, tenant, kind: channels ? 'channels' : 'library', channels: channels ? dirs : [], web: null, found: true })
    }
  }
  return out
}

/**
 * Every library on this host, his edits laid over what was found, by team then library. Each is
 * named by its real path (a folder he added through a link, as an older OneDrive's `~/<Tenant>` is,
 * lands on the library it points to), so every entry's path starts with its library's.
 */
export function librariesOf(db: DatabaseSync, host: string): TeamsLibrary[] {
  // A folder on a drive not known to be there is never touched: it is listed as not reachable (reach.ts).
  const roots = rootsOf(db).map((r) => (driveUp(r.folder) ? { ...r, folder: rootReal(r.folder) ?? r.folder } : { ...r, away: true as const }))
  const macMounts = readMacOneDrive()
  const pathKey = process.platform === 'win32' ? (path: string) => path.toLowerCase() : (path: string) => path
  const edit = new Map(roots.map((r) => [pathKey(r.folder), r]))
  const libs: TeamsLibrary[] = []
  const known = new Set<string>()
  for (const l of found(host)) {
    const path = rootReal(l.path)
    if (!path) continue
    const key = pathKey(path)
    if (known.has(key) || edit.get(key)?.off) continue
    known.add(key)
    libs.push({ ...l, id: libraryId(host, path), path })
  }
  for (const r of roots) {
    const key = pathKey(r.folder)
    const away = 'away' in r
    if (r.off || known.has(key) || (!away && !rootReal(r.folder))) continue
    known.add(key)
    const { team, library } = splitLibraryName(basename(r.folder) || r.folder)
    libs.push({ id: libraryId(host, r.folder), host, path: r.folder, team, library, tenant: null, kind: 'folder', channels: [], web: null, found: false, ...(away ? { away } : {}) })
  }
  // His switch on each (the owner's word of 2026-12-04, "default allow"): every place copies out unless he turned it off.
  const copyOff = new Set(copyOffOf(db).map(pathKey))
  for (const l of libs) if (!l.vm && !copyOff.has(pathKey(l.path))) l.copyOut = true
  const macKey = (path: string) => path.normalize('NFC').toLowerCase()
  const namespaces = new Map(macMounts.map((mount) => [macKey(mount.path), mount.web]))
  for (const l of libs) {
    const key = macKey(l.path)
    const own = namespaces.get(key)
    if (own) {
      l.web = own
      l.webSource = 'onedrive'
    }
    const prefix = key.endsWith('/') ? key : `${key}/`
    const depth = l.path.split('/').filter(Boolean).length
    const nested = macMounts.filter((m) => macKey(m.path).startsWith(prefix) && macKey(m.path) !== key)
      .map((m) => ({ folder: m.path.split('/').slice(depth + 1).join('/'), web: m.web }))
    if (nested.length) l.webMounts = nested
    const web = edit.get(pathKey(l.path))?.web
    if (!l.web && web) {
      l.web = web
      l.webSource = 'settings'
    }
  }
  return libs.sort((a, b) => a.team.localeCompare(b.team) || (a.library ?? '').localeCompare(b.library ?? ''))
}

/** A folder found here that he turned off: listed in Settings so he can turn it on again. */
export const offFolders = (db: DatabaseSync): string[] => rootsOf(db).filter((r) => r.off).map((r) => r.folder)

/** A path's real spelling, its drive letter kept (`hostReal`); null when it is not there, or lies on a drive not known to be there. */
const real = (path: string): string | null => {
  if (!driveUp(path)) return null
  // Once a request, as Files' own door resolves it (policy.ts).
  return inRequest(`real:${path}`, () => {
    try {
      return hostReal(path)
    } catch {
      return null
    }
  })
}

/** A library's own folder as last resolved: asked on every call that names a file in it, and a mapped drive answers each over the link. */
const rootsKept = new Map<string, { real: string | null; at: number }>()
const rootReal = (path: string, now = Date.now()): string | null => {
  const was = rootsKept.get(path)
  if (was && now - was.at < DRIVE_FRESH_MS) return was.real
  const got = real(path)
  // Only a folder that is there is kept: one that comes back is found on the next call.
  if (got) rootsKept.set(path, { real: got, at: now })
  else rootsKept.delete(path)
  return got
}
/** What was resolved of the libraries' own folders is dropped (their list changed, or a test). */
export const forgetLibraryRoots = (): void => rootsKept.clear()
const within = (path: string, dir: string): boolean => {
  const r = relative(dir, path)
  return r === '' || (r !== '..' && !r.startsWith(`..${sep}`) && !r.startsWith(sep) && !/^[a-zA-Z]:/.test(r))
}

/**
 * The library a path lies in, by its real path, or null: the one fence every Teams file read and
 * open passes. A link out of a library, or `..`, leaves it.
 */
export function libraryOf(libs: readonly TeamsLibrary[], path: string, o: { real?: boolean } = {}): { library: TeamsLibrary; path: string } | null {
  // `real`: the caller resolved the path already, by the same rule.
  const at = o.real ? path : real(path)
  if (!at) return null
  // The innermost wins: a shortcut in My files is the team's folder, though it lies inside his own OneDrive.
  let best: { library: TeamsLibrary; root: string } | null = null
  for (const library of libs) {
    const root = rootReal(library.path)
    if (root && within(at, root) && (!best || root.length > best.root.length)) best = { library, root }
  }
  return best ? { library: best.library, path: at } : null
}

/** Whether a file's bytes are on this disk: OneDrive's cloud-only file (macOS's "dataless") has its full size and no blocks. */
export const isLocal = (s: Pick<Stats, 'size' | 'blocks'>): boolean => s.size === 0 || s.blocks > 0

const OFFICE_ZIP = /\.(docx|docm|xlsx|xlsm|pptx|pptm)$/i
const whoCache = new Map<string, { saver: string | null; maker: string | null }>()
/** The names an Office file's own properties give: who last saved it and who made it; read only from a file already on disk. */
function namesOf(path: string, s: Stats): { saver: string | null; maker: string | null } | null {
  if (!OFFICE_ZIP.test(path) || !isLocal(s)) return null
  const key = `${path}\u0000${s.mtimeMs}\u0000${s.size}`
  if (whoCache.has(key)) return whoCache.get(key)!
  const core = zipEntries(path, ['docProps/core.xml'], 256 * 1024).get('docProps/core.xml')
  const named = (tag: string): string | null => {
    const raw = core ? new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(core)?.[1] : undefined
    return raw ? decodeXml(raw).trim() || null : null
  }
  const names = { saver: named('cp:lastModifiedBy'), maker: named('dc:creator') }
  if (whoCache.size > 5000) whoCache.clear()
  whoCache.set(key, names)
  return names
}
/** Who last saved an Office file, else who made it, for a row's name: read only from a file already on disk, so a list never downloads one. */
export function whoOf(path: string, s: Stats): string | null {
  const names = namesOf(path, s)
  return names ? (names.saver ?? names.maker) : null
}
/** Who last saved an Office file and only that, never its maker: what Edit here reads a save as (office/live/switch.ts). */
export function saverOf(path: string, s: Stats): string | null {
  return namesOf(path, s)?.saver ?? null
}

/** `who: false`: who last saved it is not read (it is read from inside an Office file). */
export function entryOf(library: string, path: string, s: Stats = statSync(path), who = true): TeamsEntry {
  const dir = s.isDirectory()
  const name = basename(path)
  return { name, path, library, kind: dir ? 'folder' : teamsKindOf(name), size: dir ? 0 : s.size, modified: Math.round(s.mtimeMs), local: dir || isLocal(s), by: dir || !who ? null : whoOf(path, s) }
}

/** One folder: folders first, then files, each by name. */
export function listFolder(library: TeamsLibrary, dir: string): TeamsEntry[] {
  const out: TeamsEntry[] = []
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    if (hidden(d.name) || d.isSymbolicLink()) continue
    try {
      out.push(entryOf(library.id, join(dir, d.name)))
    } catch {
      // Gone between the list and the stat.
    }
  }
  return out.sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder') || a.name.localeCompare(b.name))
}

export const SEARCH_MAX = 200
const SEARCH_DIRS = 20_000
const SEARCH_HITS = 1_000
const SEARCH_MS = 15_000

/**
 * Files and folders whose names hold every word of `query`, newest first; `more`: the walk stopped
 * before the end (20,000 folders, 1,000 names or 15 seconds). It reads names only and yields between
 * folders, so a walk over a library OneDrive has not listed yet never holds the host; only the hits
 * shown are looked at closer.
 */
export async function searchLibraries(libs: readonly TeamsLibrary[], query: string, kind?: TeamsFileKind, now = Date.now, o: { signal?: AbortSignal; who?: boolean } = {}): Promise<{ entries: TeamsEntry[]; more: boolean }> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const hits: { library: string; path: string }[] = []
  const until = now() + SEARCH_MS
  let dirs = 0
  let more = false
  walk: for (const library of libs) {
    const queue = [library.path]
    while (queue.length) {
      // A search no one wants any more stops here, between folders: it reads nothing more.
      if (o.signal?.aborted) throw new Error('cancelled')
      if (++dirs > SEARCH_DIRS || hits.length >= SEARCH_HITS || now() > until) {
        more = true
        break walk
      }
      const dir = queue.shift()!
      libraryWalk.folders++
      let items
      try {
        items = await readdir(dir, { withFileTypes: true })
      } catch {
        continue
      }
      for (const d of items) {
        if (hidden(d.name) || d.isSymbolicLink()) continue
        const path = join(dir, d.name)
        if (d.isDirectory()) queue.push(path)
        const name = d.name.toLowerCase()
        if (!words.every((w) => name.includes(w))) continue
        if (kind && (d.isDirectory() ? 'folder' : teamsKindOf(d.name)) !== kind) continue
        hits.push({ library: library.id, path })
      }
    }
  }
  const stated: { hit: { library: string; path: string }; s: Stats }[] = []
  for (const hit of hits) {
    if (o.signal?.aborted) throw new Error('cancelled')
    try {
      stated.push({ hit, s: await stat(hit.path) })
    } catch {
      continue
    }
  }
  stated.sort((a, b) => b.s.mtimeMs - a.s.mtimeMs)
  // Who last saved a file is read from inside it: a search never asks it (`who: false`), so it opens no file.
  return { entries: stated.slice(0, SEARCH_MAX).map(({ hit, s }) => entryOf(hit.library, hit.path, s, o.who !== false)), more: more || stated.length > SEARCH_MAX }
}

/** The folders the library walk has read (tests count a walk that stopped). */
export const libraryWalk = { folders: 0 }

export const FETCH_MS = 10 * 60_000

/** Reads the file to its end, which makes OneDrive download one it keeps in the cloud; answers it as it is now. */
export async function fetchFile(library: string, path: string, signal?: AbortSignal): Promise<TeamsEntry> {
  const before = statSync(path)
  if (before.isDirectory()) throw new Error('That is a folder.')
  if (signal?.aborted) throw new Error('cancelled')
  // A mapped or network drive keeps nothing in the cloud: reading ahead would only read the file twice.
  if (!isLocal(before) && !driveOf(path)) {
    await new Promise<void>((done, fail) => {
      const stream = createReadStream(path, { highWaterMark: 1024 * 1024 })
      const timer = setTimeout(() => stream.destroy(new Error('OneDrive did not download the file in 10 minutes.')), FETCH_MS)
      const stop = () => stream.destroy(new Error('cancelled'))
      signal?.addEventListener('abort', stop, { once: true })
      stream.on('data', () => {})
      stream.on('error', (err) => (clearTimeout(timer), signal?.removeEventListener('abort', stop), fail(err)))
      stream.on('end', () => (clearTimeout(timer), signal?.removeEventListener('abort', stop), done()))
    })
  }
  return entryOf(library, path)
}

export const TEXT_MAX = 200_000
/** The most a Word file or deck may be for its text to be read (checked before it downloads). */
const OFFICE_TEXT_MAX = 256 * 1024 * 1024
const decodeXml = (s: string): string =>
  s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e: string) => {
    const named: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
    if (named[e.toLowerCase()]) return named[e.toLowerCase()]!
    const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
    return Number.isFinite(code) ? String.fromCodePoint(code) : m
  })
/** The text runs of an Office part, a line per paragraph. */
const runsOf = (xml: string, tag: 'w' | 'a'): string =>
  xml
    .split(new RegExp(`</${tag}:p>`))
    .map((p) => [...p.matchAll(new RegExp(`<${tag}:t(?:\\s[^>]*)?>([^<]*)</${tag}:t>`, 'g'))].map((m) => decodeXml(m[1]!)).join(''))
    .filter((line) => line.trim())
    .join('\n')

/**
 * A file's text, for a thread that asked to read it: a Word file's paragraphs, a deck's slides in
 * order, a text file as it is. A workbook is read through Excel (`office_range_read`), a PDF in the
 * canvas; both say so. Reading downloads a cloud-only file.
 */
export async function readText(path: string): Promise<{ text: string; truncated: boolean }> {
  const kind = teamsKindOf(path)
  const cut = (text: string) => ({ text: text.slice(0, TEXT_MAX), truncated: text.length > TEXT_MAX })
  if (kind === 'text' || /\.csv$/i.test(path)) {
    // Only the head is read: a log or a CSV may run to gigabytes, and OneDrive downloads what is read.
    const file = await open(path, 'r')
    try {
      const buf = Buffer.alloc(TEXT_MAX * 4)
      const { bytesRead } = await file.read(buf, 0, buf.length, 0)
      const text = buf.subarray(0, bytesRead).toString('utf8').replace(/^\uFEFF/, '')
      const { size } = await file.stat()
      return { text: text.slice(0, TEXT_MAX), truncated: text.length > TEXT_MAX || size > bytesRead }
    } finally {
      await file.close()
    }
  }
  if (statSync(path).size > OFFICE_TEXT_MAX) throw new Error(`${basename(path)} is too big to read here: open it in its app.`)
  if (/\.(docx|docm)$/i.test(path)) {
    await fetchFile('', path)
    const xml = zipEntries(path, ['word/document.xml'], 64 * 1024 * 1024).get('word/document.xml')
    if (xml === undefined) throw new Error('That Word file could not be read.')
    return cut(runsOf(xml, 'w'))
  }
  if (/\.(pptx|pptm)$/i.test(path)) {
    await fetchFile('', path)
    const slides = [...zipEntries(path, (n) => /^ppt\/slides\/slide\d+\.xml$/.test(n), 16 * 1024 * 1024)].sort(([a], [b]) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]))
    if (!slides.length) throw new Error('That deck could not be read.')
    return cut(slides.map(([, xml], i) => `Slide ${i + 1}\n${runsOf(xml, 'a')}`).join('\n\n'))
  }
  throw noText(basename(path))
}

/** Why a file of this name has no text to read here, in the words a thread acts on. */
export function noText(name: string): Error {
  const kind = teamsKindOf(name)
  if (kind === 'workbook') return new Error('A workbook is read through Excel: open it with teams_open, then read a range with office_range_read.')
  if (kind === 'pdf') return new Error('A PDF is read in the canvas: open it with teams_open, then use the pdf tools.')
  return new Error(`${name} has no text to read.`)
}

/**
 * OneDrive's own folders on this host as a place Teams files come from (`TeamsPlace`): none on a host
 * with no CloudStorage folder (the box: null), nothing synced yet, his own files only, or libraries.
 */
export function foldersPlace(host: string): TeamsPlace | null {
  if (process.platform !== 'win32' && !real(cloudDir(host))) return null
  const libs = found(host)
  if (!libs.length) return { kind: 'folders', state: 'no-onedrive', account: null }
  return { kind: 'folders', state: libs.some((l) => l.kind !== 'mine') ? 'ok' : 'no-libraries', account: null }
}

export const BYTES_MAX = 48 * 1024 * 1024
