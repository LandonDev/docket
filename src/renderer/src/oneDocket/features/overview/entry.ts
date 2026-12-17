import type { Entry } from '../../ports'
import { Overview } from './Overview'
import { outboxNow } from '../../../work/outbox/store'
import { registerWaiting } from '../activity/heldSends'

registerWaiting(() => outboxNow().waiting)

export default { version: 1, id: 'overview', slots: { overview: Overview } } satisfies Entry
