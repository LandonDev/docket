import { z } from 'zod'
import { request, type CapsOf, type RelayOf } from './work/wire'

/**
 * The meet pillar's wire (docs/agents/work-meet.md): polls and booking pages a job makes for settling a meeting's
 * time. LifeOS holds them, and his own screens read and write LifeOS on the workspace's sector session, so the host
 * answers only what a host alone can: where the public pages are served, and (later slices) a person's bookings,
 * a preview address, the tools and the held publish.
 */

const id = z.string().min(1).max(200)

export const MeetRequestSchemas = [
  /** → MeetOrigin: where the public meeting pages are served, or null while no origin is set */
  request('work.meet.origin', z.object({})),
  /**
   * → MeetOrigin: the origin the public pages are served on (`https://meet.landonhale.com`), or null for none. Taken
   * only once that origin has answered as this very host's Work service, so a wrong name cannot break an address.
   */
  request('work.meet.setOrigin', z.object({ origin: z.string().max(200).nullable() })),
  /** → MeetPreview: a two-hour address for his own look at a poll or page as a visitor sees it, in test mode */
  request('work.meet.preview', z.object({ workspaceId: id, kind: z.enum(['poll', 'page']), id })),
  /** → MeetByPerson: the bookings and the polls answered of the people behind these addresses, in that workspace's job */
  request('work.meet.byPerson', z.object({ workspaceId: id, emails: z.array(z.string().min(3).max(254)).min(1).max(50) })),
  /**
   * → MeetProof: the public proof's own rows (scripts/e2e-meet-public.ts). `make`: one draft poll and one draft page
   * of fixed dummy words, each with its Preview address; `remove`: those two again, and nothing else.
   */
  request('work.meet.proof', z.object({ workspaceId: id, op: z.enum(['make', 'remove']), poll: id.optional(), page: id.optional() }))
] as const

export interface MeetOrigin {
  origin: string | null
}

export interface MeetPreview {
  /** `<origin>/p/<id>#t=<ticket>` or `<origin>/b/<slug>#t=<ticket>` */
  url: string
  expiresAt: number
}

/** A person's meetings set up through this job: titles, times and states, never an answer. */
export interface MeetByPerson {
  bookings: { id: string; pageId: string; title: string; start: number; end: number; state: string }[]
  polls: { id: string; title: string; at: number; state: string }[]
}

/** What `work.meet.proof` made: each draft's id and its Preview address (a two-hour ticket in the fragment). Empty after a remove. */
export interface MeetProof {
  poll?: { id: string; url: string }
  page?: { id: string; url: string }
}

/** A poll or a page changed in LifeOS: the windows on that job read again. */
export type MeetPush = { push: 'work.meet'; workspaceId: string | null }

export const MEET_CAPS = {
  'work.meet.origin': 'read',
  // Where every public meeting page is served from: the host's own setting, as its other addresses are.
  'work.meet.setOrigin': 'admin',
  // Makes a test session of his own page: nothing real, but a write in LifeOS.
  'work.meet.preview': 'operate',
  'work.meet.byPerson': 'read',
  // A proof's drafts, made and removed from the host's own socket alone.
  'work.meet.proof': 'admin'
} satisfies CapsOf<typeof MeetRequestSchemas>
export const MEET_RELAY = {} satisfies RelayOf<typeof MeetRequestSchemas>
