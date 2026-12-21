import { readFileSync } from 'node:fs'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import type { SisterExchange, SisterStep, SisterView } from '@shared/contract-sister'
import { Loaded, PageBones } from './SisterFace'
import { newSent, putSent } from './sent'

/**
 * Her living page at the pane's widths. Made-up words by default (the master "Publish the guide", a trail guide's
 * batch). `SISTER_PREVIEW_EVIDENCE`, the path of a proof's private evidence (scripts/proof-sister.ts), draws his real
 * questions and her real answers instead; those pictures stay private and out of git.
 */
const clock = new Date(2026, 11, 19, 14, 40).getTime()
export const previewClock = clock
const minute = 60_000
const day = 86_400_000
const ex = (over: Partial<SisterExchange>): SisterExchange => ({
  id: 1, question: '', askedAt: clock - 4 * minute, answer: '', state: 'done', firstWordAt: null, endedAt: null, model: 'claude-opus-5-5',
  sources: [], unknown: null, reading: null, error: null, ...over
})
/** One read, `at` seconds after the question and `took` long; `took` null while it runs. */
const read = (id: string, kind: SisterStep['kind'], name: string, at: number, took: number | null, over: Partial<SisterStep> = {}): Omit<SisterStep, 'since' | 'endedAt'> & { at: number; took: number | null } => ({
  id, kind, name, thread: null, found: null, failed: false, at, took, ...over
})
const steps = (askedAt: number, list: ReturnType<typeof read>[]): SisterStep[] =>
  list.map(({ at, took, ...s }) => ({ ...s, since: askedAt + at * 1000, endedAt: took === null ? null : askedAt + (at + took) * 1000 }))
