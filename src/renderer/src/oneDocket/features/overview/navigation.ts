import type { FramePorts, ThreadRef } from '../../ports'
import type { Criteria, View } from './model'

export type OverviewPosition = {
  view: View
  criteria: Criteria
  collapsed: string[]
  expanded: string[]
  scale: number
  order: { thread: ThreadRef; anchor?: number }[]
  index: number
  offset: number
  scroll: number
}

// Frame creates fresh ports on every render. Its interest function lives for
// the whole frame, so return controls in another window cannot take this list.
const positions = new WeakMap<FramePorts['interest'], OverviewPosition>()
export function overviewPosition(ports: FramePorts) {
  return positions.get(ports.interest)
}
export function openFromOverview(ports: FramePorts, position: OverviewPosition) {
  const { thread, anchor } = position.order[position.index]
  positions.set(ports.interest, position)
  ports.openThread(thread, anchor)
}
