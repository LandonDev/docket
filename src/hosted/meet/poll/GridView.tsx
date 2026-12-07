import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useInBones } from '@renderer/components/bones'
import { BusyLabel, Button } from '@renderer/components/ui/button'
import { RadioChoice, RadioGroup } from '@renderer/components/ui/radio-group'
import { Spinner } from '@renderer/components/ui/spinner'
import { Tabs, TABS_PILL_TRIGGER, TabsIndicator, TabsList, TabsTrigger } from '@renderer/components/ui/tabs'
import { cn } from '@renderer/lib/cn'
import { faceUrl, type Auth, type PollApi, type Refused } from '../api'
import { daysBoard, firstDayOf, pagesOf, PAGE, timesBoard, weeklyBoard, type Shown } from '../board'
import { BIG, Column, Fact, Head, Problem, Quiet, useWide } from '../frame'
import { Calendar, Check, ChevronLeft, ChevronRight } from '../icons'
import { keepCells, unsavedCells } from '../keep'
import { answerOf, heatOf, heatShade, type Brush } from '../paint'
import { Saver, type SaveState } from '../save'
import type { PollGrid } from '../wire'
import { clockOf, dateWords, dayWords, detectZone, firstName, gapShifts, hisZoneLine, knownZone, pageLocale, spanWords, wallOf, zoneLong } from '../zone'
import { listOf } from '../gate/Gate'
import { MeetingFacts } from './facts'
import { PaintGrid, type Heat } from './PaintGrid'
import { Sent } from './Sent'
import { ZonePicker } from './ZonePicker'

/**
 * A poll once the visitor is past the gate (the plan's pick, "paint the
 * week"): the head and the zone at the side, the grid beside them on a
 * desktop and under them on a phone, and one foot that says what is saved and
 * holds Done. Every stroke saves; Done shows what happens next.
 */

const language = () => (typeof navigator === 'undefined' ? 'en-US' : navigator.language || 'en-US')

const SAMPLE_DAY = Date.UTC(2026, 11, 14, 15)
/** The grid's bones are this poll drawn at rest: five days of four hours. */
export const SAMPLE_GRID: PollGrid = {
  state: 'open',
  title: 'Spring LAN planning call',
  note: 'Half an hour to settle the venue and the bracket.',
  owner: { name: 'Landon Hale', face: false },
  job: 'Purdue Esports',
  zone: 'America/Chicago',
  mode: 'times',
  slot: 30,
  length: 30,
  place: { kind: 'video', video: 'meet' },
  cells: Array.from({ length: 40 }, (_, k) => ({ i: k, start: SAMPLE_DAY + Math.floor(k / 8) * 86_400_000 + (k % 8) * 1_800_000, end: SAMPLE_DAY + Math.floor(k / 8) * 86_400_000 + ((k % 8) + 1) * 1_800_000 })),
  keepDays: 30,
  me: { name: 'Sample', confirmed: false, cells: '0'.repeat(40), sent: false },
  group: { count: 0 }
}

/** The board for a poll's mode, in the visitor's zone and habits. */
export function boardOf(grid: PollGrid, zone: string, lang: string): Shown {
  const locale = pageLocale(lang)
  if (grid.mode === 'days') return daysBoard(grid.cells, locale, firstDayOf(lang))
  if (grid.mode === 'weekly') return weeklyBoard(grid.cells, zone, clockOf(lang), locale, firstDayOf(lang))
  return timesBoard(grid.cells, zone, clockOf(lang), locale)
}

/** The instant the poll's zone words are measured at: its first time, else now. */
const firstAt = (grid: PollGrid, now: number) => grid.cells.reduce<number | null>((m, c) => (m !== null ? m : (c.start ?? c.next ?? null)), null) ?? now

