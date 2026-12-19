import { JumpList } from '../../../chrome/JumpList'
import { Button } from '../../../components/ui/button'
import { ItemButton } from '../../../components/ui/item'
import { ROW_CONTROLS, ROW_HOLDS, ROW_OPEN, ROW_SHOWS } from '../../../components/ui/press'
import { STATUS_COLUMN } from '../../../components/ui/status'
import { cn } from '../../../lib/cn'
import { EmptyState } from '../../../surfaces/SurfaceSkeleton'
import { byState, OPEN, RELEASES, timesWords, type Ask } from './asks'
import { AskDetail, AskMark, AsksHead, Place, ReturnLine, sceneAsks, sharedScene, Shell, ThreadName, Thumb, type Scene } from './parts'

const LOOK = 'C, a timeline by release'
const CURRENT = 'rounded-md aria-[current=true]:bg-muted aria-[current=true]:hover:bg-muted'

/** An ask not out yet: where it stands, his words, who has it, how often he has said it. */
function OpenRow({ ask, all, current }: { ask: Ask; all: boolean; current: boolean }) {
  return (
    <li aria-current={current || undefined}
      className={cn('grid min-h-9 items-center gap-x-3 px-2 py-1', all ? 'grid-cols-[6rem_minmax(0,1fr)_6.5rem_10rem_4rem_3.5rem]' : 'grid-cols-[6rem_minmax(0,1fr)_12rem_4rem_3.5rem]',
        'max-[760px]:grid-cols-[minmax(0,1fr)_auto] max-[760px]:py-2', ROW_HOLDS, CURRENT)}>
      <ItemButton data-row-open="" data-go="open" aria-label={ask.words} className={ROW_OPEN} />
      <AskMark ask={ask} className={cn('max-[760px]:order-3', STATUS_COLUMN, ROW_SHOWS)} />
      <span className={cn('truncate max-[760px]:line-clamp-2 max-[760px]:whitespace-normal', ask.fresh && 'font-semibold', ROW_SHOWS)}>{ask.words}</span>
      {all && <Place ask={ask} className={cn('text-xs text-muted-foreground max-[760px]:hidden', ROW_SHOWS)} />}
      <ThreadName thread={ask.thread} className={cn('text-xs text-muted-foreground max-[760px]:hidden', ROW_SHOWS)} />
      <span className={cn('text-end text-xs font-medium max-[760px]:order-2', ROW_SHOWS)}>{timesWords(ask.times)}</span>
      <span className={cn('text-end text-xs tabular-nums text-muted-foreground max-[760px]:order-4', ROW_SHOWS)}>{ask.since}</span>
    </li>
  )
}

/** An ask that went out in a release: the picture that proves it first, and Still wrong on what has just shipped. */
function ShippedRow({ ask, newest, current }: { ask: Ask; newest: boolean; current: boolean }) {
  return (
    <li aria-current={current || undefined} className={cn('flex items-center gap-3 px-2 py-2', ROW_HOLDS, CURRENT)}>
      <ItemButton data-row-open="" data-go="open" aria-label={ask.words} className={ROW_OPEN} />
      <span className={cn('w-22 shrink-0 max-[760px]:w-16', ROW_SHOWS)}><Thumb ask={ask} className="rounded-md" /></span>
      <span className={cn('flex min-w-0 flex-1 flex-col gap-0.5', ROW_SHOWS)}>
        <span className="truncate max-[760px]:line-clamp-2 max-[760px]:whitespace-normal">{ask.words}</span>
        <ThreadName thread={ask.thread} className="text-xs text-muted-foreground" />
      </span>
      <span className={cn('w-16 shrink-0 text-end text-xs font-medium max-[760px]:w-auto', ROW_SHOWS)}>{timesWords(ask.times)}</span>
      <span className="flex w-24 shrink-0 justify-end max-[760px]:hidden">
        {newest && <Button variant="ghost" size="sm" data-go="wrong" className={cn('text-muted-foreground', ROW_CONTROLS)}>Still wrong</Button>}
      </span>
    </li>
  )
}

