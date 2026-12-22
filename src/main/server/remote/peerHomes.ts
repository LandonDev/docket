import type { BoundKind, HostKind } from '@shared/computerKind'
import { encodeProjectDir, invertMapping, mappingReadsForward, translateMemoryPath, withEncodedDir } from './memorySet'
import { pathKey, remapper, windowsPath, type HistoryMapping, type Remapper } from '../pathMap'

/**
 * A home per computer (docs/agents/several-computers.md "A home per
 * computer"). Each computer names its home directory and work root when it
 * registers with the box (`peer.register`), in every memory exchange and in
 * every harness manifest; the last one heard is kept here by environment id,
 * so a Mac whose user name is not the one the shipped map was written for
 * (`/Users/landon`) still maps. Memory sync, harness sync and a far start's
 * paths (`crossHostThreads.ts` `hostPathFor`) read it.
 *
 * Any absolute home is kept and mapped, a Windows drive path too
 * (`C:\Users\name`, spelled `C:/Users/name` in a map: pathMap.ts `pathKey`).
 */

/**
 * This computer's kind as harness and memory sync read it. No kind on a Mac is the giver (or an old full key there);
 * on a PC it is an old full key that is not the giver's, which counts as given (plan two's decision 1): a PC takes
 * part only once it is `own`.
 */
export const syncKindHere = (kind: BoundKind | null, platform: NodeJS.Platform = process.platform): BoundKind | null => kind ?? (platform === 'win32' ? 'given' : null)

/**
 * Why the box refuses a round from a PC (a Windows home): it takes part only as one of his own computers, so a
 * given or managed PC, an old full key or a PC of no kind is turned away. A POSIX home passes: its kind is judged
 * where it always was (the key's capabilities).
 */
export function pcSyncRefusal(home: string, kind: HostKind | null): string | null {
  return windowsPath(home) && kind !== 'own' ? 'a PC syncs agent settings and memory only as one of his own computers' : null
}

/** The record memory sync started under this key; kept, so nothing heard before is lost. */
export const PEER_HOMES_KEY = 'memory-sync:peer-homes'

export interface PeerHome {
  environmentId: string
  home: string
  workRoot?: string
}

type Kept = Record<string, { home: string; workRoot?: string }>

export const posixHome = (home: string | null | undefined): home is string => typeof home === 'string' && home.startsWith('/')

/** A home a map can be made for: a POSIX one, or a Windows drive path. */
export const mappableHome = (home: string | null | undefined): home is string => posixHome(home) || (typeof home === 'string' && windowsPath(home))

/** A macOS home, `/Users/<name>`: the side of the shipped map its sources are written for. */
const MAC_HOME = /^\/Users\/[^/]+/

export class PeerHomes {
  private kept: Kept | null = null
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly store: { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void },
    private readonly log: (line: string) => void = (l) => console.log(`[peer-homes] ${l}`)
  ) {}

  private load(): Kept {
    if (this.kept) return this.kept
    let map: Kept = {}
    try {
      const raw = JSON.parse(this.store.getSetting(PEER_HOMES_KEY) ?? '{}') as unknown
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) map = raw as Kept
    } catch {
      /* a bad value reads as none heard */
    }
    this.kept = map
    return map
  }

  /** A computer named its home (and work root): kept when it differs from what was, and the listeners told. */
  note(environmentId: string, home: string, workRoot?: string): void {
    if (!environmentId || typeof home !== 'string' || !home) return
    const map = this.load()
    const was = map[environmentId]
    if (was && was.home === home && (workRoot === undefined || was.workRoot === workRoot)) return
    const root = workRoot ?? (was?.home === home ? was.workRoot : undefined)
    map[environmentId] = { home, ...(root ? { workRoot: root } : {}) }
    this.store.setSetting(PEER_HOMES_KEY, JSON.stringify(map))
    for (const fn of this.listeners) {
      try {
        fn()
      } catch (err) {
        this.log(`listener: ${(err as Error).message}`)
      }
    }
  }

  /** The home a computer named last, whatever its form; null when none was heard. */
  of(environmentId: string): PeerHome | null {
    const v = this.load()[environmentId]
    return v && typeof v.home === 'string' ? { environmentId, home: v.home, ...(typeof v.workRoot === 'string' ? { workRoot: v.workRoot } : {}) } : null
  }

  /** Every computer heard with a home a map can be made for: POSIX or Windows. */
  list(): PeerHome[] {
    return Object.keys(this.load())
      .map((id) => this.of(id))
      .filter((p): p is PeerHome => !!p && mappableHome(p.home))
      .sort((a, b) => (a.environmentId < b.environmentId ? -1 : 1))
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
}

/**
 * The shipped map with its Mac side moved onto `macHome`: each source under
 * a macOS home (`/Users/landon/IdeaProjects/x`) is read under `macHome`
 * instead. A map with no such source, or no Mac home given, comes back as it was.
 */