/** What was picked, in the visitor's words: a sentence's long day, the span, and the zone it is read in. */
export function pickedWords(grid: PollGrid, zone: string, lang: string): string | null {
  const p = grid.picked
  if (!p) return null
  const locale = pageLocale(lang)
  if ('date' in p) return dayWords(p.date, locale).long
  // the span reads as one: it never breaks across two lines
  return `${dayWords(wallOf(zone, p.start).date, locale).long}, ${spanWords(p.start, p.end, zone, clockOf(lang), locale).replace(/ /g, '\u00a0')} ${zoneLong(zone, p.start, locale)}`
}

/** The page range a page of columns covers: "Dec 14 to 20", "Dec 28 to Jan 3". */
export function rangeWords(shown: Shown, page: number, locale: string): string {
  const cols = shown.columns.slice(page * PAGE, page * PAGE + PAGE)
  if (!cols.length || shown.kind !== 'times') return ''
  const a = cols[0]!.key
  const b = cols[cols.length - 1]!.key
  const month = (d: string) => new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' }).format(Date.parse(`${d}T00:00:00Z`))
  const day = (d: string) => String(Number(d.slice(8)))
  if (a === b) return `${month(a)} ${day(a)}`
  return a.slice(0, 7) === b.slice(0, 7) ? `${month(a)} ${day(a)} to ${day(b)}` : `${month(a)} ${day(a)} to ${month(b)} ${day(b)}`
}

