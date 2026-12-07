import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { BusyLabel, Button } from '@renderer/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@renderer/components/ui/dialog'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@renderer/components/ui/sheet'
import { cn } from '@renderer/lib/cn'
import { WAIT_WORDS, type Refused, type Result } from '../api'
import { BIG, Problem, Quiet } from '../frame'
import { checkAnswers, QuestionField } from '../gate/Gate'
import { MeetingFacts } from '../poll/facts'
import type { Booked, Hold, Owner, PageType } from '../wire'
import { dateWords, dayWords, detectZone, firstName, offsetAt, spanWords, timeWords, wallOf, zoneLong, zoneShort, type Clock } from '../zone'
import { newIdem } from './times'

/**
 * The confirm sheet (the plan's "A slot press" and "The confirm", §2): it rises from the bottom edge on a phone and
 * stands as a centred dialog on a desktop. Raising it holds the time for five minutes; closing it lets the hold go.
 * It shows the time in both clocks where they differ, the length, the place, who is booking and the length's own
 * questions. Book answers at once: its words give way to a spinner and "Booking" in the same button at the same
 * width. A hold that lapsed, too many held, a time just taken (with the next three), each has its own state. In Move
 * it asks nothing ahead and moves the booking on its press.
 */

type Phase =
  | { at: 'holding' }
  | { at: 'held'; hold: string; until: number }
  | { at: 'ready' }
  | { at: 'lapsed' }
  | { at: 'taken'; next: number[] }
  | { at: 'many'; message: string }
  | { at: 'failed'; message: string }
  /** booked, but the service gave no key (a repeated idempotency key): the page cannot be opened */
  | { at: 'orphan' }

export type SheetDo =
  | { kind: 'book'; hold: (start: number) => Promise<Result<Hold>>; release: (hold: string) => void; book: (hold: string, idem: string, answers: Record<string, string>) => Promise<Result<Booked>>; ask: boolean }
  | { kind: 'move'; from: number; move: (start: number, onWait: (waiting: boolean) => void) => Promise<Result<{ ok: true }>> }

