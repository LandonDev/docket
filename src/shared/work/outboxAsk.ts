import type { ActKind } from './acts'
import { CHIP_NOUN } from './canvas'

/**
 * When a Work thread may ask for his press (docs/agents/work-outbox.md "A thread asks for his press"): the words of
 * one of his own recent messages in that thread must tell it to, in so many words, about exactly the items it lists.
 * Pure, and held to a table of cases (outboxAsk.test.ts). A refusal is in words an agent can act on. These rules only
 * keep a thread from raising cards he did not ask for: nothing goes without his press on the card.
 */

export type AskAction = 'send' | 'discard' | 'later'

/** One of his messages as the host read it: its seq, the server's time, and its text as sent. */
export interface OwnerMessage {
  seq: number
  at: number
  text: string
}

/** A waiting item the asking thread may name, as it stood at his message. */
export interface AskItem {
  /** the opaque ref the tool lists */
  ref: string
  /** this host's number, when it has one */
  n: number | null
  kind: ActKind
  /** what names it exactly: people, addresses, a channel, a file's name, a title */
  names: readonly string[]
  /** made in the asking thread's own tree */
  own: boolean
  /** when it was held: an item held after his message is not one he meant */
  heldAt: number
  /** a held chip's ref Ask puts in a message for it (`Work outbox <id>`) */
  chipId?: string
  /** a calendar act's own answer (`accept`, `decline`, `tentative`, `create`): "accept" never names a decline */
  op?: string
  /** what a request may ask for it, where not every action (out of date: discard alone; from its own page: none) */
  may?: readonly AskAction[]
}

export interface AskedItem {
  ref: string
  do: AskAction
  at?: number
}

export interface AskInput {
  /** his words as the thread quotes them */
  quote: string
  /** his newest messages in this thread, newest first (at most three, each within a day) */
  messages: readonly OwnerMessage[]
  /** every waiting item in the thread's reach */
  items: readonly AskItem[]
  asked: readonly AskedItem[]
  /** his recorded IANA zone, for a time he names */
  zone: string
  /** how many of the asking tree's items, waiting at that time, were decided since: an "all" then covers no exact set */
  decidedSince?(at: number): number
}

export type AskVerdict = { ok: true; source: OwnerMessage; clause: string } | { ok: false; refusal: string }

export const NOT_HIS =
  "Refused: none of the owner's recent messages in this thread tells you to do this. Do not ask again until he writes it; tell him the items wait in his Outbox."
export const NOT_A_COMMAND =
  'Refused: his words there do not tell you to do it (a question, a "don\'t", a quote or an "if"). Ask him in words; the items wait in his Outbox. Words that work start with the verb: "send items 24–40".'
export const TOO_SHORT = 'Refused: quote the whole clause of his that tells you, not a word or two.'
export const NO_TIME = 'Refused: for a later send his words must name a day and a time, and your time must be that one. Words that work: "send #24 tomorrow at 9 am".'
export const VERB_MISSING = (action: AskAction): string =>
  `Refused: his words do not say to ${action === 'discard' ? 'discard' : action === 'later' ? 'send it later' : 'send'} it. Ask only for what he said; if he meant it, ask him to say so, as "${action === 'discard' ? 'discard' : 'send'} #24".`
export const NOT_NAMED = (n: string, names = `"#${n}"`): string => `Refused: his words do not name item ${n}. Ask only for what he named; if he meant these, ask him to name them, as ${names}.`
export const COUNT_OFF = (said: number, listed: number, names = NAME_THEM): string => `Refused: his words say ${NUMBER_WORDS[said] ?? said}, and you listed ${listed}. Ask him to name them as ${names}.`
export const NOT_ALL = (left: number): string => `Refused: his words say all of them, and you left out ${left}. List every one, or ask him which.`
export const RANGE_LEFT = (range: string, left: string): string => `Refused: his words name items ${range}, and you left out ${left}. List every item in that range that still waits, or ask him which.`
export const UNCLEAR_COUNT = (names = NAME_THEM): string => `Refused: his words give two different counts. Ask him to name them as ${names}.`
export const NOTHING_ASKED = 'Refused: list at least one item.'
export const SAYS_LATER = 'Refused: his words give a time. Ask for a later send at exactly that time, or ask him.'
export const DECIDED_SINCE = 'Refused: some of the items his words cover were decided since he wrote them. Ask him again in words, naming them as "items 24–40" or "#24, #25".'
export const HELD_AFTER = (n: string): string => `Refused: item ${n} was held after he wrote those words, so they cannot mean it. Ask him about it in new words, as "send #${n}".`

