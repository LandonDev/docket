import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent, type ReactNode, type RefObject } from 'react'
import { BusyLabel, Button } from '@renderer/components/ui/button'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@renderer/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@renderer/components/ui/dropdown-menu'
import { Spinner } from '@renderer/components/ui/spinner'
import { cn } from '@renderer/lib/cn'
import { bookingApi, faceUrl, patiently, WAIT_WORDS } from '../api'
import { firstDayOf } from '../board'
import { ConfirmSheet, HisClock, timesOf } from '../book/ConfirmSheet'
import { clearOfSheet, OpenTimes, TimesPending } from '../book/OpenTimes'
import { daysOf } from '../book/times'
import { useOpenTimes } from '../book/useOpenTimes'
import { BackPress, BIG, Column, Host, InlinePress, Nothing, Problem, Quiet, Unreachable, useWide } from '../frame'
import { Calendar, ChevronDown, Hourglass } from '../icons'
import { fragmentOf } from '../keep'
import { PageBones } from '../MeetApp'
import { arrivalOf, go, leaveArrival } from '../nav'
import { CopyLink } from '../poll/Sent'
import { ZonePicker } from '../poll/ZonePicker'
import type { BookingFront, PageType } from '../wire'
import { clockOf, dateWords, detectZone, firstName, hisZoneLine, knownZone, momentWords, pageLocale, timeWords, wallOf, zoneLong, type Clock } from '../zone'
import { googleLink, outlookLink } from './links'

/**
 * A booking's own page (`/d/<id>#k=<key>`, lasting; the key in the fragment alone): every state a booking takes, when
 * in both clocks, where (the meeting's link as a real link once made), who it is with, Add to calendar, and Move and
 * Cancel inside his rule. Arriving from Book it asks after the booking each second for up to 12 s while the calendar
 * is written, then plays its one moment: the tick draws, the words rise behind it; never on a reload.
 */

/** How long a new booking is watched for its calendar write, and how often. */
export const ARRIVAL_MS = 12_000
export const ARRIVAL_EVERY_MS = 1_000

type Step = { at: 'loading' } | { at: 'unreachable'; retrying: boolean } | { at: 'gone' } | { at: 'shown'; b: BookingFront }

const lang = () => navigator.language || 'en-US'
/** Still on its way: the booking's calendar write has not answered yet. */
export const unsettled = (b: BookingFront) => b.state === 'booking' || (b.state === 'booked' && b.calendar === 'pending')

