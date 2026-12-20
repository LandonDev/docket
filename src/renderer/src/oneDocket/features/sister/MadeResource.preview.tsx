import type { SisterExchange, SisterView } from '@shared/contract-sister'
import { SisterHost } from './MadeResource'
import { Loaded } from './SisterFace'

/** A sister answer with a page she filed into his Resources: its row under her words, on the pane's two widths. */
const clock = new Date(2026, 11, 19, 14, 40).getTime()
export const previewClock = clock
const minute = 60_000
const ex = (over: Partial<SisterExchange>): SisterExchange => ({
  id: 1, question: '', askedAt: clock - 4 * minute, answer: '', state: 'done', firstWordAt: null, endedAt: null, model: 'claude-opus-5-5',
  sources: [], unknown: null, reading: null, error: null, ...over
})
const exchanges: SisterExchange[] = [
  ex({ id: 1, question: 'Is the guide on schedule?', askedAt: clock - 30 * minute, answer: 'Yes: two days ahead of the plan.', sources: [{ kind: 'board', id: 'm', name: 'the board', changedAt: null }] }),
  ex({
    id: 2, question: 'Put what we decided about the map on a page I can keep', askedAt: clock - 6 * minute,
    answer: 'Filed it in your Resources: the six decisions on the ridge map, each with the day and the thread that made it.',
    sources: [{ kind: 'log', id: 'm', name: 'the work log', changedAt: null }, { kind: 'board', id: 'm2', name: 'the board', changedAt: null }],
    made: [{ kind: 'resource', id: 'r1', name: 'The ridge map: what we decided', changedAt: clock - 5 * minute }]
  })
]
const view: SisterView = { masterId: 'm', exists: true, refusal: null, pick: { same: true }, runsOn: { provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', context1m: false, fast: false }, exchanges, more: false, seenTo: 0 }
const Pane = ({ width }: { width?: number }) => (
  <SisterHost value="preview">
    <div className="flex w-[calc(100vw-48px)] flex-col bg-background" style={{ height: 560, width }}>
      <Loaded view={view} masterId="m" environmentId="preview" now={clock} />
    </div>
  </SisterHost>
)
export const Filed = () => <Pane />
export const FiledNarrow = () => <Pane width={400} />
