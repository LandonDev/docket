import { z } from 'zod'

const name = z.string().trim().min(1).max(512).regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u)
export const ProposalArgs = z.object({
  pairs: z.array(z.object({ repo: name, job: name }).strict()).max(200),
  rest: name.optional()
}).strict()
export type ProposalArgs = z.infer<typeof ProposalArgs>

const side = z.object({ key: z.string(), host: z.string(), workspaceId: z.string(), name: z.string() })
export const LinkProposalSchema = z.object({
  id: z.string().uuid(),
  rows: z.array(z.object({
    repo: side.extend({ linkId: z.string().nullable() }),
    job: side.extend({ sector: z.string().nullable() }),
    linked: z.boolean(),
    rest: z.boolean()
  })),
  unresolved: z.array(z.string()),
  missed: z.array(z.string())
})
export type LinkProposal = z.infer<typeof LinkProposalSchema>
export type ProposedLink = LinkProposal['rows'][number]

export function repoKey(host: string, id: string, linkId?: string | null): string {
  return 'code:' + (linkId || host + ':' + id)
}
