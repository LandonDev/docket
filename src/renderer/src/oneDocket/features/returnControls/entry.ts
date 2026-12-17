import { createElement, useLayoutEffect } from 'react'
import type { Entry, FramePorts } from '../../ports'
import { commitResult, overviewPosition } from '../overview/navigation'
import { threadKey } from '../../navigation/routes'
import { useResultPlaces } from '../results/places'
import { ReturnBar } from './ReturnBar'
import { resultIndex, type Result } from './sequence'

export function ReturnControls({ ports }: { ports: FramePorts }) {
  const position = overviewPosition(ports)
  const index = position ? resultIndex(position, ports.getRoute()) : -1
  // Remember only a committed step. A failed or cancelled open leaves the
  // cursor and the return anchor on the thread still in front of the reader.
  useLayoutEffect(() => {
    if (position && index >= 0) commitResult(ports, position, index)
  }, [ports, position, index])
  const places = useResultPlaces(ports)
  const current = position?.order[index]
  const place = current && places.get(threadKey(current.thread))
  return createElement(ReturnBar, {
    place,
    sequence: position && index >= 0 ? { ...position, index } : undefined,
    back: ports.back,
    open: ({ thread, target, anchor, workspaceKey }: Result) => {
      const key = workspaceKey ?? places.get(threadKey(thread))?.workspaceKey
      ports.navigate({ version: 2, kind: 'thread', thread, target, anchor, workspaceKey: key }, 'replace')
    }
  })
}

export default { version: 1, id: 'returnControls', slots: { returnControls: ReturnControls } } satisfies Entry
