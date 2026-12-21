import type { SisterExchange } from '@shared/contract-sister'

/**
 * His question from the press (docs/agents/sister.md "The face"): on the page in the frame he sends it, with her
 * working line under it, before the host has a row for it. When the host's row comes it takes the place over: the
 * same row on the page (`key`), the same start on the clock (`at`), so nothing is drawn twice and nothing jumps. A
 * send that fails stays on the page with his words and says why.
 */
export type Sent = {
  /** The row's key on the page, kept by the host's row that takes over. */
  key: string
  question: string
  /** The press, on this window's clock. */
  at: number
  /** The newest exchange the page held at the press; 0 for none. */
  after: number
  /** The host took the question (`sister.open` answered): the next exchange is his, whatever its words. */
  accepted: boolean
  /** Why it did not go, in his words; null while it is on its way. */
  failed: string | null
  /** He stopped it before the host had her at work: the page says so at once, and the host is told the moment it has her. */
  stopped: boolean
}

/** A row the host's exchange took over from his press: the key it keeps and the start its clock keeps. */
export type Adopted = { key: string; at: number; stopped?: boolean }

/** The id his question wears until the host gives it one: past every id of hers, so it is the page's last. */
export const SENT_ID = Number.MAX_SAFE_INTEGER

let made = 0
/** `key`: the row a question sent again keeps, so it stays the row it was and only its end line changes. */
export function newSent(question: string, after: number, at: number, key = `sent-${++made}`): Sent {
  return { key, question, at, after, accepted: false, failed: null, stopped: false }
}

/**
 * The host's row for his question, or null while none has come: the first exchange newer than the page held at the
 * press that carries his words; and once the host took the question, with no such row, the first newer one (she
 * answers one at a time, so it is his even if the host stored the words another way).
 */
export function hostRowOf(exchanges: readonly SisterExchange[], sent: Sent): SisterExchange | null {
  const words = sent.question.trim()
  const newer = exchanges.filter((e) => e.id > sent.after)
  return newer.find((e) => e.question.trim() === words) ?? (sent.accepted ? (newer[0] ?? null) : null)
}

/** His question as the page draws it before the host's row: at work, stopped by him, or failed with the reason. */
export function sentExchange(sent: Sent): SisterExchange {
  return {
    id: SENT_ID, question: sent.question, askedAt: sent.at, answer: '', state: sent.stopped ? 'stopped' : sent.failed === null ? 'reading' : 'failed', firstWordAt: null, endedAt: null,
    model: null, sources: [], unknown: null, reading: null, steps: [], error: sent.stopped ? null : sent.failed
  }
}

const live = (e: SisterExchange): boolean => e.state === 'queued' || e.state === 'reading' || e.state === 'answering'

/** A row he stopped before the host had her: it reads stopped from his press until the host's own row says how it ended. */
function stoppedByHim(e: SisterExchange): SisterExchange {
  if (!live(e)) return e
  // No end of its own: the row draws what his question drew from the press, with no "Worked for" line grown at the takeover.
  return { ...e, state: 'stopped', reading: null, steps: e.steps?.map((s) => (s.endedAt === null ? { ...s, endedAt: s.since, cut: true as const } : s)) }
}

/** A host clock this far from the press is another clock, not the send's delay: its own time stands. */
const SAME_CLOCK_MS = 60_000

/** What the page holds of his presses: the question on its way (or failed), and the rows his earlier presses started. */
export type SentPage = { sent: Sent | null; adopted: ReadonlyMap<number, Adopted> }
const NONE: SentPage = { sent: null, adopted: new Map() }

/** The row his press started, for an exchange of the host's: the one that just took his question over, or an earlier one. */
function startOf(e: SisterExchange, page: SentPage, taken: SisterExchange | null): Adopted | undefined {
  return page.sent && taken?.id === e.id ? page.sent : page.adopted.get(e.id)
}

/**
 * The page's exchanges: the host's, each row his press started keeping the press as its start (so her working clock
 * runs on from what it showed), and his question after them while the host has no row for it.
 */
export function pageExchanges(exchanges: readonly SisterExchange[], page: SentPage): SisterExchange[] {
  const taken = page.sent ? hostRowOf(exchanges, page.sent) : null
  const out = exchanges.map((e) => {
    const from = startOf(e, page, taken)
    const row = from && from.at < e.askedAt && e.askedAt - from.at < SAME_CLOCK_MS ? fromPress(e, from.at) : e
    return from?.stopped ? stoppedByHim(row) : row
  })
  if (page.sent && !taken) out.push(sentExchange(page.sent))
  return out
}