export function ConfirmSheet({
  start,
  type,
  owner,
  hisZone,
  zone,
  clock,
  locale,
  who,
  wide,
  run,
  onClose,
  onBooked,
  onMoved,
  onPick,
  onTaken,
  onRefused
}: {
  /** the time pressed; null while the sheet is shut */
  start: number | null
  type: PageType
  owner: Owner
  hisZone: string
  zone: string
  clock: Clock
  locale: string
  who?: { name: string; email?: string } | null
  /** a desktop's width: a centred dialog, else a sheet from the bottom edge */
  wide: boolean
  run: SheetDo
  onClose: () => void
  onBooked?: (b: Booked) => void
  onMoved?: (start: number) => void
  /** another time pressed among the next three */
  onPick: (start: number) => void
  /** a time the service says is taken: the list drops it */
  onTaken?: (start: number) => void
  /** a refusal the page acts on: the session lapsed, the address must be confirmed, the page stopped taking times */
  onRefused: (r: Refused) => void
}) {
  const [phase, setPhase] = useState<Phase>({ at: run.kind === 'book' ? 'holding' : 'ready' })
  const [busy, setBusy] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const idem = useRef(newIdem())
  const held = useRef<string | null>(null)
  // While Book is in flight its hold is the booking's: leaving must not let it go under the book.
  const booking = useRef(false)
  // the hold ran out while Book was in flight: said once Book answers, if it fails
  const ranOut = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])
  const shown = useRef<number | null>(start)
  if (start !== null) shown.current = start
  const at = shown.current

  // Each time pressed is held as the sheet rises, with a confirm of its own; the last hold goes as it moves on.
  useEffect(() => {
    if (start === null) return
    setProblem(null)
    setBusy(false)
    ranOut.current = false
    idem.current = newIdem()
    if (run.kind === 'move') return setPhase({ at: 'ready' })
    let gone = false
    setPhase({ at: 'holding' })
    void run.hold(start).then((r) => {
      if (gone) {
        if (r.ok) run.release(r.value.hold)
        return
      }
      if (r.ok) {
        held.current = r.value.hold
        return setPhase({ at: 'held', hold: r.value.hold, until: r.value.until })
      }
      if (r.code === 'taken') return onTaken?.(start), setPhase({ at: 'taken', next: (r.next ?? []).slice(0, 3) })
      if (r.code === 'held') return setPhase({ at: 'many', message: 'Too many times are held right now. Try again in a few minutes.' })
      if (r.code === 'session' || r.code === 'confirm' || r.code === 'paused' || r.code === 'ended') return onRefused(r)
      setPhase({ at: 'failed', message: r.message })
    })
    return () => {
      gone = true
      if (held.current && run.kind === 'book' && !booking.current) run.release(held.current)
      if (!booking.current) held.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start])

  // A hold lasts five minutes: past `until` it has run out and the time may be gone. The id is kept, so closing still
  // lets it go should the service's clock be behind ours. A visitor's clock far off the service's (the hold just made
  // reads as already gone, or as longer than a hold lasts) counts five minutes from now instead.
  useEffect(() => {
    if (phase.at !== 'held') return
    const left = phase.until - Date.now()
    const t = setTimeout(() => (booking.current ? (ranOut.current = true) : setPhase({ at: 'lapsed' })), left > 0 && left <= HOLD_MS + 60_000 ? left : HOLD_MS)
    return () => clearTimeout(t)
  }, [phase])

  const confirm = async () => {
    if (at === null || busy) return
    const found = checkAnswers(type.questions, answers)
    setErrors(found)
    if (Object.keys(found).length) return
    setBusy(true)
    setProblem(null)
    if (run.kind === 'move') {
      const r = await run.move(at, setWaiting)
      setBusy(false)
      if (r.ok) return onMoved?.(at)
      if (r.code === 'taken') return onTaken?.(at), setPhase({ at: 'taken', next: (r.next ?? []).slice(0, 3) })
      return setProblem(r.code === 'wait' ? 'The calendar is still writing this meeting. Try again in a minute.' : r.message)
    }
    if (phase.at !== 'held') return setBusy(false)
    const hold = phase.hold
    booking.current = true
    const r = await run.book(hold, idem.current, answers)
    booking.current = false
    if (r.ok) {
      // the hold became the booking: nothing to let go
      held.current = null
      // a repeated idempotency key is answered with no key: the booking is made, its page cannot be opened
      if (!r.value.key) return onTaken?.(at), alive.current && (setBusy(false), setPhase({ at: 'orphan' }))
      return onBooked?.(r.value)
    }
    if (!alive.current) return run.release(hold)
    setBusy(false)
    if (r.code === 'taken') {
      // the service keeps a refused booking's hold until it runs out: let it go, so it never counts against the next
      run.release(hold)
      held.current = null
      onTaken?.(at)
      return setPhase({ at: 'taken', next: (r.next ?? []).slice(0, 3) })
    }
    if (r.code === 'session' || r.code === 'confirm' || r.code === 'paused' || r.code === 'ended') return onRefused(r)
    if (ranOut.current) setPhase({ at: 'lapsed' })
    setProblem(r.message)
  }

  const words = useMemo(() => (at === null ? null : timesOf(at, at + type.minutes * 60_000, zone, hisZone, clock, locale, owner.name)), [at, type.minutes, zone, hisZone, clock, locale, owner.name])
  const verb = run.kind === 'move' ? { label: 'Move here', busy: 'Moving' } : run.ask ? { label: 'Request', busy: 'Requesting' } : { label: 'Book', busy: 'Booking' }

  let body: ReactNode
  let title: ReactNode
  let line: ReactNode = null
  if (phase.at === 'taken') {
    title = 'That time was just taken'
    body = phase.next.length ? (
      <div role="group" aria-label="The next open times" className="mt-4 grid grid-cols-3 gap-2">
        {phase.next.map((s) => (
          <Button key={s} variant="outline" onClick={() => onPick(s)} className="h-14 flex-col gap-0 rounded-lg border-(--meet-edge) font-normal tabular-nums transition-[background-color,scale] duration-(--dur-fast) active:scale-[0.97] motion-reduce:active:scale-100">
            <span className="text-sm leading-5">{timeWords(s, zone, clock, locale)}</span>
            <span className="text-[11px] leading-[14px] text-muted-foreground">{dateWords(s, zone, locale, s)}</span>
          </Button>
        ))}
      </div>
    ) : null
  } else {
    title = words?.day
    // nothing can be booked from here (too many held, a hold refused): the time, its place and why, and no field to fill
    const stopped = phase.at === 'many' || phase.at === 'failed'
    body = (
      <>
        <div className="mt-1 text-[15px] leading-[22px] text-foreground tabular-nums">
          {words?.mine} <span className="text-muted-foreground">{words?.mineZone}</span>
        </div>
        {words?.his ? (
          <p className="text-[13px] leading-5 text-muted-foreground tabular-nums">
            <HisClock his={words.his} />
          </p>
        ) : null}
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] leading-5 text-foreground [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
          <MeetingFacts place={type.place} owner={owner.name} />
        </div>
        {run.kind === 'move' ? (
          <p className="mt-3 text-[13px] leading-5 text-muted-foreground">
            Moving from {dateWords(run.from, zone, locale, run.from)}, {timeWords(run.from, zone, clock, locale)}
          </p>
        ) : who && !stopped ? (
          <p className="mt-3 text-[13px] leading-5 text-muted-foreground">
            Booking as <span className="text-foreground">{who.name}</span>
            {who.email ? `, ${who.email}` : ''}
          </p>
        ) : null}
        {run.kind === 'book' && type.questions.length && !stopped ? (
          <div className="mt-5 flex flex-col gap-4">
            {type.questions.map((q) => (
              <QuestionField
                key={q.id}
                q={q}
                id={`sheet-${q.id}`}
                value={answers[q.id] ?? ''}
                error={errors[q.id]}
                onChange={(v) => {
                  setAnswers((a) => ({ ...a, [q.id]: v }))
                  if (errors[q.id]) setErrors(({ [q.id]: _, ...rest }) => rest)
                }}
              />
            ))}
          </div>
        ) : null}
        <div className={cn(run.kind === 'book' ? 'mt-4 min-h-5' : (waiting || problem) && 'mt-4')}>
          {phase.at === 'orphan' ? (
            <p role="status" className="text-[13px] leading-5 text-foreground">
              This time is booked, but its page could not be opened here.
            </p>
          ) : phase.at === 'held' ? (
            <Quiet className="text-[13px] leading-5">
              {/* read against the phone's own clock: the zone is named when the list is read in another */}
              Held for you until {timeWords(phase.until, zone, clock, locale)}
              {zone !== detectZone() ? ` ${zoneShort(zone, phase.until, locale)}` : ''}.
            </Quiet>
          ) : phase.at === 'holding' ? (
            <Quiet className="text-[13px] leading-5">Holding this time for you.</Quiet>
          ) : phase.at === 'lapsed' ? (
            <p role="status" className="text-[13px] leading-5 text-foreground">
              Your hold on this time ran out. It may still be open.
            </p>
          ) : phase.at === 'many' || phase.at === 'failed' ? (
            <Problem>{phase.message}</Problem>
          ) : waiting ? (
            <p role="status" className="text-[13px] leading-5 text-muted-foreground">
              {WAIT_WORDS}
            </p>
          ) : null}
          {problem ? <Problem className="mt-2">{problem}</Problem> : null}
        </div>
      </>
    )
  }

  const back = (
    <Button variant="ghost" className={BIG} onClick={onClose} disabled={busy}>
      Back
    </Button>
  )
  // one way out, named Back in every state; Book only where it can do something
  const actions =
    phase.at === 'many' || phase.at === 'failed' ? (
      // the one way out, across the row
      <Button variant="outline" className={cn(BIG, 'flex-1 border-(--meet-edge)')} onClick={onClose}>
        Back
      </Button>
    ) : phase.at === 'taken' || phase.at === 'orphan' ? (
      back
    ) : phase.at === 'lapsed' ? (
      <>
        {back}
        <Button className={cn(BIG, 'flex-1')} disabled={busy} onClick={() => at !== null && onPick(at)}>
          Hold it again
        </Button>
      </>
    ) : (
      <>
        {back}
        <Button className={cn(BIG, 'flex-1 aria-disabled:opacity-50')} disabled={busy || (run.kind === 'book' && phase.at !== 'held')} focusableWhenDisabled onClick={confirm}>
          <BusyLabel busy={busy} label={verb.label} busyLabel={verb.busy} />
        </Button>
      </>
    )

  const inner = (Title: typeof DialogTitle | typeof SheetTitle, Description: typeof DialogDescription | typeof SheetDescription) => (
    <div className="flex flex-col">
      <Title className="text-lg leading-[26px] font-semibold tracking-[-0.01em] text-balance">{title}</Title>
      {line ? <Description className="mt-1 text-sm leading-[22px] text-pretty text-muted-foreground">{line}</Description> : null}
      {body}
      <div className="mt-5 flex gap-2">{actions}</div>
    </div>
  )

  const open = start !== null
  const change = (next: boolean) => !next && !busy && onClose()
  // The sheet takes the focus itself: a field focused on open would raise a phone's keyboard over it, and on a desktop
  // its ring would pull the eye from Book.
  const self = useRef<HTMLDivElement>(null)
  // A state that takes away the press the visitor used (a time just taken, a hold run out, Book's page out of reach)
  // leaves the focus nowhere: it goes back to the sheet, which names the new state in its title.
  useEffect(() => {
    if (start === null) return
    const el = self.current
    if (el && !el.contains(document.activeElement)) el.focus()
  }, [phase.at, start])
  return wide ? (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent ref={self} initialFocus={self} showCloseButton={false} size="sm" className="gap-0 p-5" data-meet-sheet="">
        {inner(DialogTitle, DialogDescription)}
      </DialogContent>
    </Dialog>
  ) : (
    <Sheet open={open} onOpenChange={change}>
      <SheetContent ref={self} initialFocus={self} side="bottom" showCloseButton={false} // it rises from the bottom edge itself, on the drawer's curve and length (the kit's sheet slides 16px)
        className="max-h-[calc(100dvh-1.5rem)] gap-0 overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] motion-safe:data-[side=bottom]:starting:translate-y-[calc(100%+0.75rem)] motion-safe:data-[side=bottom]:data-ending-style:translate-y-[calc(100%+0.75rem)]" data-meet-sheet="">
        {inner(SheetTitle, SheetDescription)}
      </SheetContent>
    </Sheet>
  )
}

/** How long the service holds a time (the contract's five minutes). */
const HOLD_MS = 5 * 60_000

/** A time in the visitor's words, and in his when his clock reads it otherwise. */
export function timesOf(start: number, end: number, zone: string, his: string, clock: Clock, locale: string, owner: string) {
  const mine = spanWords(start, end, zone, clock, locale)
  const differs = offsetAt(zone, start) !== offsetAt(his, start)
  return {
    day: dayWords(wallOf(zone, start).date, locale).long,
    mine,
    mineZone: zoneLong(zone, start, locale),
    his: differs ? { span: spanWords(start, end, his, clock, locale), who: `for ${firstName(owner)}, ${zoneLong(his, start, locale)}` } : null
  }
}

/** His clock's line: the span, then "for Landon, Central Time" kept whole, so a break falls only between the two. */
export function HisClock({ his }: { his: { span: string; who: string } }) {
  return (
    <>
      {his.span} <span className="whitespace-nowrap">{his.who}</span>
    </>
  )
}
