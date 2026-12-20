import { z } from 'zod'

/**
 * One list of what he asked for (docs/agents/asks-list.md). The host keeps it as events, never as rows that are
 * edited: he said a thing, a thread moved it, a landing shipped, he pressed Still wrong. An event is written once
 * and never changed, so two computers agree by holding the same set: the list on each is `foldAsks` over the
 * union. Nothing here reads a clock or a store: the host, the window and the tests fold the same way.
 *
 * The page calls it Asks. The code calls it the ask list: `ask` alone is already a thread's question card.
 */

export const ASK_STATES = ['heard', 'building', 'review', 'landed', 'shipped', 'dropped'] as const
export type AskState = (typeof ASK_STATES)[number]
/** Not out yet: asked, and in no release. */
export const OPEN_ASK_STATES: readonly AskState[] = ['heard', 'building', 'review', 'landed']
export const isOpenAsk = (state: AskState): boolean => OPEN_ASK_STATES.includes(state)

/** His words as one line, his words whole, a reason, a release's name. */
export const ASK_WORDS_MAX = 140
export const ASK_SAID_MAX = 4_000
export const ASK_WHY_MAX = 200
export const ASK_RELEASE_MAX = 40
/** How many asks one call records or moves, and how many events a book holds. */
export const ASKS_PER_CALL_MAX = 40
export const ASK_EVENTS_MAX = 20_000
/** The states a thread may say: the host says landed and shipped itself, from what it saw. */
export const THREAD_ASK_STATES = ['heard', 'building', 'review', 'dropped'] as const
/** How much of a book threads may write, and how many events one thread may write in an hour: his presses and the host's own always have room. */
export const ASK_THREAD_SHARE = Math.floor(ASK_EVENTS_MAX * 0.8)
export const ASK_THREAD_EVENTS_PER_HOUR = 240
/** An ask with no event for this long before the list's newest event leaves it, on every computer by the same rule. */
export const ASK_KEEP_MS = 365 * 86_400_000

const id = z.string().min(1).max(256)
const at = z.number().int().safe().nonnegative()
const line = (max: number) => z.string().trim().min(1).max(max)

/** The thread that has an ask, by its own host. The title is kept so a line reads when the thread is gone. */
export const AskThreadSchema = z.object({ host: id, sessionId: id, title: z.string().max(200).optional() })
export type AskThread = z.infer<typeof AskThreadSchema>

/** Where an ask belongs: the workspace's key on every computer (src/shared/workspaceKey.ts), and its project. */
export const AskPlaceSchema = z.object({
  key: id,
  name: z.string().max(200),
  project: z.object({ id, name: z.string().max(200) }).optional()
})
export type AskPlace = z.infer<typeof AskPlaceSchema>

/**
 * A picture of an ask: a file a host keeps in a thread's attachment folder, read with `attachment.read` like a
 * look's. `pointed` is what he pointed at when he said it (capture's door); `proof` is the screen after the change.
 */
export const AskPictureSchema = z.object({
  kind: z.enum(['pointed', 'proof']),
  host: id,
  picture: z.string().min(1).max(1024),
  thumb: z.string().min(1).max(1024).optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional()
})
export type AskPicture = z.infer<typeof AskPictureSchema>

/** Who wrote an event: his own window, a thread's tool, or the host from what it saw. */
export const ASK_WRITERS = ['him', 'thread', 'host'] as const
const base = { id, ask: id, at, by: z.enum(ASK_WRITERS) }

export const AskEventSchema = z.discriminatedUnion('kind', [
  /** He said it. The first makes the ask; each later one is a repeat joined to its line. */
  z.object({
    ...base,
    kind: z.literal('said'),
    words: line(ASK_WORDS_MAX),
    /** his exact words, where the recorder gave them */
    said: line(ASK_SAID_MAX).optional(),
    thread: AskThreadSchema.optional(),
    place: AskPlaceSchema.optional(),
    picture: AskPictureSchema.optional()
  }),
  /** Where it stands now, with what the mover knew: the thread that has it, a release, a reason, a score, a proof. */
  z.object({
    ...base,
    kind: z.literal('state'),
    state: z.enum(ASK_STATES),
    thread: AskThreadSchema.optional(),
    release: line(ASK_RELEASE_MAX).optional(),
    why: line(ASK_WHY_MAX).optional(),
    score: z.number().min(0).max(10).optional(),
    picture: AskPictureSchema.optional()
  }),
  /** His press on Still wrong, with what he added. */
  z.object({ ...base, kind: z.literal('wrong'), said: line(ASK_SAID_MAX).optional() }),
  /** What he typed after pressing Still wrong: the words of that press, said once it was already counted. */
  z.object({ ...base, kind: z.literal('note'), said: line(ASK_SAID_MAX) }),
  /** He reworded the line. */
  z.object({ ...base, kind: z.literal('words'), words: line(ASK_WORDS_MAX) }),
  /** He merged this ask into another: its events read as the other's from now on. */
  z.object({ ...base, kind: z.literal('joined'), into: id }),
  /** He deleted it. */
  z.object({ ...base, kind: z.literal('removed') })
])
export type AskEvent = z.infer<typeof AskEventSchema>
export type AskEventKind = AskEvent['kind']

