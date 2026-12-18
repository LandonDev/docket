import { memo, useState } from 'react'
import { sameData } from '../../../lib/keptValue'
import { SurfaceSkeleton } from '../../../surfaces/SurfaceSkeleton'
import { Tile, type TileProps } from './Tile'

export type TailProps = Pick<TileProps, 'item' | 'visible'> & {
  onStatus: (line: string | undefined) => void
}

function Tail({ visible }: TailProps) {
  return visible ? <SurfaceSkeleton kind="transcript" label="Loading transcript" /> : null
}

export const Panel = memo(function Panel(props: TileProps) {
  const [status, setStatus] = useState<string>()
  return (
    <Tile {...props} status={status}>
      <div className="ov-tail">
        <Tail item={props.item} visible={props.visible} onStatus={setStatus} />
      </div>
    </Tile>
  )
}, sameData)
