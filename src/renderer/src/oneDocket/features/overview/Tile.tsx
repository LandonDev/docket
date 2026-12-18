import type { ThreadRef } from '../../ports'
import type { Item } from './model'
import { Title, Timing } from './Thread'

export type TileProps = {
  item: Item
  now: number
  visible: boolean
  active?: boolean
  twoRows?: boolean
  open: (item: Item) => void
  inspect: (ref: ThreadRef) => void
}

export function Tile({ item, now, status }: TileProps & { status?: string }) {
  return <div className="ov-facts"><Title item={item} /><span>{status ?? item.row.latestStep}</span><Timing item={item} now={now} /></div>
}
