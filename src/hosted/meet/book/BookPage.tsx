import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button } from '@renderer/components/ui/button'
import { faceUrl, pageApi, type Auth, type Refused } from '../api'
import { BackPress, Column, Head, Nothing, Quiet, Unreachable, useWide } from '../frame'
import { CodeStep } from '../gate/CodeStep'
import { addressOf, emptyDraft, Gate, keptLine, type Draft } from '../gate/Gate'
import { ChevronRight } from '../icons'
import { enteredAs, fragmentOf, keepEnteredAs, keepSentTo, keepToken, sentTo, timeParamOf, tokenFor } from '../keep'
import { PageBones } from '../MeetApp'
import { arrive, go } from '../nav'
import { firstDayOf } from '../board'
import { MeetingFacts, placeWords } from '../poll/facts'
import { ZonePicker } from '../poll/ZonePicker'
import type { Entered, LiveFront, PageFront, PageType } from '../wire'
import { clockOf, detectZone, firstName, hisZoneLine, knownZone, lengthWords, momentWords, pageLocale, wallOf } from '../zone'
import { durationOf } from '@shared/work/duration'
import { ConfirmSheet } from './ConfirmSheet'
import { clearOfSheet, OpenTimes, TimesPending } from './OpenTimes'
import { daysOf } from './times'
import { useOpenTimes } from './useOpenTimes'

/**
 * A booking page (`/b/<slug>`, `/b/<slug>/<type>`; the plan's pick, "next open times"), in the order a visitor
 * meets it: the page opens (or says it is paused, ended, not there, or did not load); with several lengths a choice
 * of length first; the gate, and the code where the page confirms addresses; then the soonest open times, a press on
 * one raising the confirm sheet that holds it; Book hands over to the booking's own page. `?t=<instant>` opens on
 * that time. His Preview (`#t=`) rides the first read and the gate; a personal link (`#i=`) enters with no gate.
 */

type Step =
  | { at: 'loading' }
  | { at: 'unreachable'; retrying: boolean }
  | { at: 'gone' }
  | { at: 'stopped'; front: Exclude<PageFront, LiveFront> }
  | { at: 'gate'; front: LiveFront; draft: Draft; notice?: string }
  | { at: 'code'; front: LiveFront; draft: Draft; auth: Auth; email: string; capped: boolean; testCode?: string }
  | { at: 'times'; front: LiveFront; auth: Auth }

const lang = () => navigator.language || 'en-US'
/** The service takes a gate's nonce only once it is 1.2 s old. */
const NONCE_AGE_MS = 1_300
/** The farthest `?t=` the page loads ahead to find. */
const YEAR_MS = 366 * 86_400_000
const aged = (at: number) => new Promise<void>((ok) => setTimeout(ok, Math.max(0, at + NONCE_AGE_MS - Date.now())))

