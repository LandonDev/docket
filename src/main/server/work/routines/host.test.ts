import { expect, it } from 'vitest'
import type { AgentEvent } from '@shared/events'
import { openDb } from '../../db'
import type { WorkPartDeps } from '../ctx'
import { routinesHost, routinesHostPart } from './host'

/** What a run's transcripts say it left, read where LifeOS's own list of drafts is missing. */

const held = (events: AgentEvent[]): number => {
  const db = openDb(':memory:')
  try {
    routinesHostPart({ db, store: {}, registry: { eventsAfter: () => events.map((event) => ({ event })) } } as unknown as WorkPartDeps)
    return routinesHost()!.heldIn('run')
  } finally {
    db.close()
  }
}
const call = (callId: string, name: string, input?: unknown): AgentEvent => ({ type: 'tool-call', callId, name, input })

it('one draft is one, however many rows its call has', () => {
  const name = 'mcp__app__lifeos__draft_mail'
  expect(held([call('c1', name), call('c1', name, { subject: 'a' }), call('c1', name, { subject: 'b' })])).toBe(1)
})

it('two drafts are two, one of them made through addon_call', () => {
  const lifeos = { addon: 'lifeos', tool: 'draft_mail' }
  expect(held([call('c1', 'mcp__app__lifeos__draft_mail', {}), call('c2', 'mcp__app__addon_call'), call('c2', 'mcp__app__addon_call', lifeos), call('c3', 'Bash', { command: 'ls' })])).toBe(2)
})
