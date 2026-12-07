import { randomBytes } from 'node:crypto'
import type { MeetByPerson, MeetPreview } from '@shared/contract-work-meet'
import type { Caller, WorkCtx } from '../modules'
import { ask, MeetError, pageOf, pollOf, publicOrigin } from './reach'
import { answersWithheld, MEET_WITHHELD_WORDS } from './withhold'

/**
 * What the meet pillar's host methods do beyond the origin (docs/agents/work-meet.md "Methods"): his Preview's
 * address, and a person's bookings and polls for the People page. Each names a workspace of this host, and reads
 * LifeOS for that workspace's sector alone.
 */

/** The LifeOS sector of one of this host's Work workspaces; a refusal when it is none or is linked to no sector. */
export function sectorOfWorkspace(ctx: Pick<WorkCtx, 'db'>, workspaceId: string): string {
  const row = ctx.db.prepare("SELECT sector FROM workspaces WHERE id = ? AND kind = 'work'").get(workspaceId) as { sector?: string | null } | undefined
  if (!row) throw new MeetError('That is not a Work workspace of this computer.')
  if (!row.sector) throw new MeetError('This workspace is linked to no LifeOS sector.')
  return row.sector
}

/**
 * `work.meet.preview`: a two-hour address for his own look at a poll or page as a visitor sees it, in test mode:
 * nothing made under it is real (no calendar act, no contact, no mail, no tell). The ticket is made here and kept
 * by LifeOS as its hash; it rides the address's fragment, which no server sees until the page sends it.
 */
export async function preview(ctx: Pick<WorkCtx, 'db' | 'lifeos'>, p: { workspaceId: string; kind: 'poll' | 'page'; id: string }): Promise<MeetPreview> {
  const sector = sectorOfWorkspace(ctx, p.workspaceId)
  const token = randomBytes(32).toString('base64url')
  let publicId: string | undefined
  if (p.kind === 'poll') {
    // A draft poll has no address yet: the one made here becomes its address and stays at publish.
    if (!(await pollOf(ctx, sector, p.id)).publicId) publicId = randomBytes(12).toString('base64url')
  } else await pageOf(ctx, sector, p.id)
  const made = await ask<{ path: string; expiresAt: number }>(ctx, 'mutation', 'meet:preview', { kind: p.kind, id: p.id, token, ...(publicId ? { publicId } : {}) })
  return { url: `${publicOrigin(ctx)}${made.path}#t=${token}`, expiresAt: made.expiresAt }
}

/**
 * `work.meet.byPerson`: the bookings and the polls answered of the people behind these addresses, in this
 * workspace's job: titles, times and states, never an answer. Only a confirmed address counts (LifeOS's rule). A
 * routine's thread is refused Purdue's (the withhold); his own windows and his own ask are not.
 */
export async function byPerson(ctx: Pick<WorkCtx, 'db' | 'lifeos' | 'scopeOf'>, by: Caller, p: { workspaceId: string; emails: string[] }): Promise<MeetByPerson> {
  const sector = sectorOfWorkspace(ctx, p.workspaceId)
  if (by.kind === 'model' && answersWithheld(ctx, by.sessionId, sector)) throw new MeetError(MEET_WITHHELD_WORDS)
  const emails = [...new Set(p.emails.map((e) => e.trim().toLowerCase()).filter(Boolean))].slice(0, 50)
  if (!emails.length) return { bookings: [], polls: [] }
  const got = await ask<{ bookings: { _id: string; pageId: string; title: string; start: number; end: number; state: string }[]; polls: { _id: string; pollId: string; title: string; at: number; state: string }[] } | null>(ctx, 'query', 'meetPeople:byPerson', { sector, emails })
  return {
    bookings: (got?.bookings ?? []).map((b) => ({ id: b._id, pageId: b.pageId, title: b.title, start: b.start, end: b.end, state: b.state })),
    polls: (got?.polls ?? []).map((a) => ({ id: a.pollId, title: a.title, at: a.at, state: a.state }))
  }
}