export function DetailsPage({ id, every = ARRIVAL_EVERY_MS, within = ARRIVAL_MS }: { id: string; every?: number; within?: number }) {
  const key = fragmentOf(location.hash).k
  const api = useMemo(() => (key ? bookingApi(id, key) : null), [id, key])
  const [arrival] = useState(() => arrivalOf(id))
  useEffect(() => leaveArrival(id), [id])
  const [step, setStep] = useState<Step>(api ? { at: 'loading' } : { at: 'gone' })
  const [waiting, setWaiting] = useState(!!arrival && arrival.state === 'booking')
  const [view, setView] = useState<'details' | 'move'>('details')
  const [said, setSaid] = useState<string | null>(null)
  // after a move whose calendar update is still being written, the booking is asked again until it settles (a count,
  // so a second move starts the asking over)
  const [settling, setSettling] = useState(0)
  // After a move or a cancel the service accepted, the result is shown at once and the booking read again in place:
  // `asking` while that read runs, `failed` if it did not answer (the result stays, with Try again); `again`, a retry.
  const [refresh, setRefresh] = useState<{ at: 'idle' } | { at: 'asking'; again: boolean } | { at: 'failed' }>({ at: 'idle' })
  // where the focus goes after a change, as the part that had it goes: the title, or Reschedule on the way back
  const [focus, setFocus] = useState<{ on: 'title' | 'reschedule'; n: number } | null>(null)
  const focusOn = (on: 'title' | 'reschedule') => setFocus((f) => ({ on, n: (f?.n ?? 0) + 1 }))
  // Reads can cross (a slow first read, the arrival's asks): each is numbered, and an answer older than one shown is
  // dropped.
  const asked = useRef(0)
  const shown = useRef(0)
  const read = useCallback(async () => {
    const n = ++asked.current
    const r = await api!.read()
    if (n < shown.current) return null
    if (r.ok) shown.current = n
    return r
  }, [api])

  const load = useCallback(
    async (retrying = false) => {
      if (!api) return
      if (retrying) setStep({ at: 'unreachable', retrying: true })
      const r = await read()
      if (!r) return
      if (!r.ok) return setStep(r.code === 'gone' || r.code === 'session' ? { at: 'gone' } : { at: 'unreachable', retrying: false })
      document.title = r.value.title
      setStep({ at: 'shown', b: r.value })
      return r.value
    },
    [api, read]
  )

  useEffect(() => {
    void load()
  }, [load])

  /** A result the service accepted, shown before the read confirms it; any read begun before it is answered too late. */
  const apply = (b: BookingFront) => {
    shown.current = ++asked.current
    setStep({ at: 'shown', b })
  }
  /** The booking read again after a change, the page kept as it is meanwhile; a read that fails says so in a line. */
  const reread = async (again = false) => {
    setRefresh({ at: 'asking', again })
    const r = await read()
    // a newer read or change already answered: nothing of this one is left to say
    if (!r) return setRefresh({ at: 'idle' }), null
    if (!r.ok) return setRefresh({ at: 'failed' }), null
    setRefresh({ at: 'idle' })
    document.title = r.value.title
    setStep({ at: 'shown', b: r.value })
    if (unsettled(r.value)) setSettling((n) => n + 1)
    return r.value
  }

  // Arrived from Book, or just moved: asked again each second for up to 12 s while its calendar is being written.
  useEffect(() => {
    if ((!waiting && !settling) || !api) return
    const end = Date.now() + within
    let timer: ReturnType<typeof setTimeout>
    let stop = false
    const ask = async () => {
      const r = await read()
      if (stop) return
      if (r?.ok) setStep({ at: 'shown', b: r.value })
      if ((r?.ok && !unsettled(r.value)) || Date.now() >= end) return (setWaiting(false), setSettling(0))
      timer = setTimeout(ask, every)
    }
    timer = setTimeout(ask, every)
    return () => {
      stop = true
      clearTimeout(timer)
    }
  }, [waiting, settling, api, read, every, within])

  if (step.at === 'loading') return <PageBones label="Loading your booking" />
  if (step.at === 'unreachable') return <Unreachable retrying={step.retrying} onRetry={() => void load(true)} />
  // a key cut short opens nothing too: the visitor may well still have a booking
  if (step.at === 'gone' || !api) return <Nothing title="There is no booking here" line="Open the whole link from your booking. If it still shows this, ask the person you booked with." />

  const b = step.b
  if (view === 'move')
    return (
      <Move
        id={id}
        b={b}
        api={api}
        onBack={() => (setView('details'), focusOn('reschedule'))}
        onMoved={(start, zone) => {
          // the new time at once, with the rule and the calendar as the move leaves them; the read confirms it
          apply(movedTo(b, start))
          // named in the zone the new time was picked in
          setSaid(`Moved to ${momentWords(start, zone, clockOf(lang()), pageLocale(lang()))} ${zoneLong(zone, start, pageLocale(lang()))}.`)
          setView('details')
          focusOn('title')
          void reread()
        }}
      />
    )
  return (
    <Details
      id={id}
      b={b}
      api={api}
      waiting={waiting}
      arrived={!!arrival && !waiting && (b.state === 'booked' || b.state === 'booking')}
      said={said}
      fresh={!!arrival}
      refresh={refresh}
      focus={focus}
      onMove={() => (setSaid(null), setView('move'))}
      onCancelled={() => {
        apply({ ...b, state: 'cancelled', cancelledBy: 'visitor' })
        setSaid(null)
        setSettling(0)
        focusOn('title')
        void reread()
      }}
      onRetry={async () => {
        if (await reread(true)) focusOn('title')
      }}
    />
  )
}

const zoneOf = (b: BookingFront) => (knownZone(detectZone()) ? detectZone() : b.zone)

/**
 * When a part swap takes away the element that had the focus (a press the rule took, a list that gave way), the focus
 * goes to `home`, the words that say why, rather than to nothing. The returned handler goes on the parts' container.
 */