export function BookPage({ slug, type: typeId, preview }: { slug: string; type?: string; preview?: string | null }) {
  const api = useMemo(() => pageApi(slug), [slug])
  const key = `b:${slug}`
  const [step, setStep] = useState<Step>({ at: 'loading' })
  const nonce = useRef<{ value: string; at: number }>({ value: '', at: 0 })

  const toTimes = useCallback((front: LiveFront, auth: Auth) => setStep({ at: 'times', front, auth }), [])

  const load = useCallback(
    async (retrying = false) => {
      if (retrying) setStep({ at: 'unreachable', retrying: true })
      const f = await api.front(preview)
      if (!f.ok) return setStep(f.code === 'gone' ? { at: 'gone' } : { at: 'unreachable', retrying: false })
      const front = f.value
      nonce.current = { value: front.nonce, at: Date.now() }
      document.title = front.title
      if (front.state !== 'live') return setStep({ at: 'stopped', front })
      const token = tokenFor(key, Date.now())
      if (token) return toTimes(front, { kind: 's', value: token })
      const link = fragmentOf(location.hash).i
      if (link) {
        // A personal link: no gate, a session already matched.
        const send = async () => (await aged(nonce.current.at), api.enter({ name: '', link, nonce: nonce.current.value }))
        let r = await send()
        // a stale nonce: the front read again, the link sent once more
        if (!r.ok && r.code === 'nonce') {
          const again = await api.front(preview)
          if (again.ok && again.value.state === 'live') {
            nonce.current = { value: again.value.nonce, at: Date.now() }
            r = await send()
          }
        }
        if (r.ok) return afterEnter(front, emptyDraft(), r.value)
        if (r.code === 'network' || r.code === 'down' || r.code === 'server') return setStep({ at: 'unreachable', retrying: false })
        if (r.code === 'paused' || r.code === 'ended' || r.code === 'closed') return void load()
        // a used or lapsed link is the gate's own refusal: the plain gate with one quiet line; anything else in its words
        return setStep({ at: 'gate', front, draft: emptyDraft(), notice: r.code === 'gate' ? 'This personal link was already used. Fill in the few lines below to book.' : r.message })
      }
      setStep({ at: 'gate', front, draft: emptyDraft() })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, key, preview]
  )
  useEffect(() => {
    void load()
  }, [load])

  const afterEnter = (front: LiveFront, draft: Draft, e: Entered) => {
    keepToken(key, e.token, Date.now())
    const email = e.email ?? (front.gate.email === 'off' ? '' : addressOf(front.gate, draft.email))
    keepSentTo(key, email || null)
    keepEnteredAs(key, draft.name.trim() ? { name: draft.name.trim(), ...(email ? { email } : {}) } : null)
    const auth: Auth = { kind: 's', value: e.token }
    if (e.confirm === 'sent' || e.confirm === 'capped') return setStep({ at: 'code', front, draft, auth, email, capped: e.confirm === 'capped', testCode: e.testCode })
    toTimes(front, auth)
  }

  const enter = async (front: LiveFront, d: Draft): Promise<Refused | null> => {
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
      const again = await api.front(preview)
      if (again.ok && again.value.state === 'live') {
        nonce.current = { value: again.value.nonce, at: Date.now() }
        r = await send()
      }
    }
    if (!r.ok) {
      if (r.code === 'paused' || r.code === 'ended' || r.code === 'closed') void load()
      return r
    }
    afterEnter(front, d, r.value)
    return null
  }

  if (step.at === 'loading') return <PageBones label="Loading the booking page" />
  if (step.at === 'unreachable') return <Unreachable retrying={step.retrying} onRetry={() => void load(true)} />
  if (step.at === 'gone') return <Nothing title="There is no booking page here" line="Check the link you were sent, or ask for it again." />
  const face = faceUrl('b', slug)
  if (step.at === 'stopped')
    return (
      <Column>
        <Head owner={step.front.owner} job={step.front.job} face={face} title={step.front.title} />
        <p className="mt-5 text-sm leading-[22px] text-foreground">{step.front.state === 'paused' ? 'This booking page is paused.' : 'This booking page has ended.'}</p>
      </Column>
    )

  const front = step.front
  const type = front.types.find((t) => t.id === typeId) ?? (front.types.length === 1 ? front.types[0] : undefined)
  // Several lengths and none chosen: the choice comes first.
  if (!type)
    return (
      <Column>
        <Head owner={front.owner} job={front.job} face={face} title={front.title} note={front.note} />
        <Lengths front={front} slug={slug} />
      </Column>
    )

  const facts = <MeetingFacts length={type.minutes} place={type.place} owner={front.owner.name} />
  // a step back up the page's way, as quiet as Move's "‹ Your booking": never the loudest thing over the times
  const other =
    front.types.length > 1 ? (
      <BackPress className="mt-2" onClick={() => go(`/b/${slug}${location.search}${location.hash}`)}>
        Choose another length
      </BackPress>
    ) : null

  if (step.at === 'gate' || step.at === 'code')
    return (
      <Column>
        <Head owner={front.owner} job={front.job} face={face} title={front.title} note={step.at === 'gate' ? front.note : undefined} facts={step.at === 'gate' ? facts : undefined} />
        {step.at === 'gate' ? other : null}
        <div className="mt-8">
          {step.at === 'gate' ? (
            <Gate
              key={step.notice ?? 'gate'}
              gate={front.gate}
              draft={step.draft}
              notice={step.notice}
              kept={keptLine({ owner: firstName(front.owner.name), email: front.gate.email !== 'off', questions: front.gate.questions.length > 0 || type.questions.length > 0, keepDays: front.keepDays, closes: 'the meeting', kind: 'booking' })}
              onSubmit={(d) => enter(front, d)}
            />
          ) : (
            <CodeStep
              email={step.email || sentTo(key) || ''}
              owner={front.owner.name}
              testCode={step.testCode}
              capped={step.capped}
              check={async (code) => {
                const r = await api.code(step.auth, code)
                if (!r.ok) return r
                toTimes(front, step.auth)
                return null
              }}
              again={() => api.codeAgain(step.auth)}
              onBack={() => setStep({ at: 'gate', front, draft: step.draft })}
              onUnavailable={() => toTimes(front, step.auth)}
              state={() => api.codeState(step.auth)}
              skip={() => api.codeSkip(step.auth)}
              onSkipped={() => toTimes(front, step.auth)}
            />
          )}
        </div>
      </Column>
    )

  return (
    <Times
      key={type.id}
      slug={slug}
      front={front}
      type={type}
      auth={step.auth}
      api={api}
      facts={facts}
      other={other}
      onLost={(r) => {
        // `confirm` keeps the session: it only wants the code
        if (r.code !== 'confirm') keepToken(key, null, 0)
        if (r.code === 'confirm') return setStep({ at: 'code', front, draft: emptyDraft(), auth: step.auth, email: sentTo(key) ?? '', capped: false })
        if (r.code === 'session') return setStep({ at: 'gate', front, draft: emptyDraft(), notice: 'Your visit timed out. Fill in the few lines below again to book.' })
        void load()
      }}
    />
  )
}

