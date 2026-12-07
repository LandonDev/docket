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

export type More = { loading: boolean; through: number; done: boolean; failed?: string | null }

export function OpenTimes({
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
}: {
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
}) {
  const list = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const [week, setWeek] = useState(() => weekStart(days[0]?.date ?? today, firstDay))
  const [current, setCurrent] = useState<string | null>(days[0]?.date ?? null)
  // what the strip says of a day with nothing: the words seen, and the next open time for a reader alone (the list
  // already shows it, that day lit in the strip)
  const [said, setSaid] = useState<{ seen: string; heard?: string; retry?: boolean } | null>(null)
  // a day or a week with nothing, asked past the loaded range: the strip's line waits on the fetch, then says what it found
  const [asking, setAsking] = useState<{ date: string; week: boolean } | null>(null)
  const open = useMemo(() => new Set(days.map((d) => d.date)), [days])
  const throughDate = wallOf(zone, more.through).date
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
            setCurrent(date)
            setWeek(weekStart(date, firstDay))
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
    // the visitor moved on: a further look still out no longer moves the list when it ends
    setAsking(null)
    const section = list.current?.querySelector<HTMLElement>(`[data-day="${date}"]`)
    if (!section) return
    const top = section.getBoundingClientRect().top + window.scrollY - (strip.current?.offsetHeight ?? 0) - 8
    window.scrollTo({ top, behavior: reducedMotion() ? 'auto' : 'smooth' })
    setCurrent(date)
    setWeek(weekStart(date, firstDay))
    section.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
  }
  const long = (date: string) => dayWords(date, locale).long
  const firstTime = (d: Day) => timeWords(d.slots[0]!, zone, clock, locale)

  /** A day with nothing open: said, and the next day that has a time is shown. */
  const nothingOn = (date: string) => {
    setAsking(null)
    const next = nextOpen(days, date)
    if (next) {
      // why the strip's mark moved, said where it is seen: the day asked for, and the day shown in its place
      setSaid({ seen: `Nothing is open on ${long(date)}. Showing ${long(next.date)}.`, heard: `Its first open time is ${firstTime(next)}.` })
      reveal(next.date)
    } else if (!more.done) {
      setSaid({ seen: `Nothing is open on ${long(date)}. Looking further.` })
      setAsking({ date, week: false })
      onMore()
    } else setSaid({ seen: `Nothing is open on ${long(date)}, nor after it through ${long(throughDate)}.` })
  }
  const toWeek = (start: string, back = false) => {
    setAsking(null)
    setWeek(start)
    const first = weekOf(start).find((d) => open.has(d))
    if (first) {
      setSaid(null)
      reveal(first)
      return
    }
    // going back past an empty week goes to the closest earlier day with a time, never forward to the week just left
    if (back) {
      const before = days.filter((d) => d.date < start).at(-1)
      if (before) {
        setSaid({ seen: `Nothing is open that week. Showing ${long(before.date)}.`, heard: `Its first open time is ${firstTime(before)}.` })
        reveal(before.date)
      } else setSaid({ seen: 'Nothing is open that week.' })
      return
    }
    const next = nextOpen(days, start)
    if (next) {
      // the same rule as a day with nothing: the next open day is shown, and said
      setSaid({ seen: `Nothing is open that week. Showing ${long(next.date)}.`, heard: `Its first open time is ${firstTime(next)}.` })
      reveal(next.date)
      return
    }
    setSaid({ seen: more.done ? `Nothing is open that week, nor after it through ${long(throughDate)}.` : 'Nothing is open that week. Looking further.' })
    if (!more.done) {
      setAsking({ date: start, week: true })
      onMore()
    }
  }

  // The fetch a day or a week asked for has ended: the first open day it found is shown and named; an empty stretch is
  // said as far as it was searched; a failure is said with Try again, where the visitor is looking.
  useEffect(() => {
    if (!asking) return
    const what = asking.week ? 'that week' : `on ${long(asking.date)}`
    // Try again pressed: the line looks further again
    if (more.loading) return setSaid((s) => (s?.retry ? { seen: `Nothing is open ${what}. Looking further.` } : s))
    const next = nextOpen(days, asking.date)
    if (next) {
      setAsking(null)
      setSaid({ seen: `Nothing is open ${what}. Showing ${long(next.date)}.`, heard: `Its first open time is ${firstTime(next)}.` })
      reveal(next.date)
    } else if (more.failed) setSaid({ seen: `Nothing is open ${what}. Later times did not load.`, retry: true })
    else {
      setAsking(null)
      setSaid({ seen: `Nothing is open ${what}, nor after it through ${long(throughDate)}.` })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asking, more.loading, more.failed, days])
  const firstWeek = weekStart(today, firstDay)

  // Nothing open at all: the page's one empty state, no strip of dead days over it.
  if (!days.length && more.done && !more.loading)
    return (
      <div className="flex min-w-0 flex-col">
        {note ? <p className="text-sm leading-[22px] text-foreground">{note}</p> : null}
        <Ending
          side
          title={throughDate <= addDays(today, 32) ? 'Nothing is open in the next 31 days' : `Nothing is open through ${long(throughDate)}`}
          // a Look further that failed says so here, where it was pressed, and its press tries again
          line={more.failed ? <span className="text-destructive">{more.failed}</span> : undefined}
          action={
            <Button variant="secondary" className={BIG} onClick={onMore}>
              {more.failed ? 'Try again' : 'Look further'}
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
                aria-label={`${w.long}${has ? '' : ', nothing open'}`}
                onClick={() => (has ? reveal(date) : nothingOn(date))}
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
        <p aria-live="polite" className={cn('text-[13px] leading-5 text-pretty text-muted-foreground', said ? 'mt-2' : 'sr-only')}>
          {said?.seen}
          {said?.heard ? <span className="sr-only"> {said.heard}</span> : null}
          {said?.retry ? (
            <>
              {' '}
              <InlinePress onClick={onMore}>Try again</InlinePress>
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
                      onClick={() => onPick(s)}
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
        {/* a failure the strip's line says, with its Try again, is said there alone */}
        {more.failed && said?.retry ? null : more.failed ? (
          <Quiet className="text-[13px] leading-5 text-destructive">
            {more.failed} <InlinePress onClick={onMore}>Try again</InlinePress>
          </Quiet>
        ) : more.done ? (
          <Quiet className="text-[13px] leading-5">
            Nothing more is open through <span className="whitespace-nowrap">{long(throughDate)}.</span> <InlinePress onClick={onMore}>Look further</InlinePress>
          </Quiet>
        ) : more.loading ? (
          <span className="inline-flex items-center gap-2 text-[13px] leading-5 text-muted-foreground">
            <Spinner aria-hidden className="size-3.5" />
            Finding later times
          </span>
        ) : (
          <Button variant="outline" className={cn(BIG, 'w-full')} onClick={onMore}>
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
export function TimesPending({ failed, onRetry }: { failed?: string | null; onRetry: () => void }) {
  if (failed)
    return (
      <Ending
        title="The open times did not load"
        line={failed}
        action={
          <Button variant="secondary" className={BIG} onClick={onRetry}>
            Retry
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
