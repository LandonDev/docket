import type { DatabaseSync } from 'node:sqlite'
import type { Tell, TellKind } from '@shared/work/tell'
import { errorText } from '@shared/work/ids'
import type { WorkCtx } from '../modules'
import { homesOf } from './news'

/**
 * How he is told (docs/agents/work-meet.md "Telling him"): LifeOS answers what he should know of, as rows
 * (`meet:attention`), and the host mirrors them into the digest's `ctx.tell`: a new row is told, a changed one told
 * again, one that is gone taken back. A row's title is his own page's or poll's title and a time, never a word a
 * visitor typed; this file adds a verb and nothing else. Each opens Scheduling on its row.
 */

export const MEET_TELLS: TellKind[] = [
  { kind: 'meet.booking.made', group: 'meetings', name: 'New bookings' },
  { kind: 'meet.booking.asked', group: 'meetings', name: 'Booking requests that wait for you' },
  { kind: 'meet.booking.changed', group: 'meetings', name: 'Bookings moved or cancelled' },
  { kind: 'meet.calendar.pending', group: 'meetings', name: 'Calendar writes that wait' },
  { kind: 'meet.calendar.clash', group: 'meetings', name: 'Bookings that clash' },
  { kind: 'meet.poll.complete', group: 'meetings', name: 'Polls everyone has answered' },
  { kind: 'meet.poll.closing', group: 'meetings', name: 'Polls closing with people missing' },
  { kind: 'meet.contact.unconfirmed', group: 'meetings', name: 'Bookings with no confirmed address' },
  { kind: 'meet.codes.capped', group: 'meetings', name: 'Code mail limits reached' }
]

/** What LifeOS answers for one thing he should know of. */
export interface Attention {
  key: string
  kind: string
  sector: string
  title: string
  at: number
  by?: number
  ref: { table: string; id: string }
}

const WORDS: Record<string, (title: string) => string> = {
  'booking.made': (t) => `Booked: ${t}`,
  'booking.asked': (t) => `A request waits for you: ${t}`,
  'booking.changed': (t) => `Moved or cancelled: ${t}`,
  'calendar.pending': (t) => `The calendar write waits: ${t}`,
  'calendar.clash': (t) => `A booking clashes on your calendar: ${t}`,
  'poll.complete': (t) => `Everyone has answered: ${t}`,
  'poll.closing': (t) => `Closes soon with people missing: ${t}`,
  'contact.unconfirmed': (t) => `Booked with no confirmed address: ${t}`,
  'codes.capped': (t) => `Code mails reached today's limit: ${t}`
}
const REF: Record<string, string> = { meetPolls: 'poll', meetPages: 'page', meetBookings: 'booking' }

export const TELL_PREFIX = 'meet:'
export const tellKey = (key: string): string => `${TELL_PREFIX}${key}`

export function ensureTold(db: DatabaseSync): void {
  db.exec('CREATE TABLE IF NOT EXISTS work_meet_told (key TEXT PRIMARY KEY, stamp TEXT NOT NULL, told_at INTEGER NOT NULL)')
}

/** One row as a tell, or null for a kind this build does not know or a job with no workspace here. */
export function tellOf(row: Attention, homes: ReadonlyMap<string, string>): Tell | null {
  const words = WORDS[row.kind]
  const workspaceId = homes.get(row.sector)
  if (!words || !workspaceId || typeof row.title !== 'string') return null
  const what = REF[row.ref?.table]
  return {
    kind: `meet.${row.kind}`,
    workspaceId,
    title: words(row.title),
    key: tellKey(row.key),
    open: { view: 'scheduling', workspaceId, ...(what ? { at: `${what}:${row.ref.id}` } : {}) },
    ...(typeof row.by === 'number' ? { by: row.by } : {})
  }
}

/** Tells each row not yet told as it stands, and takes back each told one that is gone. */
export function tellAttention(ctx: Pick<WorkCtx, 'db' | 'tell' | 'log'>, rows: readonly Attention[], now = Date.now()): void {
  const homes = homesOf(ctx)
  const told = new Map((ctx.db.prepare('SELECT key, stamp FROM work_meet_told').all() as { key: string; stamp: string }[]).map((r) => [r.key, r.stamp]))
  const record = ctx.db.prepare('INSERT INTO work_meet_told (key, stamp, told_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET stamp = excluded.stamp, told_at = excluded.told_at')
  const seen: string[] = []
  for (const row of rows) {
    const tell = tellOf(row, homes)
    if (!tell?.key) continue
    seen.push(tell.key)
    const stamp = `${tell.kind}|${tell.title}|${tell.by ?? ''}`
    if (told.get(tell.key) === stamp) continue
    try {
      ctx.tell(tell)
    } catch (err) {
      ctx.log(`meet: a row was not told: ${errorText(err)}`)
      continue
    }
    record.run(tell.key, stamp, now)
  }
  const drop = ctx.db.prepare('DELETE FROM work_meet_told WHERE key = ?')
  const still = new Set(seen)
  for (const key of told.keys()) if (!still.has(key)) drop.run(key)
  try {
    ctx.tell.only(TELL_PREFIX, seen)
  } catch (err) {
    ctx.log(`meet: gone rows were not taken back: ${errorText(err)}`)
  }
}

export function watchAttention(ctx: Pick<WorkCtx, 'db' | 'lifeos' | 'tell' | 'log'>): () => void {
  return ctx.lifeos.subscribe<Attention[] | null>('meet:attention', {}, (rows) => {
    // An answer that is not a list (a fault's shape, a LifeOS a build behind) tells nothing and takes nothing back.
    if (!Array.isArray(rows)) return
    try {
      tellAttention(ctx, rows)
    } catch (err) {
      ctx.log(`meet: what he should be told could not be told: ${errorText(err)}`)
    }
  })
}