function useKeepFocus(home: RefObject<HTMLElement | null>, gone: boolean) {
  const last = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const el = last.current
    if (!gone || !el || el.isConnected) return
    last.current = null
    if (document.activeElement === null || document.activeElement === document.body) home.current?.focus()
  }, [gone, home])
  return (e: FocusEvent) => void (last.current = e.target as HTMLElement)
}

/** A booking as a move the service accepted leaves it: the new time, his rule moved with it (it counts back from the
 * start), and a written calendar now being updated. The read that follows confirms it. */
export function movedTo(b: BookingFront, start: number): BookingFront {
  return {
    ...b,
    start,
    end: start + (b.end - b.start),
    calendar: b.calendar === 'written' ? 'pending' : b.calendar,
    change: b.change.until === undefined ? b.change : { ...b.change, until: start - (b.start - b.change.until) }
  }
}

/** A read after a change that did not answer, with Try again; the focus stays on the line while the retry runs. */
function RefreshLine({ state, onRetry }: { state: 'asking' | 'failed'; onRetry: () => void }) {
  const line = useRef<HTMLParagraphElement>(null)
  const pressed = useRef(false)
  useEffect(() => {
    if (!pressed.current) return
    if (state === 'asking') return line.current?.focus()
    pressed.current = false
    line.current?.querySelector('button')?.focus()
  }, [state])
  return (
    <p ref={line} tabIndex={-1} role="status" className="mt-2 text-[13px] leading-5 text-muted-foreground outline-none">
      {state === 'failed' ? (
        <>
          <span className="text-destructive">Couldn’t load the latest details.</span>{' '}
          <InlinePress
            onClick={() => {
              pressed.current = true
              onRetry()
            }}
          >
            Try again
          </InlinePress>
        </>
      ) : (
        <>
          <Spinner aria-hidden className="me-1.5 inline-block size-3.5 align-[-2px]" />
          Loading the latest details…
        </>
      )}
    </p>
  )
}

