import { z } from 'zod'
import { TOOLS } from './tools'

// Tools and the GitHub sign-in (src/shared/tools.ts; plan two, lane M3): rows of the manage table, so the giver's
// window and his own computers send them to another of his computers through the box.

export const ToolsRequestSchemas = [
  /** → ToolResult: one tool installed by its user-level way, or listed with the command that needs an admin password. */
  z.object({ id: z.string(), method: z.literal('host.tools.install'), params: z.object({ tool: z.enum(TOOLS as unknown as ['bun', 'node', 'git', 'gh']) }) }),
  /** → GhLogin: start gh's browser sign-in there (its one-time code in the answer), read how it stands, or stop it. */
  z.object({ id: z.string(), method: z.literal('host.gh.login'), params: z.object({ op: z.enum(['start', 'read', 'cancel']).optional() }) })
] as const
