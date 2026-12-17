import type { ActivityRow } from '../activity/activity'
import { threadKey, type NativeTarget, type Route, type ThreadRef, type WorkspaceKey } from '../../navigation/routes'

export type Result = {
  thread: ThreadRef
  workspaceKey?: WorkspaceKey
  target?: NativeTarget
  anchor?: number
  unavailable?: boolean
}

export type Identity = Pick<ActivityRow, 'title' | 'threadType' | 'isMaster' | 'environmentId'> &
  Partial<Pick<ActivityRow, 'model' | 'provider'>> & {
    space: string
    workspaceId?: string
    glyph?: string
    host?: string
  }
export type Sequence = {
  order: readonly Result[]
  index: number
  ranks?: readonly number[]
  total?: number
  identities?: readonly Identity[]
}

export function resultIndex({ order, index }: Sequence, route: Route) {
  if (route.kind !== 'thread') return -1
  const matches = (result: Result) =>
    (!result.workspaceKey || result.workspaceKey === route.workspaceKey) &&
    threadKey(result.thread) === threadKey(route.thread) &&
    (!result.target ||
      (route.target?.host === result.target.host &&
        route.target.workspaceId === result.target.workspaceId &&
        (result.target.projectId === undefined || result.target.projectId === route.target.projectId)))
  if (order[index] && matches(order[index])) return index
  return order.findIndex(matches)
}

export function adjacent({ order, index }: Sequence, direction: -1 | 1) {
  if (!order[index]) return
  for (let i = index + direction; order[i]; i += direction) {
    if (!order[i].unavailable) return order[i]
  }
}

// Use the order at the press. A new arrival must not displace an old neighbour.
export function returnRow<T>({ order, index }: Sequence, rows: ReadonlyMap<string, T>) {
  for (const direction of [1, -1]) {
    for (let i = direction === 1 ? index : index - 1; order[i]; i += direction) {
      const row = rows.get(threadKey(order[i].thread))
      if (row !== undefined) return row
    }
  }
  return rows.values().next().value
}
