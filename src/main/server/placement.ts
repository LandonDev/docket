import { ownComputer, registeredAsMac } from '@shared/hostOrder'
import type { HostEntry, HostFacts } from '@shared/hostFacts'
import type { HostKind } from '@shared/computerKind'
import { fullness, isTight, numbersOf, pressureOf, pressureWords } from '@shared/hostPressure'

/**
 * Placement (docs/agents/several-computers.md "Placement"): which of his computers takes a thread nobody sent by id.
 * Pure: the caller hands the computers it can reach, with their presence and facts (`hosts.facts`), and his order.
 *
 * The rule, in turn: only his own computers (the giver, `own`, an old full key) whose link is up, never a given or
 * managed computer or one whose kind the box cannot tell, and the asker only for `any`; the Windows VM is never a host
 * row. Those on the platform a need names (`mac`, `windows`, `linux`), then those that meet every other need, the ones
 * whose facts say so before the silent ones (Work needs an explicit yes); for screen work only those he is not at, while one fits;
 * then, of those that are open (a free slot for the asker and nothing tight), the one with the most free room against its
 * own size (`fullness`: memory, CPU, threads for its cores, disk; his words, 2026-12-27: "just load balanced towards
 * whatever can take it at that time"). His order, the rest by name, decides between computers within `NEAR` of the roomiest, and among
 * Macs, where the first is his default Mac. None open: the shortest line, where the start waits (E1). A computer he
 * holds back from new starts (`held`) is never picked.
 *
 * A batch start nobody sent anywhere (`balance`, "Placement by load") is ranked the same way, over the computers
 * that hold its project and serve its model. Where he set no order the box is first, then the computers he is not
 * at, then the one he is at (`defaultOrder`). An open computer that already runs a thread for each of its cores is
 * passed while another open one does not (`coresTaken`); with every open one past that line, one given a start within the
 * minute (`recent`) is passed too, since its load does not show that start yet. None open: no computer is picked, and the start stays with its
 * starter.
 */

/** What a start asks of its computer: `needs` is an open list of names, a platform (`PLATFORM_NEEDS`) read in the
 *  row's platform, the rest in the facts' `has` (`screen` is a display with both grants). `mac`: Macs only. `asker`:
 *  the asker's own computer may take it (`any`). */
export interface Need {
  needs?: readonly string[]
  mac?: boolean
  asker?: boolean
  /** A batch start placed by load: no pick when none is open (the start stays where it was asked). */
  balance?: boolean
  /** Computers that take no new starts (his switch, `hosts.held`). */
  held?: ReadonlySet<string>
  /** With `balance`: the computers a start was placed on within the minute. */
  recent?: ReadonlySet<string>
}

/** The needs that name a platform, each with its words; read in the row's platform, never in the facts. */
export const PLATFORM_NEEDS: Record<string, { words: string; on: (platform: string) => boolean }> = {
  mac: { words: 'macOS', on: (p) => registeredAsMac(p === 'unknown' ? null : p) },
  windows: { words: 'Windows', on: (p) => p === 'win32' },
  linux: { words: 'Linux', on: (p) => p === 'linux' }
}

/** Whether a computer meets one need: its platform for a platform need, else its facts (`hasNeed`). */
export function meets(h: Pick<HostEntry, 'platform' | 'facts'>, need: string): boolean | undefined {
  const platform = PLATFORM_NEEDS[need]
  return platform ? platform.on(h.platform) : hasNeed(h.facts, need)
}

const needName = (name: string): string => name.trim().toLowerCase()
export const normalizedNeeds = (needs: readonly string[]): string[] => [...new Set(needs.map(needName).filter(Boolean))]

/** Work is a requirement even on a named or attached computer that reports no facts. */
export const hasWork = (host: HostEntry | undefined): boolean => host?.facts.has?.work === true