/** How he can name items so a thread may ask: the words a refusal tells the thread to give him. */
const NAME_THEM = '"items 24–40" or one by one as "#24, #25"'

/** The words that name these numbers: "items 24–40" or one by one as "#24, #25" for a run, else the list of them. */
export function namingWords(ns: readonly (number | null)[]): string {
  const s = [...new Set(ns.filter((n): n is number => n !== null))].sort((a, b) => a - b)
  if (s.length === 0) return NAME_THEM
  if (s.length === 1) return `"#${s[0]}"`
  if (s.at(-1)! - s[0]! === s.length - 1) return `"items ${s[0]}–${s.at(-1)}" or one by one as "#${s[0]}, #${s[1]}"`
  const listed = s.slice(0, 8).map((n) => `#${n}`)
  return `"${listed.length < s.length ? `${listed.join(', ')}, …` : `${listed.slice(0, -1).join(', ')} and ${listed.at(-1)}`}"`
}

const NUMBER_WORDS: Record<number, string> = { 1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'nine', 10: 'ten', 11: 'eleven', 12: 'twelve' }
const COUNT_OF: Record<string, number> = Object.fromEntries(Object.entries(NUMBER_WORDS).map(([n, w]) => [w, Number(n)]))

const plain = (text: string): string =>
  text
    .normalize('NFKC')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

const CHIP_HEAD = new RegExp(`^About this (${[...new Set(Object.values(CHIP_NOUN))].map((n) => n.replace(/ /g, '\\s')).join('|')}): `)

/**
 * His own words in a message, with every chip Ask put in it taken out (its head line and the `> ` lines under it are
 * a thing's words, not his), and the held items its held chips point at.
 */
export function ownWords(text: string): { words: string; held: string[] } {
  const kept: string[] = []
  const held: string[] = []
  let inChip = false
  // An open fenced code block's own fence (``` or ~~~, and its length): only a matching fence, at least as long and
  // with nothing after it, closes it. Everything inside is pasted text, never his command.
  let fence: string | null = null
  for (const line of text.split('\n')) {
    // A fence may open inside a list item or a quote ("- ```", "1. ~~~", "> ```").
    const mark = /^\s*(?:(?:[-*+]|\d+[.)]|>)\s+)*(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence === null && mark) {
      fence = mark[1]!
      continue
    }
    if (fence !== null) {
      if (mark && mark[1]![0] === fence[0] && mark[1]!.length >= fence.length && mark[2]!.trim() === '') fence = null
      continue
    }
    if (CHIP_HEAD.test(line)) {
      inChip = true
      const ref = /\(Work outbox (\S+)\)$/.exec(line)
      if (line.startsWith('About this held act: ') && ref) held.push(ref[1]!)
      continue
    }
    // The chips sit together, a blank line from his words (chips.ts `withContextChips`): every line before that
    // blank line is a chip's, its quoted lines and any line its label ran onto.
    if (inChip && line.trim() !== '') continue
    inChip = false
    // A quoted block is someone else's words he pasted, never his command.
    if (/^\s*>/.test(line)) continue
    kept.push(line)
  }
  return { words: kept.join('\n'), held }
}

/** The sentences of his words: a quote must lie inside one. */
const sentences = (words: string): string[] =>
  words
    // "No. 24" names an item; its stop ends no sentence.
    .split(/(?<=[.!?;])(?<!\b[Nn]o\.)\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean)

