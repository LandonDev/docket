import type { SisterExchange } from '@shared/contract-sister'
import { dayShort } from '../../../lib/duration'

/**
 * The living page's shape (docs/agents/sister.md "The living page"): her answers by day, oldest first. Today's
 * newest three are open when the page is drawn; today's older ones fold to his question and her answer in one line; an earlier day sits
 * behind one line ("Yesterday", "6 answers") until he opens it. His own opens and folds are kept per window, per
 * master, for as long as the window lives.
 */
export const OPEN_NEWEST = 3

export type Day = { key: string; label: string; today: boolean; exchanges: SisterExchange[] }

const dayKey = (ts: number): string => {
  const d = new Date(ts)
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
}

export function dayLabel(ts: number, now: number): string {
  if (dayKey(ts) === dayKey(now)) return 'Today'
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  if (dayKey(ts) === dayKey(yesterday.getTime())) return 'Yesterday'
  return dayShort(ts, now)
}

export function daysOf(exchanges: readonly SisterExchange[], now: number): Day[] {
  const days: Day[] = []
  for (const e of exchanges) {
    const key = dayKey(e.askedAt)
    const last = days.at(-1)
    if (last?.key === key) last.exchanges.push(e)
    else days.push({ key, label: dayLabel(e.askedAt, now), today: key === dayKey(now), exchanges: [e] })
  }
  return days
}

/** His own choices in this window: answers he opened or folded, and earlier days he opened. */
export type Folds = { opened: ReadonlySet<number>; folded: ReadonlySet<number>; days: ReadonlySet<string> }
export const NO_FOLDS: Folds = { opened: new Set(), folded: new Set(), days: new Set() }

/**
 * The answers the rule opens: today's newest three. The page reads it once, when it is drawn, and every answer that
 * comes after stands open too (`since`): an answer he was reading when he asked again never folds by itself.
 */
export type OpenRule = { open: ReadonlySet<number>; since: number }
export function openRule(exchanges: readonly SisterExchange[], now: number): OpenRule {
  const today = daysOf(exchanges, now).filter((d) => d.today)
  return { open: new Set(today.flatMap((d) => d.exchanges.slice(-OPEN_NEWEST).map((e) => e.id))), since: exchanges.at(-1)?.id ?? 0 }
}

/** Whether an answer stands open: his choice first, then the rule as the page read it. One still being written is always open. */
export function isOpen(e: SisterExchange, rule: OpenRule, folds: Folds): boolean {
  if (live(e)) return true
  if (folds.opened.has(e.id)) return true
  if (folds.folded.has(e.id)) return false
  return rule.open.has(e.id) || e.id > rule.since
}

/** Whether she is still on this one: waiting her turn, reading or writing. */
export const live = (e: Pick<SisterExchange, 'state'>): boolean => e.state === 'queued' || e.state === 'reading' || e.state === 'answering'

/** Whether a day's answers are drawn: today always, an earlier day once he opened it, and any day she is answering in. */
export const dayShown = (day: Day, folds: Folds): boolean => day.today || folds.days.has(day.key) || day.exchanges.some(live)

/**
 * The clock the page's days are read against: the window's, or the newest question's time when that is later, so a
 * window left open past midnight files his new question under Today and never behind the row of a day gone by.
 */
export const pageNow = (exchanges: readonly SisterExchange[], clock: number): number => Math.max(clock, exchanges.at(-1)?.askedAt ?? 0)

const kept = new Map<string, Folds>()
export const foldsOf = (masterId: string): Folds => kept.get(masterId) ?? NO_FOLDS
export function keepFolds(masterId: string, folds: Folds): void {
  kept.set(masterId, folds)
}

/** What he left in her field, by master, for this window: the words he had not sent and the question that waits behind
 *  her answer. Her page is mounted only while it is in front, and a file that opens beside the master takes it away. */
export type FieldKept = { text: string; next: string | null }
const fields = new Map<string, FieldKept>()
export const fieldOf = (masterId: string): FieldKept => fields.get(masterId) ?? { text: '', next: null }
export function keepField(masterId: string, field: FieldKept): void {
  if (field.text || field.next !== null) fields.set(masterId, field)
  else fields.delete(masterId)
}

export function toggled<T>(set: ReadonlySet<T>, value: T, on: boolean): ReadonlySet<T> {
  const next = new Set(set)
  if (on) next.add(value)
  else next.delete(value)
  return next
}

/** Open one answer (and its day), as a jump to it does. */
export function opening(folds: Folds, e: SisterExchange, dayKeyOf: string): Folds {
  return { opened: toggled(folds.opened, e.id, true), folded: toggled(folds.folded, e.id, false), days: toggled(folds.days, dayKeyOf, true) }
}
