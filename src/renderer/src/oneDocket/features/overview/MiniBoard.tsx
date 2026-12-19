import { dueClock, weakRange } from '@shared/etaWords'
import { SessionStatusSchema } from '@shared/events'
import { ItemButton } from '../../../components/ui/item'
import { boardGroupOf, BOARD_GROUPS, BOARD_GROUP_LABEL } from '../../../surfaces/threads/master/boardModel'
import { threadKey } from '../../navigation/routes'
import { liveForecast, type Item } from './model'
import type { TileProps } from './Tile'

export function boardRows(item: Item) {
  const rows = item.children.flatMap((child) => {
    const { row } = child
    const group = boardGroupOf(row, { wait: row.wait?.kind ?? null, blocked: row.needsYou, between: row.job?.between })
    // The board is the pass now on, as the batch's count is (batchPass.ts): a thread finished in an earlier one is
    // in the whole count beside it and nowhere here.
    if (group === 'landed' && item.earlier.includes(threadKey(row.ref))) return []
    return [{ group, ref: row.ref, title: row.title, eta: liveForecast(child), weak: row.job?.weak }]
  })
  for (const child of item.pending) {
    const status = SessionStatusSchema.safeParse(child.status)
    const group = boardGroupOf({ status: status.success ? status.data : 'queued' }, { wait: null, blocked: false })
    rows.push({ group, ref: child.ref, title: child.title, eta: null, weak: undefined })
  }
  const rank = BOARD_GROUPS.map((g) => g.id)
  return rows.sort(
    (a, b) =>
      rank.indexOf(a.group) - rank.indexOf(b.group) ||
      (a.group === 'working' ? (a.eta?.at ?? Infinity) - (b.eta?.at ?? Infinity) : 0)
  )
}

export function MiniBoard({ item, now, inspect, panel }: Pick<TileProps, 'item' | 'now' | 'inspect'> & { panel: boolean }) {
  const rows = boardRows(item)
  return (
    <div className="ov-board">
      <dl className="ov-tallies">
        {BOARD_GROUPS.map(({ id, label }) => {
          const count = rows.filter((row) => row.group === id).length
          return (
            <div key={id}>
              <dt>{label}</dt>
              <dd data-group={count ? id : 'zero'}>{count}</dd>
            </div>
          )
        })}
      </dl>
      {panel &&
        rows.slice(0, 8).map(({ ref, title, group, eta, weak }) => (
          <ItemButton
            key={threadKey(ref)}
            className="ov-kid"
            tabIndex={-1}
            onClick={() => inspect(ref)}
            data-child-key={threadKey(ref)}
            aria-label={'Preview ' + title}
          >
            <span data-group={group}>{BOARD_GROUP_LABEL[group]}</span>
            <span className="truncate">{title}</span>
            {eta && <span>{weakRange(eta, weak, now) || '~' + dueClock(eta.at, now)}</span>}
          </ItemButton>
        ))}
    </div>
  )
}
