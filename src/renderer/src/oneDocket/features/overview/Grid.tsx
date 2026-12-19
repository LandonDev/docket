import type { Form, Grid } from './form'
import { Tile, type TileProps } from './Tile'
import { Panel } from './Panel'
import { useReplyFocus } from './Reply'
import { Loaded } from '../../../components/bones'
import type { Item } from './model'

export function TileGrid({
  form,
  grid,
  tiles,
  preview,
  ...props
}: Omit<TileProps, 'item'> & {
  form: Form
  grid: Grid
  tiles: (Item | undefined)[]
  preview?: Item
}) {
  const { cols, rows, rowHeight, spanLast } = grid
  useReplyFocus()
  return (
    <div
      className="ov-grid"
      style={{
        gridTemplateColumns: 'repeat(' + cols + ', minmax(0,1fr))',
        gridTemplateRows:
          form === 'panels'
            ? 'repeat(' + rows + ', ' + rowHeight + 'px)'
            : form === 'lead'
              ? 'minmax(300px, 1fr) auto'
              : undefined,
        height: form === 'lead' ? rowHeight * 2 : undefined
      }}
    >
      {tiles.map((item, i) => {
        const Cell = form === 'panels' || (form === 'lead' && i < 4) ? Panel : Tile
        return (
          <div
            className="ov-cell"
            key={item?.key ?? i}
            data-first={i % cols === 0 || undefined}
            data-top={i < cols || undefined}
            style={{ gridColumn: spanLast && i === tiles.length - 1 ? '1/-1' : undefined }}
          >
            {item && <Cell {...props} item={item} twoRows={rows > 1} active={item === preview} />}
          </div>
        )
      })}
    </div>
  )
}

// Skullet measures real briefs. These rows never enter the activity store.
const sample = ['Preparing a report', 'Review the changes', 'Check the latest result'].map(
  (title, i) =>
    ({
      key: String(i),
      row: {
        title,
        threadType: 'chat',
        status: 'running',
        latestStep: 'Reading the project notes'
      } as Item['row'],
      state: 'Running',
      group: 'Running',
      space: { key: 'chats', name: 'Workspace' },
      pins: [],
      children: [],
      pending: [],
      batch: { count: '', all: null },
      earlier: [],
      orphanResult: false,
      unseen: false,
      unread: false,
      host: { state: 'online' }
    }) satisfies Item
)

export function Results({ loading, children }: { loading: boolean; children: React.ReactNode }) {
  return (
    <Loaded data={loading ? undefined : true} sample={false} label="Loading threads">
      {(ready) =>
        ready ? (
          children
        ) : (
          <TileGrid
            form="briefs"
            tiles={sample}
            grid={{ cols: 3, rows: 1, rowHeight: 300, spanLast: false }}
            visible={false}
            open={() => {}}
            inspect={() => {}}
            now={0}
          />
        )
      }
    </Loaded>
  )
}
