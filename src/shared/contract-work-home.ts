import { z } from 'zod'
import { LEGACY_SECTORS } from './work/ids'
import { request, type CapsOf } from './work/wire'

/** Only the sector travels to the box. The socket, never a parameter, names the computer. */
const sectors = [
  z.object({ sector: z.enum(LEGACY_SECTORS) }).strict(),
  z.object({ sector: z.string().regex(/^s_[0-9a-f]{24}$/), sectorOwner: z.string().regex(/^[0-9a-f]{64}$/) }).strict()
] as const
const job: z.ZodType<Job> = z.union(sectors)
const target = { home: z.string().min(1).max(200) }
export const StandInRequest = z.object({ job, read: z.enum(['claim', 'settings', 'links', 'locate', 'rules', 'servers', 'projects']) }).strict()
export type StandInRequest = z.infer<typeof StandInRequest>
const localJob = { ...target, workspaceId: z.string().min(1).max(200) }
const fold = z.union([sectors[0].extend(localJob), sectors[1].extend(localJob)])
export type Fold = z.infer<typeof fold>
export const HomeRequests = [
  request('work.standIn.ensure', StandInRequest),
  request('work.standIn.remove', z.object({ workspaceId: z.string().min(1).max(200) }).strict()),
  request('work.home.fold', fold),
  request('work.home.removeAddon', z.object({ workspaceId: localJob.workspaceId, addonId: z.string().min(1).max(200) }).strict()),
  request('work.home.previous', z.object({ workspaceId: localJob.workspaceId }).strict()),
  request('work.home.list', z.object({}).strict().optional()),
  request('work.home.claim', job),
  request('work.home.release', z.union([sectors[0].extend(target), sectors[1].extend(target)]))
] as const

export const HOME_CAPS = {
  'work.home.list': 'read',
  'work.home.claim': 'admin',
  'work.standIn.ensure': 'admin',
  'work.home.fold': 'local',
  'work.home.removeAddon': 'local',
  'work.home.previous': 'local',
  'work.standIn.remove': 'local',
  'work.home.release': 'admin'
} satisfies CapsOf<typeof HomeRequests>

export type Job = { sector: string; sectorOwner?: string }
export type HomeTarget = Job & { home: string }
export type Home = HomeTarget & { name: string; status?: 'missing' | 'removed' | 'offline' }
export type Copy = Job & { computer: string; workspaceId: string }
export type HomeList = {
  homes: Home[]
  copies: (Copy & { home: string })[]
  /** This computer's owner window only. */
  localFiles?: { retained: string[]; unsaved: { workspaceId: string; disk: string }[] }
}
export type Claim = { ok: true; row: Home } | { ok: false; error: string }