/** The needs of a start with nothing named: `any` for Work, Windows or Linux, else a Mac (E2). */
export const needsAnyComputer = (needs: readonly string[]): boolean => needs.some((n) => ['windows', 'linux', 'work'].includes(needName(n)))

export type Placed = { host: string; why: string } | { host: null; why: string }

/** A need the facts can speak of: true, false, or not said by this computer's Docket. */
export function hasNeed(facts: HostFacts, need: string): boolean | undefined {
  const has = facts.has as Record<string, unknown> | undefined
  if (!has) return undefined
  if (need === 'screen') return has.display === true && has.computer === true
  const v = has[need]
  return typeof v === 'boolean' ? v : undefined
}

/** Whether placement may ever pick this computer: one of his own, by the kind the box holds. */
export const placeable = (kind: HostKind | undefined): boolean => ownComputer(kind ?? null)

const isMac = (h: HostEntry): boolean => registeredAsMac(h.platform === 'unknown' ? null : h.platform)

/** Open: a free slot for the asker and neither CPU nor memory tight. A computer that says nothing of either is open. */
export function isOpen(facts: HostFacts): boolean {
  return (facts.threads?.free ?? 1) > 0 && !isTight(facts)
}

/** Two computers this near in fullness are as good as each other: his order says which. */
export const NEAR = 0.1
/** What the computer he sits at is worth to him, as a share of it, while he set no order: work goes there when the others
 *  are fuller by this. In an order of his own he has said where it stands. */
export const HIS_SHARE = 0.25
/** A computer that says nothing of its load (an older Docket) is taken as half full. */
const SILENT = 0.5

const fullOf = (h: HostEntry): { share: number; words: string } => {
  const numbers = numbersOf(h.facts)
  return numbers ? fullness(numbers, h.facts.threads?.running) : { share: SILENT, words: 'its load not said' }
}
/** How full a computer counts as when a start is placed or a thread is moved: its own fullness, and his share where he sits. */
export const weightOf = (h: HostEntry, ordered: boolean): number => fullOf(h).share + (!ordered && h.facts.here?.here === true ? HIS_SHARE : 0)

/** The computer with the most free room, of a list in his order: the first within `NEAR` of the roomiest. */
export function roomiest(inOrder: readonly HostEntry[], ordered: boolean): HostEntry | undefined {
  const best = Math.min(...inOrder.map((h) => weightOf(h, ordered)))
  return inOrder.find((h) => weightOf(h, ordered) <= best + NEAR)
}

/** A thread runs here for each core: load and memory are read after a burst has landed, this count before it. A computer
 *  that does not say its threads or its cores is never past the line. */
export function coresTaken({ threads, load }: HostFacts): boolean {
  return !!threads && !!load && load.cores > 0 && threads.running >= load.cores
}

/** Open for a start placed by load: also nothing past its line in the numbers of this one report. A computer calls itself
 *  tight only once two reads agree, and a burst does not wait for the second. */
function openNow(facts: HostFacts): boolean {
  const numbers = numbersOf(facts)
  return isOpen(facts) && !(numbers && pressureOf(numbers).length)
}

/** Each id's place in the order: its first, when an id is there twice (the default Mac after his order). */
function places(order: readonly string[]): Map<string, number> {
  const out = new Map<string, number>()
  order.forEach((id, i) => out.has(id) || out.set(id, i))
  return out
}

/**
 * The order where he set none (his words, 2026-12-21: "box first -> mac mini -> then any other available machine"),
 * without a name in it: a computer with no screen to sit at (the box), then those he is not at, then the one he is
 * at, each group by name.
 */
export function defaultOrder(hosts: readonly HostEntry[]): string[] {
  const rank = (h: HostEntry): number => (h.facts.has?.display === false ? 0 : h.facts.here?.here === true ? 2 : 1)
  return [...hosts].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name) || a.environmentId.localeCompare(b.environmentId)).map((h) => h.environmentId)
}

