import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bones, Loaded } from '@renderer/components/bones'
import { Button } from '@renderer/components/ui/button'
import { cn } from '@renderer/lib/cn'
import { faceUrl, pollApi, type Auth, type Refused } from '../api'
import { BIG, Column, Fact, Head, Nothing, Unreachable } from '../frame'
import { CodeStep } from '../gate/CodeStep'
import { addressOf, emptyDraft, Gate, keptLine, type Draft } from '../gate/Gate'
import { Calendar } from '../icons'
import { fragmentOf, keepCells, keepSentTo, keepToken, sentTo, tokenFor, withReturn } from '../keep'
import { PageBones } from '../MeetApp'
import type { Entered, OpenFront, PollFront, PollGrid } from '../wire'
import { dateWords, detectZone, firstName, knownZone, pageLocale, zoneLong } from '../zone'
import { pagesOf } from '../board'
import { AnswerKey, boardOf, GridFrame, GridView, pickedWords, RangeBar, rangeWords, SAMPLE_GRID } from './GridView'
import { MeetingFacts } from './facts'
import { PaintGrid } from './PaintGrid'

/**
 * A poll's public page (`/p/<id>`), in the order a visitor meets it: the poll
 * opens (or says it cannot, or that it ended), the gate, the code when his
 * poll confirms addresses, then the grid. A visitor back on their own link
 * (`#r=`) goes straight to their answer; one back within two hours in the
 * same tab goes on with the session the gate gave.
 */

type Step =
  | { at: 'loading' }
  | { at: 'unreachable'; retrying: boolean }
  | { at: 'gone' }
  | { at: 'ended'; front: Exclude<PollFront, OpenFront>; grid: PollGrid | null }
  | { at: 'gate'; front: OpenFront; draft: Draft; notice?: string }
  | { at: 'code'; front: OpenFront; draft: Draft; auth: Auth; email: string; capped: boolean; testCode?: string }
  | { at: 'grid'; front: OpenFront | null; auth: Auth; grid: PollGrid | null; unconfirmed?: boolean; start?: 'grid' | 'sent' }
  | { at: 'forgotten'; title: string; owner: PollGrid['owner']; job: string }

const lang = () => navigator.language || 'en-US'
const noop = () => {}
const ID_SAMPLE = 'sample0000000000'
/** The bones' grid asks nothing: its client is never called. */
const SAMPLE_API = pollApi(ID_SAMPLE)

/** The service takes a gate's nonce only once it is 1.2 s old (no person fills a form faster): the page waits out the rest. */
export const NONCE_AGE_MS = 1_300
const aged = (at: number) => new Promise<void>((ok) => setTimeout(ok, Math.max(0, at + NONCE_AGE_MS - Date.now())))