export function rebaseMacHome(mapping: HistoryMapping, macHome: string | null | undefined): HistoryMapping {
  if (!posixHome(macHome) || !MAC_HOME.test(macHome)) return mapping
  const to = pathKey(macHome)
  const twin = (table: Record<string, string>): Record<string, string> => {
    const out: Record<string, string> = {}
    for (const [from, dest] of Object.entries(table)) {
      const m = MAC_HOME.exec(from)
      const moved = m ? to + from.slice(m[0].length) : from
      if (!(moved in out)) out[moved] = dest
    }
    return out
  }
  return { roots: twin(mapping.roots), prefixes: twin(mapping.prefixes) }
}

/** Which end of a pair holds the Mac home the shipped map's sources should name: this host's own, else the other's. */
export function macHomeOf(...homes: (string | null | undefined)[]): string | null {
  return homes.find((h): h is string => posixHome(h) && MAC_HOME.test(h)) ?? null
}

/**
 * The map a sender's paths land under here: the base map rebased onto the
 * Mac home of the pair and read forward or backward by who sends, plus the
 * two homes and work roots (moved from memory sync, shared with harness sync).
 */
export function translationBetween(
  base: HistoryMapping,
  sender: { home: string; workRoot?: string },
  here: { home: string; workRoot?: string }
): HistoryMapping {
  const home = pathKey(here.home)
  const from = pathKey(sender.home)
  // Mac to Mac, or Windows at either end: the shipped map (Mac → box) names neither end; the work roots and the homes
  // are the whole map. A Windows end is spelled `C:/Users/name`, so a path that lands on a PC has `/` between its parts.
  if ((MAC_HOME.test(from) && MAC_HOME.test(home)) || windowsPath(from) || windowsPath(home)) {
    const prefixes: Record<string, string> = {}
    if (sender.workRoot && here.workRoot && pathKey(sender.workRoot) !== pathKey(here.workRoot)) prefixes[pathKey(sender.workRoot)] = pathKey(here.workRoot)
    if (from !== home) prefixes[from] = home
    return { roots: {}, prefixes }
  }
  const rebased = rebaseMacHome(base, macHomeOf(from, home))
  const forward = mappingReadsForward(rebased, from, home)
  const mapped = forward ? rebased : invertMapping(rebased)
  const prefixes = { ...mapped.prefixes }
  const add = (src: string, dst: string): void => {
    if (src !== dst && !(src in prefixes) && !(src in mapped.roots)) prefixes[src] = dst
  }
  const work = here.workRoot
  if (forward) {
    if (work && pathKey(work) !== home) {
      add(`${from}/IdeaProjects`, pathKey(work))
      add(`${from}/Desktop/Websites`, pathKey(work))
    }
  } else if (sender.workRoot && pathKey(sender.workRoot) !== from) {
    // The other way round is ambiguous (IdeaProjects or Desktop/Websites); the map's roots name the known ones, IdeaProjects is the guess.
    add(pathKey(sender.workRoot), `${home}/IdeaProjects`)
  }
  add(from, home)
  return { roots: { ...mapped.roots }, prefixes }
}

// ── memory: a home that is also the work root ────────────────────────────

/**
 * A checkout whose name starts with a dot. `.github` is the one such name a repository is given by convention (an
 * organisation's profile and defaults); every other dot-name at the top of a home is the home's.
 */
export const PROJECT_DOT_NAMES: readonly string[] = ['.github']

/** The folders macOS and Windows make in every home. */
export const HOME_FOLDERS: readonly string[] = ['Library', 'Applications', 'Desktop', 'Documents', 'Downloads', 'Movies', 'Music', 'Pictures', 'Public', 'AppData', 'OneDrive', 'Videos', 'Favorites', 'Links', 'Contacts', 'Searches']

/**
 * Whether a name at the top of a home that is also the work root is the home's own, not a checkout. The rule, not a
 * list of tools: a name that starts with a dot is the home's (`.claude`, `.codex`, `.bun`, `.npmrc`, `.gitconfig`,
 * `.zshrc`, `.cargo`, `.m2`, and whatever tool comes next: tools keep their settings and caches under dot-names in
 * the home, and a checkout is named for its repository, which starts with a letter), but for `PROJECT_DOT_NAMES`;
 * and so is a folder the system makes in every home (`HOME_FOLDERS`, any case: both systems ignore it), unless this
 * host has a checkout of that very name at the top of its own work root (`checkouts`). Any other name is a checkout.
 */
export function livesInHome(name: string, checkouts: readonly string[] = []): boolean {
  const n = name.toLowerCase()
  if (n.startsWith('.')) return !PROJECT_DOT_NAMES.includes(n)
  if (checkouts.includes(name)) return false
  return HOME_FOLDERS.some((folder) => folder.toLowerCase() === n)
}

