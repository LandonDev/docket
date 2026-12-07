import { describe, expect, it } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { completedTurn } from './masterNews'
import type { TurnBy } from './quietWakes'

const meta = (over: Partial<SessionMeta>): SessionMeta => ({ id: 'c', status: 'idle', updatedAt: 1, ...over }) as SessionMeta
const registry = (over: { completed?: boolean; stopped?: boolean; by?: TurnBy } = {}) => ({
  hasCompletedTurn: () => over.completed ?? true,
  lastTurnStopped: () => over.stopped ?? false,
  turnStartedBy: (): TurnBy => over.by ?? 'thread'
})

describe('completedTurn', () => {
  it('is a thread that turned done, or went idle after a completed turn', () => {
    expect(completedTurn(registry(), meta({ status: 'done' }))).toBe(true)
    expect(completedTurn(registry(), meta({ status: 'idle' }))).toBe(true)
    expect(completedTurn(registry({ completed: false }), meta({ status: 'idle' }))).toBe(false)
  })

  it('is not a failure, a Stop, a turn still working or one whose subagents still work', () => {
    expect(completedTurn(registry(), meta({ status: 'idle', failure: { kind: 'unknown', summary: 'x', cause: '' } as SessionMeta['failure'] }))).toBe(false)
    expect(completedTurn(registry({ stopped: true }), meta({ status: 'idle' }))).toBe(false)
    expect(completedTurn(registry(), meta({ status: 'running' }))).toBe(false)
    expect(completedTurn(registry(), meta({ status: 'idle', background: { agents: [{ id: 'a' }] } as unknown as SessionMeta['background'] }))).toBe(false)
  })

  it('is not a turn the app woke: a report or a wake-up is the thread talking to itself', () => {
    expect(completedTurn(registry({ by: 'app' }), meta({ status: 'done' }))).toBe(false)
  })
})
