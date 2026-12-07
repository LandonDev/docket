import { randomBytes } from 'node:crypto'
import type { MeetProof } from '@shared/contract-work-meet'
import { hisZone } from '../clock'
import type { WorkCtx } from '../modules'
import { preview, sectorOfWorkspace } from './host'
import { ask, MeetError, pageOf, pollOf } from './reach'

/**
 * `work.meet.proof`: the rows the public proof drives (scripts/e2e-meet-public.ts, docs/agents/work-meet.md
 * "Proofs"). It makes one draft poll and one draft booking page with fixed dummy words and answers each one's
 * Preview address, and it removes them again. A draft is never published, so nothing here has a public address but
 * through its two-hour ticket, and what a visitor does under a ticket is a test row: no calendar act, no contact, no
 * mail, no tell. The page's open times are still his hours less his busy time, so the proof reads them as a count.
 *
 * Admin alone (the host's own socket). Remove takes only a row this made: its title must begin `PROOF_TITLE`.
 */
export const PROOF_TITLE = 'TempCode proof'

type Ctx = Pick<WorkCtx, 'db' | 'lifeos' | 'clock'>
const DAY = 86_400_000
const dateIn = (at: number, zone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)

export async function proofMake(ctx: Ctx, workspaceId: string, now = Date.now()): Promise<MeetProof> {
  const sector = sectorOfWorkspace(ctx, workspaceId)
  const zone = hisZone(ctx)
  const gate = { email: 'required', domains: [], questions: [] }
  const poll = {
    title: `${PROOF_TITLE} poll`,
    note: 'A proof. Nothing here is real.',
    mode: 'times',
    dates: [1, 2, 3].map((d) => dateIn(now + d * DAY, zone)),
    window: { from: 9 * 60, to: 12 * 60 },
    slot: 30,
    length: 30,
    zone,
    place: { kind: 'later' },
    gate,
    confirmEmail: true,
    // His calendar is not read for a proof's grid.
    onlyFree: false,
    showNames: true,
    anyone: true,
    invitees: [],
    target: null,
    closesAt: now + 2 * DAY,
    keepDays: 1
  }
  const madePoll = await ask<{ id: string }>(ctx, 'mutation', 'meet:savePoll', { sector, poll })
  let madePage: { id: string } | null = null
  try {
    const hours = await ask<{ rules: Record<string, unknown> }>(ctx, 'query', 'meet:hours', { sector })
    const page = {
      slug: `tempcode-proof-${randomBytes(4).toString('hex')}`,
      title: `${PROOF_TITLE} page`,
      note: 'A proof. Nothing here is real.',
      types: [{ id: '30', minutes: 30, place: { kind: 'later' }, questions: [] }],
      hours: 'saved',
      rules: hours.rules,
      mode: 'instant',
      change: { allowed: true, untilMinutes: 0 },
      gate,
      confirmEmail: true,
      limits: {},
      target: null,
      zone
    }
    const saved = await ask<{ id: string } | { ok: false; code: string }>(ctx, 'mutation', 'meet:savePage', { sector, page })
    if ('ok' in saved) throw new MeetError('LifeOS did not take the proof page.')
    madePage = saved
    return {
      poll: { id: madePoll.id, url: (await preview(ctx, { workspaceId, kind: 'poll', id: madePoll.id })).url },
      page: { id: madePage.id, url: (await preview(ctx, { workspaceId, kind: 'page', id: madePage.id })).url }
    }
  } catch (err) {
    // Half made is not left behind.
    await ask(ctx, 'mutation', 'meet:removePoll', { id: madePoll.id }).catch(() => {})
    if (madePage) await ask(ctx, 'mutation', 'meet:removePage', { id: madePage.id }).catch(() => {})
    throw err
  }
}

/** Removes a proof's poll and page, with every test answer and booking under them. Only rows `proofMake` made. */
export async function proofRemove(ctx: Ctx, p: { workspaceId: string; poll?: string; page?: string }): Promise<MeetProof> {
  const sector = sectorOfWorkspace(ctx, p.workspaceId)
  const mine = (row: { title: string; state: string }): void => {
    if (!row.title.startsWith(PROOF_TITLE) || row.state !== 'draft') throw new MeetError('That is not a proof row: only a draft a proof made is removed here.')
  }
  if (p.poll) {
    mine(await pollOf(ctx, sector, p.poll))
    await ask(ctx, 'mutation', 'meet:removePoll', { id: p.poll })
  }
  if (p.page) {
    mine(await pageOf(ctx, sector, p.page))
    await ask(ctx, 'mutation', 'meet:removePage', { id: p.page })
  }
  return {}
}