export function PollPage({ id, preview }: { id: string; preview: string | null }) {
  const api = useMemo(() => pollApi(id), [id])
  const [step, setStep] = useState<Step>({ at: 'loading' })
  const [returnKey, setReturnKey] = useState<string | null>(() => fragmentOf(location.hash).r ?? null)
  // The gate's nonce and when it was read: a stale one (a restart of the service) is read again once.
  const nonce = useRef<{ value: string; at: number }>({ value: '', at: 0 })

  const setKey = useCallback((key: string | null) => {
    history.replaceState(history.state, '', location.pathname + location.search + withReturn(location.hash, key))
    setReturnKey(key)
  }, [])

  /** Opens the grid for `auth`; what to do when it no longer opens is the caller's. */
  const openGrid = useCallback(
    async (front: OpenFront | null, auth: Auth, extra: { unconfirmed?: boolean } = {}): Promise<Refused | null> => {
      setStep({ at: 'grid', front, auth, grid: null, ...extra })
      const g = await api.grid(auth)
      if (!g.ok) return g
      setStep({ at: 'grid', front, auth, grid: g.value, ...extra })
      return null
    },
    [api]
  )

  const load = useCallback(
    async (retrying = false) => {
      if (retrying) setStep({ at: 'unreachable', retrying: true })
      const f = await api.front(preview)
      if (!f.ok) return setStep(f.code === 'gone' ? { at: 'gone' } : { at: 'unreachable', retrying: false })
      const front = f.value
      nonce.current = { value: front.nonce, at: Date.now() }
      document.title = front.title
      const key = fragmentOf(location.hash).r
      if (front.state !== 'open') {
        const g = key ? await api.grid({ kind: 'r', value: key }) : null
        return setStep({ at: 'ended', front, grid: g?.ok ? g.value : null })
      }
      if (key) {
        const lost = await openGrid(front, { kind: 'r', value: key })
        if (!lost) return
        if (lost.code === 'network' || lost.code === 'server') return setStep({ at: 'unreachable', retrying: false })
        setKey(null)
        return setStep({ at: 'gate', front, draft: emptyDraft(), notice: 'That link no longer holds an answer. Enter again to give your times.' })
      }
      const token = tokenFor(id, Date.now())
      if (token) {
        const auth: Auth = { kind: 's', value: token }
        const lost = await openGrid(front, auth)
        if (!lost) return
        if (lost.code === 'confirm') return setStep({ at: 'code', front, draft: emptyDraft(), auth, email: sentTo(id) ?? '', capped: false })
        keepToken(id, null, 0)
      }
      setStep({ at: 'gate', front, draft: emptyDraft() })
    },
    [api, id, openGrid, setKey, preview]
  )

  useEffect(() => {
    void load()
  }, [load])

  const enter = async (front: OpenFront, d: Draft): Promise<Refused | null> => {
    const email = front.gate.email === 'off' ? '' : addressOf(front.gate, d.email)
    const send = async () => {
      await aged(nonce.current.at)
      return api.enter({
        name: d.name.trim(),
        ...(email ? { email } : {}),
        ...(front.gate.questions.length ? { answers: Object.fromEntries(front.gate.questions.map((q) => [q.id, (d.answers[q.id] ?? '').trim()]).filter(([, v]) => v)) } : {}),
        nonce: nonce.current.value || front.nonce,
        website: d.website,
        ...(preview ? { preview } : {})
      })
    }
    let r = await send()
    if (!r.ok && r.code === 'nonce') {
      // The service forgot the nonce (it restarted): a fresh one, and the gate once more, unseen.
      const again = await api.front(preview)
      if (again.ok && again.value.state === 'open') {
        nonce.current = { value: again.value.nonce, at: Date.now() }
        r = await send()
      }
    }
    if (!r.ok) {
      if (r.code === 'closed') void load()
      return r
    }
    afterEnter(front, d, r.value)
    return null
  }

  const afterEnter = (front: OpenFront, draft: Draft, e: Entered) => {
    keepToken(id, e.token, Date.now())
    keepSentTo(id, e.email ?? (addressOf(front.gate, draft.email) || null))
    const auth: Auth = { kind: 's', value: e.token }
    if (e.confirm === 'sent' || e.confirm === 'capped') return setStep({ at: 'code', front, draft, auth, email: e.email ?? addressOf(front.gate, draft.email), capped: e.confirm === 'capped', testCode: e.testCode })
    void openGrid(front, auth, { unconfirmed: e.confirm === 'unavailable' }).then((lost) => lost && setStep({ at: 'gate', front, draft, notice: lost.message }))
  }

  if (step.at === 'loading')
    return returnKey ? (
      <Bones label="Loading your times" className="flex-1">
        <GridView id={ID_SAMPLE} api={SAMPLE_API} auth={{ kind: 's', value: '' }} grid={SAMPLE_GRID} returnKey={null} onKey={noop} onLost={noop} onConfirm={noop} onForgotten={noop} bones />
      </Bones>
    ) : (
      <PageBones label="Loading the poll" />
    )
  if (step.at === 'unreachable') return <Unreachable retrying={step.retrying} onRetry={() => void load(true)} />
  if (step.at === 'gone') return <Nothing title="There is no poll here" line="Check the link you were sent, or ask for it again." />
  // removed: the poll it was, as a closed poll stands, with the one way back to it
  if (step.at === 'forgotten')
    return (
      <Column>
        <Head owner={step.owner} job={step.job} face={faceUrl('p', id)} title={step.title} />
        <p className="mt-5 text-sm leading-[22px] text-foreground">Your answer is removed.</p>
        <Button variant="secondary" className={cn(BIG, 'mt-5 w-fit')} onClick={() => (setKey(null), void load())}>
          Answer again
        </Button>
      </Column>
    )
  if (step.at === 'ended') return <Ended front={step.front} grid={step.grid} id={id} />

  const front = step.front
  if (step.at === 'gate' || step.at === 'code') {
    const f = front!
    const zone = knownZone(detectZone()) ? detectZone() : f.zone
    const facts = (
      <>
        <MeetingFacts length={f.length} place={f.place} owner={f.owner.name} />
        {f.closesAt ? <Fact icon={<Calendar aria-hidden />}>Closes {dateWords(f.closesAt, zone, pageLocale(lang()), Date.now())}</Fact> : null}
      </>
    )
    return (
      <Column>
        <Head owner={f.owner} job={f.job} face={faceUrl('p', id)} title={f.title} note={step.at === 'gate' ? f.note : undefined} facts={step.at === 'gate' ? facts : undefined} />
        <div className="mt-8">
          {step.at === 'gate' ? (
            <Gate
              key={step.notice ?? 'gate'}
              gate={f.gate}
              draft={step.draft}
              notice={step.notice}
              kept={keptLine({ owner: firstName(f.owner.name), email: f.gate.email !== 'off', questions: f.gate.questions.length > 0, names: f.names, keepDays: f.keepDays, closes: 'the poll closes' })}
              onSubmit={(d) => enter(f, d)}
            />
          ) : (
            <CodeStep
              email={step.email}
              testCode={step.testCode}
              capped={step.capped}
              check={async (code) => {
                const r = await api.code(step.auth, code)
                if (!r.ok) return r
                void openGrid(f, step.auth)
                return null
              }}
              again={() => api.codeAgain(step.auth)}
              onBack={() => setStep({ at: 'gate', front: f, draft: step.draft })}
              onUnavailable={() => void openGrid(f, step.auth, { unconfirmed: true })}
              owner={f.owner.name}
              state={() => api.codeState(step.auth)}
              skip={() => api.codeSkip(step.auth)}
              onSkipped={() => void openGrid(f, step.auth, { unconfirmed: true })}
            />
          )}
        </div>
      </Column>
    )
  }

  // the grid
  return (
    <Loaded data={step.grid} sample={SAMPLE_GRID} label="Loading your times" fill>
      {(grid) => (
        <GridView
          id={id}
          api={api}
          auth={step.auth}
          grid={grid}
          start={step.start}
          returnKey={returnKey}
          unconfirmed={step.unconfirmed}
          onKey={(key) => setKey(key)}
          onLost={(r) => {
            keepToken(id, null, 0)
            if (step.auth.kind === 'r') setKey(null)
            if (front) setStep({ at: 'gate', front, draft: emptyDraft(), notice: r.code === 'session' ? 'Your visit timed out. Enter again to save your times; what you painted is kept.' : r.message })
            else void load()
          }}
          onConfirm={() => front && setStep({ at: 'code', front, draft: emptyDraft(), auth: step.auth, email: grid.me.email ?? '', capped: false })}
          onForgotten={() => {
            keepToken(id, null, 0)
            keepSentTo(id, null)
            keepCells(id, null)
            setKey(null)
            setStep({ at: 'forgotten', title: grid.title, owner: grid.owner, job: grid.job })
          }}
        />
      )}
    </Loaded>
  )
}

