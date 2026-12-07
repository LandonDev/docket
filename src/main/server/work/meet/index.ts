import { handled, NOT_HANDLED } from '@shared/work'
import type { ActKindDef, WorkModule } from '../modules'
import { meetPublishKind } from './acts'
import { byPerson, preview } from './host'
import { proofMake, proofRemove } from './proof'
import { watchNews } from './news'
import { meetOrigin, setMeetOrigin } from './origin'
import { meetMentions, meetSearch } from './search'
import { ensureTold, MEET_TELLS, watchAttention } from './tells'
import { meetTools } from './tools'

/**
 * The meet pillar's server module (docs/agents/work-meet.md): polls and booking pages. LifeOS holds them and his
 * screens talk to it themselves; this module is what only a host can do: the origin, the tools, the held publish,
 * the tells, a Preview's address. It keeps nothing of a poll or a page: one table of which tells went out.
 */
export const meet: WorkModule = {
  id: 'meet',
  ensure: ensureTold,
  async handle(req, ctx, by) {
    if (req.method === 'work.meet.origin') return handled({ origin: meetOrigin(ctx.db) })
    if (req.method === 'work.meet.setOrigin') return handled(await setMeetOrigin(ctx, req.params.origin))
    if (req.method === 'work.meet.preview') return handled(await preview(ctx, req.params))
    if (req.method === 'work.meet.byPerson') return handled(await byPerson(ctx, by, req.params))
    if (req.method === 'work.meet.proof') return handled(req.params.op === 'make' ? await proofMake(ctx, req.params.workspaceId) : await proofRemove(ctx, req.params))
    return NOT_HANDLED
  },
  tools: () => meetTools,
  acts: [meetPublishKind as unknown as ActKindDef],
  tells: MEET_TELLS,
  search: [meetSearch],
  mentions: [meetMentions],
  start(ctx) {
    const offNews = watchNews(ctx)
    const offAttention = watchAttention(ctx)
    return () => {
      offNews()
      offAttention()
    }
  }
}