function Details({
  id,
  b,
  api,
  waiting,
  arrived,
  said,
  onMove,
  onCancelled,
  onRetry,
  refresh,
  focus,
  fresh
}: {
  id: string
  b: BookingFront
  api: ReturnType<typeof bookingApi>
  waiting: boolean
  arrived: boolean
  said: string | null
  onMove: () => void
  onCancelled: () => void
  onRetry: () => void
  refresh: { at: 'idle' } | { at: 'asking'; again: boolean } | { at: 'failed' }
  focus: { on: 'title' | 'reschedule'; n: number } | null
  /** just made from Book: past its rule it was never changeable, so "were possible until" would not be true */
  fresh?: boolean
}) {
  const locale = pageLocale(lang())
  const clock = clockOf(lang())
  const zone = zoneOf(b)
  const who = firstName(b.owner.name)
  // the change rule is read against a clock that moves: a page left open past `until` loses its presses
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(tick)
  }, [])
  const t = timesOf(b.start, b.end, zone, b.zone, clock, locale, b.owner.name)
  const live = b.state === 'booked' || b.state === 'booking' || b.state === 'asked'
  const canChange = live && b.change.allowed && (b.change.until === undefined || now < b.change.until)
  const words = statusOf(b, who, waiting, !!said)
  const [cancelling, setCancelling] = useState(false)
  const back = `/b/${b.slug}/${b.typeId}`
  const wide = useWide()
  const title = useRef<HTMLHeadingElement>(null)
  const reschedule = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (focus) (focus.on === 'reschedule' ? (reschedule.current ?? title.current) : title.current)?.focus()
  }, [focus])
  // the rule passing under a focused Reschedule or Cancel takes the press away: the focus goes to the words that say why
  const rules = useRef<HTMLDivElement>(null)
  const pressed = useKeepFocus(rules, !canChange)

  return (
    <Column>
      <Host owner={b.owner} job={b.job} face={faceUrl('d', id)} />
      <section data-arrived={arrived || undefined} className="mt-10 flex flex-col items-start">
        {words.glyph === 'tick' ? (
          <span className="mp-tick grid size-10 place-items-center rounded-full bg-primary text-primary-foreground">
            <svg viewBox="0 0 24 24" aria-hidden className="size-5 fill-none stroke-current" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
              <path className="mp-tick-mark" d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          </span>
        ) : words.glyph === 'wait' ? (
          <span className="mp-tick grid size-10 place-items-center rounded-full bg-muted text-foreground">
            <Spinner aria-hidden className="size-4.5" />
          </span>
        ) : words.glyph === 'asked' ? (
          <span className="mp-tick grid size-10 place-items-center rounded-full bg-muted text-foreground">
            <Hourglass aria-hidden className="size-5" />
          </span>
        ) : null}
        <h1 ref={title} tabIndex={-1} data-rise="" aria-live="polite" className={cn('text-lg leading-[26px] font-semibold tracking-[-0.01em] text-balance text-foreground outline-none', words.glyph ? 'mt-4' : '')} style={{ ['--rise' as string]: 0 }}>
          {words.title}
        </h1>
        {words.line ? (
          <p data-rise="" className="mt-1 max-w-[60ch] text-sm leading-[22px] text-pretty text-muted-foreground" style={{ ['--rise' as string]: 1 }}>
            {words.line}
          </p>
        ) : null}
        {/* a move's notice belongs to a meeting still on: never under a cancelled one */}
        {said && live ? (
          <p role="status" className="mt-2 text-sm leading-[22px] text-foreground">
            {said}
          </p>
        ) : null}
        {refresh.at === 'failed' || (refresh.at === 'asking' && refresh.again) ? <RefreshLine state={refresh.at} onRetry={onRetry} /> : null}

        <dl data-rise="" className="mt-6 grid w-full grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-4 border-t border-border pt-5" style={{ ['--rise' as string]: 2 }}>
          {/* who it is with leads the page; the meeting's own name is here */}
          <Row term="What">{b.title}</Row>
          {/* a request that came to nothing was asked for; a meeting that was booked and cancelled was when it was */}
          <Row term={b.state === 'taken' || b.state === 'declined' || b.state === 'lapsed' ? 'Asked for' : 'When'}>
            <span className="block">{t.day}</span>
            <span className="block tabular-nums">
              {t.mine} <span className="text-muted-foreground">{t.mineZone}</span>
            </span>
            {t.his ? (
              <small className="block text-[13px] leading-5 text-muted-foreground tabular-nums">
                <HisClock his={t.his} />
              </small>
            ) : null}
          </Row>
          {live ? <Row term="Where">{whereOf(b, who)}</Row> : null}
        </dl>

        {/* what was asked for first, then where the visitor can go instead */}
        {b.state === 'taken' && b.next?.length ? (
          <div data-rise="" className="mt-6 flex w-full flex-col gap-2" style={{ ['--rise' as string]: 3 }}>
            <h2 className="text-[13px] leading-5 text-muted-foreground">The next open times</h2>
            <div role="group" aria-label="The next open times" className="grid w-full grid-cols-3 gap-2">
              {b.next.slice(0, 3).map((s) => (
                <Button key={s} variant="outline" onClick={() => go(`${back}?t=${s}`)} className="h-14 flex-col gap-0 rounded-lg border-(--meet-edge) font-normal tabular-nums transition-[background-color,scale] duration-(--dur-fast) active:scale-[0.97] motion-reduce:active:scale-100">
                  <span className="text-sm leading-5">{timeWords(s, zone, clock, locale)}</span>
                  <span className="text-[11px] leading-[14px] text-muted-foreground">{dateWords(s, zone, locale, now)}</span>
                </Button>
              ))}
            </div>
          </div>
        ) : null}

        {/* while the calendar is written there is nothing yet to add, move or cancel */}
        {waiting || (live && b.state === 'asked' && !canChange && !cancelling) ? null : live ? (
          // On a phone the presses fill the column: Add to calendar across it, the two changes side by side under it.
          // A request has no Add to calendar: on a desktop its first press is a ghost, pulled in by its own padding so its
          // words keep the column's edge.
          <div data-rise="" onFocus={pressed} className={cn('mt-6 w-full', wide ? 'flex flex-wrap gap-2' : 'grid grid-cols-2 gap-2', wide && b.state === 'asked' && '-ms-4')} style={{ ['--rise' as string]: 3 }}>
            {b.state === 'asked' ? null : <AddToCalendar b={b} api={api} full={!wide} />}
            {canChange ? (
              <Button ref={reschedule} variant={wide ? 'ghost' : 'outline'} className={cn(BIG, !wide && 'border-(--meet-edge)')} onClick={onMove}>
                Reschedule
              </Button>
            ) : null}
            {/* an open cancel outlives the deadline passing under it: its request is answered where it was asked */}
            {canChange || cancelling ? <CancelBooking b={b} who={who} api={api} onDone={onCancelled} variant={wide ? 'ghost' : 'outline'} start={canChange} onOpen={setCancelling} /> : null}
          </div>
        ) : (
          <div data-rise="" className="mt-6 flex w-full flex-wrap gap-2" style={{ ['--rise' as string]: 3 }}>
            <Button variant="secondary" className={cn(BIG, !wide && 'w-full')} onClick={() => go(back)}>
              {b.state === 'taken' ? 'See all times' : b.state === 'declined' || b.state === 'lapsed' ? 'See other times' : 'Book another time'}
            </Button>
          </div>
        )}

        {live && !waiting ? (
          <div ref={rules} tabIndex={-1} data-rise="" className="mt-4 flex flex-col gap-1 outline-none" style={{ ['--rise' as string]: 4 }}>
            {b.change.until !== undefined ? (
              <Quiet className="text-[13px] leading-5">{canChange
                  ? `You can reschedule or ${b.state === 'asked' ? 'withdraw' : 'cancel'} until ${momentWords(b.change.until, zone, clock, locale)}.`
                  : fresh && b.state !== 'asked'
                    ? `This booking can no longer be changed here. ${askWords(b, who)}`
                    : `Changes were possible until ${momentWords(b.change.until, zone, clock, locale)}. ${askWords(b, who)}`}</Quiet>
            ) : !b.change.allowed ? (
              <Quiet className="text-[13px] leading-5">{`${who} takes no changes online. ${askWords(b, who)}`}</Quiet>
            ) : null}
            <Quiet className="text-[13px] leading-5">
              To come back to this page, keep its link. <CopyLink inline label="Copy the link" />
            </Quiet>
          </div>
        ) : null}
      </section>
    </Column>
  )
}

