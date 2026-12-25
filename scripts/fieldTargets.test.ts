import { describe, expect, it } from 'vitest'
import { FIELD_TARGETS } from './lib/fieldTargets'
import { FIELD_TASKS } from './lib/fieldTasks'

describe('FIELD_TARGETS', () => {
  it('pins each target to a real field task and its current version', () => {
    for (const task of FIELD_TARGETS.targets.flatMap((target) => [...target.tasks]))
      expect(FIELD_TASKS.find((field) => field.id === task.id)).toMatchObject({ id: task.id, version: task.version })
  })
})