/** The kinds only his own window may write (askList.press): a thread or a tool is refused them. */
export const HIS_ASK_KINDS: readonly AskEventKind[] = ['wrong', 'note', 'words', 'joined', 'removed']

/** One step of an ask's trail, oldest first: each time he said it, and what happened between. */
export type AskStep =
  | { kind: 'said'; at: number; said: string; thread?: AskThread; picture?: AskPicture }
  | { kind: 'shipped'; at: number; release?: string }
  | { kind: 'wrong'; at: number; said?: string }
  | { kind: 'dropped'; at: number; why?: string }

export interface Ask {
  id: string
  /** his words, short */
  words: string
  place?: AskPlace
  thread?: AskThread
  state: AskState
  /** the release it shipped in; on an open ask, the one it came back from */
  release?: string
  why?: string
  /** how many times he has said it, a press on Still wrong counted */
  times: number
  /** when he first said it, and when he last did */
  since: number
  saidAt: number
  /** its newest event */
  updatedAt: number
  score?: number
  /** the newest proof, else what he last pointed at */
  picture?: AskPicture
  /** a thread says to drop it, and why: his to confirm or refuse, never a fact of its own */
  proposal?: { at: number; why?: string; thread?: AskThread }
  steps: AskStep[]
}

const byTime = (a: AskEvent, b: AskEvent): number => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Events of one exchange, read leniently: a bad one is dropped, never the whole lot. */
export function parseAskEvents(value: unknown): AskEvent[] {
  if (!Array.isArray(value)) return []
  const out: AskEvent[] = []
  for (const each of value.slice(0, ASK_EVENTS_MAX * 2)) {
    const read = AskEventSchema.safeParse(each)
    if (read.success) out.push(read.data)
  }
  return out
}

const removedAsks = (events: readonly AskEvent[]): Set<string> => new Set(events.flatMap((event) => (event.kind === 'removed' ? [event.ask] : [])))

/**
 * The ask an event counts toward once merges are followed: a chain ends at the first ask that joined nothing.
 * The oldest merge of an ask stands, and one that would close a loop is no merge. A deleted ask merges nothing
 * and is no ask to merge into: deleted on one computer and merged on another, the deletion stands and the other
 * ask stays its own line, whichever reached a computer first.
 */
export function askRoots(events: readonly AskEvent[]): (ask: string) => string {
  const removed = removedAsks(events)
  const into = new Map<string, string>()
  const root = (ask: string): string => {
    let here = ask
    while (into.has(here)) here = into.get(here)!
    return here
  }
  for (const event of [...events].sort(byTime)) {
    if (event.kind !== 'joined' || into.has(event.ask) || removed.has(event.ask)) continue
    const target = root(event.into)
    if (target !== event.ask && !removed.has(target) && !removed.has(event.into)) into.set(event.ask, event.into)
  }
  return root
}

/** Who may say an ask landed or shipped: the host that saw it, or he himself. Never a thread. */
const trusted = (event: AskEvent): boolean => event.by !== 'thread'

