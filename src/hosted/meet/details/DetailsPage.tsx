import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { BusyLabel, Button } from '@renderer/components/ui/button'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@renderer/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@renderer/components/ui/dropdown-menu'
import { Spinner } from '@renderer/components/ui/spinner'
import { cn } from '@renderer/lib/cn'
import { bookingApi, faceUrl, patiently, WAIT_WORDS } from '../api'
import { firstDayOf } from '../board'
import { ConfirmSheet, HisClock, timesOf } from '../book/ConfirmSheet'
import { OpenTimes, TimesPending } from '../book/OpenTimes'
import { daysOf } from '../book/times'
import { useOpenTimes } from '../book/useOpenTimes'
import { BIG, Column, Host, Nothing, Problem, Quiet, Unreachable, useWide } from '../frame'
import { Calendar, ChevronDown, ChevronLeft, Hourglass } from '../icons'
import { fragmentOf } from '../keep'
import { PageBones } from '../MeetApp'
import { arrivalOf, go, leaveArrival } from '../nav'
import { CopyLink } from '../poll/Sent'
import type { BookingFront, PageType } from '../wire'
import { clockOf, dateWords, detectZone, firstName, knownZone, momentWords, pageLocale, timeWords, wallOf, type Clock } from '../zone'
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

  // Arrived from Book: asked again each second for up to 12 s while its calendar is being written.
  useEffect(() => {
    if (!waiting || !api) return
    const end = Date.now() + within
    let timer: ReturnType<typeof setTimeout>
    let stop = false
    const ask = async () => {
      const r = await read()
      if (stop) return
      if (r?.ok) setStep({ at: 'shown', b: r.value })
      if ((r?.ok && !unsettled(r.value)) || Date.now() >= end) return setWaiting(false)
      timer = setTimeout(ask, every)
    }
    timer = setTimeout(ask, every)
    return () => {
      stop = true
      clearTimeout(timer)
    }
  }, [waiting, api, read, every, within])

  if (step.at === 'loading') return <PageBones label="Loading your booking" />
  if (step.at === 'unreachable') return <Unreachable retrying={step.retrying} onRetry={() => void load(true)} />
  if (step.at === 'gone' || !api) return <Nothing title="There is no booking here" line="Check the link you were sent, or book again from the page you booked on." />

  const b = step.b
  if (view === 'move')
    return (
      <Move
        id={id}
        b={b}
        api={api}
        onBack={() => setView('details')}
        onMoved={async (start) => {
          setView('details')
          await load()
          setSaid(`Moved to ${momentWords(start, zoneOf(b), clockOf(lang()), pageLocale(lang()))}.`)
        }}
      />
    )
  return <Details id={id} b={b} api={api} waiting={waiting} arrived={!!arrival && !waiting} said={said} onMove={() => (setSaid(null), setView('move'))} onChanged={() => void load()} />
}

const zoneOf = (b: BookingFront) => (knownZone(detectZone()) ? detectZone() : b.zone)

