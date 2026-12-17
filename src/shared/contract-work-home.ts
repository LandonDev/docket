import { z } from 'zod'
import { LEGACY_SECTORS } from './work/ids'
import { request, type CapsOf } from './work/wire'

/** Only the sector travels to the box. The socket, never a parameter, names the computer. */
const job = z.union([
  z.object({ sector: z.enum(LEGACY_SECTORS) }).strict(),
  z.object({ sector: z.string().regex(/^s_[0-9a-f]{24}$/), sectorOwner: z.string().regex(/^[0-9a-f]{64}$/) }).strict()
])
export const HomeRequests = [
  request('work.home.list', z.object({}).strict().optional()),
  request('work.home.claim', job)
] as const

export const HOME_CAPS = {
  'work.home.list': 'read',
  'work.home.claim': 'admin'
} satisfies CapsOf<typeof HomeRequests>

export type Job = { sector: string; sectorOwner?: string }
export type Home = Job & { home: string; name: string }
export type Copy = Job & { computer: string; workspaceId: string }
export type HomeList = { homes: Home[]; copies: (Copy & { home: string })[] }
export type Claim = { ok: true; row: Home } | { ok: false; error: string }