const has = (text: string, word: string): boolean => new RegExp(`(^|[^a-z0-9#])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(text)

const QUESTION_START = /^(should|shall|do|does|did|is|are|was|were|have|has|what|which|who|why|how|when|where|whether)\b/
const POLITE = /^(please\s+)?(can|could|would|will)\s+you\b/
const NEGATION = /\b(don't|dont|do not|never|no need|not|shouldn't|won't|hold off|wait on)\b/
const CONDITION = /\b(if|unless|once|after|when|until|in case)\b/

/** The verbs that tell each action, and the kinds each send verb can mean. */
const DISCARD_VERBS = ['discard', 'drop', 'delete', 'scrap', 'cancel', 'trash', 'throw away', 'get rid of']
const SEND_VERBS: Record<string, readonly ActKind[] | 'any'> = {
  send: 'any',
  approve: 'any',
  release: 'any',
  'go ahead': 'any',
  post: ['teams.post', 'chat.reply', 'frameio.post'],
  reply: ['mail.send', 'office.mail.send', 'chat.reply', 'teams.post'],
  forward: ['mail.send', 'office.mail.send'],
  accept: ['calendar.op', 'office.calendar.op'],
  decline: ['calendar.op', 'office.calendar.op'],
  invite: ['calendar.op', 'office.calendar.op'],
  share: ['share.guestLink', 'share.google'],
  publish: ['form.publish', 'msform.publish', 'msform.make'],
  submit: ['form.publish', 'portal.submit'],
  make: ['msform.make', 'share.guestLink'],
  move: ['msform.move']
}
const ALL_WORDS = ['all', 'every', 'everything', 'both', 'them', 'those', 'these', 'the rest']

/** A calendar verb names only the answer its act gives. */
const CALENDAR_OP: Record<string, readonly string[]> = { accept: ['accept'], decline: ['decline'], invite: ['create'] }

function tellsAction(clause: string, action: AskAction, kind: ActKind, op?: string): boolean {
  if (action === 'discard') return DISCARD_VERBS.some((v) => has(clause, v))
  return Object.entries(SEND_VERBS).some(([verb, kinds]) => has(clause, verb) && (kinds === 'any' || kinds.includes(kind)) && (!CALENDAR_OP[verb] || !op || CALENDAR_OP[verb]!.includes(op)))
}

/** The counts his clause gives ("the three replies", "all 10"); more than one distinct count is unclear. */
function countsIn(clause: string): number[] {
  const found = new Set<number>()
  for (const m of clause.matchAll(/(?<![#\d:])\b(\d{1,2})\b(?!\s*(?::|am\b|pm\b|a\.m\.|p\.m\.|o'clock))/g)) found.add(Number(m[1]))
  for (const [word, n] of Object.entries(COUNT_OF)) if (has(clause, word) && !new RegExp(`\\b${word}\\s*(am|pm|o'clock)\\b`).test(clause) && !(n === 1 && /\bone (by one|at a time)\b/.test(clause))) found.add(n)
  return [...found]
}

/**
 * The numbers his clause gives as items' names, never as counts: each after "item", "items", "#", "no.", "number" or
 * "numbers", the lead carrying across a list and a range ("items 24–40", "#24–#40", "items 24, 25 and 27 to 30"), and
 * either side of "through" or "thru" with no lead ("24 through 40"). `rest` is the clause with them taken out.
 */
const NUM = String.raw`#?\d{1,6}`
const SPAN = String.raw`(#?\d{1,6})\s*(?:[-‐‑–—]|\bto\b|\bthrough\b|\bthru\b)\s*(#?\d{1,6})`
const ELEM = String.raw`(?:${SPAN.replace(/\((?!\?)/g, '(?:')}|${NUM})(?![\d:])`
const JOIN = String.raw`\s*(?:,\s*(?:and\s+|&\s*)?|\band\b|&)\s*`
const NAMED_NUMBERS = new RegExp(String.raw`(?:\b(?:items?|numbers?|no\.)\s*|(?<![\w#])(?=#\d))${ELEM}(?:${JOIN}${ELEM})*|(?<![\w#])\d{1,6}\s*(?:through|thru)\s*#?\d{1,6}\b`, 'g')

export function numbersNamed(clause: string): { numbers: Set<number>; ranges: [number, number][]; rest: string } {
  const numbers = new Set<number>()
  const ranges: [number, number][] = []
  const rest = clause.replace(NAMED_NUMBERS, (run) => {
    for (const elem of run.matchAll(new RegExp(`${SPAN}|${NUM}`, 'g'))) {
      if (elem[1] !== undefined && elem[2] !== undefined) {
        const [lo, hi] = [Number(elem[1].replace('#', '')), Number(elem[2].replace('#', ''))].sort((a, b) => a - b) as [number, number]
        ranges.push([lo, hi])
      } else numbers.add(Number(elem[0].replace('#', '')))
    }
    return ' '
  })
  return { numbers, ranges, rest }
}

/** Words that put a send at a time: a day, a part of a day, a clock. */
function timeWords(clause: string): boolean {
  return ['today', 'tonight', 'tomorrow', 'morning', 'afternoon', 'evening', 'night', 'weekend', 'noon', 'midnight', 'later', 'next week', 'next month', 'eod', 'end of day', 'end of the day', 'before', 'by then', ...WEEKDAYS, ...MONTHS].some((w) => has(clause, w)) || /\b\d{1,2}\/\d{1,2}\b/.test(clause) || /\bmay \d{1,2}\b/.test(clause) || /\b\d{1,2}(:\d{2})?\s*(am|pm|a\.m\.|p\.m\.|o'clock)/.test(clause) || /\b\d{1,2}:\d{2}\b/.test(clause) || /\bin (an?|\d+|a few|a couple of) (minute|minutes|hour|hours|mins|hrs)\b/.test(clause) || has(clause, 'in a bit') || has(clause, 'soon')
}

const FILLERS = /^(?:(?:please|ok|okay|yes|yeah|sure|now|then|and|so|just|alright|right|great|thanks|go ahead and|you can|feel free to|can you|could you|would you|will you)[\s,]+)*/

/** The command verb his sentence starts with, after the words people put before one; null when it starts with none. */
function commandStart(clause: string): string | null {
  const rest = clause.replace(FILLERS, '')
  return [...Object.keys(SEND_VERBS), ...DISCARD_VERBS].sort((a, b) => b.length - a.length).find((verb) => rest.startsWith(`${verb} `) || rest === verb || rest.startsWith(`${verb},`)) ?? null
}

const MONTHS = ['january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec']
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

/** The wall-clock parts of a moment in a zone. */
function partsIn(at: number, zone: string): { y: number; m: number; d: number; wd: number } {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'long' })
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]))
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), wd: WEEKDAYS.indexOf(String(p.weekday).toLowerCase()) }
}