export function GridView({
  id,
  api,
  auth,
  grid,
  start = 'grid',
  returnKey,
  unconfirmed,
  onKey,
  onLost,
  onConfirm,
  onForgotten,
  bones = false
}: {
  id: string
  api: PollApi
  auth: Auth
  grid: PollGrid
  start?: 'grid' | 'sent'
  returnKey: string | null
  /** the address could not be confirmed and the visitor went on */
  unconfirmed?: boolean
  onKey: (key: string) => void
  /** the session or return key no longer opens the poll */
  onLost: (r: Refused) => void
  /** the session must confirm its address first */
  onConfirm: () => void
  onForgotten: () => void
  /** drawn as bones before the poll is known: no foot, since a closed poll has none */
  bones?: boolean
}) {
  const lang = language()
  const locale = pageLocale(lang)
  const wide = useWide()
  const [zone, setZone] = useState(() => {
    const z = detectZone()
    return knownZone(z) ? z : grid.zone
  })
  const [now] = useState(() => Date.now())
  const at = firstAt(grid, now)
  const shown = useMemo(() => boardOf(grid, zone, lang), [grid, zone, lang])
  const n = grid.cells.reduce((m, c) => Math.max(m, c.i + 1), 0)
  const offSet = useMemo(() => new Set(grid.cells.filter((c) => c.off).map((c) => c.i)), [grid])
  const [cells, setCells] = useState(() => answerOf(unsavedCells(id) ?? grid.me.cells, n))
  const [brush, setBrush] = useState<Brush>('1')
  const [view, setView] = useState<'mine' | 'all'>('mine')
  const [page, setPage] = useState(0)
  const [save, setSave] = useState<SaveState>(() => (grid.me.sent ? { at: 'saved', savedAt: 0 } : { at: 'idle' }))
  const [said, setSaid] = useState('')
  const [screen, setScreen] = useState<'grid' | 'sent'>(start)
  const [arrived, setArrived] = useState(false)
  const [done, setDone] = useState(false)
  const [closed, setClosed] = useState(grid.state !== 'open')
  const [picked, setPicked] = useState<number | null>(null)
  const touched = useRef(grid.me.sent)
  // the hint stands until the first stroke ends
  const [stroked, setStroked] = useState(false)

  const saver = useMemo(
    () =>
      new Saver({
        post: (c) => api.answer(auth, c),
        keep: (c) => keepCells(id, c),
        onKey,
        onState: (s) => {
          setSave(s)
          if (s.at === 'saved') {
            // said once in the polite region: cleared first, so a second "Saved" is heard too
            setSaid('')
            requestAnimationFrame(() => setSaid('Saved'))
          }
          if (s.at === 'refused') {
            if (s.refused.code === 'closed') setClosed(true)
            else if (s.refused.code === 'session') onLost(s.refused)
            else if (s.refused.code === 'confirm') onConfirm()
          }
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, auth, id]
  )
  useEffect(() => () => saver.stop(), [saver])
  const inBones = useInBones()
  // Cells painted and not saved before a reload go now.
  useEffect(() => {
    if (inBones) return
    const kept = unsavedCells(id)
    if (kept && kept.length === n && kept !== grid.me.cells && grid.state === 'open') {
      touched.current = true
      saver.change(kept)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saver])
  // A poll that closes while it is open here turns read only.
  useEffect(() => {
    if (!grid.closesAt || closed) return
    const left = grid.closesAt - Date.now()
    if (left > 2 ** 31 - 1) return
    const t = setTimeout(() => setClosed(true), Math.max(0, left))
    return () => clearTimeout(t)
  }, [grid.closesAt, closed])

  const paint = (next: string, end: boolean) => {
    if (closed) return
    setCells(next)
    if (end) {
      touched.current = true
      setStroked(true)
      saver.change(next)
    }
  }

  const finish = async () => {
    setDone(true)
    // Done with nothing painted still answers: "not free at any of these times".
    if (!touched.current) {
      touched.current = true
      saver.change(cells)
    }
    const ok = await saver.flush()
    setDone(false)
    if (ok) {
      setArrived(true)
      setScreen('sent')
      window.scrollTo({ top: 0 })
    }
  }

  const people = grid.group.people
  const mineCounts = cells.includes('1') || cells.includes('2') || grid.me.sent
  const heat: Heat | null = useMemo(() => {
    if (view !== 'all' || !people) return null
    const answers = [...people.map((p) => p.cells), ...(mineCounts ? [cells] : [])]
    return { ...heatOf(answers, n), of: answers.length }
  }, [view, people, cells, n, mineCounts])

  const facts = (
    <>
      <MeetingFacts length={grid.length} place={grid.place} owner={grid.owner.name} />
      {grid.closesAt && !closed ? <Fact icon={<Calendar aria-hidden />}>Closes {dateWords(grid.closesAt, zone, locale, now)}</Fact> : null}
    </>
  )
  const head = <Head owner={grid.owner} job={grid.job} face={faceUrl('p', id)} title={grid.title} note={grid.note} facts={facts} />

  if (screen === 'sent')
    return (
      <Sent
        grid={grid}
        shown={shown}
        cells={cells}
        id={id}
        api={api}
        auth={auth}
        returnKey={returnKey}
        arrived={arrived}
        closed={closed}
        onChange={() => {
          setArrived(false)
          setScreen('grid')
        }}
        onForgotten={onForgotten}
      />
    )

  const pages = pagesOf(shown)
  const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches
  const who = picked !== null && heat ? whoOf(picked, grid, cells, mineCounts) : null
  const picks = grid.picked ? pickedWords(grid, zone, lang) : null
  const unit = grid.mode === 'days' ? 'day' : 'time'
  const range = rangeWords(shown, page, locale)
  // who is free at the pressed tile: its name, a dot, the names (a reader hears a colon in the dot's place)
  const readout = (
    <p aria-live="polite" className="min-h-10 text-[13px] leading-5 text-pretty text-muted-foreground">
      {who ? (
        <>
          <span className="font-medium text-foreground">{shown.names[picked!]}</span>
          <span aria-hidden className="mx-1.5">·</span>
          <span className="sr-only">: </span>
          {who}
        </>
      ) : heat?.of ? (
        `${coarse ? 'Tap' : 'Click'} a ${unit} to see who is free then.`
      ) : (
        'No one has answered yet.'
      )}
    </p>
  )

  return (
    <div className="flex flex-1 flex-col">
      <Column wide className="md:grid md:grid-cols-[18.5rem_minmax(0,1fr)] md:items-start md:gap-x-12 md:pt-10">
        <aside className="flex min-w-0 flex-col md:sticky md:top-10">
          {head}
          {closed ? (
            <p className="mt-5 text-sm leading-[22px] text-foreground">
              {grid.state === 'picked' && picks ? (
                <>
                  {firstName(grid.owner.name)} picked <span className="font-medium">{picks}</span>.
                </>
              ) : (
                'This poll is closed.'
              )}{' '}
              <span className="text-muted-foreground">Your answer as it was saved is below.</span>
            </p>
          ) : unconfirmed ? (
            <Quiet className="mt-4 text-[13px] leading-5">We could not confirm your address, so no invitation will be mailed to you.</Quiet>
          ) : null}
          {/* The zone and the switch to everyone's answers (or how many gave one) share a row on a phone, his zone under
              them; in a desktop's narrow side the switch goes under his zone, so the zone's name is never cut. */}
          <div className={cn('mt-6 grid items-center gap-x-2 gap-y-2', grid.mode !== 'days' && (people || grid.group.count > 0) ? 'grid-cols-[minmax(0,1fr)_auto] md:grid-cols-1' : 'grid-cols-1')}>
            {grid.mode !== 'days' ? (
              <span className="flex min-w-0">
                <ZonePicker zone={zone} his={grid.zone} at={at} locale={locale} onChange={setZone} />
              </span>
            ) : null}
            {people ? (
              <Tabs value={view} onValueChange={(v) => (setView(v as 'mine' | 'all'), setPicked(null))} className="md:order-last md:mt-3">
                {/* the brush's size beside it: 36px and 14px words, 44px and 15px on touch (the kit's own height is a variant, so it is named as one) */}
                <TabsList className={cn('relative group-data-[orientation=horizontal]/tabs:h-9 pointer-coarse:group-data-[orientation=horizontal]/tabs:h-11', grid.mode === 'days' && 'w-full md:w-fit')}>
                  <TabsIndicator />
                  <TabsTrigger value="mine" className={cn(TABS_PILL_TRIGGER, 'px-3 text-sm pointer-coarse:text-[15px]')}>
                    Mine
                  </TabsTrigger>
                  <TabsTrigger value="all" className={cn(TABS_PILL_TRIGGER, 'px-3 text-sm pointer-coarse:text-[15px]')}>
                    Everyone
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            ) : grid.group.count > 0 ? (
              <Quiet className="text-[13px] leading-5 md:order-last md:mt-3">
                {grid.group.count} {grid.group.count === 1 ? 'other has' : 'others have'} answered
              </Quiet>
            ) : null}
            {grid.mode !== 'days' ? (
              <Quiet className="col-span-full text-[13px] leading-5 md:col-span-1">
                {hisZoneLine(grid.owner.name, grid.zone, zone, at, locale)}
                {/* a weekly poll's times are its next week's: where the two places change clocks on different days, a
                    time read here moves by an hour across the year */}
                {grid.mode === 'weekly' && gapShifts(grid.zone, zone, at) ? ' These are the coming week’s times; when only one of you changes clocks, they move by an hour.' : null}
              </Quiet>
            ) : null}
          </div>
          {view === 'mine' && closed ? <AnswerKey cells={cells} className="mt-5" /> : null}
          {view === 'mine' && !closed ? (
            <div className="mt-5 flex flex-col gap-2">
              <Brush value={brush} onChange={setBrush} />
              {stroked || grid.me.sent ? null : <Quiet className="text-[13px] leading-5">{`${coarse ? 'Tap' : 'Click'} a ${unit}, or ${coarse ? 'hold and drag' : 'drag'} across several.`}</Quiet>}
            </div>
          ) : null}
          {view === 'all' && heat ? (
            <div className="mt-5 flex flex-col gap-3">
              <Legend of={heat.of} />
              {wide ? readout : null}
            </div>
          ) : null}
        </aside>
        <GridFrame
          label="Times"
          className="mt-6 md:mt-0"
          cols={pages > 1 ? PAGE : Math.min(PAGE, shown.cols)}
          top={
            range || (!wide && heat) ? (
              <>
                {range ? <RangeBar words={range} page={page} pages={pages} onPage={setPage} /> : null}
                {/* on a phone the side scrolls away: who is free at the pressed tile rides with the day row */}
                {!wide && heat ? <div className="ps-10 pb-2">{readout}</div> : null}
              </>
            ) : null
          }
        >
          <PaintGrid
            shown={shown}
            cells={cells}
            off={(i) => offSet.has(i)}
            brush={brush}
            heat={heat}
            readOnly={closed}
            page={page}
            onPage={setPage}
            onPaint={paint}
            picked={picked}
            onPick={setPicked}
            span={pages > 1 ? PAGE : undefined}
            label={heat ? 'Everyone’s times' : 'Your times'}
          />
        </GridFrame>
      </Column>
      {closed || bones ? null : (
        <footer className="mp-foot sticky bottom-0 z-10 border-t border-border bg-background px-4 pt-3">
          <div className="mx-auto flex w-full max-w-5xl items-center gap-3 md:justify-end md:px-8">
            {/* the answer's state beside the press it is about */}
            <div className="min-w-0 flex-1 md:flex-none">
              <SaveLine state={save} />
            </div>
            <span className="sr-only" aria-live="polite">
              {said}
            </span>
            <Button className={cn(BIG, 'min-w-24')} disabled={done} onClick={finish}>
              <BusyLabel busy={done} label="Done" />
            </Button>
          </div>
        </footer>
      )}
    </div>
  )
}

/**
 * The days a page of the grid covers ("Dec 14 to 20"), set where the grid's columns start, and on a poll longer than a
 * week the two arrows that page it, together at the end: a longer poll pages by week and never scrolls sideways.
 */
export function RangeBar({ words, page, pages, onPage }: { words: string; page: number; pages: number; onPage: (page: number) => void }) {
  return (
    <div className={cn('flex items-center gap-1 ps-10', pages > 1 ? 'h-9 pointer-coarse:h-11' : 'pt-1 pb-2')}>
      <span className="min-w-0 flex-1 text-[13px] leading-5 font-medium text-foreground tabular-nums" aria-live={pages > 1 ? 'polite' : undefined}>
        {words}
      </span>
      {pages > 1 ? (
        <>
          <Button variant="ghost" size="icon" className="size-8 pointer-coarse:size-11" aria-label="Earlier days" disabled={page === 0} onClick={() => onPage(page - 1)}>
            <ChevronLeft />
          </Button>
          <Button variant="ghost" size="icon" className="size-8 pointer-coarse:size-11" aria-label="Later days" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>
            <ChevronRight />
          </Button>
        </>
      ) : null}
    </div>
  )
}

/**
 * The grid's frame: what rides over the day row (the range, a phone's readout) sticks with it, the day row held under
 * it by its measured height.
 */
export function GridFrame({ label, cols, top, className, children }: { label: string; cols: number; top?: ReactNode; className?: string; children: ReactNode }) {
  const above = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(0)
  const has = !!top
  useEffect(() => {
    const el = above.current
    if (!el) return setHeight(0)
    const read = () => setHeight(el.offsetHeight)
    read()
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(read)
    watch.observe(el)
    return () => watch.disconnect()
  }, [has])
  return (
    <section aria-label={label} className={cn('mg-frame flex min-w-0 flex-col', className)} style={{ ['--cols' as string]: String(cols), ['--top-h' as string]: `${height}px` }}>
      {top ? (
        <div ref={above} className="mg-top">
          {top}
        </div>
      ) : null}
      {children}
    </section>
  )
}

/** A read-only answer's key: the brush's swatches for the kinds it holds, so its fills say what they mean. */
export function AnswerKey({ cells, className }: { cells: string; className?: string }) {
  const kinds = (['1', '2'] as const).filter((m) => cells.includes(m))
  if (!kinds.length) return null
  return (
    <span className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] leading-5 text-muted-foreground', className)}>
      {kinds.map((m) => (
        <span key={m} className="inline-flex items-center gap-1.5">
          <span aria-hidden className="mg-swatch" data-mark={m} />
          {m === '1' ? 'Free' : 'If needed'}
        </span>
      ))}
    </span>
  )
}

/** The brush, Free or If needed: one segmented row of two radios, each its swatch and its word. */
function Brush({ value, onChange }: { value: Brush; onChange: (b: Brush) => void }) {
  return (
    <RadioGroup<Brush>
      value={value}
      onValueChange={(v) => onChange(v)}
      aria-label="Paint as"
      className="w-full flex-row gap-0 rounded-lg bg-muted p-0.5 md:w-fit"
    >
      {(['1', '2'] as const).map((mark) => (
        <RadioChoice
          key={mark}
          value={mark}
          label={<Swatch mark={mark}>{mark === '1' ? 'Free' : 'If needed'}</Swatch>}
          // the radio's dot stays for readers and keys; the segment it sits in shows the choice
          className="relative h-8 flex-1 items-center justify-center gap-0 rounded-md px-3 py-0 text-muted-foreground transition-[background-color,color] duration-(--dur-hover) has-data-checked:bg-background has-data-checked:text-foreground has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-accent pointer-coarse:h-10 md:flex-none [&>span:first-child]:sr-only"
        />
      ))}
    </RadioGroup>
  )
}

/** A brush's name beside its swatch. */
function Swatch({ mark, children }: { mark: '1' | '2'; children: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm leading-5 pointer-coarse:text-[15px]">
      <span aria-hidden className="mg-swatch" data-mark={mark} />
      {children}
    </span>
  )
}

/** The ramp's legend: none free to all free, each step drawn. */
function Legend({ of }: { of: number }) {
  const steps = Math.min(5, Math.max(1, of))
  return (
    <div className="flex items-center gap-1 text-xs leading-4 text-muted-foreground tabular-nums" aria-label={`Darker means more people free, up to ${of}`} role="img">
      <span className="me-1">0</span>
      <span className="mg-swatch" />
      {Array.from({ length: steps }, (_, k) => (
        <span key={k} className="mg-swatch" data-heat={heatShade(k + 1, of)} />
      ))}
      <span className="ms-1">{of} free</span>
    </div>
  )
}

/** Who is free at a cell, by name, for the press on everyone's grid: "Sam Ortiz and you are free. Dana Reyes if needed." */
export function whoOf(i: number, grid: PollGrid, mine: string, mineCounts: boolean): string {
  const free: string[] = []
  const maybe: string[] = []
  // a name never splits across two lines
  const whole = (name: string) => name.replace(/ /g, '\u00a0')
  for (const p of grid.group.people ?? []) {
    if (p.cells[i] === '1') free.push(whole(p.name))
    else if (p.cells[i] === '2') maybe.push(whole(p.name))
  }
  if (mineCounts) {
    if (mine[i] === '1') free.push('you')
    else if (mine[i] === '2') maybe.push('you')
  }
  const head = free.length ? `${listOf(free, 'and')} ${free.length === 1 && free[0] !== 'you' ? 'is' : 'are'} free.` : 'No one is free then.'
  const tail = maybe.length ? ` ${listOf(maybe, 'and')} if needed.` : ''
  return `${head}${tail}`
}

/** The foot's word on the answer: saving, saved, or not saved and trying again. */
function SaveLine({ state }: { state: SaveState }) {
  if (state.at === 'saving')
    return (
      <span className="inline-flex items-center gap-2 text-[13px] leading-5 text-muted-foreground">
        <Spinner aria-hidden className="size-3.5" />
        Saving
      </span>
    )
  if (state.at === 'failed') return <span className="text-[13px] leading-5 text-destructive">Not saved yet. Trying again.</span>
  if (state.at === 'refused') return <Problem>{state.refused.message}</Problem>
  if (state.at === 'saved')
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5 text-[13px] leading-5 text-muted-foreground">
        <Check aria-hidden className="size-3.5 shrink-0" />
        <span className="truncate">Saved</span>
      </span>
    )
  return null
}
