import { memo, useState } from 'react'
import { sameData } from '../../../lib/keptValue'
import { Tail } from './Tail'
import { Tile, type TileProps } from './Tile'

export type TailProps = Pick<TileProps, 'item' | 'visible' | 'inspect'> & {
  onStatus: (line: string | undefined) => void
}

export const Panel = memo(function Panel(props: TileProps) {
  const [status, setStatus] = useState<string>()
  return (
    <Tile {...props} status={status}>
      <div className="ov-tail">
        <Tail item={props.item} visible={props.visible} inspect={props.inspect} onStatus={setStatus} />
      </div>
    </Tile>
  )
}, sameData)
