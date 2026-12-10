import { invertMapping, mappingReadsForward } from './memorySet'
import { stripSlash, type HistoryMapping } from '../pathMap'

/**
 * A home per computer (docs/agents/several-computers.md "A home per
 * computer"). Each computer names its home directory and work root when it
 * registers with the box (`peer.register`), in every memory exchange and in
 * every harness manifest; the last one heard is kept here by environment id,
 * so a Mac whose user name is not the one the shipped map was written for
 * (`/Users/landon`) still maps. Memory sync, harness sync and a far start's
 * paths (`crossHostThreads.ts` `hostPathFor`) read it.
 *
 * Any home is kept, a Windows drive path too (`C:\Users\name`); a map is
 * made only from a POSIX one (lane G3 maps Windows).
 */

/** The record memory sync started under this key; kept, so nothing heard before is lost. */
export const PEER_HOMES_KEY = 'memory-sync:peer-homes'

export interface PeerHome {
  environmentId: string
  home: string
  workRoot?: string
}

type Kept = Record<string, { home: string; workRoot?: string }>

export const posixHome = (home: string | null | undefined): home is string => typeof home === 'string' && home.startsWith('/')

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

  /** Every computer heard with a POSIX home: the ones a map can be made for today. */
  list(): PeerHome[] {
    return Object.keys(this.load())
      .map((id) => this.of(id))
      .filter((p): p is PeerHome => !!p && posixHome(p.home))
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
  const to = stripSlash(macHome)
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
  const home = stripSlash(here.home)
  const from = stripSlash(sender.home)
  // Mac to Mac: the shipped map (Mac → box) names neither end; the work roots and the homes are the whole map.
  if (MAC_HOME.test(from) && MAC_HOME.test(home)) {
    const prefixes: Record<string, string> = {}
    if (sender.workRoot && here.workRoot && stripSlash(sender.workRoot) !== stripSlash(here.workRoot)) prefixes[stripSlash(sender.workRoot)] = stripSlash(here.workRoot)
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
    if (work && stripSlash(work) !== home) {
      add(`${from}/IdeaProjects`, stripSlash(work))
      add(`${from}/Desktop/Websites`, stripSlash(work))
    }
  } else if (sender.workRoot && stripSlash(sender.workRoot) !== from) {
    // The other way round is ambiguous (IdeaProjects or Desktop/Websites); the map's roots name the known ones, IdeaProjects is the guess.
    add(stripSlash(sender.workRoot), `${home}/IdeaProjects`)
  }
  add(from, home)
  return { roots: { ...mapped.roots }, prefixes }
}