/** The moment a wall-clock time in a zone names (the zone's offset found by asking it). */
function instantIn(y: number, m: number, d: number, h: number, min: number, zone: string): number {
  const guess = Date.UTC(y, m - 1, d, h, min)
  const f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
  const read = (at: number): number => {
    const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]))
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute))
  }
  const first = guess - (read(guess) - guess)
  return first - (read(first) - guess)
}

/**
 * The time a later clause names, from his message's own time in his zone: a day (today, tonight, tomorrow, a
 * weekday) and a clock time with its half of the day ("8 am", "8:30pm", "noon"); null when either is missing or
 * the time could be morning or evening.
 */
export function laterTimeIn(clause: string, from: number, zone: string): number | null {
  const today = partsIn(from, zone)
  let addDays: number | null = null
  // Two days named are no one day.
  const days = ['tomorrow', 'today', 'tonight', ...WEEKDAYS].filter((d) => has(clause, d))
  if (days.length > 1 && !(days.length === 2 && days.includes('today') && days.includes('tonight'))) return null
  if (has(clause, 'tomorrow')) addDays = 1
  else if (has(clause, 'today') || has(clause, 'tonight') || has(clause, 'this afternoon') || has(clause, 'this evening') || has(clause, 'this morning')) addDays = 0
  else {
    const wd = WEEKDAYS.findIndex((w) => has(clause, w))
    if (wd >= 0) addDays = ((wd - today.wd + 7) % 7) || 7
  }
  if (addDays === null) return null
  let h: number
  let min = 0
  const all = [...clause.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/g)]
  // A deadline ("before 9 am", "by tomorrow") names no time to send at.
  if (/\b(before|by|until|no later than)\b/.test(clause)) return null
  // Two clock times (a 24-hour one too), noon beside another, or midnight, are no one time.
  const plain24 = [...clause.matchAll(/\b\d{1,2}:\d{2}\b(?!\s*(am|pm|a\.m\.|p\.m\.))/g)].length
  if (has(clause, 'midnight') || plain24 > 0 || all.length + (has(clause, 'noon') ? 1 : 0) !== 1) return null
  if (has(clause, 'noon')) h = 12
  else {
    const t = all[0]!
    h = Number(t[1]) % 12 + (t[3]!.startsWith('p') ? 12 : 0)
    min = Number(t[2] ?? 0)
    if (Number(t[1]) > 12 || min > 59) return null
  }
  const base = new Date(Date.UTC(today.y, today.m - 1, today.d + addDays))
  const at = instantIn(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), h, min, zone)
  // A wall time the zone skips, or has twice, at a clock change is no one moment.
  const wall = (x: number): string => new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).format(x)
  const read = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', hour: 'numeric', minute: 'numeric' }).formatToParts(at)
  const hh = Number(read.find((p) => p.type === 'hour')?.value) % 24
  const mm = Number(read.find((p) => p.type === 'minute')?.value)
  if (hh !== h || mm !== min) return null
  // A wall time a clock change repeats (by an hour or a half) is no one moment.
  if ([1_800_000, 3_600_000].some((d) => wall(at - d) === wall(at) || wall(at + d) === wall(at))) return null
  return at
}

