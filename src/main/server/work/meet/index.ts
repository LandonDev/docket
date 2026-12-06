import { handled, NOT_HANDLED } from '@shared/work'
import type { WorkModule } from '../modules'
import { watchNews } from './news'
import { meetOrigin, setMeetOrigin } from './origin'

/**
 * The meet pillar's server module (docs/agents/work-meet.md): polls and booking pages. LifeOS holds them and his
 * screens talk to it themselves; this module is what only a host can do. It keeps no table.
 */
export const meet: WorkModule = {
  id: 'meet',
  ensure() {},
  async handle(req, ctx) {
    if (req.method === 'work.meet.origin') return handled({ origin: meetOrigin(ctx.db) })
    if (req.method === 'work.meet.setOrigin') return handled(await setMeetOrigin(ctx, req.params.origin))
    return NOT_HANDLED
  },
  start: (ctx) => watchNews(ctx)
}
