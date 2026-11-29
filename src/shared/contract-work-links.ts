import { z } from 'zod'
import { SectorKeySchema } from './work/ids'
import { request, type CapsOf, type RelayOf } from './work/wire'

/**
 * The links pillar's wire (docs/agents/workspace-links.md): a Work workspace
 * joined to code workspaces, and back. A row lives on the Work workspace's
 * host; a code workspace's host keeps a copy it pulls from there. Only his
 * press makes or removes one: no thread, bridge or app tool can.
 */

const id = z.string().min(1).max(200)

/** One link: a Work workspace and a code workspace. A code workspace linked across hosts counts as one by `codeLinkId`. */
export const WorkspaceLinkSchema = z.object({
  id,
  workHost: id,
  workWorkspaceId: id,
  workName: z.string().max(200),
  workSector: SectorKeySchema.nullable(),
  codeHost: id,
  codeWorkspaceId: id,
  codeLinkId: id.nullable(),
  codeName: z.string().max(200),
  madeAt: z.number().int().nonnegative()
})
export type WorkspaceLink = z.infer<typeof WorkspaceLinkSchema>

export const LinksRequestSchemas = [
  /** → LinksAnswer: every link this host holds or keeps a copy of; `refresh` pulls the copies from their Work hosts first */
  request('work.links.list', z.object({ refresh: z.boolean().optional() }).optional()),
  /** → LinksAnswer: his press links (or unlinks) a Work workspace of this host and a code workspace of any host */
  request(
    'work.links.set',
    z.object({
      workWorkspaceId: id,
      code: z.object({ host: id, workspaceId: id, linkId: id.nullable().optional(), name: z.string().max(200).optional() }),
      linked: z.boolean()
    })
  )
] as const

export interface LinksAnswer {
  links: WorkspaceLink[]
}

/** The links changed on this host: its own rows or its copies. */
export type LinksPush = { push: 'work.links'; links: WorkspaceLink[] }

export const LINKS_CAPS = {
  'work.links.list': 'read',
  'work.links.set': 'admin'
} satisfies CapsOf<typeof LinksRequestSchemas>
export const LINKS_RELAY = {} satisfies RelayOf<typeof LinksRequestSchemas>