/** An invitation reached the visitor: written, or already in the calendar while a change is written. A pending write
 * may yet fail or clash, so until one went the page promises none. */
const invited = (b: BookingFront) => !b.test && b.who.confirmed && !!b.who.email && (b.calendar === 'written' || !!b.onCalendar)

/** Where the visitor finds the number to call: the invitation once one went, else him. */
const callWords = (b: BookingFront, who: string) => (invited(b) ? `You call ${who}; the number is in the invitation.` : `You call ${who}; ask ${who} for the number.`)

/** How to change a booking the page no longer can: the invitation's reply where one was mailed, else him directly. */
const askWords = (b: BookingFront, who: string) => (invited(b) ? 'To change it now, reply to the invitation.' : `To change it now, ask ${who} directly.`)

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-[13px] leading-[22px] text-muted-foreground">{term}</dt>
      <dd className="m-0 min-w-0 text-[15px] leading-[22px] text-foreground">{children}</dd>
    </>
  )
}

/** The status words: a title, one line, and the glyph over them. */
export function statusOf(b: BookingFront, who: string, waiting: boolean, moved = false): { title: string; line: string; glyph: 'tick' | 'wait' | 'asked' | null } {
  const unconfirmed = 'The invitation was not mailed, since your address was not confirmed. This page is your record.'
  if (waiting) return { title: 'Booking your time', line: '', glyph: 'wait' }
  switch (b.state) {
    case 'booked':
    case 'booking':
      if (b.test) return { title: 'You’re booked', line: 'Preview: no calendar was written and no mail was sent.', glyph: 'tick' }
      if (!b.who.confirmed) return { title: 'You’re booked', line: unconfirmed, glyph: 'tick' }
      if (b.state === 'booked' && b.calendar === 'written') return { title: 'You’re booked', line: b.who.email ? `The invitation went to ${b.who.email}.` : 'The invitation is in the calendar.', glyph: 'tick' }
      // a meeting already in the calendar whose change is being written: its invitation went, and is being updated
      // the update may yet fail, and a copy added by hand never changes: the page's own time is the one to keep
      if (b.onCalendar) return { title: 'You’re booked', line: `The invitation hasn’t been updated yet. Use the ${moved ? 'new ' : ''}time shown here.`, glyph: 'tick' }
      // pending covers a write still on its way and one that failed or clashed: what is known is that none went yet
      return { title: 'You’re booked', line: 'The calendar invitation hasn’t been sent yet.', glyph: 'tick' }
    case 'asked':
      return { title: 'Requested', line: b.who.confirmed && b.who.email ? `${who} confirms or declines. You’ll hear by mail at ${b.who.email}, and on this page.` : `${who} confirms or declines. The answer shows on this page.`, glyph: 'asked' }
    case 'declined':
      return { title: `${who} declined this request`, line: '', glyph: null }
    case 'lapsed':
      return { title: `${who} did not answer in time`, line: '', glyph: null }
    case 'taken':
      // read later from a saved link: what is true then, not what was news at Book
      return { title: 'That time is no longer open', line: '', glyph: null }
    case 'cancelled':
      return {
        title: b.cancelledBy === 'visitor' ? 'You cancelled this meeting' : b.cancelledBy === 'owner' ? `${who} cancelled this meeting` : 'This meeting was cancelled',
        line: '',
        glyph: null
      }
  }
}

