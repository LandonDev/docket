/**
 * The open times as a visitor reads them (pure): his open starts grouped by the visitor's own day, the week strip's
 * seven days from the visitor's first weekday, the next open day from any day, and the idempotency key a confirm
 * sends with Book.
 */
import { wallOf } from '../zone'

/** The most one call asks for, as the service allows: 31 days. */
export const RANGE_MS = 31 * 86_400_000

export type Day = { date: string; slots: number[] }

/** Open starts by the visitor's local day, soonest first, each day's starts in order and once. */
export function daysOf(slots: number[], zone: string): Day[] {
  const by = new Map<string, Set<number>>()
  for (const s of slots) {
    const date = wallOf(zone, s).date
    if (!by.has(date)) by.set(date, new Set())
    by.get(date)!.add(s)
  }
  return [...by.keys()].sort().map((date) => ({ date, slots: [...by.get(date)!].sort((a, b) => a - b) }))
}

const DAY = 86_400_000
const at = (date: string) => Date.parse(`${date}T00:00:00Z`)
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)

export const addDays = (date: string, n: number): string => iso(at(date) + n * DAY)

/** The first day of `date`'s week, the week starting on `firstDay` (0 is Sunday). */
export function weekStart(date: string, firstDay: number): string {
  const back = (new Date(at(date)).getUTCDay() - firstDay + 7) % 7
  return addDays(date, -back)
}

/** A week's seven dates from its first. */
export const weekOf = (start: string): string[] => Array.from({ length: 7 }, (_, k) => addDays(start, k))

/** The first day on or after `date` with an open time, among the days loaded. */
export const nextOpen = (days: Day[], date: string): Day | null => days.find((d) => d.date >= date) ?? null

/** The idempotency key of one confirm: 22 url-safe characters, made once, sent again on a retry. */
export function newIdem(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  return [...random(22)].map((b) => abc[b & 63]).join('')
}