/** Why placement passed a computer over: what is short there in its own numbers, its slots, or its cores. */
function shortWords(h: HostEntry): string {
  const numbers = numbersOf(h.facts)
  const tight = numbers ? pressureWords(numbers) ?? pressureWords({ ...numbers, pressure: pressureOf(numbers) }) : null
  if (tight) return `${h.name} is ${tight}`
  return isOpen(h.facts) ? `${h.name} runs a thread for each of its ${h.facts.load!.cores} cores` : `${h.name} has no free slot`
}

/** Why an open computer earlier in his order was passed: the measure that fills it most. */
const lessRoom = (h: HostEntry, ordered: boolean): string => `${h.name} has less room (${fullOf(h).words}${!ordered && h.facts.here?.here === true ? ', and he is at it' : ''})`

/**
 * Words someone else chose (a thread's title, a computer's name) as they go into a line a model reads: one line,
 * no angle brackets (so nothing in them reads as a tag of the host's), 120 characters at most.
 */
export const plainWords = (text: string): string =>
  text
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)

const list = (names: readonly string[]): string =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`

export function pickHost(need: Need, hosts: readonly HostEntry[], order: readonly string[], caller: string): Placed {
  const all = normalizedNeeds(need.needs ?? [])
  const mac = need.mac || all.includes('mac')
  const what = mac ? 'Mac' : 'computer'
  const platforms = all.filter((n) => PLATFORM_NEEDS[n] && n !== 'mac')
  const needs = all.filter((n) => !PLATFORM_NEEDS[n] && n !== 'work')
  const pool = hosts.filter(
    (h) => h.link === 'up' && !need.held?.has(h.environmentId) && (h.environmentId === caller ? !!need.asker : placeable(h.kind)) && (!mac || isMac(h))
  )
  if (!pool.length) return { host: null, why: `no ${what} of his own is online` }
  const on = pool.filter((h) => platforms.every((n) => meets(h, n)))
  if (!on.length) return { host: null, why: `no ${what} of his own online runs ${list(platforms.map((n) => PLATFORM_NEEDS[n].words))}` }
  // Older computers do not report Work. Never send a Work start there, even when every known host is busy.
  const work = all.includes('work')
  const ready = work ? on.filter(hasWork) : on
  if (!ready.length) return { host: null, why: `no ${what} online reports Work on and LifeOS connected` }
  const fits = ready.filter((h) => needs.every((n) => hasNeed(h.facts, n) !== false))
  if (!fits.length) return { host: null, why: `no ${what} online has ${list(needs)}` }
  // Screen work goes to a computer he is not at; the one he is at takes it only when no other fits (decision 11).
  const screen = needs.includes('screen')
  const here = (h: HostEntry): boolean => h.facts.here?.here === true
  const meeting = screen && fits.some((h) => !here(h)) ? fits.filter((h) => !here(h)) : fits

  const silentOn = (h: HostEntry): string[] => needs.filter((n) => hasNeed(h.facts, n) === undefined)
  const place = places(need.balance && !order.length ? defaultOrder(meeting) : order)
  const ranked = [...meeting].sort(
    (a, b) =>
      Number(silentOn(a).length > 0) - Number(silentOn(b).length > 0) ||
      (place.get(a.environmentId) ?? Infinity) - (place.get(b.environmentId) ?? Infinity) ||
      a.name.localeCompare(b.name) ||
      a.environmentId.localeCompare(b.environmentId)
  )

  // Every open one past a thread a core: the first that was given no start within the minute, so none is filled on a
  // load read before the burst. With none left the start stays with its starter, as when every one is tight.
  const under = ranked.filter((h) => openNow(h.facts) && !coresTaken(h.facts))
  const able = !need.balance ? ranked.filter((h) => isOpen(h.facts)) : under.length ? under : ranked.filter((h) => openNow(h.facts) && !need.recent?.has(h.environmentId))
  // One that says it meets the needs comes before the silent ones, whatever their room.
  const said = able.filter((h) => silentOn(h).length === 0)
  const open = mac ? able[0] : roomiest(said.length ? said : able, order.length > 0)
  if (!open && need.balance) return { host: null, why: `no ${what} of his is open: ${ranked.map(shortWords).join('; ')}` }
  const chosen = open ?? [...ranked].sort((a, b) => (a.facts.threads?.waiting ?? 0) - (b.facts.threads?.waiting ?? 0))[0]
  const why: string[] = []
  if (open) {
    const before = ranked.slice(0, ranked.indexOf(chosen))
    if (before.length) why.push([...before.filter((h) => !able.includes(h)).map(shortWords), ...before.filter((h) => able.includes(h)).map((h) => lessRoom(h, order.length > 0))].join('; '))
    else why.push(place.has(chosen.environmentId) ? `first in ${order.length ? 'his' : 'the'} order of ${what}s` : `the first ${what} that fits`)
  } else {
    const ahead = chosen.facts.threads?.waiting ?? 0
    why.push(`no ${what} had a free slot, so the thread waits in line there${ahead ? ` behind ${ahead}` : ''}`)
  }
  if (work) why.push('Work is on and LifeOS is connected')
  const met = needs.filter((n) => hasNeed(chosen.facts, n) === true)
  if (met.length) why.push(`it has ${list(met)}`)
  const silent = silentOn(chosen)
  if (silent.length) why.push(`it does not say whether it has ${list(silent)}`)
  if (screen) why.push(here(chosen) ? 'he is at it: no other fits' : 'he is not at it')
  return { host: chosen.environmentId, why: `${chosen.name}: ${why.join('; ')}` }
}

/** One computer as `list_hosts` gives it to a thread. */
export interface ListedHost {
  name: string
  environmentId: string
  platform: string
  kind: HostKind | null
  online: boolean
  /** Placement may pick it for a thread nobody sent by id; the asker's own computer only for `any`. */
  placeable: boolean
  /** Its place in his order, 1 first; null when he has not placed it. */
  order: number | null
  /** Whether he is at it; null where there is no one to be at or it did not say. */
  here: boolean | null
  /** Work is null when the computer did not report it. */
  has: Record<string, boolean | null> & { work: boolean | null }
  /** Cores busy of its cores, memory used as a share, what is tight, and why in words ("at 96% memory"). */
  load: { cpu: number | null; cores: number; memory: number; tight: string[]; why?: string } | null
  threads: { running: number; waiting: number; cap: number; free: number } | null
  /** The computer answering: the asker's own host. */
  self?: true
}

export function listHosts(hosts: readonly HostEntry[], order: readonly string[]): ListedHost[] {
  const place = places(order)
  return hosts.map((h) => {
    const { load, threads, here, has } = h.facts
    const flags: ListedHost['has'] = { work: null }
    for (const [k, v] of Object.entries(has ?? {})) if (typeof v === 'boolean') flags[k] = v
    return {
      name: h.name,
      environmentId: h.environmentId,
      platform: h.platform,
      kind: h.kind ?? null,
      online: h.link === 'up',
      placeable: !!h.own || placeable(h.kind),
      order: place.has(h.environmentId) ? place.get(h.environmentId)! + 1 : null,
      here: here ? here.here : null,
      has: flags,
      load: load ? { cpu: load.cpu, cores: load.cores, memory: load.memTotal ? Math.round((load.memUsed / load.memTotal) * 100) / 100 : 0, tight: load.tight, ...(pressureWords(numbersOf(h.facts)!) ? { why: pressureWords(numbersOf(h.facts)!)! } : {}) } : null,
      threads: threads ? { running: threads.running, waiting: threads.waiting, cap: threads.cap, free: threads.free } : null,
      ...(h.own ? { self: true as const } : {})
    }
  })
}
