import { readFileSync } from 'node:fs'
import type { SisterExchange, SisterView } from '@shared/contract-sister'
import { Loaded, PageBones } from './SisterFace'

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
    answer: 'The council sent Review the captions back at round 2 with two findings. Fourteen captions still credit the old photographer, and every map repeats its caption as alt text.\n\nThe thread is fixing both now. Its next review should start about 3:10 PM.\n\n```tell\nWhen Review the captions passes round 3, land it before the map threads.\n```',
    sources: [thread('t6', 'Review the captions'), { kind: 'log', id: 'm', name: 'the work log', changedAt: clock - 30 * minute }]
  }),
  ex({
    id: 7, question: 'Which threads are left, and when do they finish?', askedAt: clock - 38 * minute,
    answer: 'Five are left. Two are moving, one waits on you.\n\n| Thread | State | Done by |\n|---|---|---|\n| Check the map links | Working | 2:50 PM |\n| Redraw the ridge map | Working | 3:10 PM |\n| Review the captions | In review | 3:40 PM |\n| Choose a cover photo | Needs you | After your pick |\n| Translate the safety page | Queued | 4:30 PM |',
    sources: [{ kind: 'board', id: 'm', name: 'the board', changedAt: null }]
  }),
  ex({
    id: 8, question: 'Give me the week on one page', askedAt: clock - 9 * minute,
    answer: `Here is the week.\n\n\`\`\`page\n${week}\n\`\`\`\n\nThe cover photo is the one pick that waits on you.`,
    sources: [{ kind: 'log', id: 'm', name: 'the work log', changedAt: clock - 30 * minute }, { kind: 'board', id: 'm2', name: 'the board', changedAt: null }]
  })
]
const reading: SisterExchange[] = [
  ...made.slice(2, 6),
  ex({ id: 9, question: 'Will the printer take a 3 mm bleed?', askedAt: clock - 6 * minute, answer: 'I could not find out. No thread has asked the printer; the only figure is 3 mm, in Price the print run from Dec 12.', unknown: { settle: "The printer's own answer" }, sources: [thread('t9', 'Price the print run'), { kind: 'log', id: 'm', name: 'the work log', changedAt: null }] }),
  ex({ id: 10, question: 'Did the ferry times page build?', askedAt: clock - 4 * minute, state: 'failed', error: 'Her model stopped answering. Ask again.' }),
  ex({ id: 11, question: 'What is still waiting on me?', askedAt: clock - 20_000, state: 'reading', reading: { name: 'Pick the title font', since: clock - 14_000 } })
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
const Pane = ({ exchanges, more = false, height = 1180, width }: { exchanges: SisterExchange[]; more?: boolean; height?: number; width?: number }) => (
  <div className="flex w-[calc(100vw-48px)] flex-col bg-background" style={{ height, width }}>
    <Loaded view={view(exchanges, more)} masterId="m" environmentId="preview" now={clock} onEarlier={more ? async () => {} : undefined} />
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
