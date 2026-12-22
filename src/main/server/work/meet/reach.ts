import { builtInSector } from '@shared/work/sectors'
import type { SectorKey } from '@shared/work'
import type { PageState, PollDoc, PollInput, Place, Gate, GateQuestion, Target } from '@shared/work/meet'
import { MEET_HOST } from '@shared/publicHosts'
import type { ToolCtx, WorkCtx } from '../modules'
import { meetOrigin } from './origin'

/**
 * What a thread reaches of meeting pickers (docs/agents/work-meet.md "Agents"): its own job's polls and pages and
 * no other's. The host's LifeOS session is the owner's whole one, so every read here names the thread's sector and
 * checks the row it got back is of that sector before a word of it is said.
 */

/** A refusal of fact, in words for the thread. */
export class MeetError extends Error {}

/** A booking page as LifeOS answers it to him (CONTRACT.md §4), the part the host reads. */
export interface PageDoc {
  _id: string
  sector: string
  slug: string
  title: string
  note?: string
  types: { id: string; minutes: number; place: Place; questions: GateQuestion[] }[]
  hours: 'saved' | { from: number; to: number }[][]
  rules: { before: number; after: number; startEvery: number; notice: number; horizonDays: number; perDay?: number }
  mode: 'instant' | 'ask'
  change: { allowed: boolean; untilMinutes: number }
  remind?: number
  gate: Gate
  confirmEmail: boolean
  limits: { endsAt?: number; maxBookings?: number }
  /** the calendar a booking is written to; null while none is chosen, when a booking makes no meeting */
  target: Target | null
  zone: string
  state: PageState
  rev: number
}

/** A booking as LifeOS answers it to him, the part the host reads. */
export interface BookingRow {
  _id: string
  pageId: string
  typeId: string
  minutes: number
  start: number
  end: number
  state: 'asked' | 'booking' | 'booked' | 'taken' | 'declined' | 'lapsed' | 'cancelled'
  calendar: 'none' | 'queued' | 'written' | 'pending' | 'failed' | 'clash'
  who: { name: string; email?: string; confirmed: boolean; personId?: string; otherJob?: true; invited?: boolean }
  answers: Record<string, string>
  place: Place
  join?: string
  createdAt: number
}

export type { PollDoc, PollInput }

/** The sector a tool reads: a workspace's thread reads its own and no other; a Work Chat names the one it wants. */
export function sectorFor(ctx: Pick<ToolCtx, 'scope'>, asked?: string): SectorKey {
  const own = ctx.scope.sector
  if (own && asked && asked !== own) throw new MeetError(`This thread reads only the ${own} sector.`)
  if (!own && ctx.scope.workspaceId) throw new MeetError('This workspace is linked to no LifeOS sector.')
  const sector = own ?? asked
  if (!sector || (!own && !builtInSector(sector))) throw new MeetError('Name a built-in sector: this chat reads every one.')
  return sector
}

/** LifeOS as the owner; a call that fails says so in one sentence a thread can act on. */
export async function ask<T>(ctx: Pick<WorkCtx, 'lifeos'>, kind: 'query' | 'mutation', fn: string, args: Record<string, unknown>): Promise<T> {
  try {
    const owner = ctx.lifeos.owner()
    return kind === 'query' ? await owner.query<T>(fn, args) : await owner.mutation<T>(fn, args)
  } catch (err) {
    throw new MeetError(`LifeOS did not take that: ${lifeosWords(err)}`)
  }
}

/** A LifeOS refusal's own words: its `{code, message}` data when it carries one, else the error's message. */
export function lifeosWords(err: unknown): string {
  const data = (err as { data?: unknown } | null)?.data
  if (typeof data === 'string') return data
  if (data && typeof data === 'object' && typeof (data as { message?: unknown }).message === 'string') return (data as { message: string }).message
  return err instanceof Error ? err.message : String(err)
}

const NO_POLL = (id: string): string => `No poll ${id} in this job. List them with meet_list.`
const NO_PAGE = (id: string): string => `No booking page ${id} in this job. List them with meet_list.`

/** One of this job's polls by its id; another job's reads as not there. */
export async function pollOf(ctx: Pick<WorkCtx, 'lifeos'>, sector: SectorKey, id: string): Promise<PollDoc> {
  const poll = await ask<PollDoc | null>(ctx, 'query', 'meet:poll', { id }).catch((err) => {
    // An id LifeOS cannot read as one is no poll.
    if (err instanceof MeetError && /validator|Invalid|not a valid|ArgumentValidation/i.test(err.message)) return null
    throw err
  })
  if (!poll || poll.sector !== sector) throw new MeetError(NO_POLL(id))
  return poll
}

export async function pageOf(ctx: Pick<WorkCtx, 'lifeos'>, sector: SectorKey, id: string): Promise<PageDoc> {
  const page = await ask<PageDoc | null>(ctx, 'query', 'meet:page', { id }).catch((err) => {
    if (err instanceof MeetError && /validator|Invalid|not a valid|ArgumentValidation/i.test(err.message)) return null
    throw err
  })
  if (!page || page.sector !== sector) throw new MeetError(NO_PAGE(id))
  return page
}

/**
 * Where the public pages are served, for an address a thread may put in a draft: this host's own setting, else the
 * name the box serves them on. An address is a plain link: it carries no secret the gate does not guard.
 */
export const publicOrigin = (ctx: Pick<WorkCtx, 'db'>): string => meetOrigin(ctx.db) ?? `https://${MEET_HOST}`
