/**
 * Three made-up masters, as the host would hold them, for the run record's tests and its pictures: one at work (look E's
 * "Publish the guide"), one finished clean, one finished with a stopped thread and a failed step. No real batch.
 */
import type { BatchChild, BatchState, TimelineEntry } from '@shared/contract-batch'
import type { PlannedThread } from '@shared/contract-eta'
import type { Review, ReviewSeat } from '@shared/contract-reviews'
import type { RunSources } from './runFacts'

export const RUN_ZONE = 'America/Chicago'
/** 2:41 PM in Chicago on 2026-12-19. */
export const RUN_NOW = Date.UTC(2026, 11, 19, 20, 41)
const MIN = 60_000
const at = (h: number, m: number) => Date.UTC(2026, 11, 19, h + 6, m)

type Batch = { title: string; createdAt: number; state: BatchState; timeline: TimelineEntry[]; planned: PlannedThread[]; reviews: Review[]; finish: number | null }

const child = (id: string, title: string, status: BatchChild['status'], over: Partial<BatchChild> = {}): BatchChild => ({
  sessionId: id,
  environmentId: 'env_mac',
  title,
  status,
  threadType: 'implementation',
  provider: 'claude',
  model: 'claude-fable-5-2',
  reasoning: 'high',
  ...over
})

const seat = (round: number, label: string, score: number | null, over: Partial<ReviewSeat> = {}): ReviewSeat => ({
  round,
  seat: 0,
  provider: label === 'Astra' ? 'codex' : 'claude',
  model: label === 'Astra' ? 'gpt-6.3-astra' : 'claude-opus-5-5',
  effort: 'high',
  context1m: false,
  label,
  state: score === null ? 'reading' : 'scored',
  why: null,
  until: null,
  fence: 'fenced',
  reviewerId: null,
  score,
  passAt: 9,
  said: null,
  checked: [],
  unchecked: [],
  beganAt: null,
  endedAt: null,
  tokensIn: null,
  tokensOut: null,
  ...over
})

function review(masterId: string, sessionId: string, state: Review['state'], scores: (number | null)[][], skipAstra = false, unchecked: string[] = []): Review {
  return {
    id: 'rv-' + sessionId,
    sessionId,
    masterId,
    state,
    builder: 'claude',
    createdAt: at(9, 0),
    endedAt: state === 'passed' ? at(12, 0) : null,
    rounds: scores.map((round, i) => ({
      n: i + 1,
      head: 'abc' + i,
      beganAt: at(10, i),
      readEndedAt: null,
      fixedAt: null,
      verdict: null,
      given: null,
      seats: [
        ...round.map((s, j) => seat(i + 1, j ? 'Fable' : 'Opus', s, { seat: j, unchecked: i === scores.length - 1 && !j ? unchecked : [] })),
        ...(skipAstra && !i ? [seat(1, 'Astra', null, { seat: 2, state: 'skipped', why: 'limited', until: at(12, 10) })] : [])
      ]
    })),
    findings: []
  } as unknown as Review
}

function guide(): Batch {
  const m = 'm-guide'
  const children: BatchChild[] = []
  const landed: string[] = []
  const landedAt: Record<string, number> = {}
  const timeline: TimelineEntry[] = []
  const reviews: Review[] = []
  const names = [
    'The guide’s index', 'Search across the guide', 'Code samples that copy', 'Dark pictures', 'The changelog page', 'Install on a PC',
    'Install on a Mac', 'Keys and pairing', 'The box chapter', 'Away, explained', 'Reviews, explained', 'The phone chapter', 'Glossary', 'Links that hold'
  ]
  const passRounds = [1, 1, 2, 1, 3, 2, 1, 2, 1, 4, 2, 1, 1, 2]
  names.forEach((title, i) => {
    const id = 'g-landed-' + i
    children.push(child(id, title, 'idle'))
    landed.push(id)
    landedAt[id] = at(9, 10) + i * 17 * MIN
    timeline.push({ kind: 'started', at: at(8, 30) + i * 9 * MIN, sessionId: id })
    reviews.push(review(m, id, 'passed', Array.from({ length: passRounds[i]! }, (_, r) => [r + 1 === passRounds[i] ? 9 : 7, 8 + (r % 2)]), i < 2))
  })
  const working = ['The search page', 'Pictures in light', 'Hosts chapter', 'Settings, one by one', 'The menu bar page', 'Phone pairing steps', 'Prices and limits', 'The release notes', 'Fonts in the guide']
  working.forEach((title, i) => {
    const id = 'g-work-' + i
    children.push(child(id, title, 'running', i % 3 === 2 ? { provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'medium' } : {}))
    timeline.push({ kind: 'started', at: at(11, 0) + i * 11 * MIN, sessionId: id })
    timeline.push({ kind: 'thread-status', at: at(14, 0) + i * MIN, sessionId: id, text: ['Writing the search page', 'Shooting pictures', 'Reading the host notes'][i % 3] })
  })
  ;['Reviews page', 'Away page', 'Keys page'].forEach((title, i) => {
    const id = 'g-review-' + i
    children.push(child(id, title, 'watching'))
    timeline.push({ kind: 'started', at: at(10, 0) + i * 7 * MIN, sessionId: id })
    reviews.push(review(m, id, 'reading', i ? [[7, 8], [null, null]] : [[null, null]], false, i ? ['Pictures in light on a phone'] : []))
  })
  ;[
    ['Cover look', 'Pick a look'],
    ['Sign-in chapter', 'Allow a Keychain prompt']
  ].forEach(([title, ask], i) => {
    const id = 'g-needs-' + i
    children.push(child(id, title!, 'waiting', { asks: true }))
    timeline.push({ kind: 'started', at: at(12, 30) + i * 5 * MIN, sessionId: id })
    timeline.push({ kind: 'thread-status', at: at(14, 30) + i * MIN, sessionId: id, text: ask })
  })
  timeline.push(
    { kind: 'away', at: at(8, 0), on: true },
    { kind: 'decision', at: at(9, 2), sessionId: 'g-landed-0', text: 'Kept the index flat: two levels read faster than three.' },
    { kind: 'decision', at: at(10, 40), sessionId: 'g-landed-3', text: 'Shot dark pictures at 1440 only; the phone shots come in light.' },
    { kind: 'away', at: at(12, 0), on: false },
    { kind: 'decision', at: at(13, 15), sessionId: 'g-work-1', text: 'Took the search page’s field from the Files screen, not a new one.' }
  )
  const planned: PlannedThread[] = Array.from({ length: 26 }, (_, i) => ({ id: 'p' + i, title: ['Translations', 'Print styles', 'Offline copy', 'Feedback form', 'Video chapter'][i % 5]! + (i > 4 ? ' ' + (i + 1) : '') }))
  return {
    title: 'Publish the guide',
    createdAt: at(8, 12),
    finish: at(17, 20),
    planned,
    reviews,
    timeline: timeline.sort((a, b) => b.at - a.at),
    state: {
      masterId: m,
      rules: null,
      steps: [
        { id: 's1', name: 'Gate', kind: 'gate', status: 'pending', detail: '', at: null, log: [] },
        { id: 's2', name: 'Publish', kind: 'publish', status: 'pending', detail: '', at: null, log: [] }
      ],
      landed,
      landedAt,
      pending: [],
      held: [],
      blocked: null,
      finishedAt: null,
      children,
      needs: []
    } as unknown as BatchState
  }
}

