import { useEffect, useMemo, useRef, useState } from 'react'
import { BusyLabel, Button } from '@renderer/components/ui/button'
import { Spinner } from '@renderer/components/ui/spinner'
import { cn } from '@renderer/lib/cn'
import { reducedMotion } from '@renderer/lib/motion'
import { Bones } from '@renderer/components/bones'
import { BIG, Ending, InlinePress, Quiet } from '../frame'
import { ChevronLeft, ChevronRight } from '../icons'
import { dayWords, timeWords, wallOf, type Clock } from '../zone'
import { addDays, nextOpen, weekOf, weekStart, type Day } from './times'

/**
 * Next open times (the plan's pick for a booking page, §2.2): the soonest days' times are the page, as 44px buttons
 * under the visitor's own day headings, soonest first, more days loading as the list nears its end or on Later. A
 * week strip over them jumps and shows which days have any; a day with none says so and leads to the next that does,
 * never a dead end. A press on a time raises the confirm sheet (the caller's), the pressed time filling with `primary`.
 */

export type More = { loading: boolean; through: number; done: boolean; failed?: string | null; retried?: string | null }
/** The strip's line: the words seen, the next open time for a reader alone, Try again after a failed read, and the day
 * the strip marks (`day`) or the week it shows (`week`) the line belongs to. */
type Said = { seen: string; heard?: string; retry?: boolean; busy?: boolean; day?: string; week?: string }
/** A day or a week pressed in the strip; `back`, a week reached by Earlier week. */
type Ask = { date: string; week: boolean; back?: boolean }

type Props = {
  days: Day[]
  zone: string
  clock: Clock
  locale: string
  firstDay: number
  /** the visitor's today, `YYYY-MM-DD` */
  today: string
  picked: number | null
  onPick: (start: number) => void
  /** how far the times are loaded, and whether more may be */
  more: More
  onMore: () => void
  /** a line over the list ("That time is no longer open.") */
  note?: string | null
}

/** A change of zone regroups every day, so the strip starts again: no line or mark left from the old grouping. */
export function OpenTimes(props: Props) {
  return <Times key={props.zone} {...props} />
}

