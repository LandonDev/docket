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

// Opt-in on the existing start tool. The host supplies the job, sector, task chip and batch identity.
export const LinkedTaskSchema = z.object({
  oneDocket: z.literal(true),
  operationId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
  taskId: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/)
}).strict()
export type LinkedTask = z.infer<typeof LinkedTaskSchema>

export interface LinkedTarget {
  host: string
  workspaceId: string
  projectId: string | null
}

export interface LinkedTaskReceipt {
  operationId: string
  taskId: string
  master: { host: string; sessionId: string }
  child: { host: string; sessionId: string }
  state: 'pending' | 'starting' | 'running' | 'settled' | 'refused'
  reason?: string
  status?: string
  result?: { sourceSeq: number; material: string }
}

/** One link: a Work workspace and a code workspace. A code workspace linked across hosts counts as one by `codeLinkId`. */
export const WorkspaceLinkSchema = z.object({
  id,
  workHost: id,
  workWorkspaceId: id,
  workName: z.string().max(200),
  workSector: SectorKeySchema.nullable(),
  sectorOwner: z.string().optional(),
  codeHost: id,
  codeWorkspaceId: id,
  codeLinkId: id.nullable(),
  codeName: z.string().max(200),
  madeAt: z.number().int().nonnegative()
})
export type WorkspaceLink = z.infer<typeof WorkspaceLinkSchema>

/** A code workspace as Read every Work thread names it: by its link id across his computers, else by host and id. */
export const EveryThreadSideSchema = z.object({ host: id, workspaceId: id, linkId: id.nullable() })

const ProposalPressSchema = z.object({
  id: z.string().uuid(),
  index: z.number().int().nonnegative(),
  job: z.string(),
  sector: SectorKeySchema.nullable(),
  rest: z.boolean(),
  undo: id.optional()
})
export type ProposalPress = z.infer<typeof ProposalPressSchema>
export type LinkReceipt = { index: number; grant: string }

export const LinksRequestSchemas = [
  /** → LinksAnswer: every link this host holds or keeps a copy of; `refresh` pulls the copies from their Work hosts first */
  request('work.links.list', z.object({ refresh: z.boolean().optional(), proposalId: z.string().uuid().optional() }).optional()),
  /** → LinksAnswer: his press links (or unlinks) a Work workspace of this host and a code workspace of any host */
  request(
    'work.links.set',
    z.object({
      workWorkspaceId: id,
      code: z.object({ host: id, workspaceId: id, linkId: id.nullable().optional(), name: z.string().max(200).optional() }),
      linked: z.boolean(),
      proposal: ProposalPressSchema.optional()
    })
  ),
  /**
   * → WorkToolResult: a linked code thread's read of a job on this host, from its own host (`link.call`). Only a
   * host's own call: the caller's host is the peer the call came from, never an argument; the job is the one this
   * host's rows link to that host's workspace; the tool is one `LINK_READ_TOOLS` names.
   */
  request(
    'work.links.call',
    z.object({
      tool: z.string().min(1).max(80),
      args: z.record(z.string(), z.unknown()),
      job: id,
      code: z.object({ workspaceId: id, linkId: id.nullable().optional() }),
      sessionId: id,
      /** a host the call names as its own; refused unless it is the host the call came from */
      host: id.optional()
    })
  ),
  /**
   * → EveryThreadAnswer: whether he turned on Read every Work thread for a code workspace (fleet/everyThread.ts). The
   * box keeps the one list; another computer asks it, and names it for his press.
   */
  request('work.links.everyThread', EveryThreadSideSchema),
  /** → EveryThreadAnswer: his press turns it on or off, on the box alone. */
  request('work.links.setEveryThread', EveryThreadSideSchema.extend({ on: z.boolean() }))
] as const

export interface EveryThreadAnswer {
  on: boolean
  /** The box, by its host id: the one computer his press goes to. Null with no box: there is no list, and no switch. */
  box: string | null
}

export interface LinksAnswer {
  receipts?: LinkReceipt[]
  links: WorkspaceLink[]
  /** With `refresh`: the job hosts this host could not pull from, by name, and why; their copies stand as last pulled. */
  unreached?: { host: string; name: string; why: string }[]
}

/** The links changed on this host: its own rows or its copies. */
export type LinksPush = { push: 'work.links'; links: WorkspaceLink[] }

export const LINKS_CAPS = {
  'work.links.list': 'read',
  'work.links.set': 'admin',
  'work.links.call': 'read',
  'work.links.everyThread': 'read',
  'work.links.setEveryThread': 'admin'
} satisfies CapsOf<typeof LinksRequestSchemas>
/** A host's own call, never a client's carried through another host. */
export const LINKS_RELAY = { 'work.links.call': 'never' } satisfies RelayOf<typeof LinksRequestSchemas>
