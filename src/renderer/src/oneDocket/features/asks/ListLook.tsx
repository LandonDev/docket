import { ItemButton } from '../../../components/ui/item'
import { ROW_PRESS } from '../../../components/ui/press'
import { cn } from '../../../lib/cn'
import { EmptyState } from '../../../surfaces/SurfaceSkeleton'
import { byState, STATES, timesWords, type Ask } from './asks'
import { AskDetail, AskMark, AsksHead, Place, ReturnLine, sceneAsks, sharedScene, Shell, ThreadName, Thumb, type Scene } from './parts'

const LOOK = 'A, a list by state'
const ROW = 'rounded-md border-0 text-[13px]/5 aria-[current=true]:bg-muted aria-[current=true]:hover:bg-muted ' + ROW_PRESS
// Ask, where it belongs, Thread, Asked, Since, Release, the picture: the same columns on every row, under one line of headings.
const columns = (all: boolean): string =>
  all ? 'grid-cols-[minmax(0,1fr)_9.5rem_9.5rem_4rem_3.5rem_3.5rem_2.5rem]' : 'grid-cols-[minmax(0,1fr)_5.5rem_12rem_4rem_3.5rem_3.5rem_2.5rem]'

function WideRow({ ask, all, current }: { ask: Ask; all: boolean; current: boolean }) {
  return (
    <ItemButton data-go="open" aria-current={current || undefined}
      className={cn(ROW, 'grid min-h-9 items-center gap-x-3 px-2 py-1 max-[760px]:hidden', columns(all))}>
      <span className="flex min-w-0 flex-col">
        <span className={cn('truncate', ask.fresh && 'font-semibold')}>{ask.words}</span>
        {ask.why && <span className="truncate text-xs text-muted-foreground">{ask.why}</span>}
      </span>
      {all ? <Place ask={ask} project className="text-xs text-muted-foreground" /> : <span className="truncate text-xs text-muted-foreground">{ask.project}</span>}
      <ThreadName thread={ask.thread} className="text-xs text-muted-foreground" />
      <span className="text-end text-xs font-medium">{timesWords(ask.times)}</span>
      <span className="text-end text-xs tabular-nums text-muted-foreground">{ask.since}</span>
      <span className="text-end text-xs tabular-nums text-muted-foreground">{ask.state === 'shipped' ? ask.release : ''}</span>
      <span className="w-10"><Thumb ask={ask} /></span>
    </ItemButton>
  )
}

function NarrowRow({ ask, all }: { ask: Ask; all: boolean }) {
  return (
    <ItemButton data-go="open" className={cn(ROW, 'flex flex-nowrap items-start gap-3 px-2 py-2 min-[761px]:hidden')}>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn('line-clamp-2', ask.fresh && 'font-semibold')}>{ask.words}</span>
        {ask.why
          ? <span className="truncate text-xs text-muted-foreground">{ask.why}</span>
          : all ? <Place ask={ask} className="text-xs text-muted-foreground" /> : <ThreadName thread={ask.thread} className="text-xs text-muted-foreground" />}
      </span>
      <span className="flex shrink-0 flex-col items-end gap-0.5 text-xs">
        <span className="min-h-5 font-medium leading-5">{timesWords(ask.times)}</span>
        <span className="tabular-nums text-muted-foreground">{ask.state === 'shipped' ? ask.release : ask.since}</span>
      </span>
    </ItemButton>
  )
}

function Heads({ all }: { all: boolean }) {
  const head = 'text-xs font-medium text-muted-foreground'
  return (
    <div className={cn('sticky top-0 z-10 grid h-8 shrink-0 items-center gap-x-3 border-b border-border bg-background px-5 max-[760px]:hidden', columns(all))}>
      <span className={head}>Ask</span>
      <span className={head}>{all ? 'Workspace' : 'Project'}</span>
      <span className={head}>Thread</span>
      <span className={cn(head, 'text-end')}>Asked</span>
      <span className={cn(head, 'text-end')}>Since</span>
      <span className={cn(head, 'text-end')}>Release</span>
      <span />
    </div>
  )
}

export function ListLook({ scene }: { scene: Scene }) {
  const shared = sharedScene(LOOK, scene)
  if (shared) return shared
  const { asks, scope, open, all } = sceneAsks(scene)
  const opened = asks.find(ask => ask.id === open)
  const detail = scene === 'open' || scene === 'wrong'
  return (
    <Shell look={LOOK} scene={scene}>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className={cn(detail && 'max-[760px]:hidden')}>
          <AsksHead scope={scope} again={asks.filter(ask => ask.times > 1).length} />
        </div>
        {asks.length === 0 ? (
          <EmptyState title="No asks yet" line="What you tell a master to change is listed here, with where it stands." />
        ) : (
          <div className="flex min-h-0 flex-1">
            <div className={cn('flex min-w-0 flex-1 flex-col overflow-y-auto', detail && 'max-[760px]:hidden')}>
              <Heads all={all} />
              <div className="flex flex-col gap-4 px-3 py-3">
                {STATES.map(state => {
                  const rows = byState(asks, state)
                  if (!rows.length) return null
                  return (
                    <section key={state} className="flex flex-col">
                      <h3 className="flex h-7 items-center px-2"><AskMark ask={rows[0]} detail={rows.length} /></h3>
                      {rows.map(ask => (
                        <div key={ask.id} className="contents">
                          <WideRow ask={ask} all={all} current={ask.id === open} />
                          <NarrowRow ask={ask} all={all} />
                        </div>
                      ))}
                    </section>
                  )
                })}
              </div>
            </div>
            {opened && (
              <aside className={cn('flex w-[400px] shrink-0 flex-col max-[1360px]:w-[360px] overflow-y-auto border-l border-border max-[760px]:w-auto max-[760px]:flex-1 max-[760px]:border-0', !detail && 'max-[760px]:hidden')}>
                <div className="min-[761px]:hidden"><ReturnLine /></div>
                <div className="p-4"><AskDetail ask={opened} place={all} wrong={scene === 'wrong'} /></div>
              </aside>
            )}
          </div>
        )}
      </div>
    </Shell>
  )
}