function Times({
  days,
  zone,
  clock,
  locale,
  firstDay,
  today,
  picked,
  onPick,
  more,
  onMore,
  note
}: Props) {
  const list = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const [week, setWeek] = useState(() => weekStart(days[0]?.date ?? today, firstDay))
  const [current, setCurrent] = useState<string | null>(days[0]?.date ?? null)
  // The strip's one line, and what it belongs to: the day the strip marks (`day`) or the week it shows (`week`). When
  // the strip leaves that, the line goes, so it never speaks of a day no longer in view.
  const [said, setSaid] = useState<Said | null>(null)
  const saidRef = useRef<Said | null>(null)
  const say = (line: Said | null) => {
    saidRef.current = line
    setSaid(line)
    // a line bound to the week shown, said while an earlier reveal still scrolls: the strip waits that scroll out, so
    // only the visitor's own scroll takes the line away
    if (line?.week && guided.current) guided.current = { date: null, until: guided.current.until }
  }
  // a day or a week pressed whose dates the service has not answered for yet: settled when the fetch lands
  const [asking, setAsking] = useState<Ask | null>(null)
  // a reveal's own scroll: the strip does not follow the days it passes on the way
  const guided = useRef<{ date: string | null; until: number } | null>(null)
  // A press that started a read (the strip's Try again, the foot's): the focus follows the read, onto the line or the
  // foot's words while it runs, then the first time it found or the press that is there after it. `after`, the last
  // day loaded when the foot's read began.
  const follow = useRef<{ from: 'strip' | 'foot'; after: string | null } | null>(null)
  const line = useRef<HTMLParagraphElement>(null)
  // Look further pressed on the empty month: when times come, the focus goes to the first
  const fromCard = useRef(false)
  const open = useMemo(() => new Set(days.map((d) => d.date)), [days])
  const throughDate = wallOf(zone, more.through).date
  // the read ends partway through `throughDate`: "through" names the last day it covered whole
  const fullDate = addDays(throughDate, -1)
  /** The service has answered for this date: from today to the day the loaded range ends in, that day not whole. */
  const answered = (date: string) => date >= today && date < throughDate
  const tomorrow = weekOf(today)[1]

  // The strip follows the list: the day at the top of the list is the day it marks.
  useEffect(() => {
    let frame = 0
    const follow = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const edge = (strip.current?.getBoundingClientRect().bottom ?? 0) + 8
        const sections = list.current?.querySelectorAll<HTMLElement>('[data-day]') ?? []
        for (const s of sections)
          if (s.getBoundingClientRect().bottom > edge) {
            const date = s.dataset.day!
            const g = guided.current
            if (g && date !== g.date && performance.now() < g.until) return
            guided.current = null
            const wk = weekStart(date, firstDay)
            setCurrent(date)
            setWeek(wk)
            const line = saidRef.current
            if (line && (line.day ? line.day !== date : line.week !== wk)) {
              saidRef.current = null
              setSaid(null)
              setAsking(null)
            }
            return
          }
      })
    }
    window.addEventListener('scroll', follow, { passive: true })
    return () => {
      window.removeEventListener('scroll', follow)
      cancelAnimationFrame(frame)
    }
  }, [firstDay])

  // More days load as the list nears its end, until a stretch comes back empty (then Look further asks).
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = end.current
    if (!el || more.done || more.loading || more.failed || typeof IntersectionObserver === 'undefined') return
    const watch = new IntersectionObserver((seen) => seen.some((e) => e.isIntersecting) && onMore(), { rootMargin: '600px 0px' })
    watch.observe(el)
    return () => watch.disconnect()
  }, [more.done, more.loading, more.failed, onMore, days.length])

  const reveal = (date: string) => {
    const section = list.current?.querySelector<HTMLElement>(`[data-day="${date}"]`)
    if (!section) return
    guided.current = { date, until: performance.now() + 1200 }
    const top = section.getBoundingClientRect().top + window.scrollY - (strip.current?.offsetHeight ?? 0) - 8
    window.scrollTo({ top, behavior: reducedMotion() ? 'auto' : 'smooth' })
    setCurrent(date)
    setWeek(weekStart(date, firstDay))
    section.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
  }
  const long = (date: string) => dayWords(date, locale).long
  const firstTime = (d: Day) => timeWords(d.slots[0]!, zone, clock, locale)

  /**
   * A day or a week pressed, said by what the service has answered (docs/DESIGN.md "The week strip's states"): one
   * with a time is shown with no line; one answered and empty says so and shows the next day with a time (going back,
   * the closest earlier); one not yet answered is "Checking …" while it is read, and "Couldn't check …" with Try again
   * when that failed. `landed`: the fetch it waited on has ended.
   */
  const resolve = (a: Ask, landed = false) => {
    const dates = a.week ? weekOf(a.date) : [a.date]
    const name = a.week ? `the week of ${dayWords(a.date, locale).monthDay}` : long(a.date)
    const inView = { week: weekStart(a.date, firstDay) }
    const fetch = (seen: string, failed: string) => {
      setAsking(a)
      if (landed && more.failed) return say({ seen: failed, retry: true, ...inView })
      say({ seen, busy: true, ...inView })
      if (!more.loading) onMore()
    }
    const showing = (seen: string, d: Day) => {
      setAsking(null)
      say({ seen: `${seen} Showing ${long(d.date)}.`, heard: `Its first open time is ${firstTime(d)}.`, day: d.date })
      reveal(d.date)
    }
    const first = dates.find((d) => open.has(d))
    if (first) {
      setAsking(null)
      say(null)
      return reveal(first)
    }
    if (dates.some((d) => d >= throughDate)) return fetch(`Checking ${name}…`, `Couldn’t check ${name}.`)
    const nothing = a.week ? `Nothing is open in ${name}` : `Nothing is open on ${name}`
    if (a.back) {
      // going back past an empty week goes to the closest earlier day with a time, never forward to the week just left
      const before = days.filter((d) => d.date < a.date).at(-1)
      if (before) return showing(`${nothing}.`, before)
      setAsking(null)
      return say({ seen: `${nothing}.`, ...inView })
    }
    const next = nextOpen(days, addDays(dates.at(-1)!, 1))
    if (next) return showing(`${nothing}.`, next)
    if (!more.done) return fetch(`${nothing}. Looking further.`, `${nothing}. Later times did not load.`)
    setAsking(null)
    say({ seen: `${nothing}, nor after it through ${long(fullDate)}.`, ...inView })
  }
  const toWeek = (start: string, back = false) => {
    // the visitor moved on: a read the foot started no longer takes the focus when it lands
    follow.current = null
    setWeek(start)
    resolve({ date: start, week: true, back })
  }

  // Times came after Look further on the empty month: the list replaces the card, the strip goes to its first day and
  // marks it, and the focus goes to its first time.
  if (current === null && days[0]) {
    setCurrent(days[0].date)
    setWeek(weekStart(days[0].date, firstDay))
  }
  useEffect(() => {
    if (!fromCard.current || !days.length) return
    fromCard.current = false
    list.current?.querySelector<HTMLButtonElement>('[data-start]')?.focus()
  }, [days.length])

  // The focus follows a read the visitor started (see `follow`): never left on a press that went.
  useEffect(() => {
    const f = follow.current
    if (!f) return
    if (f.from === 'strip') {
      if (said?.retry) return void ((follow.current = null), line.current?.querySelector('button')?.focus())
      // a day found was revealed, and the reveal focused its first time
      if (!said) return void (follow.current = null)
      line.current?.focus()
      if (!asking) follow.current = null
      return
    }
    if (more.loading) return void end.current?.querySelector<HTMLElement>('[data-foot-words]')?.focus()
    follow.current = null
    const found = days.find((d) => f.after === null || d.date > f.after)
    if (found) return void list.current?.querySelector<HTMLButtonElement>(`[data-day="${found.date}"] [data-start]`)?.focus()
    end.current?.querySelector('button')?.focus()
  }, [said, asking, more.loading, more.failed, days])
  // The fetch a pressed day or week waited on has landed: the line says what is true now. After the focus follower,
  // so a day it reveals keeps the focus the reveal gave it.
  useEffect(() => {
    if (asking && !more.loading) resolve(asking, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asking, more.loading, more.failed, days])

  const footPress = () => {
    follow.current = { from: 'foot', after: days.at(-1)?.date ?? null }
    onMore()
  }
  const firstWeek = weekStart(today, firstDay)

  // Nothing open at all: the page's one empty state, no strip of dead days over it. It stays while Look further works,
  // its press turning in place, so the focus stays on it.
  if (!days.length && more.done)
    return (
      <div className="flex min-w-0 flex-col">
        {note ? <p className="text-sm leading-[22px] text-foreground">{note}</p> : null}
        <Ending
          side
          title={throughDate <= addDays(today, 32) ? 'Nothing is open in the next 31 days' : `Nothing is open through ${long(fullDate)}`}
          // a Look further that failed says so here, where it was pressed, and its press tries again
          line={more.failed ? <span className="text-destructive">{more.failed}</span> : undefined}
          action={
            <Button variant="secondary" className={cn(BIG, 'aria-disabled:opacity-50')} disabled={more.loading} focusableWhenDisabled onClick={() => ((fromCard.current = true), onMore())}>
              <BusyLabel busy={more.loading} label={more.failed ? 'Try again' : 'Look further'} busyLabel="Looking further" />
            </Button>
          }
        />
      </div>
    )

  return (
    <div className="flex min-w-0 flex-col">
      <div ref={strip} data-meet-strip="" className="sticky top-0 z-10 -mx-1 bg-background px-1 pt-1 pb-2">
        <div className="grid grid-cols-[2rem_repeat(7,minmax(0,1fr))_2rem] items-center gap-0.5 pointer-coarse:grid-cols-[2.75rem_repeat(7,minmax(0,1fr))_2.75rem]">
          <Button variant="ghost" size="icon" className="size-8 pointer-coarse:size-11" aria-label="Earlier week" disabled={week <= firstWeek} onClick={() => toWeek(addDays(week, -7), true)}>
            <ChevronLeft />
          </Button>
          {weekOf(week).map((date) => {
            const has = open.has(date)
            const past = date < today
            const w = dayWords(date, locale)
            return (
              <Button
                key={date}
                variant="ghost"
                disabled={past}
                aria-current={current === date ? 'date' : undefined}
                // "nothing open" only where the service has answered: a day past the loaded range is not yet known
                aria-label={`${w.long}${has || !answered(date) ? '' : ', nothing open'}`}
                onClick={() => {
                  follow.current = null
                  resolve({ date, week: false })
                }}
                className="h-13 w-full max-w-12 flex-col gap-0 justify-self-center px-0 text-[11px] leading-[14px] font-normal text-muted-foreground aria-[current=date]:bg-muted disabled:opacity-40 pointer-coarse:h-14"
              >
                <span aria-hidden>{w.weekday.slice(0, 1)}</span>
                <span aria-hidden className={cn('text-[15px] leading-[22px] tabular-nums', has ? 'font-medium text-foreground' : 'text-muted-foreground')}>
                  {w.day}
                </span>
                {/* a day with times wears a dot: weight and colour are not the only sign */}
                <span aria-hidden className={cn('mt-0.5 size-1 rounded-full', has ? 'bg-foreground' : 'bg-transparent')} />
              </Button>
            )
          })}
          <Button variant="ghost" size="icon" className="size-8 pointer-coarse:size-11" aria-label="Later week" onClick={() => toWeek(addDays(week, 7))}>
            <ChevronRight />
          </Button>
        </div>
        <p ref={line} tabIndex={-1} aria-live="polite" className={cn('text-[13px] leading-5 text-pretty text-muted-foreground outline-none', said ? 'mt-2' : 'sr-only')}>
          {/* a read under way looks the same wherever the page says it: the foot's spinner */}
          {said?.busy ? <Spinner aria-hidden className="me-1.5 inline-block size-3.5 align-[-2px]" /> : null}
          <span className={said?.retry ? 'text-destructive' : undefined}>{said?.seen}</span>
          {said?.heard ? <span className="sr-only"> {said.heard}</span> : null}
          {said?.retry ? (
            <>
              {' '}
              <InlinePress
                onClick={() => {
                  if (!asking) return
                  follow.current = { from: 'strip', after: null }
                  resolve(asking)
                }}
              >
                Try again
              </InlinePress>
            </>
          ) : null}
        </p>
      </div>
      {note ? <p className="mt-3 mb-4 text-sm leading-[22px] text-foreground">{note}</p> : null}
      <div ref={list} className="flex flex-col">
        {days.map((d) => {
          const w = dayWords(d.date, locale)
          return (
            <section key={d.date} data-day={d.date} aria-labelledby={`day-${d.date}`} className="mt-5 scroll-mt-24 first:mt-3">
              <h2 id={`day-${d.date}`} className="flex items-baseline gap-2 text-sm leading-5 font-semibold text-foreground">
                {w.long}
                {d.date === today ? <span className="text-xs font-normal text-muted-foreground">Today</span> : d.date === tomorrow ? <span className="text-xs font-normal text-muted-foreground">Tomorrow</span> : null}
              </h2>
              <div className="mt-2 grid grid-cols-3 gap-2 md:grid-cols-4">
                {d.slots.map((s) => {
                  const words = timeWords(s, zone, clock, locale)
                  return (
                    <Button
                      key={s}
                      variant="outline"
                      aria-pressed={picked === s}
                      aria-label={`${w.long}, ${words}`}
                      data-start={s}
                      // a time pressed is the visitor moving on: the strip's line and any check it waits on go
                      onClick={() => {
                        say(null)
                        setAsking(null)
                        onPick(s)
                      }}
                      className="h-11 rounded-lg border-(--meet-edge) text-[15px] font-normal tabular-nums transition-[background-color,border-color,color,scale] duration-(--dur-fast) active:scale-[0.97] aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:font-medium aria-pressed:text-primary-foreground motion-reduce:active:scale-100"
                    >
                      {words}
                    </Button>
                  )
                })}
              </div>
            </section>
          )
        })}
      </div>
      <div ref={end} className="mt-6 flex flex-col items-start gap-2">
        {/* a read the strip's line speaks of, under way or failed with its Try again, is said there alone */}
        {(more.failed && said?.retry) || (more.loading && asking) ? null : more.failed ? (
          <Quiet className="text-[13px] leading-5 text-destructive">
            {more.failed} <InlinePress onClick={footPress}>Try again</InlinePress>
          </Quiet>
        ) : more.loading ? (
          <span data-foot-words="" tabIndex={-1} className="inline-flex items-center gap-2 text-[13px] leading-5 text-muted-foreground outline-none">
            <Spinner aria-hidden className="size-3.5" />
            Finding later times
          </span>
        ) : more.done ? (
          <Quiet className="text-[13px] leading-5">
            Nothing more is open through <span className="whitespace-nowrap">{long(fullDate)}.</span> <InlinePress onClick={footPress}>Look further</InlinePress>
          </Quiet>
        ) : (
          <Button variant="outline" className={cn(BIG, 'w-full')} onClick={footPress}>
            <BusyLabel busy={false} label="Later times" />
          </Button>
        )}
      </div>
    </div>
  )
}


