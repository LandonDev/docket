import { readFileSync } from 'node:fs'
import type { SisterExchange, SisterView } from '@shared/contract-sister'
import { Loaded } from './SisterFace'

/**
 * Her face at the pane's widths. Made-up words by default. `SISTER_PREVIEW_EVIDENCE`, the path of a proof's private
 * evidence (scripts/proof-sister.ts), draws his real questions and her real answers instead; those pictures stay
 * private and out of git.
 */
const clock = Date.UTC(2026, 11, 19, 22, 10)
const minute = 60_000
const ex = (over: Partial<SisterExchange>): SisterExchange => ({
  id: 1, question: '', askedAt: clock - 4 * minute, answer: '', state: 'done', firstWordAt: null, endedAt: null, model: 'claude-opus-5-5',
  sources: [], unknown: null, reading: null, error: null, ...over
})
const made: SisterExchange[] = [
  ex({
    id: 1, question: 'Where is Index the herbarium at?', askedAt: clock - 9 * minute,
    answer: 'On review, round 2 of 3. Opus scored it 8 at 1:52 PM; the fixes landed in the branch at 2:04 PM and the next round started at 2:06 PM.\n\nIt waits on nothing else.',
    sources: [{ kind: 'board', id: 'm', name: 'the board', changedAt: null }, { kind: 'thread', id: 't1', name: 'Index the herbarium', changedAt: clock - 5 * minute }]
  }),
  ex({
    id: 7, question: 'What landed overnight?', askedAt: clock - 3 * minute,
    answer: 'Three threads landed between 11:40 PM and 6:15 AM:\n\n| Thread | Landed |\n|---|---|\n| Seed labels | 11:40 PM |\n| Garden map tiles | 2:12 AM |\n| Catalogue search | 6:15 AM |\n\nNothing failed.',
    sources: [{ kind: 'log', id: 'm', name: 'the work log', changedAt: clock - 30 * minute }]
  }),
  ex({ id: 12, question: 'What needs me right now?', askedAt: clock - 20_000, state: 'reading', reading: { name: 'the board', since: Date.now() - 6_000 } })
]
function view(exchanges: SisterExchange[]): SisterView {
  return { masterId: 'm', exists: exchanges.length > 0, refusal: null, pick: { same: true }, runsOn: { provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high' }, exchanges, more: false, seenTo: 0 }
}
function real(): SisterExchange[] | null {
  const path = process.env.SISTER_PREVIEW_EVIDENCE
  if (!path) return null
  const doc = JSON.parse(readFileSync(path, 'utf8')) as { evidence: { question: string; answer: string; sources: string[]; firstWordMs: number }[] }
  return doc.evidence.map((e, i) => ex({ id: i + 1, question: e.question, answer: e.answer, askedAt: clock - (doc.evidence.length - i) * 4 * minute, sources: e.sources.map((kind, j) => ({ kind: kind as never, id: String(j), name: kind === 'board' ? 'the board' : kind === 'log' ? 'the work log' : `A ${kind}`, changedAt: null })) }))
}
const Pane = ({ exchanges }: { exchanges: SisterExchange[] }) => (
  <div className="flex h-[860px] w-full flex-col bg-background">
    <Loaded view={view(exchanges)} masterId="m" environmentId="preview" />
  </div>
)

export const Answers = () => <Pane exchanges={real() ?? made} />
export const Empty = () => <Pane exchanges={[]} />
export const Refused = () => (
  <div className="flex h-[300px] w-full flex-col bg-background">
    <Loaded view={{ ...view([]), refusal: 'No sister on this job: its sector is withheld.' }} masterId="m" environmentId="preview" />
  </div>
)