/** The page's lengths, each a row with its minutes and its place: a press goes to that length's times. */
function Lengths({ front, slug }: { front: LiveFront; slug: string }) {
  return (
    <nav aria-label="Lengths" className="mt-8 flex flex-col">
      <h2 className="mb-2 text-[13px] leading-5 font-medium text-muted-foreground">Choose a length</h2>
      <ul className="flex flex-col divide-y divide-border border-y border-border">
        {front.types.map((t) => (
          <li key={t.id}>
            <Button variant="ghost" onClick={() => go(`/b/${slug}/${t.id}${location.search}${location.hash}`)} className="h-auto min-h-14 w-full justify-between gap-3 rounded-none px-0 py-2.5 text-start font-normal">
              <span className="flex min-w-0 flex-col">
                <span className="text-[15px] leading-[22px] font-medium text-foreground">{durationOf(t.minutes)}</span>
                <span className="truncate text-[13px] leading-5 text-muted-foreground">{placeWords(t.place, front.owner.name)}</span>
              </span>
              <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </Button>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/** The open times of one length, the confirm sheet over them. */
function Times({ slug, front, type, auth, api, facts, other, onLost }: { slug: string; front: LiveFront; type: PageType; auth: Auth; api: ReturnType<typeof pageApi>; facts: ReactNode; other: ReactNode; onLost: (r: Refused) => void }) {
  const locale = pageLocale(lang())
  const clock = clockOf(lang())
  const firstDay = firstDayOf(lang())
  const wide = useWide()
  const [zone, setZone] = useState(() => (knownZone(detectZone()) ? detectZone() : front.zone))
  const [now] = useState(() => Date.now())
  const [picked, setPicked] = useState<number | null>(null)
  // a `?t=` time no longer open, named in the zone the list is read in
  const [gone, setGone] = useState<number | null>(null)
  const read = useCallback((from: number, to: number) => api.slots(auth, type.id, from, to), [api, auth, type.id])
  const { slots, more, loadMore, forget } = useOpenTimes(read, now, onLost)
  // `?t=` in the address: that time, its sheet raised, if it is still open; else a word that it is not.
  const asked = useRef(timeParamOf(location.search))
  useEffect(() => {
    const t = asked.current
    if (t === null || slots === null) return
    if (slots.includes(t)) {
      asked.current = null
      // on a phone the time is brought up clear of the sheet before it rises, as a press's is
      if (wide) document.querySelector(`[data-start="${t}"]`)?.scrollIntoView({ block: 'center' })
      else clearOfSheet(t, { heading: true })
      setPicked(t)
    } else if (t < more.through || t > now + YEAR_MS) {
      // more than a year out it is not looked for; within the year the ranges up to it are read (a quiet month on
      // the way says nothing about it), twelve at the most
      asked.current = null
      setGone(t)
    } else if (!more.loading && !more.failed) void loadMore()
  }, [slots, more.through, more.loading, more.failed, loadMore, now, wide])

  // on a phone a press under the sheet's rise is brought up clear of it first: the time chosen stays in view
  const pick = (start: number) => {
    if (!wide) clearOfSheet(start)
    setPicked(start)
  }
  const days = useMemo(() => daysOf(slots ?? [], zone), [slots, zone])
  const today = wallOf(zone, now).date
  const at = (slots ?? [])[0] ?? now
  const who = enteredAs(`b:${slug}`)

  return (
    <div className="flex flex-1 flex-col">
      <Column wide className="md:grid md:grid-cols-[18.5rem_minmax(0,1fr)] md:items-start md:gap-x-12 md:pt-10">
        <aside className="flex min-w-0 flex-col md:sticky md:top-10">
          <Head owner={front.owner} job={front.job} face={faceUrl('b', slug)} title={front.title} note={front.note} facts={facts} />
          {other}
          {front.mode === 'ask' ? <Quiet className="mt-3 text-[13px] leading-5">{firstName(front.owner.name)} confirms each time you ask for.</Quiet> : null}
          <div className="mt-6 flex flex-col gap-2">
            <span className="flex min-w-0">
              <ZonePicker zone={zone} his={front.zone} at={at} locale={locale} onChange={setZone} />
            </span>
            <Quiet className="text-[13px] leading-5">{hisZoneLine(front.owner.name, front.zone, zone, at, locale)}</Quiet>
          </div>
        </aside>
        <section aria-label={`Open times, ${lengthWords(type.minutes)}`} className="mt-6 flex min-w-0 flex-col md:mt-0">
          {slots === null ? (
            <TimesPending failed={more.failed ?? more.retried} busy={more.loading} onRetry={() => void loadMore()} />
          ) : (
            <OpenTimes days={days} zone={zone} clock={clock} locale={locale} firstDay={firstDay} today={today} picked={picked} onPick={pick} more={more} onMore={() => void loadMore()} note={gone === null ? null : `${momentWords(gone, zone, clock, locale)} is no longer open.`} />
          )}
        </section>
      </Column>
      <ConfirmSheet
        start={picked}
        type={type}
        owner={front.owner}
        hisZone={front.zone}
        zone={zone}
        clock={clock}
        locale={locale}
        who={who}
        wide={wide}
        run={{
          kind: 'book',
          ask: front.mode === 'ask',
          hold: (start) => api.hold(auth, type.id, start),
          release: (hold) => void api.release(auth, hold),
          book: (hold, idem, answers) => api.book(auth, hold, idem, answers)
        }}
        onClose={() => setPicked(null)}
        onTaken={forget}
        onPick={(start) => {
          setPicked(null)
          requestAnimationFrame(() => setPicked(start))
        }}
        onBooked={(b) => {
          arrive({ id: b.id, state: b.state })
          go(`/d/${b.id}#k=${b.key}`)
        }}
        onRefused={(r) => {
          setPicked(null)
          onLost(r)
        }}
      />
    </div>
  )
}