/** One object per host exchange and start, so a pass that changed nothing of a row hands its parts the same row. */
const started = new WeakMap<SisterExchange, SisterExchange>()
function fromPress(e: SisterExchange, at: number): SisterExchange {
  const kept = started.get(e)
  if (kept?.askedAt === at) return kept
  const next = { ...e, askedAt: at }
  started.set(e, next)
  return next
}

/** The key a row keeps on the page: his press's for the row that took it over, else the exchange's own. */
export function rowKeys(exchanges: readonly SisterExchange[], page: SentPage): (e: SisterExchange) => string {
  const taken = page.sent ? hostRowOf(exchanges, page.sent) : null
  return (e) => (e.id === SENT_ID && page.sent ? page.sent.key : (startOf(e, page, taken)?.key ?? String(e.id)))
}

/**
 * His presses per master, for as long as the window lives, outside any one drawing of her face: the answer to a send
 * lands here whether her face is on screen or not, so a question that failed keeps his words until he sees it.
 */
const pages = new Map<string, SentPage>()
const listeners = new Set<() => void>()
const put = (masterId: string, page: SentPage): void => {
  pages.set(masterId, page)
  for (const l of [...listeners]) l()
}

export const sentPageOf = (masterId: string): SentPage => pages.get(masterId) ?? NONE
export function watchSent(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** His question, sent: it replaces the one before it. */
export function putSent(masterId: string, sent: Sent): void {
  put(masterId, { ...sentPageOf(masterId), sent })
}

/** What came of one send: it changes that question alone, never a later one. `null` takes it off the page. */
export function settleSent(masterId: string, key: string, next: (now: Sent) => Sent | null): void {
  const page = sentPageOf(masterId)
  if (page.sent?.key === key) put(masterId, { ...page, sent: next(page.sent) })
}

/** The host's row took his question over: the row keeps his press's key and start from here on. */
export function adoptSent(masterId: string, key: string, hostId: number): void {
  const page = sentPageOf(masterId)
  if (page.sent?.key !== key) return
  put(masterId, { sent: null, adopted: new Map(page.adopted).set(hostId, { key: page.sent.key, at: page.sent.at, ...(page.sent.stopped ? { stopped: true } : {}) }) })
}

/**
 * His Stop on a question the host does not have at work yet: the row reads stopped from this press. Answers whether
 * the host has taken the question, so the caller tells it now, or `ask` tells it the moment it does (`stopWanted`).
 */
export function stopSent(masterId: string): 'not-sent' | 'on-its-way' | 'taken' {
  const { sent } = sentPageOf(masterId)
  if (!sent || sent.failed !== null) return 'not-sent'
  if (!sent.stopped) put(masterId, { ...sentPageOf(masterId), sent: { ...sent, stopped: true } })
  return sent.accepted ? 'taken' : 'on-its-way'
}

/** Whether he stopped the question of this press, on its way or since the host's row took it over. */
export function stopWanted(masterId: string, key: string): boolean {
  const page = sentPageOf(masterId)
  return (page.sent?.key === key && page.sent.stopped) || [...page.adopted.values()].some((a) => a.key === key && a.stopped)
}

/** The host could not be told to stop: the row says what the host says again. */
export function unstopSent(masterId: string, key: string): void {
  const page = sentPageOf(masterId)
  if (page.sent?.key === key && page.sent.stopped) return put(masterId, { ...page, sent: { ...page.sent, stopped: false } })
  const adopted = new Map(page.adopted)
  let changed = false
  for (const [id, a] of adopted) {
    if (a.key !== key || !a.stopped) continue
    adopted.set(id, { key: a.key, at: a.at })
    changed = true
  }
  if (changed) put(masterId, { ...page, adopted })
}

/** His question that did not go, dropped by him: the rows his earlier presses started keep their place. */
export function dropSent(masterId: string): void {
  const page = sentPageOf(masterId)
  if (page.sent) put(masterId, { ...page, sent: null })
}

/** Her page starts over: nothing of his presses is left on it. */
export function clearSent(masterId: string): void {
  if (pages.has(masterId)) put(masterId, NONE)
}