function foldOne(askId: string, events: readonly AskEvent[]): Ask | null {
  let ask: Ask | null = null
  let proof: AskPicture | undefined
  let pointed: AskPicture | undefined
  for (const event of events) {
    // Only the line's own deletion ends it: an ask merged into it carries none (askRoots).
    if (event.kind === 'removed') {
      if (event.ask === askId) return null
      continue
    }
    if (event.kind === 'joined') continue
    if (!ask) {
      // An ask begins when he says it: a move that reached this computer before its ask waits for it.
      if (event.kind !== 'said') continue
      ask = { id: askId, words: event.words, state: 'heard', times: 0, since: event.at, saidAt: event.at, updatedAt: event.at, steps: [] }
    }
    if (event.kind === 'state' && !trusted(event)) {
      // A thread cannot say an ask landed or shipped, and cannot move one that shipped: a crafted event counts for nothing.
      if (event.state === 'landed' || event.state === 'shipped' || ask.state === 'shipped') continue
      // A thread's "dropped" is a proposal he confirms.
      if (event.state === 'dropped') {
        if (ask.state !== 'dropped') ask.proposal = { at: event.at, ...(event.why ? { why: event.why } : {}), ...(event.thread ? { thread: event.thread } : {}) }
        ask.updatedAt = event.at
        continue
      }
    }
    ask.updatedAt = event.at
    if (event.kind === 'said') {
      ask.times += 1
      ask.saidAt = event.at
      ask.place ??= event.place
      delete ask.proposal
      // Said again after it went out or was dropped: it is open again, with whoever heard it this time.
      if (!isOpenAsk(ask.state)) {
        ask.state = 'heard'
        delete ask.why
        if (event.thread) ask.thread = event.thread
      }
      ask.thread ??= event.thread
      if (event.picture) pointed = event.picture
      ask.steps.push({ kind: 'said', at: event.at, said: event.said ?? event.words, ...(event.thread ? { thread: event.thread } : {}), ...(event.picture ? { picture: event.picture } : {}) })
    } else if (event.kind === 'state') {
      ask.state = event.state
      delete ask.proposal
      if (event.thread) ask.thread = event.thread
      if (event.score !== undefined) ask.score = event.score
      if (event.picture) proof = event.picture
      if (event.state === 'shipped') {
        if (event.release) ask.release = event.release
        ask.steps.push({ kind: 'shipped', at: event.at, ...(event.release ? { release: event.release } : {}) })
      }
      if (event.state === 'dropped') {
        ask.why = event.why
        ask.steps.push({ kind: 'dropped', at: event.at, ...(event.why ? { why: event.why } : {}) })
      } else delete ask.why
    } else if (event.kind === 'wrong') {
      ask.times += 1
      ask.saidAt = event.at
      delete ask.proposal
      // What was merged, out or dropped goes back to the thread that built it; with none, it is heard again.
      // An ask still being worked on stays where it is, and only counts once more.
      if (!isOpenAsk(ask.state) || ask.state === 'landed') {
        ask.state = ask.thread ? 'building' : 'heard'
        delete ask.why
      }
      ask.steps.push({ kind: 'wrong', at: event.at, ...(event.said ? { said: event.said } : {}) })
    } else if (event.kind === 'note') {
      // The words of his last press: they count nothing more.
      const pressed = ask.steps.findLast((step) => step.kind === 'wrong')
      if (pressed?.kind === 'wrong') pressed.said = pressed.said ? `${pressed.said}\n${event.said}` : event.said
    } else ask.words = event.words
  }
  if (ask && (proof ?? pointed)) ask.picture = proof ?? pointed
  return ask
}

/** Each line's events, oldest first, under the ask the line is. */
function linesOf(events: readonly AskEvent[]): Map<string, AskEvent[]> {
  const root = askRoots(events)
  const lines = new Map<string, AskEvent[]>()
  for (const event of [...events].sort(byTime)) {
    const key = root(event.ask)
    const line = lines.get(key)
    if (line) line.push(event)
    else lines.set(key, [event])
  }
  return lines
}

/**
 * The one rule for what a set of events keeps, the same on every computer because it reads the set alone and no
 * clock: "now" is the set's newest event.
 *  - Of a deleted ask only the deletion stays, and a deletion always stays: it is what tells a computer that was
 *    away never to bring the ask back. Deletions count toward neither the cap nor the year.
 *  - A line with no event for the keep time before the newest goes whole.
 *  - Past the cap, whole lines go, the closed ones (shipped, dropped) first, each group the longest quiet first.
 * `foldAsks` reads only what this keeps, and a host takes no event this would drop.
 */
export function keptAskEvents(events: readonly AskEvent[], cap = ASK_EVENTS_MAX): AskEvent[] {
  const removed = removedAsks(events)
  const kept = events.filter((event) => !removed.has(event.ask) || event.kind === 'removed')
  const asks = kept.filter((event) => event.kind !== 'removed')
  if (!asks.length) return kept
  let oldest = Infinity
  let newest = 0
  for (const event of kept) if (event.at > newest) newest = event.at
  for (const event of asks) if (event.at < oldest) oldest = event.at
  // The common case, without a sort: under the cap, and nothing old enough to go.
  if (asks.length <= cap && newest - oldest <= ASK_KEEP_MS) return kept
  const horizon = newest - ASK_KEEP_MS
  let lines = [...linesOf(asks)].map(([id, line]) => ({ id, line, newest: line[line.length - 1].at }))
  const live = lines.filter((each) => each.newest >= horizon)
  let size = live.reduce((sum, each) => sum + each.line.length, 0)
  if (live.length === lines.length && size <= cap) return kept
  lines = live
  if (size > cap) {
    const closed = (each: (typeof lines)[number]): boolean => {
      const ask = foldOne(each.id, each.line)
      return !ask || !isOpenAsk(ask.state)
    }
    const order = [...lines].sort((a, b) => Number(closed(b)) - Number(closed(a)) || a.newest - b.newest || (a.id < b.id ? -1 : 1))
    const gone = new Set<string>()
    for (const each of order) {
      // The newest line always stays: what he just wrote is never the one to go.
      if (size <= cap || gone.size === lines.length - 1) break
      gone.add(each.id)
      size -= each.line.length
    }
    lines = lines.filter((each) => !gone.has(each.id))
  }
  const keep = new Set(lines.flatMap((each) => each.line.map((event) => event.id)))
  return kept.filter((event) => event.kind === 'removed' || keep.has(event.id))
}

