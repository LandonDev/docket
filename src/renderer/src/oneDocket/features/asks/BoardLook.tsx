import { Button } from '../../../components/ui/button'
import { ItemButton } from '../../../components/ui/item'
import { ROW_CONTROLS, ROW_HOLDS, ROW_OPEN, ROW_SHOWS } from '../../../components/ui/press'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '../../../components/ui/sheet'
import { Tabs, TabsList, TabsTrigger } from '../../../components/ui/tabs'
import { cn } from '../../../lib/cn'
import { EmptyState } from '../../../surfaces/SurfaceSkeleton'
import { byState, RELEASES, STATE_MARK, STATES, timesWords, type Ask, type AskState } from './asks'
import { AskDetail, AskMark, AsksHead, Place, sceneAsks, sharedScene, Shell, ThreadName, Thumb, type Scene } from './parts'

const LOOK = 'B, a board by state'

/** One ask on the board: its picture where it has one, his words, where it is, and the column's one fact at its foot. */
function Tile({ ask, all, newest }: { ask: Ask; all: boolean; newest: boolean }) {
  const times = timesWords(ask.times)
  const shipped = ask.state === 'shipped'
  return (
    <li className={cn('flex flex-col gap-2 rounded-xl bg-card p-2', ROW_HOLDS)}>
      <ItemButton data-row-open="" data-go="open" aria-label={ask.words} className={ROW_OPEN} />
      {ask.proof && <span className={ROW_SHOWS}><Thumb ask={ask} className="aspect-[2/1]" /></span>}
      <div className={cn('flex flex-col gap-1 px-1 pb-0.5', ROW_SHOWS)}>
        <span className={cn('line-clamp-3', ask.fresh && 'font-semibold')}>{ask.words}</span>
        {ask.why && <span className="text-xs text-muted-foreground">{ask.why}</span>}
        {all && <Place ask={ask} project className="text-xs text-muted-foreground" />}
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          <ThreadName thread={ask.thread} className="flex-1" />
          {!shipped && <span className="shrink-0 tabular-nums">{ask.since}</span>}
        </span>
      </div>
      {(times || (shipped && newest)) && (
        <div className="flex min-h-6 items-center px-1">
          <span className={cn('text-xs font-medium', ROW_SHOWS)}>{times}</span>
          {shipped && newest && <Button variant="ghost" size="xs" data-go="wrong" className={cn('ms-auto -me-1 text-muted-foreground', ROW_CONTROLS)}>Still wrong</Button>}
        </div>
      )}
    </li>
  )
}

/** A column's tiles. Shipped is parted by release, the newest first, so the foot's Still wrong stands on what just went out. */
function Tiles({ asks, state, all }: { asks: Ask[]; state: AskState; all: boolean }) {
  const rows = byState(asks, state)
  if (state !== 'shipped') return <ul className="flex flex-col gap-2">{rows.map(ask => <Tile key={ask.id} ask={ask} all={all} newest={false} />)}</ul>
  const releases = RELEASES.filter(release => rows.some(ask => ask.release === release.name))
  return (
    <div className="flex flex-col gap-4">
      {releases.map((release, index) => {
        const mine = rows.filter(ask => ask.release === release.name)
        return (
          <section key={release.name} className="flex flex-col gap-2">
            <h4 className="flex h-5 items-center gap-1.5 px-1 text-xs text-muted-foreground">
              {all && <Place ask={mine[0]} />}
              <span className="font-medium tabular-nums">{release.name}</span>
              <span className="ms-auto tabular-nums">{release.day}</span>
            </h4>
            <ul className="flex flex-col gap-2">{mine.map(ask => <Tile key={ask.id} ask={ask} all={all} newest={index === 0 || (all && index < 2)} />)}</ul>
          </section>
        )
      })}
    </div>
  )
}

export function BoardLook({ scene }: { scene: Scene }) {
  const shared = sharedScene(LOOK, scene)
  if (shared) return shared
  const { asks, scope, open, all } = sceneAsks(scene)
  const opened = scene === 'open' || scene === 'wrong' ? asks.find(ask => ask.id === open) : undefined
  const count = (state: AskState): number => asks.filter(ask => ask.state === state).length
  // A narrow window shows one column at a time, under a line of tabs.
  const tab: AskState = scene === 'wrong' ? 'building' : STATES.find(state => count(state)) ?? 'heard'
  return (
    <Shell look={LOOK} scene={scene}>
      <div className="flex min-w-0 flex-1 flex-col">
        <AsksHead scope={scope} again={asks.filter(ask => ask.times > 1).length} />
        {asks.length === 0 ? (
          <EmptyState title="No asks yet" line="What you tell a master to change is listed here, with where it stands." />
        ) : (
          <>
            <div className="flex min-h-0 flex-1 gap-3 px-3 pt-2 max-[760px]:hidden">
              {STATES.map(state => (
                <section key={state} className="flex min-w-0 flex-1 flex-col">
                  <h3 className="flex h-8 shrink-0 items-center px-1"><AskMark ask={{ state } as Ask} detail={count(state) || undefined} className="text-[13px] font-semibold" /></h3>
                  <div className="min-h-0 flex-1 overflow-y-auto pb-3"><Tiles asks={asks} state={state} all={all} /></div>
                </section>
              ))}
            </div>
            <Tabs value={tab} className="min-h-0 flex-1 gap-0 min-[761px]:hidden">
              <TabsList variant="line" className="look-quiet h-9 w-full shrink-0 justify-start gap-2 overflow-x-auto border-b border-border px-3">
                {STATES.map(state => (
                  <TabsTrigger key={state} value={state} className="flex-none gap-1">
                    {STATE_MARK[state].word}<span className="font-normal tabular-nums">{count(state)}</span>
                  </TabsTrigger>
                ))}
              </TabsList>
              <div className="min-h-0 flex-1 overflow-y-auto p-3"><Tiles asks={asks} state={tab} all={all} /></div>
            </Tabs>
          </>
        )}
      </div>
      {opened && (
        <Sheet open>
          <SheetContent width={440}>
            <SheetHeader><SheetTitle>{opened.words}</SheetTitle></SheetHeader>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5"><AskDetail ask={opened} place={all} wrong={scene === 'wrong'} heading={false} /></div>
          </SheetContent>
        </Sheet>
      )}
    </Shell>
  )
}
