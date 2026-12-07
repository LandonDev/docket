import { z } from 'zod'
import { PUBLIC_ID } from '@shared/work/meet'
import type { ActCtx, ActKindDef } from '../modules'
import { ActStale } from '../outbox/kinds'
import { CARD_LINE, CARD_LINES, MEET_LIMITS } from './limits'
import { lifeosWords, publicOrigin, type PageDoc, type PollDoc } from './reach'

/**
 * The pillar's held kind (docs/agents/work-meet.md "The hold"): `meet.publish`, an agent's poll or booking page
 * waiting to go public. A published page takes answers, and a booking page books into his calendar, with no further
 * press, so this press is always his own: no matcher (no grant fits it), `neverAuto` (a job's "Approve everything
 * automatically" passes it by) and Away releases none.
 *
 * His own Publish in the maker is LifeOS's `meet:publish` straight from the dialog, his press, with no Outbox row.
 */

export const MeetPublishSchema = z.object({
  kind: z.enum(['poll', 'page']),
  /** the LifeOS row */
  id: z.string().min(1).max(200),
  sector: z.string().min(1).max(64),
  /** the row's revision as it was held: a change since makes the item out of date */
  rev: z.number().int().nonnegative(),
  title: z.string().max(MEET_LIMITS.title),
  /** the poll or page in words, a line each: what the card shows him, sized from what the tools accept (limits.ts) */
  content: z.array(z.string().max(CARD_LINE)).max(CARD_LINES),
  /** a poll's public id, made when it was held: the address it will have */
  publicId: z.string().regex(PUBLIC_ID).optional()
})
export type MeetPublish = z.infer<typeof MeetPublishSchema>

const GONE = 'It is not in this job any more. Nothing was published.'
const MOVED = 'It changed after this was held. Nothing was published; ask again and he sees it as it stands now.'

async function carryPublish(act: ActCtx, p: MeetPublish): Promise<{ summary: string; ref: unknown }> {
  const owner = act.lifeos.owner()
  let row: Pick<PollDoc, 'sector' | 'rev' | 'title'> | Pick<PageDoc, 'sector' | 'rev' | 'title'> | null
  try {
    row = await owner.query<PollDoc | PageDoc | null>(p.kind === 'poll' ? 'meet:poll' : 'meet:page', { id: p.id })
  } catch (err) {
    throw new Error(`LifeOS did not answer: ${lifeosWords(err)}`)
  }
  // Read again before the press runs: what goes public is what he was shown, or nothing.
  if (!row || row.sector !== p.sector) throw new ActStale(GONE)
  if (row.rev !== p.rev) throw new ActStale(MOVED)
  let made: { path: string }
  try {
    made = await owner.mutation<{ path: string }>('meet:publish', { kind: p.kind, id: p.id, rev: p.rev, ...(p.publicId ? { publicId: p.publicId } : {}) })
  } catch (err) {
    const words = lifeosWords(err)
    if (/stale/i.test(words) || (err as { data?: { code?: string } } | null)?.data?.code === 'stale') throw new ActStale(MOVED)
    throw new Error(`LifeOS did not publish it: ${words}`)
  }
  const address = `${publicOrigin(act)}${made.path}`
  return { summary: `Published ${p.title}: ${address}`, ref: { kind: p.kind, id: p.id, address } }
}

export const meetPublishKind: ActKindDef<MeetPublish, never> = {
  kind: 'meet.publish',
  store: 'host',
  payload: MeetPublishSchema,
  // No matcher: no grant publishes a poll or a page.
  words: (p) => ({ summary: `Publish ${p.kind === 'poll' ? 'the poll' : 'the booking page'} ${p.title}`, verb: 'Publish' }),
  effect: (p) =>
    p.kind === 'poll'
      ? 'Opens the poll at its public address: anyone with the link may answer, and it mails confirmation codes by itself.'
      : 'Opens the booking page at its public address: a person who picks a time is booked into his calendar inside its rules, with no further press.',
  execute: (p, act) => carryPublish(act, p),
  // A published page is closed or paused in Scheduling; the press itself has no way back.
  wayBack: () => null,
  neverAuto: true
}
