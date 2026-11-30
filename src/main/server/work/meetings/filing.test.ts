import { describe, expect, it } from 'vitest'
import type { MeetingAction } from '@shared/contract-work-meetings'
import { taskArgs } from './filing'

const action = (due?: string): MeetingAction => ({ text: 'Send the budget', at: null, state: 'proposed', ...(due ? { due } : {}) }) as MeetingAction
const meeting = { title: 'Budget review', durationSec: 1800 }

describe("a meeting's task in LifeOS", () => {
  it('files a bare date as the day alone and a time as a time', () => {
    expect(taskArgs(action('2026-12-03'), meeting, 'purdue')).toMatchObject({ dueAt: new Date(2026, 11, 3, 9).getTime() })
    expect(taskArgs(action('2026-12-03'), meeting, 'purdue').dueTimed).toBeUndefined()
    expect(taskArgs(action('2026-12-03T15:30:00'), meeting, 'purdue')).toMatchObject({ dueAt: new Date(2026, 11, 3, 15, 30).getTime(), dueTimed: true })
    expect(taskArgs(action(), meeting, 'purdue')).not.toHaveProperty('dueAt')
  })
})
