import type { Entry } from '../../ports'
import { Overview } from './Overview'

export default { version: 1, id: 'overview', slots: { overview: Overview } } satisfies Entry
