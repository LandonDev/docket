import { memo, type ReactNode, useId } from 'react'
import { dueClock, weakRange } from '@shared/etaWords'
import { PanelRight } from '../../../chrome/icons'
import { Button } from '../../../components/ui/button'
import { ItemButton } from '../../../components/ui/item'
import { StatusMark } from '../../../components/ui/status'
import { duration, dayTime } from '../../../lib/duration'
import { sameData } from '../../../lib/keptValue'
import { ModelMark } from '../../../surfaces/threads/ModelMark'
import type { ThreadRef } from '../../ports'
import { liveForecast, type Item } from './model'
import { Title, previewKeyDown } from './Thread'
import { MiniBoard } from './MiniBoard'
import { facts, timingStatus, useMasterNeed } from './facts'

export type TileProps = {
  item: Item
  now: number
  visible: boolean
  active?: boolean
  twoRows?: boolean
  open: (item: Item) => void
  inspect: (ref: ThreadRef) => void
}

function Finish({ item, now, elapsed, panel }: Pick<TileProps, 'item' | 'now'> & { elapsed: boolean; panel: boolean }) {
  const { row } = item
  const eta = liveForecast(item)
  const percent = eta && row.estimatedPercent
  const status = timingStatus(item)
  const state = panel && status === 'Offline' ? null : status
  const when = eta
    ? weakRange(eta, row.job?.weak, now) || '~' + dueClock(eta.at, now)
    : item.state === 'Finished'
      ? dayTime(row.updatedAt, now)
      : !status && item.state === 'Running'
        ? 'No estimate'
        : null
  if (!state && !when && !elapsed) return null
  return (
    <div className="ov-finish">
      {state && <span>{state}</span>}
      {elapsed && <span>{duration(row.activeElapsed!)}</span>}
      {percent != null && (
        <>
          <strong className="text-foreground">{percent}%</strong>
          <span className="ov-bar">
            <span style={{ width: percent + '%' }} />
          </span>
        </>
      )}
      {when && <span>{when}</span>}
    </div>
  )
}

export const Tile = memo(
  function Tile({
    item,
    now,
    visible,
    active,
    twoRows,
    open,
    inspect,
    status,
    children
  }: TileProps & { status?: string; children?: ReactNode }) {
    const { row, space, project } = item
    const id = useId()
    const need = useMasterNeed(item, now, visible)
    const lines = facts(item, need, status)
    const preview = () => inspect(row.ref)
    return (
      <div
        className="ov-tile"
        data-panel={!!children || undefined}
        data-two={twoRows || undefined}
        data-active={active || undefined}
      >
        <ItemButton
          className="ov-hit"
          data-overview-key={item.key}
          aria-labelledby={id}
          aria-describedby={id + '-facts'}
          onClick={() => open(item)}
          aria-keyshortcuts="Space"
          onKeyDown={(e) => previewKeyDown(e, preview)}
        />
        <div className="ov-head">
          <div id={id}>
            <Title item={item} />
          </div>
          <Button size="icon-sm" variant="ghost" tabIndex={-1} aria-label={'Preview ' + row.title} onClick={preview}>
            <PanelRight />
          </Button>
          <div className="ov-place">
            <span className="truncate">
              {space.name}
              {project && project !== space.name && ' / ' + project}
            </span>
            <ModelMark meta={row} />
          </div>
        </div>
        <div className="ov-panel">
          <div className="ov-summary">
            <div className="ov-facts" id={id + '-facts'}>
              {lines.mark && <StatusMark state={lines.mark} detail={lines.reason} />}
              {lines.status && <span className="line-clamp-2 break-words">{lines.status}</span>}
              {lines.busy && (
                <div className="ov-busy">
                  <StatusMark state="working" word={false} />
                  <span className="truncate">{lines.busy}</span>
                  {row.activeElapsed != null && <span>{duration(row.activeElapsed)}</span>}
                </div>
              )}
              <Finish item={item} now={now} panel={!!children} elapsed={!lines.busy && row.activeElapsed != null} />
            </div>
            {row.isMaster && <MiniBoard {...{ item, now, inspect }} panel={!!children} />}
          </div>
          {children}
        </div>
      </div>
    )
  },
  (a, b) => !a.children && !b.children && sameData(a, b)
)