/**
 * The same question of an encoded project dir's part after the home (`-bun-cache`, `Desktop-site`, `shop`). A dot is
 * encoded `-`, as every character but a letter or a digit is, so a part that starts with `-` had a dot-name first.
 * And every separator is `-` too: `Desktop-site` may be the folder `Desktop/site` or a checkout named `Desktop-site`,
 * which a path in a text never leaves open. So here a system folder counts only in the system's own spelling
 * (`Desktop-`, never `desktop-`: `public-site`, `music-app` and `links-api` are checkouts, as a text reads them), and
 * a part that names a checkout this host has at the top of its work root, or a folder inside one, is that checkout.
 * What stays open: `Desktop-site` on a host with no such checkout reads as `Desktop/site`.
 */
function encodedLivesInHome(rest: string, checkouts: readonly string[]): boolean {
  const starts = (name: string): boolean => rest === name || rest.startsWith(name + '-')
  if (rest.startsWith('-')) return !PROJECT_DOT_NAMES.some((name) => starts(encodeProjectDir(name)))
  if (checkouts.some((name) => !name.startsWith('.') && starts(encodeProjectDir(name)))) return false
  return HOME_FOLDERS.some(starts)
}

/**
 * The sender's one path, this host's home and its work root, when the sender's work root is its home and the pair
 * is one `memoryTranslation` reads by the name after that path; null for every other pair.
 */
export function onePathSender(sender: { home: string; workRoot?: string }, here: { home: string; workRoot?: string }): { from: string; home: string; work: string } | null {
  const home = pathKey(here.home)
  const from = pathKey(sender.home)
  if (!((MAC_HOME.test(from) && MAC_HOME.test(home)) || windowsPath(from) || windowsPath(home))) return null
  if (!sender.workRoot || !here.workRoot || pathKey(sender.workRoot) !== from) return null
  const work = pathKey(here.workRoot)
  return from === home || work === home || work === from ? null : { from, home, work }
}

/** What memory sync reads a sender's paths by. */
export interface MemoryTranslation {
  /** A wire relPath as it lands here: a project memory path with its encoded dir translated; anything else as it is. */
  path(relPath: string): string
  /** A text file's paths as they land here. */
  text(text: string): string
}

/** Stands for the one path between the two passes of a text. No file holds it. */
const ONE_PATH = '/\u0001one-path\u0001'
/** The mark with the first part of the path after it, up to a separator, a space or a quote. */
const ONE_PATH_RE = /\/\u0001one-path\u0001(?:\/([^/\s"'`<>|*?:\\]+))?/g

/**
 * The translation memory sync reads a sender's paths by: `translationBetween`, but for a sender whose work root is
 * its home (a PC set up from nothing), between a PC or two Macs and another computer. Such a sender has one path for
 * both. `translationBetween` reads it as the home, which is right for what harness sync and the skills store carry
 * (hook, plugin and config paths, all in the home), and they keep that reading. Memory is kept by project: the folder
 * `.claude/projects/<encoded cwd>/memory` names a checkout, and a note's paths are mostly a checkout's. Read as the
 * home, that PC's project folders landed beside the box's own under a second name, and the box sent the first set
 * back every round (2,767 files, 2026-12-22). So here the name after the one path decides (`livesInHome`): a
 * checkout's lands under this host's work root, the home's own under this host's home; the bare path is the work root.
 * `checkouts`: the names at the top of this host's work root, which settle a name that could be either.
 */
export function memoryTranslation(
  base: HistoryMapping,
  sender: { home: string; workRoot?: string },
  here: { home: string; workRoot?: string },
  checkouts: readonly string[] = []
): MemoryTranslation {
  const map = translationBetween(base, sender, here)
  let plain: Remapper | null = null
  const asMapped: MemoryTranslation = {
    path: (relPath) => translateMemoryPath(relPath, map),
    text: (text) => (plain ??= remapper(map)).text(text)
  }
  const one = onePathSender(sender, here)
  if (!one) return asMapped
  const { from, home, work } = one
  const encFrom = encodeProjectDir(from)
  // A text in two passes: the map's own matcher finds the one path in any of its spellings and leaves a mark with the
  // rest of the path after it, `/` between its parts; then the first part after each mark says which folder it is.
  const marker = remapper({ roots: {}, prefixes: { [from]: ONE_PATH } })
  return {
    path: (relPath) =>
      withEncodedDir(relPath, (encoded) => {
        if (encoded === encFrom) return encodeProjectDir(work)
        if (!encoded.startsWith(encFrom + '-')) return encoded
        const rest = encoded.slice(encFrom.length + 1)
        return `${encodeProjectDir(encodedLivesInHome(rest, checkouts) ? home : work)}-${rest}`
      }),
    text: (text) =>
      marker.text(text).replace(ONE_PATH_RE, (_mark, first?: string) => {
        if (first === undefined) return work
        // A path that ends a sentence carries its full stop or bracket: not part of the name.
        const name = first.replace(/[.,;)\]}]+$/, '') || first
        return `${livesInHome(name, checkouts) ? home : work}/${first}`
      })
  }
}
