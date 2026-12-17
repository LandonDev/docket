import { createElement, useLayoutEffect } from 'react'
import type { Entry, FramePorts } from '../../ports'
import { commitResult, overviewPosition } from '../overview/navigation'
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
  return createElement(ReturnBar, {
    sequence: position && index >= 0 ? { order: position.order, index } : undefined,
    back: ports.back,
    open: ({ thread, target, anchor }: Result) => ports.navigate({ version: 1, kind: 'thread', thread, target, anchor }, 'replace')
  })
}

export default { version: 1, id: 'returnControls', slots: { returnControls: ReturnControls } } satisfies Entry