function Head({ name, day, lead, note }: { name: string; day?: string; lead?: React.ReactNode; note?: string }) {
  return (
    <h3 className="flex min-h-8 items-center gap-1.5 border-b border-border px-2 pb-1">
      {lead}
      <span className="flex min-w-0 flex-col">
        <span className="font-semibold tabular-nums">{name}</span>
        {note && <span className="text-xs font-normal text-muted-foreground">{note}</span>}
      </span>
      <span className="ms-auto self-start text-xs leading-5 font-normal tabular-nums text-muted-foreground">{day}</span>
    </h3>
  )
}

export function TimelineLook({ scene }: { scene: Scene }) {
  const shared = sharedScene(LOOK, scene)
  if (shared) return shared
  const { asks, scope, open, all } = sceneAsks(scene)
  const opened = asks.find(ask => ask.id === open)
  const detail = scene === 'open' || scene === 'wrong'
  const waiting = OPEN.flatMap(state => byState(asks, state))
  const dropped = byState(asks, 'dropped')
  const releases = RELEASES.filter(release => all || release.workspace === 'Garden')
    .map(release => ({ ...release, asks: asks.filter(ask => ask.state === 'shipped' && ask.release === release.name), back: asks.filter(ask => ask.state !== 'shipped' && ask.state !== 'dropped' && ask.release === release.name).length }))
    .filter(release => release.asks.length || release.back)
  const backWords = (back: number): string | undefined => (back ? `${back} came back` : undefined)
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
            <JumpList
              label="Releases"
              active="open"
              onJump={() => {}}
              className="w-44 shrink-0 overflow-y-auto border-e border-border p-2 max-[960px]:hidden"
              groups={[{
                label: null,
                items: [
                  { key: 'open', label: 'Not out yet', trailing: waiting.length },
                  ...releases.map(release => ({
                    key: release.name, name: release.name, trailing: release.day,
                    label: <span className="flex items-center gap-1.5 tabular-nums">{all && release.asks[0] ? <Place ask={release.asks[0]} className="[&>span]:hidden" /> : null}{release.name}</span>
                  })),
                  ...(dropped.length ? [{ key: 'dropped', label: 'Dropped', trailing: dropped.length }] : [])
                ]
              }]}
            />
            <div className={cn('flex min-w-0 flex-1 flex-col gap-5 overflow-y-auto px-3 py-3', detail && 'max-[760px]:hidden')}>
              <section className="flex flex-col gap-1">
                <Head name="Not out yet" />
                <ul className="flex flex-col">{waiting.map(ask => <OpenRow key={ask.id} ask={ask} all={all} current={ask.id === open} />)}</ul>
              </section>
              {releases.map((release, index) => (
                <section key={release.name} className="flex flex-col gap-1">
                  <Head name={release.name} day={release.day} note={backWords(release.back)} lead={all && release.asks[0] ? <Place ask={release.asks[0]} className="text-muted-foreground" /> : undefined} />
                  <ul className="flex flex-col">{release.asks.map(ask => <ShippedRow key={ask.id} ask={ask} newest={index === 0} current={ask.id === open} />)}</ul>
                </section>
              ))}
              {dropped.length > 0 && (
                <section className="flex flex-col gap-1">
                  <Head name="Dropped" />
                  <ul className="flex flex-col">
                    {dropped.map(ask => (
                      <li key={ask.id} className={cn('flex min-h-9 flex-col justify-center px-2 py-1', ROW_HOLDS, CURRENT)}>
                        <ItemButton data-row-open="" data-go="open" aria-label={ask.words} className={ROW_OPEN} />
                        <span className={cn('truncate', ROW_SHOWS)}>{ask.words}</span>
                        <span className={cn('truncate text-xs text-muted-foreground', ROW_SHOWS)}>{ask.why}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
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