/** Whether his words ask for this, as rules 9 to 11 of the plan's contract read them. */
export function judgeAsk(input: AskInput): AskVerdict {
  if (!input.asked.length) return { ok: false, refusal: NOTHING_ASKED }
  const want = plain(input.quote)
  // His message that holds the quote, in his own words (chips out), inside one sentence.
  let source: OwnerMessage | null = null
  let clause = ''
  let heldChips: string[] = []
  for (const msg of input.messages) {
    const own = ownWords(msg.text)
    const hit = sentences(own.words).find((s) => want.length > 0 && plain(s).includes(want))
    if (hit) {
      source = msg
      clause = plain(hit)
      heldChips = own.held
      // A quote inside quotation marks in his message is someone else's words he passed on.
      const at = plain(own.words).indexOf(want)
      const before = plain(own.words).slice(0, at)
      if ((before.match(/"/g)?.length ?? 0) % 2 === 1) return { ok: false, refusal: NOT_A_COMMAND }
      break
    }
  }
  if (!source) return { ok: false, refusal: NOT_HIS }
  // A quote that takes in a quotation mark reaches into words he passed on.
  if (want.includes('"')) return { ok: false, refusal: NOT_A_COMMAND }
  const byRef = new Map(input.items.map((i) => [i.ref, i]))
  const tag = (i: AskItem): string => (i.n !== null ? String(i.n) : i.ref)
  // A number he gives as a name ("#24", "items 24–40") names that item; a range names every item in it that waits.
  const { numbers, ranges, rest } = numbersNamed(clause)
  const inRange = (n: number | null): boolean => n !== null && (numbers.has(n) || ranges.some(([lo, hi]) => n >= lo && n <= hi))
  const namesN = (i: AskItem): boolean => inRange(i.n) || has(clause, plain(i.ref)) || (!!i.chipId && heldChips.includes(i.chipId))
  const naming = namingWords(input.asked.map((a) => byRef.get(a.ref)?.n ?? null))
  // A short clause tells only when it names its item exactly ("send #12").
  if (want.length < 12 && !input.asked.some((a) => byRef.get(a.ref) && namesN(byRef.get(a.ref)!))) return { ok: false, refusal: TOO_SHORT }
  if (clause.endsWith('?') && !POLITE.test(clause)) return { ok: false, refusal: NOT_A_COMMAND }
  // A command begins his sentence: "send …", "please discard …", "can you post …". A sentence that mentions a send
  // somewhere in it ("Dana plans to send them") tells nobody to do anything.
  const lead = commandStart(clause)
  if (!lead) return { ok: false, refusal: NOT_A_COMMAND }
  // The command he leads with is the act: "discard the draft titled Send #12" asks for a discard, never a send.
  const leadClause = lead
  if (QUESTION_START.test(clause) || NEGATION.test(clause) || CONDITION.test(clause)) return { ok: false, refusal: NOT_A_COMMAND }
  const heldBy = source.at
  const all = ALL_WORDS.some((w) => has(clause, w))
  // A number inside a name ("Coach 2", "Room 5") is no count.
  const unnamed = input.items.flatMap((i) => i.names.map(plain)).filter((n) => n.length >= 3).sort((a, b) => b.length - a.length).reduce((text, name) => text.split(name).join(' '), rest)
  // A date written with digits ("12/3") is no count either.
  const counts = countsIn(unnamed.replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, ' '))
  if (counts.length > 1) return { ok: false, refusal: UNCLEAR_COUNT(naming) }
  const byAction = new Map<AskAction, AskedItem[]>()
  for (const a of input.asked) byAction.set(a.do, [...(byAction.get(a.do) ?? []), a])
  for (const a of input.asked) {
    const item = byRef.get(a.ref)
    if (!item) return { ok: false, refusal: NOT_NAMED(a.ref) }
    if (!tellsAction(leadClause, a.do, item.kind, item.op)) return { ok: false, refusal: VERB_MISSING(a.do) }
    const timed = laterTimeIn(clause, source.at, input.zone)
    if (a.do === 'later' && (timed === null || a.at !== timed)) return { ok: false, refusal: NO_TIME }
    // Any time in his words, even one that reads as no single moment, makes it a later send: never a send now.
    if (a.do === 'send' && (timed !== null || timeWords(clause))) return { ok: false, refusal: SAYS_LATER }
    if (item.heldAt > heldBy) return { ok: false, refusal: HELD_AFTER(tag(item)) }
    // Named exactly, or one of the asking tree's own items an "all" word covers.
    const unique = item.names.some((name) => {
      const p = plain(name)
      return p.length >= 3 && has(clause, p) && input.items.filter((o) => o.names.some((n) => plain(n) === p)).length === 1
    })
    const named = namesN(item) || (item.own && unique)
    const covered = all && item.own && item.heldAt <= heldBy
    if (!named && !covered) return { ok: false, refusal: NOT_NAMED(tag(item), naming) }
  }
  // "All" means the whole of the asking tree's waiting set for that action, as it stood at his message: never a part.
  if (all && (input.decidedSince?.(heldBy) ?? 0) > 0) return { ok: false, refusal: DECIDED_SINCE }
  if (all)
    for (const [action, list] of byAction) {
      const set = input.items.filter((i) => i.own && i.heldAt <= heldBy && (i.may ?? [action]).includes(action) && tellsAction(clause, action, i.kind, i.op))
      const left = set.filter((i) => !list.some((a) => a.ref === i.ref)).length
      if (left) return { ok: false, refusal: NOT_ALL(left) }
    }
  // A range is exactly the items in it that still wait, as "all" is the whole set: never a part, never one outside it.
  for (const [lo, hi] of ranges)
    for (const [action, list] of byAction) {
      const left = input.items.filter((i) => i.n !== null && i.n >= lo && i.n <= hi && i.heldAt <= heldBy && (i.may ?? [action]).includes(action) && tellsAction(clause, action, i.kind, i.op) && !list.some((a) => a.ref === i.ref))
      if (left.length) return { ok: false, refusal: RANGE_LEFT(`${lo}–${hi}`, left.map((i) => `#${i.n}`).join(', ')) }
    }
  if (counts.length === 1 && counts[0] !== input.asked.length) return { ok: false, refusal: COUNT_OFF(counts[0]!, input.asked.length, naming) }
  if (has(clause, 'both') && input.asked.length !== 2) return { ok: false, refusal: COUNT_OFF(2, input.asked.length, naming) }
  return { ok: true, source, clause }
}
