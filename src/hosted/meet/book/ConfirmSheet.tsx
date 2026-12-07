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
import { dayWords, firstName, offsetAt, spanWords, timeWords, wallOf, zoneLong, type Clock } from '../zone'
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

export type SheetDo =
  | { kind: 'book'; hold: (start: number) => Promise<Result<Hold>>; release: (hold: string) => void; book: (hold: string, idem: string, answers: Record<string, string>) => Promise<Result<Booked>>; ask: boolean }
  | { kind: 'move'; move: (start: number, onWait: (waiting: boolean) => void) => Promise<Result<{ ok: true }>> }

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
  const shown = useRef<number | null>(start)
  if (start !== null) shown.current = start
  const at = shown.current

  // Each time pressed is held as the sheet rises, with a confirm of its own; the last hold goes as it moves on.
  useEffect(() => {
    if (start === null) return
    setProblem(null)
    setBusy(false)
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
      if (r.code === 'taken') return setPhase({ at: 'taken', next: (r.next ?? []).slice(0, 3) })
      if (r.code === 'held') return setPhase({ at: 'many', message: r.message })
      if (r.code === 'session' || r.code === 'confirm' || r.code === 'paused' || r.code === 'ended') return onRefused(r)
      setPhase({ at: 'failed', message: r.message })
    })
    return () => {
      gone = true
      if (held.current && run.kind === 'book') run.release(held.current)
      held.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start])

  // A hold lasts five minutes: past `until` it has lapsed and the time may be gone.
  useEffect(() => {
    if (phase.at !== 'held') return
    const t = setTimeout(() => {
      held.current = null
      setPhase({ at: 'lapsed' })
    }, Math.max(0, phase.until - Date.now()))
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
      if (r.code === 'taken') return setPhase({ at: 'taken', next: (r.next ?? []).slice(0, 3) })
      return setProblem(r.code === 'wait' ? 'The calendar is still writing this meeting. Try again in a minute.' : r.message)
    }
    if (phase.at !== 'held') return setBusy(false)
    const r = await run.book(phase.hold, idem.current, answers)
    if (r.ok) {
      // the hold became the booking: nothing to let go
      held.current = null
      return onBooked?.(r.value)
    }
    setBusy(false)
    if (r.code === 'taken') return (held.current = null), setPhase({ at: 'taken', next: (r.next ?? []).slice(0, 3) })
    if (r.code === 'session' || r.code === 'confirm' || r.code === 'paused' || r.code === 'ended') return onRefused(r)
    setProblem(r.message)
  }

  const words = useMemo(() => (at === null ? null : timesOf(at, at + type.minutes * 60_000, zone, hisZone, clock, locale, owner.name)), [at, type.minutes, zone, hisZone, clock, locale, owner.name])
  const verb = run.kind === 'move' ? { label: 'Move here', busy: 'Moving' } : run.ask ? { label: 'Request', busy: 'Requesting' } : { label: 'Book', busy: 'Booking' }

  let body: ReactNode
  let title: ReactNode
  let line: ReactNode = null
  if (phase.at === 'taken') {
    title = 'That time was just taken'
    line = phase.next.length ? 'Someone booked it a moment ago. These are the next open times.' : 'Someone booked it a moment ago.'
    body = (
      <div className="mt-4 grid grid-cols-3 gap-2">
        {phase.next.map((s) => (
          <Button key={s} variant="outline" onClick={() => onPick(s)} className="h-14 flex-col gap-0 rounded-lg border-input font-normal tabular-nums transition-[background-color,scale] duration-(--dur-fast) active:scale-[0.97] motion-reduce:active:scale-100">
            <span className="text-sm leading-5">{timeWords(s, zone, clock, locale)}</span>
            <span className="text-[11px] leading-[14px] text-muted-foreground">{dayWords(wallOf(zone, s).date, locale).weekday}, {shortDay(s, zone, locale)}</span>
          </Button>
        ))}
      </div>
    )
  } else {
    title = words?.day
    body = (
      <>
        <div className="mt-1 text-[15px] leading-[22px] text-foreground tabular-nums">
          {words?.mine} <span className="text-muted-foreground">{words?.mineZone}</span>
        </div>
        {words?.his ? <p className="text-[13px] leading-5 text-muted-foreground tabular-nums">{words.his}</p> : null}
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] leading-5 text-foreground [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
          <MeetingFacts length={type.minutes} place={type.place} owner={owner.name} />
        </div>
        {who ? (
          <p className="mt-3 text-[13px] leading-5 text-muted-foreground">
            {run.kind === 'move' ? 'Moving' : 'Booking'} as <span className="text-foreground">{who.name}</span>
            {who.email ? `, ${who.email}` : ''}
          </p>
        ) : null}
        {run.kind === 'book' && type.questions.length ? (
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
        <div className="mt-4 min-h-5">
          {phase.at === 'held' ? (
            <Quiet className="text-[13px] leading-5">Held for you until {timeWords(phase.until, zone, clock, locale)}.</Quiet>
          ) : phase.at === 'holding' ? (
            <Quiet className="text-[13px] leading-5">Holding this time for you.</Quiet>
          ) : phase.at === 'lapsed' ? (
            <p role="status" className="text-[13px] leading-5 text-foreground">
              Your hold on this time lapsed. It may still be open.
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

  const actions =
    phase.at === 'taken' ? (
      <Button variant="ghost" className={cn(BIG, 'flex-1')} onClick={onClose}>
        See all times
      </Button>
    ) : phase.at === 'lapsed' ? (
      <>
        <Button variant="ghost" className={BIG} onClick={onClose}>
          See open times
        </Button>
        <Button className={cn(BIG, 'flex-1')} onClick={() => at !== null && onPick(at)}>
          Hold it again
        </Button>
      </>
    ) : (
      <>
        <Button variant="ghost" className={BIG} onClick={onClose} disabled={busy}>
          Back
        </Button>
        <Button className={cn(BIG, 'flex-1')} disabled={busy || (run.kind === 'book' && phase.at !== 'held')} onClick={confirm}>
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
  // On a phone the sheet takes the focus itself: a field focused on open would raise the keyboard over the sheet.
  const self = useRef<HTMLDivElement>(null)
  return wide ? (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent showCloseButton={false} size="sm" className="gap-0 p-5" data-meet-sheet="">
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

const shortDay = (s: number, zone: string, locale: string) => {
  const w = dayWords(wallOf(zone, s).date, locale)
  return `${w.month} ${w.day}`
}

/** A time in the visitor's words, and in his when his clock reads it otherwise. */
export function timesOf(start: number, end: number, zone: string, his: string, clock: Clock, locale: string, owner: string) {
  const mine = spanWords(start, end, zone, clock, locale)
  const differs = offsetAt(zone, start) !== offsetAt(his, start)
  return {
    day: dayWords(wallOf(zone, start).date, locale).long,
    mine,
    mineZone: zoneLong(zone, start, locale),
    his: differs ? `${spanWords(start, end, his, clock, locale)} for ${firstName(owner)}, ${zoneLong(his, start, locale)}` : null
  }
}