/** Where, as the visitor needs it: the meeting's link as a real link once made. */
function whereOf(b: BookingFront, who: string): ReactNode {
  const p = b.place
  if (p.kind === 'video') {
    const name = p.video === 'meet' ? 'Google Meet' : 'Microsoft Teams'
    return b.join ? (
      <>
        <a href={b.join} target="_blank" rel="noopener noreferrer" className="block break-all text-link underline decoration-current/40 underline-offset-2 hover:decoration-current">
          {b.join.replace(/^https?:\/\//, '')}
        </a>
        <small className="block text-[13px] leading-5 text-muted-foreground">{name}</small>
      </>
    ) : b.test ? (
      // his Preview makes no meeting, so no link will come
      <span className="block">{name}</span>
    ) : (
      <>
        <span className="block">{name}</span>
        <small className="block text-[13px] leading-5 text-muted-foreground">{b.state === 'asked' ? `The link will appear here if ${who} approves.` : `No join link yet. Check this page again, or ask ${who} for the link.`}</small>
      </>
    )
  }
  if (p.kind === 'place') return <span className="block break-words">{p.text}</span>
  if (p.kind === 'phone')
    return p.calls === 'me' ? (
      <>
        <span className="block">{who} calls you</span>
        <small className="block text-[13px] leading-5 text-muted-foreground">At the number you gave.</small>
      </>
    ) : (
      <>
        <span className="block">Phone call</span>
        <small className="block text-[13px] leading-5 text-muted-foreground">{callWords(b, who)}</small>
      </>
    )
  return <span className="block">{who} will say where.</span>
}

/** Add to calendar: the service's .ics, or Google Calendar's and Outlook's own pages, filled in. */
/** Add to calendar; `full` on a phone, where it spans the column and its menu takes the press's width. */
function AddToCalendar({ b, api, full }: { b: BookingFront; api: ReturnType<typeof bookingApi>; full?: boolean }) {
  const [problem, setProblem] = useState<string | null>(null)
  const details = location.href
  const ics = async () => {
    setProblem(null)
    const r = await api.ics()
    if (!r.ok) return setProblem(r.message)
    const url = URL.createObjectURL(r.value.blob)
    const a = document.createElement('a')
    a.href = url
    a.download = r.value.name
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1_000)
  }
  return (
    <div className={cn('flex flex-col', full && 'col-span-2')}>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="secondary" className={cn(BIG, 'gap-2')} />}>
          <Calendar aria-hidden className="size-4" />
          Add to calendar
          <ChevronDown aria-hidden className="size-3.5 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className={cn('min-w-56', full && 'w-(--anchor-width)')}>
          <DropdownMenuItem onClick={() => void ics()} className="pointer-coarse:min-h-11">
            Apple Calendar and others (.ics)
          </DropdownMenuItem>
          <DropdownMenuItem render={<a href={googleLink(b, details)} target="_blank" rel="noopener noreferrer" />} className="pointer-coarse:min-h-11">
            Google Calendar
          </DropdownMenuItem>
          <DropdownMenuItem render={<a href={outlookLink(b, details)} target="_blank" rel="noopener noreferrer" />} className="pointer-coarse:min-h-11">
            Outlook
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {problem ? <Problem className="mt-2">{problem}</Problem> : null}
    </div>
  )
}