function finished(id: string, title: string, start: number, threads: [string, number, number][], stopped?: string, failed?: string): Batch {
  const children = threads.map(([t], i) => child(id + '-' + i, t, 'idle'))
  if (stopped) children.push(child(id + '-stopped', stopped, 'stopped'))
  const landedAt: Record<string, number> = {}
  const timeline: TimelineEntry[] = []
  threads.forEach(([, began, took], i) => {
    const k = id + '-' + i
    landedAt[k] = start + (began + took) * MIN
    timeline.push({ kind: 'started', at: start + began * MIN, sessionId: k }, { kind: 'landed', at: landedAt[k]!, sessionId: k })
  })
  const end = Math.max(...Object.values(landedAt)) + 20 * MIN
  return {
    title,
    createdAt: start,
    finish: null,
    planned: [],
    reviews: threads.map((_, i) => review(id, id + '-' + i, 'passed', Array.from({ length: 1 + (i % 2) }, () => [9, 9]))),
    timeline: timeline.sort((a, b) => b.at - a.at),
    state: {
      masterId: id,
      rules: null,
      steps: [
        { id: 's1', name: 'Gate', kind: 'gate', status: failed ? 'failed' : 'passed', detail: failed ?? '', at: end - 15 * MIN, log: [] },
        { id: 's2', name: 'Publish', kind: 'publish', status: failed ? 'skipped' : 'passed', detail: '', at: end - 5 * MIN, log: [] }
      ],
      landed: Object.keys(landedAt),
      landedAt,
      pending: [],
      held: [],
      blocked: null,
      finishedAt: end,
      children,
      needs: []
    } as unknown as BatchState
  }
}

export function madeUpBatches(): Map<string, Batch> {
  return new Map([
    ['m-guide', guide()],
    [
      'm-phone',
      finished('m-phone', 'The phone board', at(6, 5), [
        ['Board columns', 0, 48],
        ['Row swipe', 10, 62],
        ['Pull to refresh', 30, 41],
        ['Empty board', 52, 25]
      ])
    ],
    [
      'm-sheets',
      finished('m-sheets', 'Sheet charts', at(7, 20), [['Column charts', 0, 70], ['Line charts', 15, 95], ['Chart picker', 40, 55]], 'Pie charts', 'The chart tests failed on a PC.')
    ]
  ])
}

/** The sources a host would answer for these batches. */
export function madeUpSources(batches = madeUpBatches(), fenced: (sessionId: string) => boolean = () => false): RunSources {
  return {
    batch: (id) => batches.get(id)?.state ?? null,
    master: (id) => {
      const b = batches.get(id)
      return b ? { title: b.title, createdAt: b.createdAt } : null
    },
    timeline: async (id) => batches.get(id)?.timeline ?? [],
    planned: (id) => batches.get(id)?.planned ?? [],
    reviews: (id) => batches.get(id)?.reviews ?? [],
    finish: (id) => batches.get(id)?.finish ?? null,
    subs: () => [],
    fenced: (_m, id) => fenced(id.slice(id.indexOf(':') + 1))
  }
}