/** The list the events make: one line an ask, a repeat and a merged ask counted on their line, a deleted one gone. */
export function foldAsks(events: readonly AskEvent[]): Ask[] {
  const asks: Ask[] = []
  for (const [key, line] of linesOf(keptAskEvents(events))) {
    const ask = foldOne(key, line)
    if (ask) asks.push(ask)
  }
  return asks
}

/** Two lines that say the same thing in the same words: case, marks and spacing aside. */
export const askWordsKey = (words: string): string =>
  words
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/** The ask a new line repeats, in its own workspace: the same words, the open one first. */
export function repeatOf(asks: readonly Ask[], words: string, placeKey: string | undefined): Ask | undefined {
  const key = askWordsKey(words)
  if (!key) return undefined
  const same = asks.filter((ask) => askWordsKey(ask.words) === key && ask.place?.key === placeKey)
  return same.find((ask) => isOpenAsk(ask.state)) ?? same[0]
}

/** "Twice", "3 times": how often he has said it, nothing for once. */
export const timesWords = (times: number): string => (times < 2 ? '' : times === 2 ? 'Twice' : `${times} times`)

export interface AskRelease {
  name: string
  /** the workspace it is a release of */
  place?: AskPlace
  /** when its newest ask shipped */
  at: number
  asks: Ask[]
  /** asks that shipped in it and are open again */
  back: number
}

export interface AskTimeline {
  /** not out yet: what he said last first within a state, the states in their order */
  open: Ask[]
  /** newest release first; shipped asks with no named release sit under an unnamed one */
  releases: AskRelease[]
  dropped: Ask[]
}

const releaseKey = (ask: Ask): string => JSON.stringify([ask.place?.key ?? '', ask.release ?? ''])

/** The page's order: not out yet, then each release newest first, then what was dropped. */
export function askTimeline(asks: readonly Ask[]): AskTimeline {
  // What waits on him leads: an ask a thread says to drop.
  const open = asks
    .filter((ask) => isOpenAsk(ask.state))
    .sort((a, b) => Number(!!b.proposal) - Number(!!a.proposal) || OPEN_ASK_STATES.indexOf(a.state) - OPEN_ASK_STATES.indexOf(b.state) || b.saidAt - a.saidAt || b.times - a.times)
  const dropped = asks.filter((ask) => ask.state === 'dropped').sort((a, b) => b.updatedAt - a.updatedAt)
  const releases = new Map<string, AskRelease>()
  const shippedAt = (ask: Ask): number => ask.steps.findLast((step) => step.kind === 'shipped')?.at ?? ask.updatedAt
  for (const ask of asks) {
    if (ask.state !== 'shipped' && !(isOpenAsk(ask.state) && ask.release)) continue
    const key = releaseKey(ask)
    const release = releases.get(key) ?? { name: ask.release ?? '', ...(ask.place ? { place: ask.place } : {}), at: 0, asks: [], back: 0 }
    releases.set(key, release)
    release.at = Math.max(release.at, shippedAt(ask))
    if (ask.state === 'shipped') release.asks.push(ask)
    else release.back += 1
  }
  for (const release of releases.values()) release.asks.sort((a, b) => shippedAt(b) - shippedAt(a) || b.times - a.times)
  return { open, releases: [...releases.values()].sort((a, b) => b.at - a.at), dropped }
}

/** The line a thread reads of an ask (the tool's answer): its id, where it stands, his words. */
export function askLine(ask: Ask): string {
  const stands = ask.state === 'shipped' && ask.release ? `shipped in ${ask.release}` : ask.state === 'dropped' && ask.why ? `dropped: ${ask.why}` : ask.state
  const times = timesWords(ask.times)
  return `${ask.id} [${stands}${ask.proposal ? ', drop proposed' : ''}${times ? `, said ${times.toLowerCase()}` : ''}] ${ask.words}`
}