/** A poll that closed, or where he picked a time: its title and what became of it; the visitor's own answer, read only, when they came by their link. */
function Ended({ front, grid, id }: { front: Exclude<PollFront, OpenFront>; grid: PollGrid | null; id: string }) {
  const who = firstName(front.owner.name)
  const zone = knownZone(detectZone()) ? detectZone() : (grid?.zone ?? 'UTC')
  const picked = grid ? pickedWords(grid, zone, lang()) : null
  const line = picked ? (
    <>
      {who} picked <span className="font-medium">{picked}</span>.
    </>
  ) : (
    `${who} picked a time.`
  )
  const shown = useMemo(() => (grid ? boardOf(grid, zone, lang()) : null), [grid, zone])
  const off = useMemo(() => new Set(grid?.cells.filter((c) => c.off).map((c) => c.i) ?? []), [grid])
  const [page, setPage] = useState(() => {
    // open on the week of the time he picked
    const p = grid?.picked
    const i = p && 'start' in p ? grid!.cells.find((c) => c.start === p.start)?.i : p ? grid!.cells.find((c) => c.date === p.date)?.i : undefined
    const col = i !== undefined ? shown?.pos[i]?.col : undefined
    return col === undefined ? 0 : Math.floor(col / 7)
  })
  const marked = useMemo(() => {
    const p = grid?.picked
    if (!grid || !p) return new Set<number>()
    return new Set(grid.cells.filter((c) => ('date' in p ? c.date === p.date : c.start !== undefined && c.start >= p.start && c.start < p.end)).map((c) => c.i))
  }, [grid])
  const said = (
    <>
      <Head
        owner={front.owner}
        job={front.job}
        face={faceUrl('p', id)}
        title={front.title}
        // where and how long, once a time is picked: when alone is half of what a visitor needs
        facts={front.state === 'picked' && grid ? <MeetingFacts length={grid.length} place={grid.place} owner={grid.owner.name} /> : undefined}
      />
      <p className="mt-5 text-sm leading-[22px] text-foreground">{front.state === 'picked' ? line : 'This poll is closed.'}</p>
    </>
  )
  if (!grid || !shown) return <Column>{said}</Column>
  const range = rangeWords(shown, page, pageLocale(lang()))
  // The visitor's own answer, read only, in the open grid's frame: the words at the side, the grid beside them.
  return (
    <Column wide className="md:grid md:grid-cols-[18.5rem_minmax(0,1fr)] md:items-start md:gap-x-12 md:pt-10">
      <aside className="flex min-w-0 flex-col md:sticky md:top-10">{said}</aside>
      <section aria-label="Your answer" className="mt-8 flex min-w-0 flex-col md:mt-0">
        {/* what the answer's fills mean beside its heading: the brush that named them is gone */}
        {/* the key 16px after its heading, centred on the heading's line (its first item is a swatch, with no baseline) */}
        <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1">
          <h2 className="text-[13px] leading-5 text-muted-foreground">
            <span className="font-medium text-foreground">Your answer</span>
            {grid.mode === 'days' ? null : <>, in {zoneLong(zone, Date.now(), pageLocale(lang()))}</>}
          </h2>
          <AnswerKey cells={grid.me.cells} />
        </div>
        <GridFrame label="Your times" cols={Math.min(7, shown.cols)} top={range ? <RangeBar words={range} page={page} pages={pagesOf(shown)} onPage={setPage} /> : null}>
          <PaintGrid shown={shown} cells={grid.me.cells} off={(i) => off.has(i)} brush="1" readOnly page={page} onPage={setPage} onPaint={() => {}} marked={marked} span={pagesOf(shown) > 1 ? 7 : undefined} label="Your times" />
        </GridFrame>
      </section>
    </Column>
  )
}
