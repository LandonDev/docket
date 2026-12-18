import type { FramePorts } from '../../ports'
import type { Result, Sequence } from '../returnControls/sequence'
import type { Criteria, View } from './model'

export type OverviewPosition = Sequence & {
  view: View
  criteria: Criteria
  collapsed: string[]
  expanded: string[]
  scale: number
  order: Result[]
  offset: number
  scroll: number
}

// Frame creates fresh ports on every render. Its interest function lives for
// the whole frame, so return controls in another window cannot take this list.
const positions = new WeakMap<FramePorts['interest'], OverviewPosition>()
export function overviewPosition(ports: FramePorts) {
  return positions.get(ports.interest)
}
export function commitResult(ports: FramePorts, position: OverviewPosition, index: number) {
  if (index !== position.index && positions.get(ports.interest) === position)
    positions.set(ports.interest, { ...position, index })
}
export function openFromOverview(ports: FramePorts, position: OverviewPosition) {
  const { thread, target, anchor } = position.order[position.index]
  positions.set(ports.interest, position)
  ports.navigate({ version: 2, kind: 'thread', thread, target, anchor })
}

// A side row has different dimensions from the original row or tile.
export function capturePlace(container: HTMLElement, node: HTMLElement, origin?: { offset: number; scroll: number } | null) {
  return {
    offset: origin?.offset ?? node.getBoundingClientRect().top - container.getBoundingClientRect().top,
    scroll: origin?.scroll ?? container.scrollTop
  }
}
