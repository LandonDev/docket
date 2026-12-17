import { z } from 'zod'
import { WorkspaceLayoutSchema, type WorkspaceLayout } from './workspaceLayout'

// The host answers both calls with the record after the merge.
export const WorkspaceLayoutRequestSchemas = [
  z.object({ id: z.string(), method: z.literal('workspaceLayout.get'), params: z.object({}).optional() }),
  z.object({ id: z.string(), method: z.literal('workspaceLayout.set'), params: z.object({ workspaceLayout: WorkspaceLayoutSchema }) })
] as const

export type WorkspaceLayoutPush = { push: 'workspaceLayout'; workspaceLayout: WorkspaceLayout; follow: boolean }