function Details({
  id,
  b,
  api,
  waiting,
  arrived,
  said,
  onMove,
  onChanged
}: {
  id: string
  b: BookingFront
  api: ReturnType<typeof bookingApi>
  waiting: boolean
  arrived: boolean
  said: string | null
  onMove: () => void
  onChanged: () => void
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
  const words = statusOf(b, who, waiting)
  const back = `/b/${b.slug}/${b.typeId}`
  const wide = useWide()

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
        <h1 data-rise="" aria-live="polite" className={cn('text-lg leading-[26px] font-semibold tracking-[-0.01em] text-balance text-foreground', words.glyph ? 'mt-4' : '')} style={{ ['--rise' as string]: 0 }}>
          {words.title}
        </h1>
        {words.line ? (
          <p data-rise="" className="mt-1 max-w-[60ch] text-sm leading-[22px] text-pretty text-muted-foreground" style={{ ['--rise' as string]: 1 }}>
            {words.line}
          </p>
        ) : null}
        {said ? (
          <p role="status" className="mt-2 text-sm leading-[22px] text-foreground">
            {said}
          </p>
        ) : null}

        {b.state === 'taken' && b.next?.length ? (
          <div data-rise="" role="group" aria-label="The next open times" className="mt-5 grid w-full grid-cols-3 gap-2" style={{ ['--rise' as string]: 2 }}>
            {b.next.slice(0, 3).map((s) => (
              <Button key={s} variant="outline" onClick={() => go(`${back}?t=${s}`)} className="h-14 flex-col gap-0 rounded-lg border-input font-normal tabular-nums transition-[background-color,scale] duration-(--dur-fast) active:scale-[0.97] motion-reduce:active:scale-100">
                <span className="text-sm leading-5">{timeWords(s, zone, clock, locale)}</span>
                <span className="text-[11px] leading-[14px] text-muted-foreground">{dateWords(s, zone, locale, now)}</span>
              </Button>
            ))}
          </div>
        ) : null}

        <dl data-rise="" className="mt-6 grid w-full grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-4 border-t border-border pt-5" style={{ ['--rise' as string]: 2 }}>
          {/* who it is with leads the page; the meeting's own name is here */}
          <Row term="What">{b.title}</Row>
          <Row term={live ? 'When' : b.state === 'taken' ? 'Asked for' : 'Was'}>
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

        {/* while the calendar is written there is nothing yet to add, move or cancel */}
        {waiting ? null : live ? (
          // On a phone the presses fill the column: Add to calendar across it, the two changes side by side under it.
          <div data-rise="" className={cn('mt-6 w-full', wide ? 'flex flex-wrap gap-2' : 'grid grid-cols-2 gap-2')} style={{ ['--rise' as string]: 3 }}>
            {b.state === 'asked' ? null : <AddToCalendar b={b} api={api} full={!wide} />}
            {canChange ? (
              <>
                <Button variant={wide ? 'ghost' : 'outline'} className={cn(BIG, !wide && 'border-input')} onClick={onMove}>
                  Reschedule
                </Button>
                <CancelBooking b={b} who={who} api={api} onDone={onChanged} variant={wide ? 'ghost' : 'outline'} />
              </>
            ) : null}
          </div>
        ) : (
          <div data-rise="" className="mt-6 flex w-full flex-wrap gap-2" style={{ ['--rise' as string]: 3 }}>
            <Button variant="secondary" className={cn(BIG, !wide && 'w-full')} onClick={() => go(back)}>
              {b.state === 'taken' ? 'See all times' : 'Book another time'}
            </Button>
          </div>
        )}

        {live && !waiting ? (
          <div data-rise="" className="mt-4 flex flex-col gap-1" style={{ ['--rise' as string]: 4 }}>
            {b.change.until !== undefined ? (
              <Quiet className="text-[13px] leading-5">{canChange
                  ? `You can reschedule or ${b.state === 'asked' ? 'withdraw' : 'cancel'} until ${momentWords(b.change.until, zone, clock, locale)}.`
                  : `Changes were possible until ${momentWords(b.change.until, zone, clock, locale)}. To change it now, write to ${who}.`}</Quiet>
            ) : !b.change.allowed ? (
              <Quiet className="text-[13px] leading-5">{`${who} takes no changes online. To change it, write to ${who}.`}</Quiet>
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

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-[13px] leading-[22px] text-muted-foreground">{term}</dt>
      <dd className="m-0 min-w-0 text-[15px] leading-[22px] text-foreground">{children}</dd>
    </>
  )
}

/** The status words: a title, one line, and the glyph over them. */
export function statusOf(b: BookingFront, who: string, waiting: boolean): { title: string; line: string; glyph: 'tick' | 'wait' | 'asked' | null } {
  const unconfirmed = 'The invitation was not mailed, since your address was not confirmed. This page is your record.'
  if (waiting) return { title: 'Booking your time', line: '', glyph: 'wait' }
  switch (b.state) {
    case 'booked':
    case 'booking':
      if (b.test) return { title: 'You’re booked', line: 'This is a Preview: nothing was written to a calendar.', glyph: 'tick' }
      if (!b.who.confirmed) return { title: 'You’re booked', line: unconfirmed, glyph: 'tick' }
      if (b.state === 'booked' && b.calendar === 'written') return { title: 'You’re booked', line: b.who.email ? `The invitation went to ${b.who.email}.` : 'The invitation is in the calendar.', glyph: 'tick' }
      return { title: 'You’re booked', line: 'The calendar invitation will follow.', glyph: 'tick' }
    case 'asked':
      return { title: 'Requested', line: `${who} confirms or declines. The answer shows on this page${b.who.confirmed && b.who.email ? ` and comes to ${b.who.email}` : ''}.`, glyph: 'asked' }
    case 'declined':
      return { title: `${who} declined this request`, line: '', glyph: null }
    case 'lapsed':
      return { title: `${who} did not answer in time`, line: '', glyph: null }
    case 'taken':
      return { title: 'That time was just taken', line: '', glyph: null }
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
    ) : (
      <>
        <span className="block">{name}</span>
        <small className="block text-[13px] leading-5 text-muted-foreground">The link will follow.</small>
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
        <small className="block text-[13px] leading-5 text-muted-foreground">You call {who}; the number is in the invitation.</small>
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
function CancelBooking({ b, who, api, onDone, variant }: { b: BookingFront; who: string; api: ReturnType<typeof bookingApi>; onDone: () => void; variant: 'ghost' | 'outline' }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const go = async () => {
    setBusy(true)
    setProblem(null)
    const r = await patiently(() => api.cancel(), { onWait: setWaiting })
    setBusy(false)
    if (!r.ok) return setProblem(r.code === 'wait' ? 'The calendar is still writing this meeting. Try again in a minute.' : r.message)
    setOpen(false)
    onDone()
  }
  return (
    <>
      <Button variant={variant} className={cn(BIG, variant === 'outline' && 'border-input')} onClick={() => setOpen(true)}>
        {b.state === 'asked' ? 'Withdraw' : 'Cancel'}
      </Button>
      <AlertDialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <AlertDialogContent className="p-5">
          <AlertDialogHeader className="pe-0">
            <AlertDialogTitle>{b.state === 'asked' ? 'Withdraw this request?' : 'Cancel this meeting?'}</AlertDialogTitle>
            <AlertDialogDescription>{`${who} will be told.`}</AlertDialogDescription>
          </AlertDialogHeader>
          {waiting ? (
            <p role="status" className="mt-3 text-[13px] leading-5 text-muted-foreground">
              {WAIT_WORDS}
            </p>
          ) : problem ? (
            <Problem className="mt-3">{problem}</Problem>
          ) : null}
          <AlertDialogFooter className="mt-5">
            <AlertDialogCancel className={BIG} disabled={busy}>
              Keep it
            </AlertDialogCancel>
            <AlertDialogAction variant="destructive" className={BIG} disabled={busy} onClick={go}>
              <BusyLabel busy={busy} label={b.state === 'asked' ? 'Withdraw' : 'Cancel meeting'} busyLabel={b.state === 'asked' ? 'Withdrawing' : 'Cancelling'} />
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/** Move: the open times with its own set aside, and the same sheet, which moves the booking on its press. */
function Move({ id, b, api, onBack, onMoved }: { id: string; b: BookingFront; api: ReturnType<typeof bookingApi>; onBack: () => void; onMoved: (start: number) => void }) {
  const locale = pageLocale(lang())
  const clock: Clock = clockOf(lang())
  const zone = zoneOf(b)
  const wide = useWide()
  const [now] = useState(() => Date.now())
  const [picked, setPicked] = useState<number | null>(null)
  const read = useCallback((from: number, to: number) => api.slots(from, to), [api])
  const { slots, more, loadMore, forget } = useOpenTimes(read, now)
  const days = useMemo(() => daysOf(slots ?? [], zone), [slots, zone])
  const type: PageType = { id: b.typeId, minutes: b.minutes, place: b.place, questions: [] }
  const t = timesOf(b.start, b.end, zone, b.zone, clock, locale, b.owner.name)
  return (
    <div className="flex flex-1 flex-col">
      <Column wide className="md:grid md:grid-cols-[18.5rem_minmax(0,1fr)] md:items-start md:gap-x-12 md:pt-10">
        <aside className="flex min-w-0 flex-col md:sticky md:top-10">
          <Host owner={b.owner} job={b.job} face={faceUrl('d', id)} />
          <Button variant="ghost" size="sm" className="mt-5 -ms-3 w-fit gap-1 text-muted-foreground" onClick={onBack}>
            <ChevronLeft aria-hidden className="size-3.5" />
            Your booking
          </Button>
          <h1 className="mt-2 text-lg leading-[26px] font-semibold tracking-[-0.01em] text-balance text-foreground">Pick a new time</h1>
          <p className="mt-1 text-sm leading-[22px] text-muted-foreground">
            {b.title}, now {t.day}, <span className="tabular-nums">{t.mine}</span>.
          </p>
        </aside>
        <section aria-label="Open times" className="mt-6 flex min-w-0 flex-col md:mt-0">
          {slots === null ? (
            <TimesPending failed={more.failed} onRetry={() => void loadMore()} />
          ) : (
            <OpenTimes days={days} zone={zone} clock={clock} locale={locale} firstDay={firstDayOf(lang())} today={wallOf(zone, now).date} picked={picked} onPick={setPicked} more={more} onMore={() => void loadMore()} />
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
          onMoved(s)
        }}
        onRefused={() => setPicked(null)}
      />
    </div>
  )
}