/** Cancel, asked once: he is told, and the time opens again. */
function CancelBooking({
  b,
  who,
  api,
  onDone,
  variant,
  start = true,
  onOpen
}: {
  b: BookingFront
  who: string
  api: ReturnType<typeof bookingApi>
  onDone: () => void
  variant: 'ghost' | 'outline'
  /** whether a new cancel may start: past the deadline the press goes, an open dialog stays */
  start?: boolean
  onOpen?: (open: boolean) => void
}) {
  const [open, setOpenState] = useState(false)
  const setOpen = (next: boolean) => {
    setOpenState(next)
    onOpen?.(next)
  }
  const [busy, setBusy] = useState(false)
  const [waiting, setWaiting] = useState(false)
  // between two tries nothing is in flight: only then can Keep it still keep the meeting
  const [between, setBetween] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // Keep it stays live between the calendar's tries: pressed, it ends them and keeps the meeting. While a try is in
  // flight the dialog stays, so its answer is what the visitor reads.
  const kept = useRef(false)
  const go = async () => {
    kept.current = false
    setBusy(true)
    setProblem(null)
    const r = await patiently(() => api.cancel(), { onWait: setWaiting, onGap: setBetween, stopped: () => kept.current })
    setBusy(false)
    setWaiting(false)
    setBetween(false)
    if (kept.current && !r.ok) return setOpen(false)
    if (!r.ok) return setProblem(r.code === 'wait' ? 'The calendar is still writing this meeting. Try again in a minute.' : r.message)
    setOpen(false)
    onDone()
  }
  // Keep it is live throughout: between tries it closes at once and ends them; while a try is out it waits for that
  // try's answer, which then decides (a cancel that went through is what the page shows)
  const change = (next: boolean) => {
    if (next) return setOpen(true)
    if (!busy) return setOpen(false)
    kept.current = true
    if (between) setOpen(false)
  }
  return (
    <>
      {start ? (
        // a dialog opened afresh says nothing of an earlier attempt's failure
        <Button variant={variant} className={cn(BIG, variant === 'outline' && 'border-(--meet-edge)')} onClick={() => (setProblem(null), setOpen(true))}>
          {b.state === 'asked' ? 'Withdraw' : 'Cancel'}
        </Button>
      ) : null}
      <AlertDialog open={open} onOpenChange={change}>
        <AlertDialogContent className="p-5">
          <AlertDialogHeader className="pe-0">
            <AlertDialogTitle>{waiting ? (b.state === 'asked' ? 'Withdrawing this request' : 'Cancelling this meeting') : b.state === 'asked' ? 'Withdraw this request?' : 'Cancel this meeting?'}</AlertDialogTitle>
            <AlertDialogDescription className="text-wrap">{`${who} will be told.`}</AlertDialogDescription>
          </AlertDialogHeader>
          {waiting ? (
            <p role="status" className="mt-3 text-[13px] leading-5 text-muted-foreground">
              {WAIT_WORDS}
            </p>
          ) : problem ? (
            <Problem className="mt-3">{problem}</Problem>
          ) : null}
          <AlertDialogFooter className="mt-5">
            <AlertDialogCancel className={BIG}>
              Keep it
            </AlertDialogCancel>
            <AlertDialogAction variant="destructive" className={cn(BIG, 'aria-disabled:opacity-50')} disabled={busy} focusableWhenDisabled onClick={go}>
              <BusyLabel busy={busy} label={b.state === 'asked' ? 'Withdraw' : 'Cancel meeting'} busyLabel={b.state === 'asked' ? 'Withdrawing' : 'Cancelling'} />
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/** Move: the open times with its own set aside, and the same sheet, which moves the booking on its press. */
function Move({ id, b, api, onBack, onMoved }: { id: string; b: BookingFront; api: ReturnType<typeof bookingApi>; onBack: () => void; onMoved: (start: number, zone: string) => void }) {
  const locale = pageLocale(lang())
  const clock: Clock = clockOf(lang())
  // the list's zone is named and can be changed, as on the booking page: whose 10:00 AM is never a guess
  const [zone, setZone] = useState(() => zoneOf(b))
  const wide = useWide()
  const [now] = useState(() => Date.now())
  const [picked, setPicked] = useState<number | null>(null)
  const pick = (start: number) => {
    if (!wide) clearOfSheet(start)
    setPicked(start)
  }
  const read = useCallback((from: number, to: number) => api.slots(from, to), [api])
  const { slots, more, loadMore, forget } = useOpenTimes(read, now)
  const days = useMemo(() => daysOf(slots ?? [], zone), [slots, zone])
  const type: PageType = { id: b.typeId, minutes: b.minutes, place: b.place, questions: [] }
  const t = timesOf(b.start, b.end, zone, b.zone, clock, locale, b.owner.name)
  // the press that opened Move went with the receipt: the focus starts on Move's title
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => title.current?.focus(), [])
  // His rule read against a clock that moves, as the receipt reads it: past it, no new time is offered. A sheet already
  // open stays through its request (the service answers it); the list gives way once it closes.
  const [clock2, setClock2] = useState(() => Date.now())
  useEffect(() => {
    const tick = setInterval(() => setClock2(Date.now()), 30_000)
    return () => clearInterval(tick)
  }, [])
  const closed = b.change.until !== undefined && clock2 >= b.change.until && picked === null
  const why = useRef<HTMLParagraphElement>(null)
  const pressed = useKeepFocus(why, closed)
  return (
    <div className="flex flex-1 flex-col">
      <Column wide className="md:grid md:grid-cols-[18.5rem_minmax(0,1fr)] md:items-start md:gap-x-12 md:pt-10">
        <aside className="flex min-w-0 flex-col md:sticky md:top-10">
          <Host owner={b.owner} job={b.job} face={faceUrl('d', id)} />
          <BackPress className="mt-5" onClick={onBack}>
            Your booking
          </BackPress>
          <h1 ref={title} tabIndex={-1} className="mt-2 text-lg leading-[26px] font-semibold tracking-[-0.01em] text-balance text-foreground outline-none">
            Pick a new time
          </h1>
          <p className="mt-1 text-sm leading-[22px] text-pretty text-muted-foreground">
            {b.title} is {b.state === 'asked' ? 'requested' : 'booked'} for {t.day}, <span className="whitespace-nowrap tabular-nums">{t.mine}</span>.
          </p>
          <div className="mt-6 flex flex-col gap-2">
            <span className="flex min-w-0">
              <ZonePicker zone={zone} his={b.zone} at={b.start} locale={locale} onChange={setZone} />
            </span>
            <Quiet className="text-[13px] leading-5">{hisZoneLine(b.owner.name, b.zone, zone, b.start, locale)}</Quiet>
          </div>
        </aside>
        <section aria-label="Open times" onFocus={pressed} className="mt-6 flex min-w-0 flex-col md:mt-0">
          {closed && b.change.until !== undefined ? (
            <p ref={why} tabIndex={-1} className="text-[13px] leading-5 text-pretty text-muted-foreground outline-none">
              {`Changes were possible until ${momentWords(b.change.until, zone, clock, locale)}. ${askWords(b, firstName(b.owner.name))}`}
            </p>
          ) : slots === null ? (
            <TimesPending failed={more.failed ?? more.retried} busy={more.loading} onRetry={() => void loadMore()} />
          ) : (
            <OpenTimes days={days} zone={zone} clock={clock} locale={locale} firstDay={firstDayOf(lang())} today={wallOf(zone, now).date} picked={picked} onPick={pick} more={more} onMore={() => void loadMore()} />
          )}
        </section>
      </Column>
      <ConfirmSheet
        start={picked}
        type={type}
        owner={b.owner}
        hisZone={b.zone}
        zone={zone}
        clock={clock}
        locale={locale}
        who={{ name: b.who.name, email: b.who.email }}
        wide={wide}
        run={{ kind: 'move', from: b.start, move: (start, onWait) => patiently(() => api.move(start), { onWait }) }}
        onClose={() => setPicked(null)}
        onTaken={forget}
        onPick={(s) => setPicked(s)}
        onMoved={(s) => {
          setPicked(null)
          onMoved(s, zone)
        }}
        onRefused={() => setPicked(null)}
      />
    </div>
  )
}