/**
 * On a phone, a time pressed low on the screen is brought up under the strip before the sheet rises over the bottom of
 * it, so the time chosen stays in view; one high enough is left where it is. At once, since the sheet then holds the
 * page still.
 */
export function clearOfSheet(start: number, o: { heading?: boolean } = {}): void {
  const el = document.querySelector<HTMLElement>(`[data-start="${start}"]`)
  if (!el) return
  const top = el.getBoundingClientRect().top
  const strip = document.querySelector<HTMLElement>('[data-meet-strip]')?.offsetHeight ?? 0
  if (top < window.innerHeight * 0.3) return
  // `heading`: a time opened from a link keeps its day's heading in view under the strip, not clipped behind it
  // (when the time is in the day's first two rows; lower, the time itself goes under the strip, clear of the sheet)
  const section = o.heading ? el.closest<HTMLElement>('[data-day]') : null
  const head = section?.getBoundingClientRect().top
  const at = head !== undefined && top - head < 120 ? head - 4 : top - 12
  window.scrollTo({ top: window.scrollY + at - strip, behavior: 'auto' })
}

/** The open times while their first stretch loads (bones of the strip and two days), or when it failed (Retry). */
export function TimesPending({ failed, busy, onRetry }: { failed?: string | null; busy?: boolean; onRetry: () => void }) {
  // Retry keeps the card while it works, its press turning in place with the focus on it
  if (failed)
    return (
      <Ending
        title="The open times did not load"
        line={busy ? undefined : failed}
        action={
          <Button variant="secondary" className={cn(BIG, 'aria-disabled:opacity-50')} disabled={busy} focusableWhenDisabled onClick={onRetry}>
            <BusyLabel busy={!!busy} label="Retry" busyLabel="Retrying" />
          </Button>
        }
      />
    )
  return (
    <Bones label="Loading open times">
      <div className="flex flex-col">
        <div className="grid grid-cols-[2rem_repeat(7,minmax(0,1fr))_2rem] gap-0.5 pb-2">
          <span />
          {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, k) => (
            <span key={k} className="flex h-13 flex-col items-center justify-center text-[11px] leading-[14px]">
              {d}
              <span className="text-[15px] leading-[22px]">{14 + k}</span>
            </span>
          ))}
        </div>
        {['Monday, December 14', 'Tuesday, December 15'].map((d) => (
          <div key={d} className="mt-5 flex flex-col">
            <span className="text-sm leading-5 font-semibold">{d}</span>
            <div className="mt-2 grid grid-cols-3 gap-2 md:grid-cols-4">
              {['10:00 AM', '10:30 AM', '2:00 PM', '3:30 PM'].map((t) => (
                <span key={t} className="h-11 rounded-lg border border-input" />
              ))}
            </div>
          </div>
        ))}
      </div>
    </Bones>
  )
}