const onThread = (id: string, type = 'implementation') => ({ thread: { id, type } })
const thread = (id: string, name: string, type = 'implementation') => ({ kind: 'thread' as const, id, name, changedAt: clock - 20 * minute, type })
const week = JSON.stringify({
  title: 'The week so far',
  parts: [
    'Thirty-one threads landed and eight went back at review, four of them only once. The map work took longest.',
    { scores: [{ value: 31, label: 'Landed' }, { value: 8, label: 'Sent back' }, { value: '2.4', label: 'Rounds a thread' }] },
    { heading: 'Landed by day', detail: 'Mon 15 to Fri 19' },
    { bars: [['Mon 15', 4], ['Tue 16', 7], ['Wed 17', 5], ['Thu 18', 9], ['Fri 19', 6]], unit: 'landed' },
    { heading: 'Still out' },
    { timeline: [['9:12 AM', 'Review the captions', 'Round 3 started'], ['11:40 AM', 'Check the map links', 'Waiting on Index the herbarium'], ['2:04 PM', 'Translate the safety page']] }
  ]
})
const made: SisterExchange[] = [
  ex({ id: 1, question: 'What landed overnight?', askedAt: clock - day - 5 * 60 * minute, answer: 'Three threads landed between 11:40 PM and 6:15 AM. Nothing failed.' }),
  ex({ id: 2, question: 'Is the guide on schedule?', askedAt: clock - day - 2 * 60 * minute, answer: 'Yes: two days ahead of the plan.' }),
  ex({ id: 3, question: 'What did we decide about the title font?', askedAt: clock - 5 * 60 * minute, answer: 'Source Serif for every title, set on Dec 16.' }),
  ex({ id: 4, question: 'Where is the ridge map at?', askedAt: clock - 4 * 60 * minute, answer: 'In review, round 2. Opus scored it 8 and sent back two findings.' }),
  ex({ id: 5, question: 'Who is on Opus right now?', askedAt: clock - 3 * 60 * minute, answer: 'Four threads, all reviews.', unknown: null }),
  ex({
    id: 6, question: 'Why did the captions go back?', askedAt: clock - 62 * minute,
    endedAt: clock - 62 * minute + 19_000,
    steps: steps(clock - 62 * minute, [read('c1', 'board', 'the board', 1, 1), read('c2', 'thread', 'Review the captions', 2, 6, onThread('t6', 'review')), read('c3', 'log', 'the work log', 9, 2)]),
    answer: 'The council sent Review the captions back at round 2 with two findings. Fourteen captions still credit the old photographer, and every map repeats its caption as alt text.\n\nThe thread is fixing both now. Its next review should start about 3:10 PM.\n\n```tell\nWhen Review the captions passes round 3, land it before the map threads.\n```',
    sources: [thread('t6', 'Review the captions'), { kind: 'log', id: 'm', name: 'the work log', changedAt: clock - 30 * minute }]
  }),
  ex({
    id: 7, question: 'Which threads are left, and when do they finish?', askedAt: clock - 38 * minute,
    endedAt: clock - 38 * minute + 11_000,
    steps: steps(clock - 38 * minute, [read('c1', 'board', 'the board', 1, 2)]),
    answer: 'Five are left. Two are moving, one waits on you.\n\n| Thread | State | Done by |\n|---|---|---|\n| Check the map links | Working | 2:50 PM |\n| Redraw the ridge map | Working | 3:10 PM |\n| Review the captions | In review | 3:40 PM |\n| Choose a cover photo | Needs you | After your pick |\n| Translate the safety page | Queued | 4:30 PM |',
    sources: [{ kind: 'board', id: 'm', name: 'the board', changedAt: null }]
  }),
  ex({
    id: 8, question: 'Give me the week on one page', askedAt: clock - 9 * minute,
    endedAt: clock - 9 * minute + 41_000,
    steps: steps(clock - 9 * minute, [read('c1', 'log', 'the work log', 1, 3), read('c2', 'board', 'the board', 5, 1), read('c3', 'find', '“sent back”', 7, 2, { found: 8 })]),
    answer: `Here is the week.\n\n\`\`\`page\n${week}\n\`\`\`\n\nThe cover photo is the one pick that waits on you.`,
    sources: [{ kind: 'log', id: 'm', name: 'the work log', changedAt: clock - 30 * minute }, { kind: 'board', id: 'm2', name: 'the board', changedAt: null }]
  })
]
const reading: SisterExchange[] = [
  ...made.slice(2, 6),
  ex({ id: 9, question: 'Will the printer take a 3 mm bleed?', askedAt: clock - 6 * minute, endedAt: clock - 6 * minute + 24_000, steps: steps(clock - 6 * minute, [read('c1', 'find', '“bleed”', 1, 2, { found: 1 }), read('c2', 'thread', 'Price the print run', 4, 5, onThread('t9')), read('c3', 'log', 'the work log', 10, 2)]), answer: 'I could not find out. No thread has asked the printer; the only figure is 3 mm, in Price the print run from Dec 12.', unknown: { settle: "The printer's own answer" }, sources: [thread('t9', 'Price the print run'), { kind: 'log', id: 'm', name: 'the work log', changedAt: null }] }),
  ex({ id: 10, question: 'Did the ferry times page build?', askedAt: clock - 4 * minute, endedAt: clock - 4 * minute + 31_000, state: 'failed', error: 'Her model stopped answering. Ask again.', steps: steps(clock - 4 * minute, [read('c1', 'board', 'the board', 1, 1), read('c2', 'thread', 'Build the ferry times', 3, 28, { ...onThread('t10'), cut: true })]) }),
  ex({
    id: 11, question: 'What is still waiting on me?', askedAt: clock - 20_000, state: 'reading', reading: { name: 'Pick the title font', since: clock - 4_000 },
    steps: steps(clock - 20_000, [read('c1', 'board', 'the board', 1, 2), read('c2', 'find', '“needs you”', 4, 3, { found: 2 }), read('c3', 'thread', 'Choose a cover photo', 8, 7, onThread('t3', 'prototype')), read('c4', 'thread', 'Pick the title font', 16, null, onThread('t4', 'implementation'))])
  })
]
function view(exchanges: SisterExchange[], more = false): SisterView {
  return { masterId: 'm', exists: exchanges.length > 0, refusal: null, pick: { same: true }, runsOn: { provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', context1m: false, fast: false }, exchanges, more, seenTo: 0 }
}
function real(): SisterExchange[] | null {
  const path = process.env.SISTER_PREVIEW_EVIDENCE
  if (!path) return null
  const doc = JSON.parse(readFileSync(path, 'utf8')) as { evidence: { question: string; answer: string; sources: string[]; firstWordMs: number }[] }
  return doc.evidence.map((e, i) => ex({ id: i + 1, question: e.question, answer: e.answer, askedAt: clock - (doc.evidence.length - i) * 4 * minute, sources: e.sources.map((kind, j) => ({ kind: kind as never, id: String(j), name: kind === 'board' ? 'the board' : kind === 'log' ? 'the work log' : `A ${kind}`, changedAt: null })) }))
}
/** The pane as the master page gives it: a fixed height, her page scrolling inside, her field at its foot. */
const Pane = ({ exchanges, more = false, height = 1180, width, masterId = 'm' }: { exchanges: SisterExchange[]; more?: boolean; height?: number; width?: number; masterId?: string }) => (
  <div className="flex w-[calc(100vw-48px)] flex-col bg-background" style={{ height, width }}>
    <Loaded view={view(exchanges, more)} masterId={masterId} environmentId="preview" now={clock} onEarlier={more ? async () => {} : undefined} />
  </div>
)

export const Living = () => <Pane exchanges={real() ?? made} more height={2150} />
export const Answers = Living
/** The pane beside the master's log on a wide window (look B of the master page): 400px. */
export const LivingNarrow = () => <Pane exchanges={real() ?? made} more height={2600} width={400} />
export const ReadingNarrow = () => <Pane exchanges={reading} height={1100} width={400} />
export const Reading = () => <Pane exchanges={reading} height={900} />
/** The answers that are not a plain answer: she could not know, she failed, he stopped her; with older ones to reach. */
const rest: SisterExchange[] = [
  ex({
    id: 21, question: 'Why did Garden map tiles go back to review?', askedAt: clock - 14 * minute,
    answer: "I could not find out. The board shows a second review round starting at 2:20 AM, and the thread's last words say only that it was sent back.",
    unknown: { settle: 'The review file of round 1' },
    sources: [{ kind: 'board', id: 'm', name: 'the board', changedAt: null }, thread('t2', 'Garden map tiles')]
  }),
  ex({ id: 28, question: 'Which threads wait on a usage limit?', askedAt: clock - 8 * minute, state: 'failed', error: 'Claude is out of room on every account until 4:00 PM.' }),
  ex({ id: 33, question: 'List every decision of the batch', askedAt: clock - 2 * minute, state: 'stopped' })
]
export const Rest = () => <Pane exchanges={rest} more height={900} />
export const Empty = () => <Pane exchanges={[]} height={520} />
export const Loading = () => (
  <div className="flex h-[520px] w-full flex-col bg-background">
    <PageBones />
  </div>
)
export const Refused = () => (
  <div className="flex h-[300px] w-full flex-col bg-background">
    <Loaded view={{ ...view([]), refusal: 'No sister on this job: its sector is withheld.' }} masterId="m" environmentId="preview" now={clock} />
  </div>
)

/**
 * One answer through its life, alone on the pane: what the transcript's states look like, oldest first. The clock is
 * the preview's, so the seconds read the same in every picture.
 */
const asked = clock - 20_000
const ask = 'Which threads wait on me, and what do they need?'
const many = [
  read('r1', 'board', 'the board', 1, 1),
  read('r2', 'find', '“needs you”', 2, 1, { found: 3 }),
  read('r3', 'thread', 'Choose a cover photo', 3, 2, onThread('t1', 'prototype')),
  read('r4', 'thread', 'Pick the title font', 5, 2, onThread('t2')),
  read('r5', 'thread', 'Approve the print proof', 7, null, onThread('t3', 'review'))
]
const thirty = Array.from({ length: 30 }, (_, i) =>
  i % 5 === 0
    ? read(`r${i}`, 'find', `“${['cover', 'proof', 'font', 'map', 'ferry', 'bleed'][i / 5]}”`, i * 2, i === 29 ? null : 1, { found: i % 3 })
    : read(`r${i}`, 'thread', ['Check the map links', 'Redraw the ridge map', 'Review the captions', 'Translate the safety page'][i % 4]!, i * 2, i === 29 ? null : 1, onThread(`t${i}`, i % 4 === 2 ? 'review' : 'implementation'))
)
const settled = many.map((r, i) => (i === many.length - 1 ? { ...r, took: 2 } : r))
const table = 'Three wait on you.\n\n| Thread | Needs | Since |\n|---|---|---|\n| Choose a cover photo | Your pick of three | 1:12 PM |\n| Pick the title font | A yes on Source Serif | 11:40 AM |\n| Approve the print proof | Your sign-off | 9:05 AM |\n\nThe cover photo blocks the print run, so it is the one to do first.'
const long = `${table}\n\n## Why the cover blocks the rest\n\nThe printer needs the cover at 300 dpi by Monday. Choose a cover photo has three crops ready, each checked for the 3 mm bleed. Once you pick, Approve the print proof can send the whole book in one file.\n\n| Crop | Width | Height | Bleed |\n|---|---|---|---|\n| Ridge at dawn | 3,508 px | 4,961 px | 3 mm |\n| Ferry in fog | 3,508 px | 4,961 px | 3 mm |\n| Herbarium sheet | 3,307 px | 4,677 px | 2 mm |\n\nThe herbarium crop falls short of the bleed and would need its edge redrawn.`
const one = (e: Partial<SisterExchange>, height = 560) => <Pane exchanges={[ex({ id: 1, question: ask, askedAt: asked, ...e })]} height={height} />

export const Queued = () => one({ state: 'queued' }, 320)
export const ReadingOne = () => one({ state: 'reading', steps: steps(asked, [read('r1', 'board', 'the board', 1, null)]) }, 360)
export const ReadingFive = () => one({ state: 'reading', steps: steps(asked, many) }, 480)
export const ReadingThirty = () => one({ state: 'reading', askedAt: clock - 61_000, steps: steps(clock - 61_000, thirty) }, 1320)
export const Answering = () => one({ state: 'answering', firstWordAt: clock - 2000, answer: 'Three wait on you. The cover photo blocks the print run', steps: steps(asked, settled) }, 520)
export const DoneFolded = () => one({ endedAt: asked + 14_000, answer: table, steps: steps(asked, settled) }, 520)
/** The same answer with its reads opened by his press on the line. */
export const DoneOpened = () => <Pressed>{one({ endedAt: asked + 14_000, answer: table, steps: steps(asked, settled) }, 700)}</Pressed>
export const Failed = () => one({ state: 'failed', endedAt: asked + 31_000, error: 'Her model stopped answering. Ask again.', steps: steps(asked, [...many.slice(0, 4), { ...many[4]!, took: 24, cut: true }]) }, 520)
/** An answer from the board she is handed alone: no read, the line stays. */
export const Quick = () => one({ endedAt: asked + 4_000, answer: 'Three wait on you; the cover photo first.', steps: [] }, 320)
/** Past the reads the host keeps: one row stands for the rest. */
export const ManyEarlier = () => one({ state: 'reading', askedAt: clock - 61_000, steps: steps(clock - 61_000, thirty.slice(20)), stepsBefore: 20 }, 640)
export const LongTable = () => one({ endedAt: asked + 22_000, answer: long, steps: steps(asked, settled) }, 1100)

/** His question in the pass of his press: on the page, at work, before the host has a row for it (sent.ts). */
const asking = 'And what is still waiting on me?'
putSent('sent', newSent(asking, 8, clock - 1000))
export const JustSent = () => <Pane exchanges={made.slice(5)} height={1500} masterId="sent" />
/** The send did not go: his words stay on the page with the reason, and one press sends them again. */
putSent('unsent', { ...newSent(asking, 8, clock - 1000), failed: 'The studio Mac is out of reach.' })
export const NotSent = () => <Pane exchanges={made.slice(6, 7)} height={720} masterId="unsent" />

/** Presses the history's line once it is drawn, as he would: the preview's way to show it opened. */
function Pressed({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => box.current?.querySelector<HTMLElement>('[data-history-line]')?.click(), [])
  return <div ref={box}>{children}</div>
}
